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
import { and, eq, sql } from "drizzle-orm";
import {
    assertEncryptionConfigured, encryptText, toPlaintext, isServerEncryptedText,
    sealAudio, legacyAudioToPacked, audioToPacked,
} from "../crypto/entryCrypto";

const TEXT_COLUMNS = ["professionalRecap", "personalRecap", "learningReflections", "gratitude", "aiFeedback", "aiCitedEntries"] as const;
const LEGACY_AUDIO = {
    professionalRecapAudio: "professional_recap_audio",
    personalRecapAudio: "personal_recap_audio",
    learningReflectionsAudio: "learning_reflections_audio",
    gratitudeAudio: "gratitude_audio",
} as const;

export async function migrateEncryption(db: any = adminDb) {
    const stats = { textConverted: 0, audioMoved: 0, audioResealed: 0, failures: 0 };

    const pending = await db.select().from(entries).where(sql`
        (${entries.professionalRecap} IS NOT NULL AND ${entries.professionalRecap} <> '' AND ${entries.professionalRecap} NOT LIKE 'jenc1:%')
        OR (${entries.personalRecap} IS NOT NULL AND ${entries.personalRecap} <> '' AND ${entries.personalRecap} NOT LIKE 'jenc1:%')
        OR (${entries.learningReflections} IS NOT NULL AND ${entries.learningReflections} <> '' AND ${entries.learningReflections} NOT LIKE 'jenc1:%')
        OR (${entries.gratitude} IS NOT NULL AND ${entries.gratitude} <> '' AND ${entries.gratitude} NOT LIKE 'jenc1:%')
        OR (${entries.aiFeedback} IS NOT NULL AND ${entries.aiFeedback} <> '' AND ${entries.aiFeedback} NOT LIKE 'jenc1:%')
        OR (${entries.aiCitedEntries} IS NOT NULL AND ${entries.aiCitedEntries} <> '' AND ${entries.aiCitedEntries} NOT LIKE 'jenc1:%')
        OR ${entries.professionalRecapAudio} IS NOT NULL OR ${entries.personalRecapAudio} IS NOT NULL
        OR ${entries.learningReflectionsAudio} IS NOT NULL OR ${entries.gratitudeAudio} IS NOT NULL
    `);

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
            for (const [column, section] of Object.entries(LEGACY_AUDIO)) {
                const value = row[column];
                if (!value) continue;
                try {
                    const packed = legacyAudioToPacked(value);
                    const sealed = sealAudio(Buffer.concat([Buffer.from([0]), packed]));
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
        .from(entryAudio).where(sql`get_byte(${entryAudio.data}, 0) <> 129`);
    for (const row of clientAudio) {
        try {
            const sealed = sealAudio(row.data as Buffer);
            if (!audioToPacked(sealed).equals(audioToPacked(row.data as Buffer))) throw new Error("round-trip mismatch");
            await db.update(entryAudio).set({ data: sealed }).where(and(eq(entryAudio.id, row.id)));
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
