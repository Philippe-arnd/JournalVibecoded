// Export of a whole journal as one ZIP, and import of the same file. Format: archive/format.ts.
//
// The browser opens the archive, checks all of it, then sends one day per request. Each day is
// stored whole or not at all, so an import cut short (a deploy, a lost connection) leaves only
// complete days, and running it again adds the missing ones.
//
// Nothing here logs content.
import { Router, json, type Request, type Response, type NextFunction } from "express";
import { and, asc, eq } from "drizzle-orm";
import { withRLS } from "../db";
import { entries, entryAudio, milestones } from "../db/schema";
import { requireAuth } from "../middleware/auth";
import { lensCapture } from "../openlens";
import { audioToPacked, encryptAudio, encryptText, legacyAudioToPacked, packAudio, toPlaintext, unpackAudio } from "../crypto/entryCrypto";
import { AUDIO_SECTIONS, AUDIO_SECTION_NAMES, TEXT_COLUMNS, type AudioSection } from "../db/entryFields";
import {
    ARCHIVE_FORMAT, ARCHIVE_VERSION, AUDIO_OF_SECTION, MAX_DAY_BYTES, README, SECTIONS,
    dayToMarkdown, recordingFile, toArchiveEntry, type ArchiveDay, type SectionName, type Unreadable,
} from "../archive/format";
import { ZipWriter } from "../archive/zip";

const router = Router();
router.use(requireAuth);
router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});

const userIdOf = (req: any): string => req.session.user.id;

// Every (day, section) with a recording, whatever its age, and every entry row.
async function readIndex(tx: any, userId: string) {
    const rows = await tx.select().from(entries).where(eq(entries.userId, userId)).orderBy(asc(entries.entryDate));
    const audio: { date: string; section: AudioSection }[] = await tx
        .select({ date: entryAudio.entryDate, section: entryAudio.section })
        .from(entryAudio).where(eq(entryAudio.userId, userId));
    const marks = await tx.select().from(milestones).where(eq(milestones.userId, userId)).orderBy(asc(milestones.achievedAt));
    return { rows, audio, marks };
}

router.get("/export", async (req, res) => {
    const userId = userIdOf(req);
    try {
        const { rows, audio, marks } = await withRLS(userId, (tx) => readIndex(tx, userId));

        const unreadable: Unreadable[] = [];
        const days = new Map<string, ArchiveDay>();
        const dayOf = (date: string) => {
            if (!days.has(date)) days.set(date, { date, entry: null, recordings: [] });
            return days.get(date)!;
        };
        // Recordings kept in the old columns, for the sections that have no newer one.
        const legacy = new Map<string, string>();
        for (const row of rows) {
            dayOf(row.entryDate).entry = toArchiveEntry(row, toPlaintext, unreadable);
            for (const name of AUDIO_SECTION_NAMES) {
                const value = row[AUDIO_SECTIONS[name]];
                if (value) legacy.set(`${row.entryDate}|${name}`, value);
            }
        }
        const stored = new Set(audio.map(({ date, section }) => `${date}|${section}`));
        for (const { date } of audio) dayOf(date);

        res.status(200).type("application/zip").set("Content-Disposition", 'attachment; filename="journal.zip"');
        const zip = new ZipWriter((chunk) => new Promise((resolve, reject) => {
            if (res.destroyed) return reject(new Error("client gone"));
            if (res.write(chunk)) return resolve();
            const done = () => {
                res.off("drain", done).off("close", done);
                if (res.destroyed) reject(new Error("client gone"));
                else resolve();
            };
            res.on("drain", done).on("close", done);
        }));

        await zip.add("README.txt", Buffer.from(README));
        for (const day of [...days.values()].sort((a, b) => a.date.localeCompare(b.date))) {
            for (const section of SECTIONS) {
                const name = AUDIO_OF_SECTION[section];
                const key = `${day.date}|${name}`;
                if (!stored.has(key) && !legacy.has(key)) continue;
                // One recording in memory at a time.
                try {
                    let packed: Buffer;
                    if (stored.has(key)) {
                        const [row]: { data: Buffer }[] = await withRLS(userId, (tx) => tx.select({ data: entryAudio.data }).from(entryAudio).where(and(
                            eq(entryAudio.userId, userId), eq(entryAudio.entryDate, day.date), eq(entryAudio.section, name),
                        )));
                        if (!row) continue; // deleted since the export started
                        packed = readAudio(() => audioToPacked(row.data));
                    } else {
                        packed = readAudio(() => legacyAudioToPacked(legacy.get(key)!));
                    }
                    const { mime, bytes } = readAudio(() => unpackAudio(packed));
                    const file = recordingFile(day.date, section, mime);
                    await zip.add(file, bytes);
                    day.recordings.push({ section, file, mimeType: mime, size: bytes.length });
                } catch (error) {
                    if (!(error instanceof UnreadableAudio)) throw error;
                    unreadable.push({ date: day.date, item: `${section} recording` });
                }
            }
            await zip.add(`entries/${day.date}.md`, Buffer.from(dayToMarkdown(day, unreadable)), { compress: true });
        }

        await zip.add("journal.json", Buffer.from(JSON.stringify({
            format: ARCHIVE_FORMAT,
            version: ARCHIVE_VERSION,
            exportedAt: new Date().toISOString(),
            appVersion: (process.env.SOURCE_COMMIT || "").slice(0, 7) || "dev",
            days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
            milestones: marks.map((m: any) => ({ type: m.milestoneType, achievedAt: m.achievedAt?.toISOString() ?? null })),
            unreadable,
        }, null, 1)), { compress: true });
        await zip.end();
        res.end();
    } catch (error) {
        if (res.destroyed) return; // the user left
        console.error("[archive] export failed:", (error as any)?.cause?.message ?? (error as Error).name);
        lensCapture(new Error("Failed to export the journal"), req);
        // Once bytes are out, cutting the connection is the only way to say it failed: the
        // browser reports an error instead of saving half an archive.
        if (res.headersSent) res.destroy();
        else res.status(500).json({ error: "Failed to export the journal" });
    }
});

class UnreadableAudio extends Error {}
function readAudio<T>(read: () => T): T {
    try {
        return read();
    } catch {
        throw new UnreadableAudio();
    }
}

// The days an import leaves alone: those with an entry, or with a recording only.
router.get("/days", async (req, res) => {
    try {
        const userId = userIdOf(req);
        const dates = await withRLS(userId, async (tx) => {
            const a = await tx.select({ date: entries.entryDate }).from(entries).where(eq(entries.userId, userId));
            const b = await tx.selectDistinct({ date: entryAudio.entryDate }).from(entryAudio).where(eq(entryAudio.userId, userId));
            return [...new Set([...a, ...b].map((row: any) => row.date))].sort();
        });
        res.json({ dates });
    } catch (error) {
        console.error("[archive] days failed:", (error as Error).message);
        lensCapture(error, req);
        res.status(500).json({ error: "Failed to read the journal" });
    }
});

class InvalidDay extends Error {}
const MAX_RECORDING_BYTES = 3 * 1024 * 1024; // as for a recording made in the app (routes/entries.ts)

function isDate(value: unknown): value is string {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "0001") return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

function parseTime(value: unknown, name: string): Date | null {
    if (value === null || value === undefined) return null;
    const time = typeof value === "string" ? new Date(value) : new Date(NaN);
    if (Number.isNaN(time.getTime())) throw new InvalidDay(`${name} is not a date`);
    return time;
}

// Request body -> encrypted values. Nothing from the archive reaches the database unchecked.
function parseDay(body: any) {
    let entry: Record<string, any> | null = null;
    if (body?.entry !== null && body?.entry !== undefined) {
        if (typeof body.entry !== "object") throw new InvalidDay("entry is not an object");
        entry = { completed: body.entry.completed === true, createdAt: parseTime(body.entry.createdAt, "createdAt") };
        for (const column of TEXT_COLUMNS) {
            const value = body.entry[column] ?? null;
            if (value !== null && typeof value !== "string") throw new InvalidDay(`${column} is not text`);
            entry[column] = value ? encryptText(value) : value;
        }
    }
    if (!Array.isArray(body?.recordings)) throw new InvalidDay("recordings is not a list");
    const seen = new Set<string>();
    const recordings = body.recordings.map((r: any) => {
        if (!SECTIONS.includes(r?.section) || seen.has(r.section)) throw new InvalidDay("unknown or repeated recording section");
        seen.add(r.section);
        if (typeof r.mimeType !== "string" || Buffer.byteLength(r.mimeType) > 255) throw new InvalidDay("mimeType is not valid");
        if (typeof r.data !== "string") throw new InvalidDay("recording has no data");
        const bytes = Buffer.from(r.data, "base64");
        if (bytes.toString("base64") !== r.data) throw new InvalidDay("recording is not base64");
        if (bytes.length > MAX_RECORDING_BYTES) throw new InvalidDay("recording is too large");
        return { section: AUDIO_OF_SECTION[r.section as SectionName], data: encryptAudio(packAudio(r.mimeType, bytes)) };
    });
    if (!entry && recordings.length === 0) throw new InvalidDay("the day is empty");
    return { entry, recordings };
}

// Adds one day, in one transaction. A day that already holds anything is left untouched.
router.put("/days/:date", json({ limit: MAX_DAY_BYTES }), async (req, res) => {
    const date = req.params.date;
    try {
        if (!isDate(date)) throw new InvalidDay("not a calendar date");
        const { entry, recordings } = parseDay(req.body);
        const userId = userIdOf(req);
        // Now, not the original date: devices only fetch what changed since their last sync.
        const now = new Date();
        const added = await withRLS(userId, async (tx) => {
            const taken = await tx.select({ id: entryAudio.id }).from(entryAudio)
                .where(and(eq(entryAudio.userId, userId), eq(entryAudio.entryDate, date))).limit(1);
            if (taken.length > 0) return false;
            if (entry) {
                const inserted = await tx.insert(entries).values({ ...entry, userId, entryDate: date, updatedAt: now })
                    .onConflictDoNothing({ target: [entries.userId, entries.entryDate] }).returning({ id: entries.id });
                if (inserted.length === 0) return false;
            } else {
                const existing = await tx.select({ id: entries.id }).from(entries)
                    .where(and(eq(entries.userId, userId), eq(entries.entryDate, date)));
                if (existing.length > 0) return false;
            }
            for (const { section, data } of recordings) {
                await tx.insert(entryAudio).values({ userId, entryDate: date, section, data, updatedAt: now });
            }
            return true;
        });
        res.json({ status: added ? "added" : "skipped" });
    } catch (error) {
        fail(error, req, res, "Failed to import the day");
    }
});

// Adds the milestones the account does not have yet.
router.post("/milestones", json({ limit: "1mb" }), async (req, res) => {
    try {
        if (!Array.isArray(req.body)) throw new InvalidDay("not a list");
        const wanted = req.body.map((m: any) => {
            if (typeof m?.type !== "string" || !m.type || m.type.length > 200) throw new InvalidDay("milestone type is not valid");
            return { milestoneType: m.type as string, achievedAt: parseTime(m.achievedAt, "achievedAt") };
        });
        const userId = userIdOf(req);
        const keyOf = (m: { milestoneType: string; achievedAt: Date | null }) => `${m.achievedAt?.getTime() ?? ""}|${m.milestoneType}`;
        const added = await withRLS(userId, async (tx) => {
            const have = new Set((await tx.select().from(milestones).where(eq(milestones.userId, userId))).map(keyOf));
            let count = 0;
            for (const m of wanted) {
                if (have.has(keyOf(m))) continue;
                have.add(keyOf(m));
                await tx.insert(milestones).values({ ...m, userId });
                count += 1;
            }
            return count;
        });
        res.json({ added });
    } catch (error) {
        fail(error, req, res, "Failed to import the milestones");
    }
});

function fail(error: unknown, req: Request, res: Response, message: string) {
    if (error instanceof InvalidDay) return res.status(400).json({ error: `Invalid archive: ${error.message}` });
    // Not the error itself: a failed query carries its values.
    console.error(`[archive] ${message}:`, (error as any)?.cause?.message ?? (error as Error).name);
    lensCapture(new Error(message), req);
    res.status(500).json({ error: message });
}

// Body refused by the parser (too large, not JSON).
router.use((error: any, _req: Request, res: Response, next: NextFunction) => {
    if (error?.type === "entity.too.large") return res.status(413).json({ error: "This day is too large to import" });
    if (error?.status === 400) return res.status(400).json({ error: "Invalid archive: not JSON" });
    next(error);
});

export default router;
