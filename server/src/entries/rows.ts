// Reading `entries` without ever pulling a recording out of the database.
import { getTableColumns, sql } from "drizzle-orm";
import { entries } from "../db/schema";
import { AUDIO_SECTIONS, AUDIO_SECTION_NAMES, type AudioSection } from "../db/entryFields";

const ALL_COLUMNS = getTableColumns(entries);
/** Every column but the legacy audio ones: they made the list several MB. */
export const LIST_COLUMNS = Object.fromEntries(
    Object.entries(ALL_COLUMNS).filter(([key]) => !Object.values(AUDIO_SECTIONS).includes(key as any)),
) as Omit<typeof ALL_COLUMNS, (typeof AUDIO_SECTIONS)[AudioSection]>;
/** Presence only, computed in SQL: the legacy values themselves never leave the database here. */
export const LEGACY_PRESENCE = Object.fromEntries(
    AUDIO_SECTION_NAMES.map((section) => [`legacy:${section}`, sql<boolean>`${ALL_COLUMNS[AUDIO_SECTIONS[section]]} IS NOT NULL`]),
);

/** Splits a row read with both of the above into the entry and the sections with a recording. */
export function splitRow(row: Record<string, any>, stored: Iterable<string> = []) {
    const sections = new Set(stored);
    const entry: Record<string, any> = {};
    for (const [key, value] of Object.entries(row)) {
        if (!key.startsWith("legacy:")) entry[key] = value;
        else if (value) sections.add(key.slice("legacy:".length));
    }
    return { entry, audioSections: [...sections] as AudioSection[] };
}
