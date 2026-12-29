// Checks a restored backup (scripts/check-backup.sh restores one into a throwaway database and
// runs this): tables hold data, row level security is in place, and every text and recording
// decrypts with the given keys. Prints counts only, never content. Exit code 1 on any failure.
//
// DATABASE_ADMIN_URL: the restored database. ENTRY_ENCRYPTION_KEY, LEGACY_ENCRYPTION_KEY: from the
// copy kept outside the server. ALLOW_UNREADABLE: values known to be unreadable already.
import { eq, sql } from "drizzle-orm";
import { adminDb } from "../db/index";
import { entries, entryAudio } from "../db/schema";
import { AUDIO_SERVER_V1, assertEncryptionConfigured, audioToPacked, dataUrlToPacked, isServerEncryptedText, toPlaintext } from "../crypto/entryCrypto";

const TEXTS = ["professionalRecap", "personalRecap", "learningReflections", "gratitude", "aiFeedback", "aiCitedEntries"] as const;
const OLD_AUDIO = ["professionalRecapAudio", "personalRecapAudio", "learningReflectionsAudio", "gratitudeAudio"] as const;
const PROTECTED = ["entries", "entry_audio", "milestones"];

async function main() {
    assertEncryptionConfigured();
    const problems: string[] = [];

    const count = async (table: string) =>
        Number((await adminDb.execute(sql`SELECT count(*) AS n FROM ${sql.identifier(table)}`)).rows[0].n);
    for (const table of ["user", ...PROTECTED]) {
        const n = await count(table);
        console.log(`${table}: ${n} rows`);
        if (n === 0 && (table === "user" || table === "entries")) problems.push(`table ${table} is empty`);
    }

    const { rows } = await adminDb.execute(sql`
        SELECT c.relname, c.relrowsecurity AND c.relforcerowsecurity AS forced,
               EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid) AS policy
        FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'`);
    for (const table of PROTECTED) {
        const found = rows.find((r) => r.relname === table);
        if (!found?.forced || !found.policy) problems.push(`table ${table} has no row level security`);
    }

    let readable = 0, old = 0, unreadable = 0;
    const check = (isOld: boolean, open: () => unknown) => {
        try {
            open();
            readable++;
            if (isOld) old++;
        } catch {
            unreadable++;
        }
    };
    // One row at a time: recordings can be large.
    for (const { id } of await adminDb.select({ id: entries.id }).from(entries)) {
        const [row] = await adminDb.select().from(entries).where(eq(entries.id, id));
        for (const key of TEXTS) {
            const value = row[key];
            if (value) check(!isServerEncryptedText(value), () => toPlaintext(value));
        }
        for (const key of OLD_AUDIO) {
            const value = row[key];
            if (value) check(true, () => dataUrlToPacked(toPlaintext(value)));
        }
    }
    for (const { id } of await adminDb.select({ id: entryAudio.id }).from(entryAudio)) {
        const [{ data }] = await adminDb.select({ data: entryAudio.data }).from(entryAudio).where(eq(entryAudio.id, id));
        check(data[0] !== AUDIO_SERVER_V1, () => audioToPacked(data));
    }
    console.log(`texts and recordings: ${readable} readable, ${unreadable} unreadable`);
    console.log(old > 0
        ? `${old} still in an old format: keep LEGACY_ENCRYPTION_KEY outside the server too`
        : "none in an old format: once every backup you keep says so, LEGACY_ENCRYPTION_KEY can go");
    const allowed = Number(process.env.ALLOW_UNREADABLE) || 0;
    if (unreadable > allowed) problems.push(`${unreadable} values cannot be decrypted (wrong key?)`);
    if (readable === 0) problems.push("nothing could be decrypted");

    if (problems.length > 0) throw new Error(problems.join("; "));
    console.log("BACKUP OK");
}

main().then(() => process.exit(0), (error) => {
    // A failed query's message holds its parameters: the database's own error only.
    console.error("BACKUP NOT OK:", error?.cause?.message ?? error.message);
    process.exit(1);
});
