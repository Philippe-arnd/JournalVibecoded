// Moves every stored value to server-side encryption (crypto/entryCrypto.ts). Runs at each boot
// (Dockerfile CMD), with the admin connection (no RLS): idempotent, and cheap once done since it
// only selects rows still holding something to convert.
//
// - entries text columns: CryptoJS ciphertext or plaintext -> "jenc1:" (round-trip checked first)
// - entries legacy audio columns (encrypted data URLs) -> entry_audio rows (0x81), column nulled;
//   an existing entry_audio row for that day/section is newer and wins
// - entry_audio rows still in a client format (0x00 / 0x01) -> 0x81
// A value that cannot be converted is left exactly as it was and logged; the app keeps reading
// every legacy format, so a partial run is never a broken state.
import { adminDb } from "../db/index";
import { entries, entryAudio } from "../db/schema";
import { eq, isNotNull, or, sql } from "drizzle-orm";
import {
    assertEncryptionConfigured, encryptText, toPlaintext, isServerEncryptedText,
    encryptAudio, legacyAudioToPacked, audioToPacked, TEXT_PREFIX, AUDIO_SERVER_V1,
} from "../crypto/entryCrypto";
import { TEXT_COLUMNS, AUDIO_SECTIONS, AUDIO_SECTION_NAMES } from "../db/entryFields";

// Rows still holding a text value not in the server format, or any legacy audio column.
const needsMigration = () => or(
    ...TEXT_COLUMNS.map((column) =>
        sql`(${entries[column]} IS NOT NULL AND ${entries[column]} <> '' AND ${entries[column]} NOT LIKE ${TEXT_PREFIX + "%"})`),
    ...AUDIO_SECTION_NAMES.map((section) => isNotNull(entries[AUDIO_SECTIONS[section]])),
);
// First byte only: substring lets Postgres read one slice of an uncompressed (TOAST external)
// value, where get_byte would fetch every whole recording on every boot.
const SERVER_AUDIO_MARKER = Buffer.from([AUDIO_SERVER_V1]);

export async function migrateEncryption(db: any = adminDb) {
    const stats = { textConverted: 0, audioMoved: 0, audioResealed: 0, failures: 0 };

    const pending = await db.select().from(entries).where(needsMigration());

    for (const row of pending) {
        await db.transaction(async (tx: any) => {
            const update: Record<string, any> = {};
            for (const column of TEXT_COLUMNS) {
                const value = row[column];
                if (!value || isServerEncryptedText(value)) continue;
                try {
                    const plain = toPlaintext(value);
                    const sealed = encryptText(plain);
                    if (toPlaintext(sealed) !== plain) throw new Error("round-trip mismatch");
                    update[column] = sealed;
                    stats.textConverted += 1;
                } catch (error) {
                    stats.failures += 1;
                    console.error(`[migrate-encryption] entry ${row.id} ${column} kept as is:`, (error as Error).message);
                }
            }
            for (const section of AUDIO_SECTION_NAMES) {
                const column = AUDIO_SECTIONS[section];
                const value = row[column];
                if (!value) continue;
                try {
                    const packed = legacyAudioToPacked(value);
                    const sealed = encryptAudio(packed);
                    if (!audioToPacked(sealed).equals(packed)) throw new Error("round-trip mismatch");
                    await tx.insert(entryAudio)
                        .values({ userId: row.userId, entryDate: row.entryDate, section, data: sealed })
                        .onConflictDoNothing({ target: [entryAudio.userId, entryAudio.entryDate, entryAudio.section] });
                    update[column] = null;
                    stats.audioMoved += 1;
                } catch (error) {
                    stats.failures += 1;
                    console.error(`[migrate-encryption] entry ${row.id} ${column} kept as is:`, (error as Error).message);
                }
            }
            // updatedAt untouched on purpose: content did not change, only its storage.
            if (Object.keys(update).length > 0) {
                await tx.update(entries).set(update).where(eq(entries.id, row.id));
            }
        });
    }

    const clientAudio = await db.select({ id: entryAudio.id, data: entryAudio.data })
        .from(entryAudio).where(sql`substring(${entryAudio.data} from 1 for 1) <> ${SERVER_AUDIO_MARKER}`);
    for (const row of clientAudio) {
        try {
            const packed = audioToPacked(row.data as Buffer);
            const sealed = encryptAudio(packed);
            if (!audioToPacked(sealed).equals(packed)) throw new Error("round-trip mismatch");
            await db.update(entryAudio).set({ data: sealed }).where(eq(entryAudio.id, row.id));
            stats.audioResealed += 1;
        } catch (error) {
            stats.failures += 1;
            console.error(`[migrate-encryption] entry_audio ${row.id} kept as is:`, (error as Error).message);
        }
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
            // Never blocks boot: every legacy format stays readable.
            console.error("[migrate-encryption] aborted:", (error as Error).message);
        }
        process.exit(0);
    })();
}
