// Everything that reads or writes a day's entry goes through here: the v1 API, the MCP server and
// the older routes. Each function runs inside withRLS and takes ctx = { userId, actor }.
//
// A write by a token or an agent keeps the text it replaces (entry_versions) and is listed in
// `activity`, so the person can see it and undo it. Deleting moves the day to the trash.
import { and, asc, desc, eq, getTableColumns, gt, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { activity, deletedAudio, deletedEntries, entries, entryAudio, entryVersions, milestones } from "../db/schema";
import { AUDIO_SECTION_NAMES, AUDIO_SECTIONS, TEXT_COLUMNS, type AudioSection, type TextColumn } from "../db/entryFields";
import { encryptText, isCurrentText, toPlaintext } from "../crypto/entryCrypto";
import { ARCHIVE_FORMAT, ARCHIVE_VERSION, SECTION_OF_AUDIO, toArchiveEntry, type Unreadable } from "../archive/format";
import { htmlToMarkdown } from "../archive/markdown";
import { ApiError } from "../v1/errors";
import { lensUsage } from "../openlens";
import { appendText, endsWithText, hasText } from "./html";
import { streakOf } from "./dates";
import { LEGACY_PRESENCE, LIST_COLUMNS, splitRow } from "./rows";

export type Actor = { channel: "web" | "token" | "mcp"; tokenId?: string; tokenName?: string | null; client?: string | null };
export type Ctx = { userId: string; actor: Actor };
export type Format = "html" | "markdown";

/** Section names of the API -> columns. */
export const SECTION_COLUMNS = {
    professional: "professionalRecap",
    personal: "personalRecap",
    learning: "learningReflections",
    gratitude: "gratitude",
} as const;
export type Section = keyof typeof SECTION_COLUMNS;
export const SECTION_NAMES = Object.keys(SECTION_COLUMNS) as [Section, ...Section[]];
const SECTION_OF_COLUMN = Object.fromEntries(SECTION_NAMES.map((name) => [SECTION_COLUMNS[name], name])) as Record<string, Section>;
const sectionOfAudio = (name: AudioSection): Section => SECTION_OF_COLUMN[SECTION_OF_AUDIO[name]];

export type Entry = {
    date: string;
    completed: boolean;
    sections: Record<Section, string | null>;
    recordings: Section[];
    unreadable: Section[];
    createdAt: string | null;
    updatedAt: string;
};

const EPOCH = new Date(0);
const stampOf = (row: Record<string, any>): Date => row.updatedAt ?? EPOCH;
/** Strictly after the previous one: `ifUpdatedAt` and the sync rely on it. */
const nextStamp = (row?: Record<string, any>) =>
    new Date(Math.max(Date.now(), row ? stampOf(row).getTime() + 1 : 0));

function read(value: string | null | undefined, userId: string): { text: string | null; unreadable: boolean } {
    if (!value) return { text: null, unreadable: false };
    try {
        return { text: toPlaintext(value, userId) || null, unreadable: false };
    } catch (error) {
        console.error("[crypto] cannot decrypt a stored value:", (error as Error).message);
        return { text: null, unreadable: true };
    }
}

/** Complete: every section holds visible text (or text that can no longer be read). */
const isComplete = (row: Record<string, any>, userId: string) =>
    SECTION_NAMES.every((name) => {
        const { text, unreadable } = read(row[SECTION_COLUMNS[name]], userId);
        return unreadable || hasText(text);
    });

function toEntry(row: Record<string, any>, userId: string, stored: Iterable<string> = [], format: Format = "html"): Entry {
    const { entry, audioSections } = splitRow(row, stored);
    const sections = {} as Entry["sections"];
    const unreadable: Section[] = [];
    let completed = true;
    for (const name of SECTION_NAMES) {
        const value = read(entry[SECTION_COLUMNS[name]], userId);
        if (value.unreadable) unreadable.push(name);
        else if (!hasText(value.text)) completed = false;
        sections[name] = value.text !== null && format === "markdown" ? htmlToMarkdown(value.text) || null : value.text;
    }
    const recorded = new Set(audioSections.map(sectionOfAudio));
    return {
        date: entry.entryDate,
        completed,
        sections,
        recordings: SECTION_NAMES.filter((name) => recorded.has(name)),
        unreadable,
        createdAt: entry.createdAt?.toISOString() ?? null,
        updatedAt: stampOf(entry).toISOString(),
    };
}

/** One writer at a time on a day, whether its row exists or not. Until the transaction ends. */
export const lockDay = (tx: any, userId: string, date: string) =>
    tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${userId}|${date}`}, 0))`);

async function readRow(tx: any, userId: string, date: string) {
    const [row] = await tx.select({ ...LIST_COLUMNS, ...LEGACY_PRESENCE }).from(entries)
        .where(and(eq(entries.userId, userId), eq(entries.entryDate, date)));
    return row as Record<string, any> | undefined;
}

/** Sections with a recording in entry_audio, per day. */
async function recordingsOf(tx: any, userId: string, dates?: string[]) {
    const byDate = new Map<string, string[]>();
    if (dates?.length === 0) return byDate;
    const rows = await tx.select({ date: entryAudio.entryDate, section: entryAudio.section }).from(entryAudio)
        .where(and(eq(entryAudio.userId, userId), dates && inArray(entryAudio.entryDate, dates)));
    for (const { date, section } of rows) byDate.set(date, [...(byDate.get(date) ?? []), section]);
    return byDate;
}

async function entryOf(tx: any, userId: string, row: Record<string, any> | undefined, format?: Format): Promise<Entry | null> {
    if (!row) return null;
    return toEntry(row, userId, (await recordingsOf(tx, userId, [row.entryDate])).get(row.entryDate), format);
}

async function entriesOf(tx: any, userId: string, rows: Record<string, any>[], format?: Format) {
    const recordings = await recordingsOf(tx, userId, rows.map((row) => row.entryDate));
    return rows.map((row) => toEntry(row, userId, recordings.get(row.entryDate), format));
}

// --- Activity ---------------------------------------------------------------

const HOUR_MS = 60 * 60 * 1000;
type Action = "read" | "create" | "append" | "update" | "delete" | "undo";

async function log(tx: any, ctx: Ctx, action: Action, dates: string[], more: { resultAt?: Date; requestKey?: string } = {}): Promise<number> {
    const sorted = [...dates].sort();
    const { channel, tokenId = null, tokenName = null, client = null } = ctx.actor;
    const [{ id }] = await tx.insert(activity).values({
        userId: ctx.userId, channel, tokenId, tokenName, client, action,
        dateFrom: sorted[0], dateTo: sorted.at(-1), count: dates.length, ...more,
    }).returning({ id: activity.id });
    if (channel !== "web") lensUsage(channel, action);
    return id;
}

/** Reads by a token. Those of the same hour make one line: a mirror or a dashboard polls. */
async function logRead(tx: any, ctx: Ctx, dates: string[]) {
    if (ctx.actor.channel === "web" || dates.length === 0) return;
    const { channel, tokenId } = ctx.actor;
    const sorted = [...dates].sort();
    const [recent] = await tx.select({ id: activity.id }).from(activity).where(and(
        eq(activity.userId, ctx.userId), eq(activity.tokenId, tokenId!), eq(activity.channel, channel),
        eq(activity.action, "read"), gt(activity.at, new Date(Date.now() - HOUR_MS)),
    )).orderBy(desc(activity.id)).limit(1);
    if (!recent) {
        await log(tx, ctx, "read", dates);
        return;
    }
    await tx.update(activity).set({
        dateFrom: sql`least(${activity.dateFrom}, ${sorted[0]}::date)`,
        dateTo: sql`greatest(${activity.dateTo}, ${sorted.at(-1)}::date)`,
        count: sql`${activity.count} + ${dates.length}`,
    }).where(and(eq(activity.userId, ctx.userId), eq(activity.id, recent.id)));
}

const keepVersion = (tx: any, ctx: Ctx, activityId: number, date: string, section: string, value: string | null) =>
    tx.insert(entryVersions).values({
        userId: ctx.userId, activityId, entryDate: date, section,
        // Never a copy in clear of a text stored before encryption.
        content: value && !isCurrentText(value) && !read(value, ctx.userId).unreadable ? encryptText(read(value, ctx.userId).text ?? "", ctx.userId) : value,
    });

// --- Reads ------------------------------------------------------------------

export async function getEntry(tx: any, ctx: Ctx, date: string, format?: Format): Promise<Entry> {
    const entry = await entryOf(tx, ctx.userId, await readRow(tx, ctx.userId, date), format);
    if (!entry) throw new ApiError(404, "not_found", `Nothing is written on ${date}.`);
    await logRead(tx, ctx, [date]);
    return entry;
}

/** For searching: no accents, case, bold or italic marks, nor line breaks. */
const fold = (text: string) => text.normalize("NFD").replace(/[\p{M}*]/gu, "").replace(/\s+/g, " ").toLowerCase();

export type ListQuery = { from?: string; to?: string; q?: string; limit?: number; cursor?: string; format?: Format };

/** Last day first. `q` is looked for after decryption, whatever the case and accents. */
export async function listEntries(tx: any, ctx: Ctx, { from, to, q, limit = 50, cursor, format }: ListQuery) {
    const wanted = q === undefined ? null : fold(q);
    const batch = wanted === null ? limit + 1 : 200;
    const found: Record<string, any>[] = [];
    let before = cursor;
    while (found.length <= limit) {
        const rows: Record<string, any>[] = await tx.select({ ...LIST_COLUMNS, ...LEGACY_PRESENCE }).from(entries).where(and(
            eq(entries.userId, ctx.userId),
            from ? gte(entries.entryDate, from) : undefined,
            to ? lte(entries.entryDate, to) : undefined,
            before ? lt(entries.entryDate, before) : undefined,
        )).orderBy(desc(entries.entryDate)).limit(batch);
        for (const row of rows) {
            if (wanted === null || SECTION_NAMES.some((name) =>
                fold(htmlToMarkdown(read(row[SECTION_COLUMNS[name]], ctx.userId).text ?? "")).includes(wanted))) found.push(row);
        }
        if (rows.length < batch) break;
        before = rows.at(-1)!.entryDate;
    }
    const page = found.slice(0, limit);
    await logRead(tx, ctx, page.map((row) => row.entryDate));
    return {
        items: await entriesOf(tx, ctx.userId, page, format),
        nextCursor: found.length > limit ? (page.at(-1)!.entryDate as string) : null,
    };
}

const SYNC_PAGE = 200;
/** Covers writes committed while a sync was running: they come again next time. */
const SYNC_MARGIN_MS = 5 * 60 * 1000;
const STAMP = sql`date_trunc('milliseconds', coalesce(${entries.updatedAt}, 'epoch'::timestamp))`;

export async function syncEntries(tx: any, ctx: Ctx, { cursor, format }: { cursor?: string; format?: Format }) {
    let after;
    if (cursor !== undefined) {
        const [iso, date] = cursor.split("|");
        const time = new Date(iso);
        if (Number.isNaN(time.getTime()) || !/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) {
            throw new ApiError(400, "invalid_request", "cursor: not one of ours. Send it exactly as received, or leave it out to start again.");
        }
        after = sql`(${STAMP}, ${entries.entryDate}) > (${time.toISOString()}::timestamp, ${date}::date)`;
    }
    const now = Date.now();
    const rows: Record<string, any>[] = await tx.select({ ...LIST_COLUMNS, ...LEGACY_PRESENCE }).from(entries)
        .where(and(eq(entries.userId, ctx.userId), after))
        .orderBy(STAMP, asc(entries.entryDate)).limit(SYNC_PAGE + 1);
    const hasMore = rows.length > SYNC_PAGE;
    const page = rows.slice(0, SYNC_PAGE);
    const last = page.at(-1)!;
    const dates = hasMore ? null
        : (await tx.select({ date: entries.entryDate }).from(entries).where(eq(entries.userId, ctx.userId)).orderBy(asc(entries.entryDate)))
            .map((row: any) => row.date as string);
    await logRead(tx, ctx, page.map((row) => row.entryDate));
    return {
        changed: await entriesOf(tx, ctx.userId, page, format),
        dates,
        hasMore,
        cursor: hasMore ? `${stampOf(last).toISOString()}|${last.entryDate}` : `${new Date(now - SYNC_MARGIN_MS).toISOString()}|0001-01-01`,
    };
}

export async function getStreak(tx: any, ctx: Ctx, today: string) {
    const rows = await tx.select({ date: entries.entryDate }).from(entries).where(and(eq(entries.userId, ctx.userId), lte(entries.entryDate, today)));
    return streakOf(new Set(rows.map((row: any) => row.date)), today);
}

/** The text of the whole journal, as in journal.json (docs/journal-archive.md). */
export async function exportText(tx: any, ctx: Ctx) {
    const { userId } = ctx;
    const rows: Record<string, any>[] = await tx.select({ ...LIST_COLUMNS, ...LEGACY_PRESENCE }).from(entries)
        .where(eq(entries.userId, userId)).orderBy(asc(entries.entryDate));
    const recordings = await recordingsOf(tx, userId);
    const marks = await tx.select().from(milestones).where(eq(milestones.userId, userId)).orderBy(asc(milestones.achievedAt));
    const unreadable: Unreadable[] = [];
    const days = rows.map((row) => ({ date: row.entryDate, entry: toArchiveEntry(row, (value) => toPlaintext(value, ctx.userId), unreadable), recordings: [] }));
    for (const row of rows) recordings.set(row.entryDate, splitRow(row, recordings.get(row.entryDate)).audioSections);
    await logRead(tx, ctx, rows.map((row) => row.entryDate));
    return {
        format: ARCHIVE_FORMAT,
        version: ARCHIVE_VERSION,
        exportedAt: new Date().toISOString(),
        appVersion: (process.env.SOURCE_COMMIT || "").slice(0, 7) || "dev",
        days,
        milestones: marks.map((m: any) => ({ type: m.milestoneType, achievedAt: m.achievedAt?.toISOString() ?? null })),
        unreadable,
        recordingsNotIncluded: [...recordings].sort(([a], [b]) => a.localeCompare(b)).flatMap(([date, sections]) =>
            AUDIO_SECTION_NAMES.filter((name) => sections.includes(name)).map((name) => ({ date, section: SECTION_OF_AUDIO[name] }))),
    };
}

// --- Writes -----------------------------------------------------------------

type WriteOptions = {
    /** The updatedAt last read; null: the day must hold nothing yet. */
    ifUpdatedAt?: string | null;
    action?: "append" | "update";
    requestKey?: string;
};

/**
 * Writes the given columns of one day, in clear; the others are left as they are. Creates the day
 * if needed. A value identical to the stored one writes nothing. The caller holds lockDay.
 */
async function writeRow(
    tx: any, ctx: Ctx, date: string, row: Record<string, any> | undefined,
    changes: Partial<Record<TextColumn, string | null>>, { action = "update", requestKey }: WriteOptions = {},
) {
    const { userId, actor } = ctx;
    const changed = (Object.entries(changes) as [TextColumn, string | null][]).filter(([column, value]) => {
        const now = read(row?.[column], userId);
        return now.unreadable || now.text !== (value || null);
    });
    if (row && changed.length === 0 && !requestKey) return;

    const updatedAt = nextStamp(row);
    const values: Record<string, any> = Object.fromEntries(changed.map(([column, value]) => [column, value ? encryptText(value, userId) : null]));
    values.updatedAt = updatedAt;
    values.completed = isComplete({ ...row, ...values }, userId);

    // Which replaced texts to keep: all of them when a token writes. The web's own edits are not
    // kept, except over what a token wrote last (an editor open since before would erase it
    // unseen) and over a text that cannot be read.
    const external = actor.channel !== "web";
    const keep: TextColumn[] = [];
    for (const [column] of changed) {
        if (external || read(row?.[column], userId).unreadable) {
            keep.push(column);
            continue;
        }
        const [latest] = await tx.select({ channel: activity.channel }).from(entryVersions)
            .innerJoin(activity, eq(activity.id, entryVersions.activityId))
            .where(and(eq(entryVersions.userId, userId), eq(entryVersions.entryDate, date), eq(entryVersions.section, column)))
            .orderBy(desc(entryVersions.id)).limit(1);
        if (latest && latest.channel !== "web") keep.push(column);
    }

    if (row) {
        await tx.update(entries).set(values).where(and(eq(entries.userId, userId), eq(entries.entryDate, date)));
    } else {
        await tx.insert(entries).values({ ...values, userId, entryDate: date });
    }
    if (external || requestKey || keep.length > 0) {
        const id = await log(tx, ctx, row ? action : "create", [date], { resultAt: updatedAt, requestKey });
        for (const column of keep) await keepVersion(tx, ctx, id, date, column, row?.[column] ?? null);
    }
}

const conflict = (message: string, current: Entry | null) => new ApiError(409, "conflict", message, { current });

/** Saves sections of a day, as the editor's HTML. Sections left out keep their text. */
export async function saveEntry(
    tx: any, ctx: Ctx, date: string, sections: Partial<Record<Section, string | null>>, { ifUpdatedAt }: { ifUpdatedAt?: string | null } = {},
): Promise<Entry> {
    await lockDay(tx, ctx.userId, date);
    const row = await readRow(tx, ctx.userId, date);
    if (ifUpdatedAt !== undefined) {
        const expected = ifUpdatedAt === null ? null : new Date(ifUpdatedAt).getTime();
        if (expected !== (row ? stampOf(row).getTime() : null)) {
            throw conflict("The day changed since you read it. Nothing was written: `current` is what it holds now.", await entryOf(tx, ctx.userId, row));
        }
    }
    const changes = Object.fromEntries(Object.entries(sections).filter(([, value]) => value !== undefined)
        .map(([name, value]) => [SECTION_COLUMNS[name as Section], value]));
    await writeRow(tx, ctx, date, row, changes);
    return (await entryOf(tx, ctx.userId, await readRow(tx, ctx.userId, date)))!;
}

/** What the older `POST /api/entries` does: any text column, no answer. */
export async function saveColumns(tx: any, ctx: Ctx, date: string, changes: Partial<Record<TextColumn, string | null>>) {
    await lockDay(tx, ctx.userId, date);
    await writeRow(tx, ctx, date, await readRow(tx, ctx.userId, date), changes);
}

export type Append = { section: Section; text: string; idempotencyKey?: string; skipIfLast?: boolean };

/** Adds plain text at the end of a section. The same idempotencyKey never writes twice. */
export async function appendToEntry(tx: any, ctx: Ctx, date: string, { section, text, idempotencyKey, skipIfLast }: Append) {
    const { userId } = ctx;
    const column = SECTION_COLUMNS[section];
    await lockDay(tx, userId, date);
    const row = await readRow(tx, userId, date);
    if (idempotencyKey !== undefined) {
        const [done] = await tx.select({ id: activity.id, date: activity.dateFrom, section: entryVersions.section }).from(activity)
            .leftJoin(entryVersions, eq(entryVersions.activityId, activity.id))
            .where(and(eq(activity.userId, userId), eq(activity.requestKey, idempotencyKey)));
        if (done) {
            if (done.date !== date || (done.section && done.section !== column)) {
                throw new ApiError(409, "idempotency_key_reused", "This idempotencyKey was already used for another day or section. Make a new one for each new line.");
            }
            return { appended: false, entry: await entryOf(tx, userId, row) };
        }
    }
    const current = read(row?.[column], userId);
    if (current.unreadable) {
        throw new ApiError(409, "unreadable_section", `The server cannot decrypt the ${section} section of ${date}: nothing can be added to it.`);
    }
    if (skipIfLast && endsWithText(current.text, text)) return { appended: false, entry: await entryOf(tx, userId, row) };
    await writeRow(tx, ctx, date, row, { [column]: appendText(current.text, text) }, { action: "append", requestKey: idempotencyKey });
    return { appended: true, entry: await entryOf(tx, userId, await readRow(tx, userId, date)) };
}

// --- Trash ------------------------------------------------------------------

/** Moves a day, recordings included, to the trash. False when it holds nothing. */
export async function deleteDay(tx: any, ctx: Ctx, date: string): Promise<boolean> {
    const { userId } = ctx;
    await lockDay(tx, userId, date);
    const ofDay = and(eq(entries.userId, userId), eq(entries.entryDate, date));
    const audioOfDay = and(eq(entryAudio.userId, userId), eq(entryAudio.entryDate, date));
    const [row] = await tx.select().from(entries).where(ofDay);
    const audio = await tx.select({ id: entryAudio.id }).from(entryAudio).where(audioOfDay);
    if (!row && audio.length === 0) return false;

    const activityId = await log(tx, ctx, "delete", [date]);
    const [{ id }] = await tx.insert(deletedEntries).values({ userId, entryDate: date, activityId, entry: row ?? null })
        .returning({ id: deletedEntries.id });
    // Copied inside the database: recordings can be large.
    await tx.execute(sql`
        INSERT INTO ${deletedAudio} (user_id, deleted_entry_id, section, data)
        SELECT user_id, ${id}::uuid, section, data FROM ${entryAudio} WHERE user_id = ${userId} AND entry_date = ${date}`);
    await tx.delete(entryAudio).where(audioOfDay);
    await tx.delete(entries).where(ofDay);
    return true;
}

export async function listTrash(tx: any, ctx: Ctx) {
    const rows = await tx.select().from(deletedEntries).where(eq(deletedEntries.userId, ctx.userId)).orderBy(desc(deletedEntries.deletedAt));
    const audio = await tx.select({ of: deletedAudio.deletedEntryId, section: deletedAudio.section }).from(deletedAudio)
        .where(eq(deletedAudio.userId, ctx.userId));
    return {
        items: rows.map((row: any) => {
            const legacy = AUDIO_SECTION_NAMES.filter((name) => row.entry?.[AUDIO_SECTIONS[name]]);
            const stored = audio.filter((a: any) => a.of === row.id).map((a: any) => a.section);
            const { sections, recordings, unreadable } = toEntry({ entryDate: row.entryDate, ...reviveRow(row.entry) }, ctx.userId, [...stored, ...legacy]);
            return { id: row.id, date: row.entryDate, deletedAt: row.deletedAt.toISOString(), sections, recordings, unreadable };
        }),
    };
}

/** A row of `entries` back from JSON: only its columns, dates as Dates. */
function reviveRow(json: Record<string, any> | null): Record<string, any> {
    const row: Record<string, any> = {};
    for (const key of Object.keys(getTableColumns(entries))) {
        if (json?.[key] !== undefined) row[key] = json[key];
    }
    for (const key of ["createdAt", "updatedAt"]) if (row[key]) row[key] = new Date(row[key]);
    return row;
}

/** Puts a deleted day back. Never over something else. */
export async function restoreDay(tx: any, ctx: Ctx, id: string): Promise<{ date: string; entry: Entry | null }> {
    const { userId } = ctx;
    const ofTrash = and(eq(deletedEntries.userId, userId), eq(deletedEntries.id, id));
    const [found] = await tx.select({ date: deletedEntries.entryDate }).from(deletedEntries).where(ofTrash);
    const date = found?.date;
    if (date) await lockDay(tx, userId, date);
    // Read again under the lock: a double click restores once.
    const [trashed] = date ? await tx.select().from(deletedEntries).where(ofTrash) : [];
    if (!trashed) throw new ApiError(404, "not_found", "This day is no longer in the trash.");

    const row = await readRow(tx, userId, date);
    const holdsText = row && TEXT_COLUMNS.some((column) => { const { text, unreadable } = read(row[column], userId); return unreadable || hasText(text); });
    const recordings = row ? splitRow(row, (await recordingsOf(tx, userId, [date])).get(date)).audioSections : (await recordingsOf(tx, userId, [date])).get(date) ?? [];
    if (holdsText || recordings.length > 0) {
        throw new ApiError(409, "day_taken", `Something else is written or recorded on ${date}. Delete it first to bring the old day back.`);
    }
    if (row) await tx.delete(entries).where(and(eq(entries.userId, userId), eq(entries.entryDate, date)));

    const updatedAt = nextStamp(row);
    if (trashed.entry) await tx.insert(entries).values({ ...reviveRow(trashed.entry), userId, entryDate: date, updatedAt });
    await tx.execute(sql`
        INSERT INTO ${entryAudio} (user_id, entry_date, section, data, updated_at)
        SELECT user_id, ${date}::date, section, data, ${updatedAt.toISOString()}::timestamp FROM ${deletedAudio}
        WHERE user_id = ${userId} AND deleted_entry_id = ${id}::uuid`);
    await tx.delete(deletedEntries).where(ofTrash);
    if (trashed.activityId) {
        await tx.update(activity).set({ undoneAt: new Date() }).where(and(eq(activity.userId, userId), eq(activity.id, trashed.activityId)));
    }
    return { date, entry: await entryOf(tx, userId, await readRow(tx, userId, date)) };
}

// --- Activity log and undo --------------------------------------------------

const toActivity = (row: any, undoable: boolean) => ({
    id: row.id,
    at: row.at.toISOString(),
    channel: row.channel,
    tokenId: row.tokenId,
    tokenName: row.tokenName,
    client: row.client,
    action: row.action,
    dateFrom: row.dateFrom,
    dateTo: row.dateTo,
    count: row.count,
    undoneAt: row.undoneAt?.toISOString() ?? null,
    canUndo: undoable && !row.undoneAt,
});

export async function listActivity(tx: any, ctx: Ctx, { limit = 50, cursor }: { limit?: number; cursor?: string }) {
    const before = cursor === undefined ? undefined : Number(cursor);
    if (before !== undefined && !Number.isSafeInteger(before)) throw new ApiError(400, "invalid_request", "cursor: not one of ours.");
    const rows = await tx.select().from(activity)
        .where(and(eq(activity.userId, ctx.userId), before === undefined ? undefined : lt(activity.id, before)))
        .orderBy(desc(activity.id)).limit(limit + 1);
    const page = rows.slice(0, limit);
    const undoable = await undoableOf(tx, ctx, page.map((row: any) => row.id));
    return {
        items: page.map((row: any) => toActivity(row, undoable.has(row.id))),
        nextCursor: rows.length > limit ? String(page.at(-1).id) : null,
    };
}

async function undoableOf(tx: any, ctx: Ctx, ids: number[]): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const versions = await tx.selectDistinct({ id: entryVersions.activityId }).from(entryVersions)
        .where(and(eq(entryVersions.userId, ctx.userId), inArray(entryVersions.activityId, ids)));
    const trashed = await tx.select({ id: deletedEntries.activityId }).from(deletedEntries)
        .where(and(eq(deletedEntries.userId, ctx.userId), inArray(deletedEntries.activityId, ids)));
    return new Set([...versions, ...trashed].map((row: any) => row.id));
}

async function findActivity(tx: any, ctx: Ctx, id: number) {
    const [found] = await tx.select().from(activity).where(and(eq(activity.userId, ctx.userId), eq(activity.id, id)));
    if (!found) throw new ApiError(404, "not_found", "This is no longer in the activity log.");
    return found;
}
const versionsOf = (tx: any, ctx: Ctx, id: number) => tx.select().from(entryVersions)
    .where(and(eq(entryVersions.userId, ctx.userId), eq(entryVersions.activityId, id))).orderBy(asc(entryVersions.id));

/** One line of the log with the texts before it and the texts now, for the person to compare. */
export async function getActivity(tx: any, ctx: Ctx, id: number) {
    const found = await findActivity(tx, ctx, id);
    const versions = await versionsOf(tx, ctx, id);
    const row = await readRow(tx, ctx.userId, found.dateFrom);
    return {
        activity: toActivity(found, (await undoableOf(tx, ctx, [id])).has(id)),
        changedSince: !!(row && found.resultAt && stampOf(row) > found.resultAt),
        changes: versions.filter((v: any) => SECTION_OF_COLUMN[v.section]).map((v: any) => ({
            section: SECTION_OF_COLUMN[v.section], before: read(v.content, ctx.userId).text, now: read(row?.[v.section], ctx.userId).text,
        })),
    };
}

/**
 * Puts back the texts a write replaced, or the day a delete removed. What is there now is kept in
 * turn, so undoing can be undone.
 */
export async function undoActivity(tx: any, ctx: Ctx, id: number): Promise<{ date: string; entry: Entry | null }> {
    const { userId } = ctx;
    const found = await findActivity(tx, ctx, id);
    const date: string = found.dateFrom;
    if (found.undoneAt) throw new ApiError(409, "already_undone", "This was already undone.");
    if (found.action === "delete") {
        const [trashed] = await tx.select({ id: deletedEntries.id }).from(deletedEntries)
            .where(and(eq(deletedEntries.userId, userId), eq(deletedEntries.activityId, id)));
        if (!trashed) throw new ApiError(409, "cannot_undo", "This day is no longer in the trash.");
        return restoreDay(tx, ctx, trashed.id);
    }
    const versions = await versionsOf(tx, ctx, id);
    if (versions.length === 0) throw new ApiError(409, "cannot_undo", "There is no earlier text to put back.");

    await lockDay(tx, userId, date);
    const claimed = await tx.update(activity).set({ undoneAt: new Date() })
        .where(and(eq(activity.userId, userId), eq(activity.id, id), isNull(activity.undoneAt))).returning({ id: activity.id });
    if (claimed.length === 0) throw new ApiError(409, "already_undone", "This was already undone.");
    const row = await readRow(tx, userId, date);
    if (!row && found.action !== "undo") {
        throw new ApiError(409, "day_deleted", `${date} was deleted since. Bring it back from the trash first.`);
    }

    const updatedAt = nextStamp(row);
    const values: Record<string, any> = Object.fromEntries(versions.map((v: any) => [v.section, v.content]));
    const after: Record<string, any> = { ...row, ...values };
    const empty = !TEXT_COLUMNS.some((column) => after[column]) && (!row || (await entryOf(tx, userId, row))!.recordings.length === 0);
    const ofDay = and(eq(entries.userId, userId), eq(entries.entryDate, date));
    // The write had created the day: undoing it leaves no empty one behind.
    const removes = empty && (found.action === "create" || found.action === "undo");
    values.completed = isComplete(after, userId);
    values.updatedAt = updatedAt;
    if (removes) await tx.delete(entries).where(ofDay);
    else if (row) await tx.update(entries).set(values).where(ofDay);
    else await tx.insert(entries).values({ ...values, userId, entryDate: date });

    const undoId = await log(tx, ctx, "undo", [date], { resultAt: updatedAt });
    for (const v of versions) await keepVersion(tx, ctx, undoId, date, v.section, row?.[v.section] ?? null);
    return { date, entry: await entryOf(tx, userId, await readRow(tx, userId, date)) };
}
