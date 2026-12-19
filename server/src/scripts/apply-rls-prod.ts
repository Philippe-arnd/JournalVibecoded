import { adminDb } from "../db/index";
import { sql } from "drizzle-orm";

async function applyRLS() {
    console.log("[RLS] Applying Row Level Security policies using Admin connection...");
    try {
        await adminDb.execute(sql`
            -- Enable RLS
            ALTER TABLE "entries" ENABLE ROW LEVEL SECURITY;
            ALTER TABLE "entries" FORCE ROW LEVEL SECURITY;
            ALTER TABLE "milestones" ENABLE ROW LEVEL SECURITY;
            ALTER TABLE "milestones" FORCE ROW LEVEL SECURITY;
            ALTER TABLE "entry_audio" ENABLE ROW LEVEL SECURITY;
            ALTER TABLE "entry_audio" FORCE ROW LEVEL SECURITY;

            -- Create policies idempotently
            DO $$ 
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polname = 'entries_isolation_policy') THEN
                    CREATE POLICY entries_isolation_policy ON "entries" 
                    FOR ALL TO public 
                    USING (user_id = current_setting('app.current_user_id', true)) 
                    WITH CHECK (user_id = current_setting('app.current_user_id', true));
                END IF;

                IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polname = 'milestones_isolation_policy') THEN
                    CREATE POLICY milestones_isolation_policy ON "milestones" 
                    FOR ALL TO public 
                    USING (user_id = current_setting('app.current_user_id', true)) 
                    WITH CHECK (user_id = current_setting('app.current_user_id', true));
                END IF;

                IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polname = 'entry_audio_isolation_policy') THEN
                    CREATE POLICY entry_audio_isolation_policy ON "entry_audio"
                    FOR ALL TO public
                    USING (user_id = current_setting('app.current_user_id', true))
                    WITH CHECK (user_id = current_setting('app.current_user_id', true));
                END IF;
            END $$;
        `);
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
