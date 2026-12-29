// Every shape of the v1 API. They check requests and generate docs/openapi.json.
import { z } from "zod";
import { isDate } from "../entries/dates";
import { SECTION_NAMES } from "../entries/service";
import { TEXT_COLUMNS } from "../db/entryFields";
import { SECTIONS as ARCHIVE_SECTIONS } from "../archive/format";

export const MAX_APPEND = 10_000;

export const day = z.string().refine(isDate, "must be a calendar day, YYYY-MM-DD").meta({ format: "date" })
    .describe("A calendar day, YYYY-MM-DD, in the person's own time zone. The server never guesses it.");
export const section = z.enum(SECTION_NAMES).describe("professional, personal, learning or gratitude.");
const timestamp = z.iso.datetime().describe("UTC, to the millisecond.");
const text = z.string().nullable();
const sectionsOf = <T extends z.ZodType>(value: T) => ({ professional: value, personal: value, learning: value, gratitude: value });
const texts = z.object(sectionsOf(text)).describe("Null when nothing is written. HTML unless format=markdown.");
const recordings = z.array(section).describe("Sections that also have a voice recording. The recording itself is only in the app.");
const unreadable = z.array(section).describe("Sections the server cannot decrypt: their text is null but not empty.");

export const entry = z.object({
    date: day,
    completed: z.boolean().describe("True when the four sections hold text. Decided by the server."),
    sections: texts,
    recordings,
    unreadable,
    createdAt: timestamp.nullable(),
    updatedAt: timestamp,
});

const ifUpdatedAt = timestamp.nullable().optional().describe(
    "The updatedAt you last read, or null if the day had no entry. If the day changed since, nothing is written and the answer is 409 with the current entry.");
export const saveEntry = z.strictObject({
    sections: z.strictObject(sectionsOf(text.optional())).default({}).describe(
        "HTML as the editor makes it (div, br, b, i, ul, li). A section you send replaces the whole text; one you leave out is untouched."),
    ifUpdatedAt,
});
export const appendText = z.string().max(MAX_APPEND).regex(/\S/, "must hold at least one visible character");
export const append = z.strictObject({
    section,
    text: appendText.describe("Plain text. Each line becomes a line of the section, or an item when it ends with a list."),
    idempotencyKey: z.string().min(8).max(100).optional().describe(
        "A new random value (a UUID) for each new text. Send the same one again when you retry: the text is added once."),
});
export const appended = z.object({
    appended: z.boolean().describe("False when this idempotencyKey had already been used: nothing was added this time."),
    entry: entry.nullable().describe("The day as it is now. Null when it was deleted since."),
});

const limit = (max: number, byDefault: number) => z.coerce.number().int().min(1).max(max).optional().describe(`Default ${byDefault}.`);
const cursor = z.string().max(200).optional().describe("From the previous answer, as is.");
const format = z.enum(["html", "markdown"]).optional().describe("Of the texts. Default html, as stored: use it to edit. markdown reads better.");
const nextCursor = z.string().nullable().describe("Null on the last page.");

export const dayParams = z.object({ date: day });
export const readQuery = z.strictObject({ format });
export const listQuery = z.strictObject({
    from: day.optional().describe("First day, included."),
    to: day.optional().describe("Last day, included."),
    q: z.string().min(1).max(200).optional().describe("Only days whose text contains this, whatever the case and accents."),
    limit: limit(100, 50),
    cursor: day.optional().describe("nextCursor of the previous answer."),
    format,
});
export const entryList = z.object({ items: z.array(entry), nextCursor });
export const syncQuery = z.strictObject({ cursor, format });
export const syncAnswer = z.object({
    changed: z.array(entry).describe("Created or changed since the cursor."),
    dates: z.array(day).nullable().describe("Every day with an entry: forget the others. Null until the last page."),
    hasMore: z.boolean().describe("Call again at once with the new cursor."),
    cursor: z.string(),
});
export const streakQuery = z.strictObject({ today: day.describe("Today, where the person is.") });
export const streak = z.object({
    days: z.number().int().describe("Days written in a row, up to today."),
    atRisk: z.boolean().describe("Neither today nor yesterday is written: write today or the streak ends."),
});

const iso = z.string().nullable();
export const exportFile = z.object({
    format: z.literal("journal-export"),
    version: z.literal(1),
    exportedAt: timestamp,
    appVersion: z.string(),
    days: z.array(z.object({
        date: day,
        entry: z.object({
            completed: z.boolean(), createdAt: iso, updatedAt: iso,
            ...(Object.fromEntries(TEXT_COLUMNS.map((column) => [column, text])) as Record<(typeof TEXT_COLUMNS)[number], typeof text>),
        }),
        recordings: z.array(z.never()),
    })),
    milestones: z.array(z.object({ type: z.string(), achievedAt: iso })),
    unreadable: z.array(z.object({ date: day, item: z.string() })).describe("Texts the server could not decrypt."),
    recordingsNotIncluded: z.array(z.object({ date: day, section: z.enum(ARCHIVE_SECTIONS as [string, ...string[]]) }))
        .describe("Recordings of the journal: only the export made in the app has them."),
});

export const deleted = z.object({ deleted: z.literal(true) });
export const trashList = z.object({
    items: z.array(z.object({ id: z.uuid(), date: day, deletedAt: timestamp, sections: texts, recordings, unreadable })),
});
export const trashParams = z.object({ id: z.uuid() });
export const restored = z.object({ date: day, entry: entry.nullable().describe("Null when the day holds only recordings, or nothing any more.") });

const activityItem = z.object({
    id: z.number().int(),
    at: timestamp,
    channel: z.enum(["web", "token", "mcp"]),
    tokenId: z.string().nullable(),
    tokenName: z.string().nullable(),
    client: z.string().nullable().describe("What the client says it is (X-Client header)."),
    action: z.enum(["read", "create", "append", "update", "delete", "undo"]),
    dateFrom: day,
    dateTo: day,
    count: z.number().int().describe("Entries read or written."),
    undoneAt: timestamp.nullable(),
    canUndo: z.boolean(),
});
export const activityQuery = z.strictObject({ limit: limit(200, 50), cursor });
export const activityList = z.object({ items: z.array(activityItem), nextCursor });
export const activityParams = z.object({ id: z.coerce.number().int().min(1) });
export const activityDetail = z.object({
    activity: activityItem,
    changedSince: z.boolean().describe("The day changed after this write: undoing also takes those later changes away from the sections listed."),
    changes: z.array(z.object({ section, before: text, now: text })),
});

export const externalAccess = z.strictObject({ enabled: z.boolean() });
const tokenFields = z.object({
    id: z.string(),
    name: z.string(),
    start: z.string().nullable().describe("First characters, to recognise it."),
    access: z.enum(["read", "write"]),
    createdAt: timestamp,
    expiresAt: timestamp.nullable(),
    lastUsedAt: timestamp.nullable(),
});
export const tokenList = z.object({ items: z.array(tokenFields) });
export const createToken = z.strictObject({
    name: z.string().max(32).regex(/\S/, "must hold at least one visible character"),
    access: z.enum(["read", "write"]),
    expiresInDays: z.number().int().min(1).max(365).nullable().describe("Null: never expires."),
});
export const createdToken = tokenFields.extend({ token: z.string().describe("The token itself. Shown once.") });
export const tokenParams = z.object({ id: z.string().max(64) });
export const connectionList = z.object({
    items: z.array(z.object({
        id: z.string(),
        name: z.string().describe("What the application calls itself."),
        host: z.string().describe("Where it comes from, checked."),
        access: z.enum(["read", "write"]),
        createdAt: timestamp,
    })),
});
export const ok = z.object({ ok: z.literal(true) });
export const meta = z.object({
    sections: z.array(z.object({ id: section, title: z.string() })),
    limits: z.object({ appendLength: z.number().int(), trashDays: z.number().int(), activityDays: z.number().int(), tokens: z.number().int() }),
});
