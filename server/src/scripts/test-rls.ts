// Row level security on a real Postgres (CI): one user must neither read, change nor add rows of
// another, in any protected table. Exit code 1 on any failure, set-up and clean-up included.
import "dotenv/config";
import { sql, type SQL } from "drizzle-orm";
import { adminDb, withRLS } from "../db/index";
import { RLS_TABLES } from "../db/schema";

const stamp = Date.now();
const A = `rls_a_${stamp}`;
const B = `rls_b_${stamp}`;
const failures: string[] = [];
const check = (ok: boolean, what: string) => {
    console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
    if (!ok) failures.push(what);
};

// One row of each table for `user`, in an order the foreign keys accept.
async function fill(tx: any, user: string) {
    await tx.execute(sql`INSERT INTO entries (user_id, entry_date) VALUES (${user}, '2026-01-01')`);
    await tx.execute(sql`INSERT INTO milestones (user_id, milestone_type) VALUES (${user}, 'test')`);
    await tx.execute(sql`INSERT INTO entry_audio (user_id, entry_date, section, data) VALUES (${user}, '2026-01-01', 'gratitude_audio', '\\x00')`);
    await tx.execute(sql`INSERT INTO activity (user_id, channel, action, date_from, date_to, count) VALUES (${user}, 'token', 'read', '2026-01-01', '2026-01-01', 1)`);
    await tx.execute(sql`INSERT INTO entry_versions (user_id, activity_id, entry_date, section) SELECT ${user}, id, '2026-01-01', 'gratitude' FROM activity WHERE user_id = ${user}`);
    await tx.execute(sql`INSERT INTO deleted_entries (user_id, entry_date) VALUES (${user}, '2026-01-01')`);
    await tx.execute(sql`INSERT INTO deleted_audio (user_id, deleted_entry_id, section, data) SELECT ${user}, id, 'gratitude_audio', '\\x00' FROM deleted_entries WHERE user_id = ${user}`);
}

async function main() {
    for (const id of [A, B]) {
        await adminDb.execute(sql`INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at) VALUES (${id}, 'RLS test', ${`${id}@example.com`}, true, now(), now())`);
    }
    const as = (user: string, query: SQL): Promise<{ rows: unknown[]; rowCount: number | null }> => withRLS(user, (tx) => tx.execute(query));
    try {
        await withRLS(A, (tx) => fill(tx, A));
        for (const name of RLS_TABLES) {
            const table = sql.identifier(name);
            const own = await as(A, sql`SELECT 1 FROM ${table} WHERE user_id = ${A}`);
            check(own.rows.length === 1, `${name}: the owner sees the row`);
            const seen = await as(B, sql`SELECT 1 FROM ${table} WHERE user_id = ${A}`);
            check(seen.rows.length === 0, `${name}: another user does not`);
            const changed = await as(B, sql`UPDATE ${table} SET user_id = user_id WHERE user_id = ${A}`);
            check(changed.rowCount === 0, `${name}: nor changes it`);
            const removed = await as(B, sql`DELETE FROM ${table} WHERE user_id = ${A}`);
            check(removed.rowCount === 0, `${name}: nor deletes it`);
        }
        // Writing in someone else's name.
        const refused = await withRLS(B, (tx) => tx.execute(sql`INSERT INTO milestones (user_id, milestone_type) VALUES (${A}, 'forged')`))
            .then(() => false, (error: any) => (error.cause ?? error).code === "42501");
        check(refused, "a row cannot be added in another user's name");
    } finally {
        for (const name of [...RLS_TABLES].reverse()) {
            await adminDb.execute(sql`DELETE FROM ${sql.identifier(name)} WHERE user_id IN (${A}, ${B})`);
        }
        await adminDb.execute(sql`DELETE FROM "user" WHERE id IN (${A}, ${B})`);
    }
    if (failures.length > 0) throw new Error(`${failures.length} checks failed`);
    console.log("RLS OK");
}

main().then(() => process.exit(0), (error) => {
    console.error("RLS NOT OK:", error?.cause?.message ?? error.message);
    process.exit(1);
});
