// Boot step (Dockerfile CMD) and CI: applies the versioned migrations of server/drizzle
// (written by `npm run db:generate` from src/db/schema.ts).
//
// Databases created before migrations were versioned (by `drizzle-kit push`) already have the
// baseline's tables: the baseline is then recorded as applied instead of run, and only the
// migrations after it are executed. Rows left in drizzle.__drizzle_migrations by the old,
// pre-baseline migrations are older than the baseline and ignored.
import fs from "fs";
import path from "path";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { adminDb } from "../db/index";
import { baselineColumns } from "../db/baseline";

const migrationsFolder = path.join(__dirname, "../../drizzle");

// An existing database is only recorded at the baseline if it really has the baseline's
// schema. A database built by the old migration journal (no entry_audio, no account.issuer)
// would otherwise be marked up to date with tables missing, and fail at the first request.
async function missingBaselineObjects(): Promise<string[]> {
    const baselineSql = fs.readFileSync(path.join(migrationsFolder, "0000_baseline.sql"), "utf8");
    const { rows } = await adminDb.execute(
        sql`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`
    );
    const have = new Set(rows.map((r) => `${r.table_name}.${r.column_name}`));
    const missing: string[] = [];
    for (const [table, columns] of baselineColumns(baselineSql)) {
        for (const column of columns) if (!have.has(`${table}.${column}`)) missing.push(`${table}.${column}`);
    }
    return missing;
}

async function baselineExistingDatabase() {
    const [baseline] = readMigrationFiles({ migrationsFolder });
    const { rows } = await adminDb.execute(sql`SELECT to_regclass('public.entries') AS t`);
    if (!rows[0].t) return; // fresh database: the baseline runs normally

    await adminDb.execute(sql`CREATE SCHEMA IF NOT EXISTS drizzle`);
    await adminDb.execute(sql`
        CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
            id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint
        )`);
    const { rows: done } = await adminDb.execute(
        sql`SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at >= ${baseline.folderMillis} LIMIT 1`
    );
    if (done.length === 0) {
        const missing = await missingBaselineObjects();
        if (missing.length > 0) {
            throw new Error(
                `existing database is behind the baseline (missing ${missing.join(", ")}): ` +
                    "bring it to the baseline schema (drizzle-kit push, as an admin) before migrating"
            );
        }
        await adminDb.execute(
            sql`INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES (${baseline.hash}, ${baseline.folderMillis})`
        );
        console.log("[migrate] existing database: baseline recorded as applied");
    }
}

async function run() {
    await baselineExistingDatabase();
    await migrate(adminDb, { migrationsFolder });
    console.log("[migrate] database is up to date");
    process.exit(0);
}

run().catch((e) => {
    // drizzle wraps query errors ("Failed query: ..."): the Postgres error is in e.cause
    console.error("[migrate] failed:", e, e?.cause ?? "");
    process.exit(1);
});
