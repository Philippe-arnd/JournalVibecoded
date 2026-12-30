import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";
import "dotenv/config";
import { sql } from "drizzle-orm";
import { lens } from "../openlens";

// Standard application connection (restricted user for RLS)
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
});

// OpenLens: queries, their time and the wait for a connection per route
// (counts only, never the SQL). No-op without OpenLens or under tests.
lens?.instrumentPg(pool);

export const db = drizzle(pool, { schema });

/** Health probe: one round trip on the app's own pool, bounded so that a hung database fails it. */
export async function pingDb(timeoutMs = 2000) {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("database ping timed out")), timeoutMs);
  });
  try {
    await Promise.race([pool.query("SELECT 1"), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Admin connection (superuser for migrations and setup)
const adminPool = new pg.Pool({
  connectionString: process.env.DATABASE_ADMIN_URL || process.env.DATABASE_URL,
});

lens?.instrumentPg(adminPool);

export const adminDb = drizzle(adminPool, { schema });

/**
 * Executes a callback within a database transaction with RLS context set.
 * This ensures that Row Level Security policies are correctly applied
 * using the provided userId.
 */
export async function withRLS<T>(userId: string, callback: (tx: any) => Promise<T>): Promise<T> {
  return await db.transaction(async (tx) => {
    // Use set_config to safely set the session variable with a parameter
    await tx.execute(sql`SELECT set_config('app.current_user_id', ${userId}, true)`);
    return await callback(tx);
  });
}
