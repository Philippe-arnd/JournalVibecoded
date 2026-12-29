// An empty in-memory Postgres (PGlite) with every migration applied: no Docker, nothing on disk.
// For the sandbox and the integration tests, never for real data. It has one role, a superuser:
// row level security does not apply there (src/scripts/test-rls.ts covers it, on a real Postgres).
import path from "path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

/** `url` is a normal connection string, on this machine only. */
export async function startMemoryDb() {
    const pg = await PGlite.create();
    await migrate(drizzle(pg), { migrationsFolder: path.join(__dirname, "../drizzle") });
    const socket = new PGLiteSocketServer({ db: pg, port: 0, maxConnections: 20 });
    await socket.start();
    return {
        pg,
        url: `postgresql://postgres@${socket.getServerConn()}/postgres`,
        async stop() {
            await socket.stop();
            await pg.close();
        },
    };
}
