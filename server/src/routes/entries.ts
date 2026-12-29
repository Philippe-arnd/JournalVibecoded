import { Router, raw } from "express";
import { withRLS } from "../db";
import { entries, entryAudio } from "../db/schema";
import { eq, and, desc, gte, getTableColumns, sql } from "drizzle-orm";
import { requireAuth } from "../middleware/auth";
import { lensCapture, reportable } from "../openlens";
import { sealText, openText, sealAudio, openAudio, encryptAudio, dataUrlToPacked, legacyAudioToPayload, InvalidAudioError } from "../crypto/entryCrypto";
import { TEXT_FIELDS, TEXT_COLUMNS, AUDIO_SECTIONS, AUDIO_SECTION_NAMES, isAudioSection, type AudioSection } from "../db/entryFields";

const router = Router();

router.use(requireAuth);

// Guards against runaway DB growth from voice-note recordings (client caps
// recordings at 60s, this is a defense-in-depth backstop against a bypassed client).
const MAX_AUDIO_FIELD_LENGTH = 2_000_000; // ~2M chars of encrypted base64 audio

function findOversizedAudioField(body: any): string | null {
    for (const field of AUDIO_SECTION_NAMES) {
        if (typeof body[field] === "string" && body[field].length > MAX_AUDIO_FIELD_LENGTH) {
            return field;
        }
    }
    return null;
}

// Encrypted recordings: 60s at 32kbps is ~240KB; generous for Safari's mp4/AAC.
const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Every column but the legacy audio ones: the list never ships recordings (they made GET
// /api/entries several MB and the client decrypted all of them on each load). Each entry instead
// says which sections have a recording (`audioSections`), fetched one at a time on playback.
const ALL_COLUMNS = getTableColumns(entries);
const LIST_COLUMNS = Object.fromEntries(
    Object.entries(ALL_COLUMNS).filter(([key]) => !Object.values(AUDIO_SECTIONS).includes(key as any)),
) as Omit<typeof ALL_COLUMNS, (typeof AUDIO_SECTIONS)[AudioSection]>;
// Presence only, computed in SQL: the legacy values themselves never leave the database here.
const LEGACY_PRESENCE = Object.fromEntries(
    AUDIO_SECTION_NAMES.map((section) => [`legacy:${section}`, sql<boolean>`${ALL_COLUMNS[AUDIO_SECTIONS[section]]} IS NOT NULL`]),
);

async function listEntries(tx: any, userId: string, filter: { since?: Date | null; date?: string } = {}) {
    const where = and(
        eq(entries.userId, userId),
        filter.since ? gte(entries.updatedAt, filter.since) : undefined,
        filter.date ? eq(entries.entryDate, filter.date) : undefined,
    );
    const rows = await tx.select({ ...LIST_COLUMNS, ...LEGACY_PRESENCE })
        .from(entries).where(where).orderBy(desc(entries.entryDate));
    const audioRows: { entryDate: string; section: string }[] = await tx
        .select({ entryDate: entryAudio.entryDate, section: entryAudio.section })
        .from(entryAudio)
        .where(and(
            eq(entryAudio.userId, userId),
            filter.date ? eq(entryAudio.entryDate, filter.date) : undefined,
        ));
    const v2ByDate = new Map<string, Set<string>>();
    for (const row of audioRows) {
        if (!v2ByDate.has(row.entryDate)) v2ByDate.set(row.entryDate, new Set());
        v2ByDate.get(row.entryDate)!.add(row.section);
    }
    return rows.map((row: any) => {
        const sections = new Set(v2ByDate.get(row.entryDate) || []);
        const entry: Record<string, any> = {};
        for (const [key, value] of Object.entries(row)) {
            if (key.startsWith("legacy:")) {
                if (value) sections.add(key.slice("legacy:".length));
            } else {
                entry[key] = value;
            }
        }
        return { ...openEntryText(entry), audioSections: [...sections] };
    });
}

function openEntryText<T extends Record<string, any>>(entry: T): T {
    const out: Record<string, any> = { ...entry };
    for (const column of TEXT_COLUMNS) {
        if (column in out) out[column] = openText(out[column]);
    }
    return out as T;
}

// Upserts one section's recording (already sealed with the server key) and clears the legacy
// column. Shared by PUT /audio and by older clients still POSTing audio.
async function saveSectionAudio(tx: any, userId: string, date: string, section: AudioSection, data: Buffer, now: Date) {
    await tx.insert(entryAudio)
        .values({ userId, entryDate: date, section, data, updatedAt: now })
        .onConflictDoUpdate({
            target: [entryAudio.userId, entryAudio.entryDate, entryAudio.section],
            set: { data, updatedAt: now },
        });
    await tx.update(entries)
        .set({ [AUDIO_SECTIONS[section]]: null, updatedAt: now })
        .where(and(eq(entries.userId, userId), eq(entries.entryDate, date)));
}

// Get all entries.
// Plain call: an array of every entry (kept for clients still running an older bundle).
// `?sync=1[&since=<ISO updatedAt>]`: { entries, ids, serverTime } where `entries` holds only
// those updated since `since` and `ids` every entry id, so the client can drop deleted ones
// from its local cache without downloading everything again.
router.get("/", async (req: any, res) => {
    try {
        const userId = req.session.user.id;
        const sync = req.query.sync === "1";
        let since: Date | null = null;
        if (sync && typeof req.query.since === "string" && req.query.since) {
            since = new Date(req.query.since);
            if (Number.isNaN(since.getTime())) {
                return res.status(400).json({ error: "Invalid since" });
            }
        }

        const result = await withRLS(userId, async (tx) => {
            const list = await listEntries(tx, userId, { since });
            if (!sync) return list;
            const ids = since
                ? (await tx.select({ id: entries.id }).from(entries).where(eq(entries.userId, userId))).map((r: any) => r.id)
                : list.map((e: any) => e.id);
            return { entries: list, ids, serverTime: new Date().toISOString() };
        });
        res.json(result);
    } catch (error) {
        console.error(reportable(error));
        lensCapture(error, req);
        res.status(500).json({ error: "Failed to fetch entries" });
    }
});

// One section's recording, decrypted by the server and sent in the client's plain packed format
// (utils/audioFormat.js): [0][mime length][mime][audio bytes]. Legacy column values not migrated
// yet (scripts/migrate-encryption.ts) are converted on the fly.
router.get("/audio/:date/:section", async (req: any, res) => {
    const { date, section } = req.params;
    if (!DATE_RE.test(date) || !isAudioSection(section)) {
        return res.status(400).json({ error: "Invalid audio reference" });
    }
    try {
        const userId = req.session.user.id;
        const found = await withRLS(userId, async (tx) => {
            const [v2] = await tx.select({ data: entryAudio.data }).from(entryAudio).where(and(
                eq(entryAudio.userId, userId), eq(entryAudio.entryDate, date), eq(entryAudio.section, section),
            ));
            if (v2) return openAudio(v2.data as Buffer);
            const [legacy] = await tx.select({ value: ALL_COLUMNS[AUDIO_SECTIONS[section]] }).from(entries).where(and(
                eq(entries.userId, userId), eq(entries.entryDate, date),
            ));
            return legacy?.value ? legacyAudioToPayload(legacy.value as string) : null;
        });
        res.set("Cache-Control", "private, no-store");
        if (!found) return res.status(404).json({ error: "No recording" });
        res.type("application/octet-stream").send(found);
    } catch (error) {
        console.error(reportable(error));
        lensCapture(error, req);
        res.status(500).json({ error: "Failed to fetch audio" });
    }
});

// Saves (or replaces) one section's recording: the client's plain packed bytes, sealed with the
// server key. Clears the legacy
// column for that section and bumps the entry's updatedAt so incremental syncs see the change.
router.put(
    "/audio/:date/:section",
    raw({ type: "application/octet-stream", limit: MAX_AUDIO_BYTES }),
    async (req: any, res) => {
        const { date, section } = req.params;
        if (!DATE_RE.test(date) || !isAudioSection(section)) {
            return res.status(400).json({ error: "Invalid audio reference" });
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
            return res.status(400).json({ error: "Missing audio payload" });
        }
        try {
            const userId = req.session.user.id;
            const now = new Date();
            const data = sealAudio(req.body);
            await withRLS(userId, (tx) => saveSectionAudio(tx, userId, date, section, data, now));
            res.json({ success: true });
        } catch (error) {
            if (error instanceof InvalidAudioError) return res.status(400).json({ error: "Unsupported audio format" });
            console.error(reportable(error));
            lensCapture(error, req);
            res.status(500).json({ error: "Failed to save audio" });
        }
    },
);

// Upsert entry
router.post("/", async (req: any, res) => {
    try {
        const body = req.body;
        const userId = req.session.user.id;
        const today = new Date().toISOString().split('T')[0];
        const entryDate = body.entry_date || today;

        const oversizedField = findOversizedAudioField(body);
        if (oversizedField) {
            return res.status(400).json({ error: `${oversizedField} exceeds the maximum allowed size` });
        }

        if (!DATE_RE.test(entryDate)) {
            return res.status(400).json({ error: "Invalid entry_date" });
        }

        const now = new Date();
        // Text arrives in clear over TLS and is stored sealed with the server key. Undefined fields
        // are left untouched.
        const entryData: Record<string, any> = { userId, entryDate, completed: body.completed || false, updatedAt: now };
        for (const column of TEXT_COLUMNS) {
            const value = body[TEXT_FIELDS[column]];
            if (value !== undefined) entryData[column] = sealText(value);
        }
        // Bundles from before binary audio storage still send recordings as data URLs: they
        // go to entry_audio like any other recording.
        const legacyAudio = AUDIO_SECTION_NAMES
            .filter((section) => typeof body[section] === "string" && body[section])
            .map((section) => ({ section, data: encryptAudio(dataUrlToPacked(body[section])) }));

        const result = await withRLS(userId, async (tx) => {
            // One statement on the (user_id, entry_date) unique constraint.
            const { userId: _u, entryDate: _d, ...changes } = entryData;
            await tx.insert(entries).values(entryData)
                .onConflictDoUpdate({ target: [entries.userId, entries.entryDate], set: changes });
            for (const { section, data } of legacyAudio) {
                await saveSectionAudio(tx, userId, entryDate, section, data, now);
            }
            // Answer with the list shape (no audio, `audioSections`), so the client can put
            // the saved entry straight into its timeline.
            const [saved] = await listEntries(tx, userId, { date: entryDate });
            return saved;
        });

        res.json(result);
    } catch (error) {
        if (error instanceof InvalidAudioError) return res.status(400).json({ error: "Unsupported audio format" });
        console.error(reportable(error));
        lensCapture(error, req);
        res.status(500).json({ error: "Failed to save entry" });
    }
});

// Delete entry
router.delete("/:id", async (req: any, res) => {
    try {
        const { id } = req.params;
        const userId = req.session.user.id;
        await withRLS(userId, async (tx) => {
            const deleted = await tx.delete(entries)
                .where(and(
                    eq(entries.id, id),
                    eq(entries.userId, userId)
                ))
                .returning({ entryDate: entries.entryDate });
            // Recordings are keyed by day: deleting the day's entry deletes them too.
            for (const { entryDate } of deleted || []) {
                await tx.delete(entryAudio)
                    .where(and(eq(entryAudio.userId, userId), eq(entryAudio.entryDate, entryDate)));
            }
        });
        res.json({ success: true });
    } catch (error) {
        console.error(reportable(error));
        lensCapture(error, req);
        res.status(500).json({ error: "Failed to delete entry" });
    }
});

export default router;
