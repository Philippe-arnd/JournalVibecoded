// The boot scripts on what many managed databases give (CI, real Postgres): an admin role that owns
// its database and may create roles, but is neither superuser nor BYPASSRLS. Uses its own database
// and roles, removed afterwards. Exit code 1 on any failure.
import "dotenv/config";
import { spawnSync } from "child_process";
import path from "path";
import pg from "pg";

const DB = "journal_managed";
const OWNER = "managed_owner";
const APP = "managed_app";
const failures: string[] = [];
const check = (ok: boolean, what: string, detail = "") => {
    console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
    if (!ok) {
        failures.push(what);
        if (detail) console.log(detail);
    }
};

const urlOf = (role: string) => {
    const url = new URL(process.env.DATABASE_ADMIN_URL!);
    url.username = role;
    url.password = "managed-pw";
    url.pathname = `/${DB}`;
    return url.href;
};
const run = (script: string, env: Record<string, string> = {}) => {
    const root = path.join(__dirname, "../..");
    const result = spawnSync(process.execPath, ["--import", "tsx", `src/scripts/${script}.ts`], {
        cwd: root,
        encoding: "utf8",
        env: {
            ...process.env, DATABASE_URL: urlOf(APP), DATABASE_ADMIN_URL: urlOf(OWNER),
            ENTRY_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), ...env,
        },
    });
    return { ok: result.status === 0, out: result.stdout + result.stderr };
};

async function main() {
    const admin = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
    await admin.connect();
    const clean = async () => {
        await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
        await admin.query(`DROP ROLE IF EXISTS ${APP}`);
        await admin.query(`DROP ROLE IF EXISTS ${OWNER}`);
    };
    const as = async (role: string, query: string) => {
        const client = new pg.Client({ connectionString: urlOf(role) });
        await client.connect();
        try {
            return await client.query(query);
        } finally {
            await client.end();
        }
    };
    try {
        await clean();
        await admin.query(`CREATE ROLE ${OWNER} LOGIN CREATEROLE PASSWORD 'managed-pw'`);
        await admin.query(`CREATE DATABASE ${DB} OWNER ${OWNER}`);

        const migrated = run("migrate");
        check(migrated.ok, "the migrations run", migrated.out);
        const protectedDb = run("apply-rls-prod");
        check(protectedDb.ok && /owner exempted/.test(protectedDb.out), "the app role is made, the owner exempted", protectedDb.out);

        await as(OWNER, `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at) VALUES ('m', 'M', 'm@example.com', true, now(), now())`);
        await as(OWNER, `INSERT INTO entries (user_id, entry_date, gratitude) VALUES ('m', '2026-01-01', 'in clear')`);
        const encrypted = run("migrate-encryption");
        check(/"textConverted":1/.test(encrypted.out), "a text in clear is found and encrypted", encrypted.out);
        const { rows } = await as(OWNER, "SELECT gratitude FROM entries");
        check(rows.length === 1 && rows[0].gratitude !== "in clear", "the owner reads the encrypted row");
        check((await as(APP, "SELECT * FROM entries")).rowCount === 0, "the app role still sees nobody's rows by default");

        const single = run("apply-rls-prod", { DATABASE_URL: urlOf(OWNER) });
        check(!single.ok && /cannot read the entries/.test(single.out), "one role for both connections is refused", single.out);
    } finally {
        await clean();
        await admin.end();
    }
    if (failures.length > 0) throw new Error(`${failures.length} checks failed`);
    console.log("MANAGED DATABASE OK");
}

main().then(() => process.exit(0), (error) => {
    console.error("MANAGED DATABASE NOT OK:", error.message);
    process.exit(1);
});
