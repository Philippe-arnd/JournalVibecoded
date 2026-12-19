import { Router, raw } from "express";
import { withRLS } from "../db";
import { entries, entryAudio } from "../db/schema";
import { eq, and, desc, gte, getTableColumns, sql } from "drizzle-orm";
import { requireAuth } from "../middleware/auth";
import { lensCapture } from "../openlens";

const router = Router();

router.use(requireAuth);

// Guards against runaway DB growth from voice-note recordings (client caps
// recordings at 60s, this is a defense-in-depth backstop against a bypassed client).
const MAX_AUDIO_FIELD_LENGTH = 2_000_000; // ~2M chars of encrypted base64 audio
const AUDIO_FIELDS = [
    "professional_recap_audio",
    "personal_recap_audio",
    "learning_reflections_audio",
    "gratitude_audio",
] as const;

function findOversizedAudioField(body: any): string | null {
    for (const field of AUDIO_FIELDS) {
        if (typeof body[field] === "string" && body[field].length > MAX_AUDIO_FIELD_LENGTH) {
            return field;
        }
    }
    return null;
}

// Legacy audio columns on `entries` (client-encrypted base64 data URLs), by client field name.
const LEGACY_AUDIO_COLUMNS = {
    professional_recap_audio: entries.professionalRecapAudio,
    personal_recap_audio: entries.personalRecapAudio,
    learning_reflections_audio: entries.learningReflectionsAudio,
    gratitude_audio: entries.gratitudeAudio,
} as const;
type AudioSection = keyof typeof LEGACY_AUDIO_COLUMNS;
// Same columns, by their key in the Drizzle table (for .set()).
const LEGACY_AUDIO_KEYS: Record<AudioSection, string> = {
    professional_recap_audio: "professionalRecapAudio",
    personal_recap_audio: "personalRecapAudio",
    learning_reflections_audio: "learningReflectionsAudio",
    gratitude_audio: "gratitudeAudio",
};
// Encrypted recordings: 60s at 32kbps is ~240KB; generous for Safari's mp4/AAC.
const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
const isAudioSection = (value: unknown): value is AudioSection =>
    typeof value === "string" && Object.prototype.hasOwnProperty.call(LEGACY_AUDIO_COLUMNS, value);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Every column but the audio ones: the list never ships recordings (they made GET /api/entries
// several MB and the client decrypted all of them on each load). Each entry instead says which
// sections have a recording (`audioSections`), fetched one at a time on playback.
const { professionalRecapAudio, personalRecapAudio, learningReflectionsAudio, gratitudeAudio, ...LIST_COLUMNS } =
    getTableColumns(entries);

async function listEntries(tx: any, userId: string, filter: { since?: Date | null; date?: string } = {}) {
    const where = and(
        eq(entries.userId, userId),
        filter.since ? gte(entries.updatedAt, filter.since) : undefined,
        filter.date ? eq(entries.entryDate, filter.date) : undefined,
    );
    const rows = await tx.select({
        ...LIST_COLUMNS,
        // Presence only, computed in SQL: the values themselves never leave the database here.
        legacyProfessional: sql<boolean>`${professionalRecapAudio} IS NOT NULL`,
        legacyPersonal: sql<boolean>`${personalRecapAudio} IS NOT NULL`,
        legacyLearning: sql<boolean>`${learningReflectionsAudio} IS NOT NULL`,
        legacyGratitude: sql<boolean>`${gratitudeAudio} IS NOT NULL`,
    }).from(entries).where(where).orderBy(desc(entries.entryDate));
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
    return rows.map(({ legacyProfessional, legacyPersonal, legacyLearning, legacyGratitude, ...entry }: any) => {
        const sections = new Set(v2ByDate.get(entry.entryDate) || []);
        if (legacyProfessional) sections.add("professional_recap_audio");
        if (legacyPersonal) sections.add("personal_recap_audio");
        if (legacyLearning) sections.add("learning_reflections_audio");
        if (legacyGratitude) sections.add("gratitude_audio");
        return { ...entry, audioSections: [...sections] };
    });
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
        console.error(error);
        lensCapture(error, req);
        res.status(500).json({ error: "Failed to fetch entries" });
    }
});

// One section's recording. New ones are opaque client-encrypted bytes (application/octet-stream);
// a recording not migrated yet comes back as JSON `{ legacy }` (the old encrypted data URL).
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
            if (v2) return { data: v2.data as Buffer };
            const [legacy] = await tx.select({ value: LEGACY_AUDIO_COLUMNS[section] }).from(entries).where(and(
                eq(entries.userId, userId), eq(entries.entryDate, date),
            ));
            return legacy?.value ? { legacy: legacy.value as string } : null;
        });
        res.set("Cache-Control", "private, no-store");
        if (!found) return res.status(404).json({ error: "No recording" });
        if ("legacy" in found) return res.json({ legacy: found.legacy });
        res.type("application/octet-stream").send(found.data);
    } catch (error) {
        console.error(error);
        lensCapture(error, req);
        res.status(500).json({ error: "Failed to fetch audio" });
    }
});

// Saves (or replaces) one section's recording: raw client-encrypted bytes. Clears the legacy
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
            await withRLS(userId, async (tx) => {
                await tx.insert(entryAudio)
                    .values({ userId, entryDate: date, section, data: req.body, updatedAt: now })
                    .onConflictDoUpdate({
                        target: [entryAudio.userId, entryAudio.entryDate, entryAudio.section],
                        set: { data: req.body, updatedAt: now },
                    });
                await tx.update(entries)
                    .set({ [LEGACY_AUDIO_KEYS[section]]: null, updatedAt: now })
                    .where(and(eq(entries.userId, userId), eq(entries.entryDate, date)));
            });
            res.json({ success: true });
        } catch (error) {
            console.error(error);
            lensCapture(error, req);
            res.status(500).json({ error: "Failed to save audio" });
        }
    },
);

// Get today's entry
router.get("/today", async (req: any, res) => {
    try {
        const userId = req.session.user.id;
        const today = new Date().toISOString().split('T')[0];
        const entry = await withRLS(userId, (tx) => 
            tx.query.entries.findFirst({
                where: and(
                    eq(entries.userId, userId),
                    eq(entries.entryDate, today)
                )
            })
        );
        res.json(entry || null);
    } catch (error) {
        console.error(error);
        lensCapture(error, req);
        res.status(500).json({ error: "Failed to fetch today's entry" });
    }
});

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

        const entryData = {
            userId: userId,
            entryDate: entryDate,
            professionalRecap: body.professional_recap,
            professionalRecapAudio: body.professional_recap_audio,
            personalRecap: body.personal_recap,
            personalRecapAudio: body.personal_recap_audio,
            learningReflections: body.learning_reflections,
            learningReflectionsAudio: body.learning_reflections_audio,
            gratitude: body.gratitude,
            gratitudeAudio: body.gratitude_audio,
            aiFeedback: body.ai_feedback,
            aiCitedEntries: body.ai_cited_entries,
            completed: body.completed || false,
            updatedAt: new Date(),
        };

        const result = await withRLS(userId, async (tx) => {
            // Check if exists (id only: the row may still hold legacy audio)
            const [existing] = await tx.select({ id: entries.id }).from(entries).where(and(
                eq(entries.userId, userId),
                eq(entries.entryDate, entryDate)
            ));

            if (existing) {
                await tx.update(entries)
                    .set(entryData)
                    .where(eq(entries.id, existing.id));
            } else {
                await tx.insert(entries).values(entryData);
            }
            // Answer with the list shape (no audio, `audioSections`), so the client can put
            // the saved entry straight into its timeline.
            const [saved] = await listEntries(tx, userId, { date: entryDate });
            return saved;
        });

        res.json(result);
    } catch (error) {
        console.error(error);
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
        console.error(error);
        lensCapture(error, req);
        res.status(500).json({ error: "Failed to delete entry" });
    }
});

export default router;
