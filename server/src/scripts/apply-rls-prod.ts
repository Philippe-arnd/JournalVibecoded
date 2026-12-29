import { adminDb } from "../db/index";
import { sql } from "drizzle-orm";
import { RLS_TABLES } from "../db/schema";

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
            const quoted = '"' + decodeURIComponent(appUser).replace(/"/g, '""') + '"';
            await adminDb.execute(sql.raw(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${quoted}`));
            await adminDb.execute(sql.raw(
                `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${quoted}`));
            // The numbered ids (activity, entry_versions) come from sequences.
            await adminDb.execute(sql.raw(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${quoted}`));
            console.log("[RLS] Table privileges granted to the app role.");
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
