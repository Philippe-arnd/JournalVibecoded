// What a journal archive holds. Documented for users in docs/journal-archive.md and
// docs/journal-archive.schema.json; the client reads it in client/src/services/archiveService.js.
//
// Compatibility rule: a newer app always reads older archives. A change an older app would
// misread gets a new ARCHIVE_VERSION; optional additions keep it.
import { TEXT_COLUMNS, AUDIO_SECTION_NAMES, AUDIO_SECTIONS, type AudioSection, type TextColumn } from "../db/entryFields";
import { htmlToMarkdown } from "./markdown";

export const ARCHIVE_FORMAT = "journal-export";
export const ARCHIVE_VERSION = 1;

export type SectionName = "professionalRecap" | "personalRecap" | "learningReflections" | "gratitude";
// A recording is named after the text of its section.
export const SECTION_OF_AUDIO = Object.fromEntries(
    AUDIO_SECTION_NAMES.map((name) => [name, AUDIO_SECTIONS[name].replace(/Audio$/, "")]),
) as Record<AudioSection, SectionName>;
export const AUDIO_OF_SECTION = Object.fromEntries(
    AUDIO_SECTION_NAMES.map((name) => [SECTION_OF_AUDIO[name], name]),
) as Record<SectionName, AudioSection>;

const TITLES: Record<SectionName, string> = {
    professionalRecap: "Professional",
    personalRecap: "Personal",
    learningReflections: "Learning",
    gratitude: "Gratitude",
};
export const SECTIONS = Object.keys(TITLES) as SectionName[];

export type ArchiveEntry = { completed: boolean; createdAt: string | null; updatedAt: string | null }
    & Record<TextColumn, string | null>;
export type ArchiveRecording = { section: SectionName; file: string; mimeType: string; size: number };
export type ArchiveDay = { date: string; entry: ArchiveEntry | null; recordings: ArchiveRecording[] };
/** `item`: a text field, or "<section> recording". */
export type Unreadable = { date: string; item: string };

/** Limits of what one day may hold on import (JSON body: recordings are base64). */
export const MAX_DAY_BYTES = 32 * 1024 * 1024;

const isoOrNull = (value: Date | null) => value?.toISOString() ?? null;

export function toArchiveEntry(row: any, open: (value: string) => string, unreadable: Unreadable[]): ArchiveEntry {
    const entry: any = { completed: row.completed ?? false, createdAt: isoOrNull(row.createdAt), updatedAt: isoOrNull(row.updatedAt) };
    for (const column of TEXT_COLUMNS) {
        entry[column] = row[column] ?? null;
        if (!row[column]) continue;
        try {
            entry[column] = open(row[column]);
        } catch {
            entry[column] = null;
            unreadable.push({ date: row.entryDate, item: column });
        }
    }
    return entry;
}

const EXTENSIONS: Record<string, string> = {
    "": "webm", "audio/webm": "webm", "video/webm": "webm", "audio/mp4": "m4a", "video/mp4": "m4a", "audio/x-m4a": "m4a",
    "audio/aac": "aac", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav",
};
export function recordingFile(date: string, section: SectionName, mimeType: string): string {
    const extension = EXTENSIONS[mimeType.split(";")[0].trim().toLowerCase()] ?? "bin";
    return `audio/${date}-${TITLES[section].toLowerCase()}.${extension}`;
}

/** One day as a page anyone can read. */
export function dayToMarkdown(day: ArchiveDay, unreadable: Unreadable[]): string {
    const lost = new Set(unreadable.filter((u) => u.date === day.date).map((u) => u.item));
    const parts = [`# ${day.date}`];
    for (const section of SECTIONS) {
        const lines: string[] = [];
        const text = day.entry?.[section];
        if (text) lines.push(htmlToMarkdown(text));
        if (lost.has(section)) lines.push("*(This text could not be decrypted.)*");
        const recording = day.recordings.find((r) => r.section === section);
        if (recording) lines.push(`[Recording](../${recording.file})`);
        if (lost.has(`${section} recording`)) lines.push("*(This recording could not be decrypted.)*");
        const body = lines.filter(Boolean).join("\n\n");
        if (body) parts.push(`## ${TITLES[section]}`, body);
    }
    return parts.join("\n\n") + "\n";
}

export const README = `Your journal
============

entries/       one page per day, readable in any text editor
audio/         your recordings, playable in any media player
journal.json   everything above in one file, for importing into the app

This archive is NOT encrypted: anyone who has it can read your journal.

To put it back: in the app, open Settings, then "Your data", then "Import".
Days that already have an entry are never changed.

The format is described in docs/journal-archive.md, in the source code of the app.
`;
