import { adminDb } from "../db/index";
import { sql } from "drizzle-orm";
import pg from "pg";
import { RLS_TABLES } from "../db/schema";

// The app role, when it is missing: on a platform or a managed database nothing else makes it
// (Compose does, with scripts/db-init-app-user.sh). Both addresses must name the same server, or
// the role would appear on the wrong one.
async function createAppRole(role: string) {
    const { rows } = await adminDb.execute(sql`SELECT 1 FROM pg_roles WHERE rolname = ${role}`);
    if (rows.length > 0) return;
    const app = new URL(process.env.DATABASE_URL!);
    const admin = new URL(process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL!);
    if (app.host !== admin.host || app.pathname !== admin.pathname || !app.password) {
        throw new Error(`the role "${role}" of DATABASE_URL does not exist: create it`);
    }
    const password = pg.escapeLiteral(decodeURIComponent(app.password));
    try {
        await adminDb.execute(sql`CREATE ROLE ${sql.identifier(role)} LOGIN PASSWORD ${sql.raw(password)}`);
    } catch (error) {
        // The message of a failed query holds the query, password included.
        throw new Error(`cannot create the role "${role}": ${(error as any)?.cause?.message ?? "unknown error"}`);
    }
    console.log(`[RLS] App role "${role}" created.`);
}

// On many managed databases the admin role is neither superuser nor BYPASSRLS. It owns the tables,
// and FORCE makes row level security apply to owners too: later migrations, the encryption step and
// pg_dump would then see no row at all. The app has its own role, so FORCE protects nothing there:
// lift it. It stays when the app role is the owner or a member of it, and the start is refused.
async function letOwnerRead(role: string) {
    const { rows: [state] } = await adminDb.execute(
        sql`SELECT row_security_active('entries') AS blind, pg_has_role(${role}, current_user, 'MEMBER') AS same`);
    if (!state.blind) return;
    if (state.same) {
        throw new Error("the role of DATABASE_ADMIN_URL cannot read the entries: row level security applies to it. "
            + "Use a separate, restricted role in DATABASE_URL (docs/self-hosting.md, \"A managed database\")");
    }
    for (const table of RLS_TABLES) await adminDb.execute(sql`ALTER TABLE ${sql.identifier(table)} NO FORCE ROW LEVEL SECURITY`);
    console.log("[RLS] The admin role cannot bypass RLS: owner exempted, app role still isolated.");
}

async function applyRLS() {
    console.log("[RLS] Applying Row Level Security policies using Admin connection...");
    try {
        for (const table of RLS_TABLES) {
            const name = sql.identifier(table);
            const policy = `${table}_isolation_policy`;
            await adminDb.execute(sql`ALTER TABLE ${name} ENABLE ROW LEVEL SECURITY`);
            await adminDb.execute(sql`ALTER TABLE ${name} FORCE ROW LEVEL SECURITY`);
            const { rows } = await adminDb.execute(sql`SELECT 1 FROM pg_policy WHERE polname = ${policy} AND polrelid = ${table}::regclass`);
            if (rows.length > 0) continue;
            await adminDb.execute(sql`
                CREATE POLICY ${sql.identifier(policy)} ON ${name} FOR ALL TO public
                USING (user_id = current_setting('app.current_user_id', true))
                WITH CHECK (user_id = current_setting('app.current_user_id', true))`);
        }
        console.log("[RLS] Policies applied successfully.");

        // Tables are created by the migrations at boot (src/scripts/migrate.ts), as the admin role. Grant the app role
        // access to every table, and to tables created later, so a new table never needs its own
        // GRANT here (RLS policies above still restrict the rows).
        const appUser = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).username : "";
        if (appUser) {
            const role = decodeURIComponent(appUser);
            await createAppRole(role);
            const quoted = '"' + role.replace(/"/g, '""') + '"';
            await adminDb.execute(sql.raw(`GRANT USAGE ON SCHEMA public TO ${quoted}`));
            await adminDb.execute(sql.raw(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${quoted}`));
            await adminDb.execute(sql.raw(
                `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${quoted}`));
            // The numbered ids (activity, entry_versions) come from sequences.
            await adminDb.execute(sql.raw(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${quoted}`));
            console.log("[RLS] Table privileges granted to the app role.");
            await letOwnerRead(role);
        }
    } catch (error) {
        // Fail the boot: a server running without its RLS policies or grants would either
        // fail every query or, worse, run without row isolation on a new table. During a
        // rolling update a failed boot keeps the previous container serving.
        console.error("[RLS] Error applying policies:", error);
        process.exit(1);
    }
}

applyRLS().then(() => process.exit(0));
