import { eq, getTableColumns, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { withRLS } from "../db/index";
import * as schema from "../db/schema";

/**
 * Deletes the account and everything it owns, in one transaction. Owned tables are read from the
 * schema (a `userId` column, `referenceId` for tokens), so a new one is covered without touching this file.
 */
export async function deleteAccountData(id: string): Promise<void> {
    await withRLS(id, async (tx) => {
        for (const table of Object.values(schema)) {
            if (!is(table, PgTable)) continue;
            const { userId, referenceId } = getTableColumns(table) as Record<string, any>;
            const owner = userId ?? referenceId;
            if (owner) await tx.delete(table).where(eq(owner, id));
        }
        // Pending password resets: the value is the user id.
        await tx.delete(schema.verification).where(eq(schema.verification.value, id));
        await tx.delete(schema.user).where(eq(schema.user.id, id));
    });
}
