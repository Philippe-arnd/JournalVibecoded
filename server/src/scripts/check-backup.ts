// Checks a restored backup (scripts/check-backup.sh restores one into a throwaway database and
// runs this): tables hold data, row level security is in place, and every text and recording
// decrypts with the given keys. Prints counts only, never content. Exit code 1 on any failure.
//
// DATABASE_ADMIN_URL: the restored database. ENTRY_ENCRYPTION_KEY, LEGACY_ENCRYPTION_KEY: from the
// copy kept outside the server. ALLOW_UNREADABLE: values known to be unreadable already.
import { eq, sql } from "drizzle-orm";
import { adminDb } from "../db/index";
import { deletedAudio, deletedEntries, entries, entryAudio, entryVersions, RLS_TABLES } from "../db/schema";
import { assertEncryptionConfigured, audioToPacked, dataUrlToPacked, isServerEncryptedAudio, isServerEncryptedText, toPlaintext } from "../crypto/entryCrypto";

const TEXTS = ["professionalRecap", "personalRecap", "learningReflections", "gratitude", "aiFeedback", "aiCitedEntries"] as const;
const OLD_AUDIO = ["professionalRecapAudio", "personalRecapAudio", "learningReflectionsAudio", "gratitudeAudio"] as const;
// Tables added since the first release: a dump from before does not have them.
const RECENT = new Set<string>(["activity", "entry_versions", "deleted_entries", "deleted_audio"]);

async function main() {
    assertEncryptionConfigured();
    const problems: string[] = [];

    const { rows } = await adminDb.execute(sql`
        SELECT c.relname, c.relrowsecurity AND c.relforcerowsecurity AS forced,
               EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid) AS policy
        FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'`);
    const tableOf = (name: string) => rows.find((r) => r.relname === name);
    const older = [...RECENT].every((name) => !tableOf(name));
    if (older) console.log("made before the trash and the activity log existed");
    const PROTECTED = RLS_TABLES.filter((name) => !(older && RECENT.has(name)));

    for (const table of ["user", ...PROTECTED]) {
        const n = Number((await adminDb.execute(sql`SELECT count(*) AS n FROM ${sql.identifier(table)}`)).rows[0].n);
        console.log(`${table}: ${n} rows`);
        if (n === 0 && (table === "user" || table === "entries")) problems.push(`table ${table} is empty`);
    }
    for (const table of PROTECTED) {
        const found = tableOf(table);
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
    const checkRow = (row: Record<string, any>, userId: string) => {
        for (const key of TEXTS) {
            const value = row[key];
            if (value) check(!isServerEncryptedText(value), () => toPlaintext(value, userId));
        }
        for (const key of OLD_AUDIO) {
            const value = row[key];
            if (value) check(true, () => dataUrlToPacked(toPlaintext(value, userId)));
        }
    };
    const checkAudio = ({ data, userId }: { data: Buffer; userId: string }) =>
        check(!isServerEncryptedAudio(data), () => audioToPacked(data, userId));
    // One row at a time: recordings can be large.
    for (const { id } of await adminDb.select({ id: entries.id }).from(entries)) {
        const [row] = await adminDb.select().from(entries).where(eq(entries.id, id));
        checkRow(row, row.userId);
    }
    for (const { id } of await adminDb.select({ id: entryAudio.id }).from(entryAudio)) {
        const [row] = await adminDb.select({ data: entryAudio.data, userId: entryAudio.userId }).from(entryAudio).where(eq(entryAudio.id, id));
        checkAudio(row);
    }
    if (!older) {
        for (const { entry, userId } of await adminDb.select({ entry: deletedEntries.entry, userId: deletedEntries.userId }).from(deletedEntries)) {
            if (entry) checkRow(entry as Record<string, any>, userId);
        }
        for (const { content, userId } of await adminDb.select({ content: entryVersions.content, userId: entryVersions.userId }).from(entryVersions)) {
            // What could not be read when it was replaced is kept as it was: not a fault of the backup.
            if (content && isServerEncryptedText(content)) check(false, () => toPlaintext(content, userId));
        }
        for (const { id } of await adminDb.select({ id: deletedAudio.id }).from(deletedAudio)) {
            const [row] = await adminDb.select({ data: deletedAudio.data, userId: deletedAudio.userId }).from(deletedAudio).where(eq(deletedAudio.id, id));
            checkAudio(row);
        }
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
