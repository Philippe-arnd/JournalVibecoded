// Moves every stored value to the format the server writes (crypto/entryCrypto.ts). Runs at each
// boot (Dockerfile CMD), with the admin connection (no RLS): idempotent, and cheap once done since
// it only selects rows still holding something to convert.
//
// - texts of entries, entry_versions and deleted_entries: any older format -> the current one
// - entries legacy audio columns (encrypted data URLs) -> entry_audio rows, column nulled; an
//   existing entry_audio row for that day/section is newer and wins
// - recordings of entry_audio and deleted_audio: any older format -> the current one
// Each value is read back before it replaces the old one. A value that cannot be converted is left
// exactly as it was and logged; the app keeps reading every format, so a partial run is never a
// broken state.
//
// The previous version still serves requests meanwhile: each row is locked, then read, so that
// nothing written in between is lost.
import { adminDb } from "../db/index";
import { deletedAudio, deletedEntries, entries, entryAudio, entryVersions } from "../db/schema";
import { and, eq, isNotNull, or, sql, type SQL } from "drizzle-orm";
import {
    assertEncryptionConfigured, encryptText, toPlaintext, isCurrentText, currentTextPrefixes, currentAudioMarkers,
    encryptAudio, legacyAudioToPacked, audioToPacked,
} from "../crypto/entryCrypto";
import { TEXT_COLUMNS, AUDIO_SECTIONS, AUDIO_SECTION_NAMES } from "../db/entryFields";

const oldText = (text: SQL) => and(sql`${text} <> ''`, ...currentTextPrefixes().map((prefix) => sql`${text} NOT LIKE ${prefix + "%"}`));
// First byte only: substring lets Postgres read one slice of an uncompressed (TOAST external)
// value, where get_byte would fetch every whole recording on every boot.
const oldAudio = (data: SQL) => and(...currentAudioMarkers().map((marker) => sql`substring(${data} from 1 for 1) <> ${Buffer.from([marker])}`));

function convertText(value: string, userId: string): string {
    const plain = toPlaintext(value, userId);
    const sealed = encryptText(plain, userId);
    if (toPlaintext(sealed, userId) !== plain) throw new Error("round-trip mismatch");
    return sealed;
}
function sealPacked(packed: Buffer, userId: string): Buffer {
    const sealed = encryptAudio(packed, userId);
    if (!audioToPacked(sealed, userId).equals(packed)) throw new Error("round-trip mismatch");
    return sealed;
}

export async function migrateEncryption(db: any = adminDb) {
    const stats = { textConverted: 0, audioMoved: 0, audioResealed: 0, failures: 0 };

    /** Runs `convert` on each matching row, one at a time (recordings can be large), locked. */
    async function eachRow(table: any, name: string, where: SQL | undefined, convert: (tx: any, row: any, done: typeof stats) => Promise<void>) {
        for (const { id } of await db.select({ id: table.id }).from(table).where(where)) {
            const done = { textConverted: 0, audioMoved: 0, audioResealed: 0, failures: 0 };
            try {
                await db.transaction(async (tx: any) => {
                    const [row] = await tx.select().from(table).where(eq(table.id, id)).for("update");
                    if (row) await convert(tx, row, done);
                });
                for (const key of Object.keys(stats) as (keyof typeof stats)[]) stats[key] += done[key];
            } catch (error) {
                // A failed query's message holds its parameters: the database's own error only.
                stats.failures += 1;
                console.error(`[migrate-encryption] ${name} ${id} kept as is:`, (error as any)?.cause?.message ?? (error as Error).message);
            }
        }
    }
    const attempt = (what: string, done: typeof stats, convert: () => void) => {
        try {
            convert();
        } catch (error) {
            done.failures += 1;
            console.error(`[migrate-encryption] ${what} kept as is:`, (error as Error).message);
        }
    };
    const convertTexts = (what: string, row: Record<string, any>, userId: string, done: typeof stats) => {
        const update: Record<string, any> = {};
        for (const column of TEXT_COLUMNS) {
            const value = row[column];
            if (!value || isCurrentText(value)) continue;
            attempt(`${what} ${column}`, done, () => {
                update[column] = convertText(value, userId);
                done.textConverted += 1;
            });
        }
        return update;
    };

    // updatedAt untouched on purpose: content did not change, only its storage.
    await eachRow(entries, "entry", or(
        ...TEXT_COLUMNS.map((column) => oldText(sql`${entries[column]}`)),
        ...AUDIO_SECTION_NAMES.map((section) => isNotNull(entries[AUDIO_SECTIONS[section]])),
    ), async (tx, row, done) => {
        const update = convertTexts(`entry ${row.id}`, row, row.userId, done);
        const moved: { section: string; data: Buffer }[] = [];
        for (const section of AUDIO_SECTION_NAMES) {
            const column = AUDIO_SECTIONS[section];
            if (!row[column]) continue;
            attempt(`entry ${row.id} ${column}`, done, () => {
                moved.push({ section, data: sealPacked(legacyAudioToPacked(row[column], row.userId), row.userId) });
                update[column] = null;
                done.audioMoved += 1;
            });
        }
        for (const { section, data } of moved) {
            await tx.insert(entryAudio)
                .values({ userId: row.userId, entryDate: row.entryDate, section, data })
                .onConflictDoNothing({ target: [entryAudio.userId, entryAudio.entryDate, entryAudio.section] });
        }
        if (Object.keys(update).length > 0) await tx.update(entries).set(update).where(eq(entries.id, row.id));
    });

    await eachRow(entryVersions, "entry_versions", oldText(sql`${entryVersions.content}`), async (tx, row, done) => {
        let content: string | undefined;
        attempt(`entry_versions ${row.id}`, done, () => {
            content = convertText(row.content, row.userId);
            done.textConverted += 1;
        });
        if (content) await tx.update(entryVersions).set({ content }).where(eq(entryVersions.id, row.id));
    });

    await eachRow(deletedEntries, "deleted_entries", or(
        ...TEXT_COLUMNS.map((column) => oldText(sql`(${deletedEntries.entry}->>${sql.raw(`'${column}'`)})`)),
    ), async (tx, row, done) => {
        const update = convertTexts(`deleted_entries ${row.id}`, row.entry, row.userId, done);
        if (Object.keys(update).length > 0) {
            await tx.update(deletedEntries).set({ entry: { ...row.entry, ...update } }).where(eq(deletedEntries.id, row.id));
        }
    });

    for (const [table, name] of [[entryAudio, "entry_audio"], [deletedAudio, "deleted_audio"]] as const) {
        await eachRow(table, name, oldAudio(sql`${table.data}`), async (tx, row, done) => {
            let data: Buffer | undefined;
            attempt(`${name} ${row.id}`, done, () => {
                data = sealPacked(audioToPacked(row.data, row.userId), row.userId);
                done.audioResealed += 1;
            });
            if (data) await tx.update(table).set({ data }).where(eq(table.id, row.id));
        });
    }

    return stats;
}

if (require.main === module) {
    (async () => {
        try {
            assertEncryptionConfigured();
            const stats = await migrateEncryption();
            console.log("[migrate-encryption] done", JSON.stringify(stats));
        } catch (error) {
            // Never blocks boot: every older format stays readable.
            console.error("[migrate-encryption] aborted:", (error as any)?.cause?.message ?? (error as Error).message);
        }
        process.exit(0);
    })();
}
