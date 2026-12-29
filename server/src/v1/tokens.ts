// External access: off until the person turns it on, and the tokens it allows.
import { and, desc, eq } from "drizzle-orm";
import { auth } from "../auth";
import { db } from "../db";
import { apikey, user } from "../db/schema";
import { removeConnections } from "../oauth";
import { ApiError } from "./errors";

export const MAX_TOKENS = 20;
const DAY = 24 * 60 * 60;

export async function getExternalAccess(userId: string) {
    const [row] = await db.select({ enabled: user.externalAccess }).from(user).where(eq(user.id, userId));
    return { enabled: row?.enabled ?? false };
}

/** Turning it off revokes every token and disconnects every application, for good. */
export async function setExternalAccess(userId: string, enabled: boolean) {
    await db.transaction(async (tx) => {
        await tx.update(user).set({ externalAccess: enabled }).where(eq(user.id, userId));
        if (enabled) return;
        await tx.delete(apikey).where(eq(apikey.referenceId, userId));
        await removeConnections(tx, userId);
    });
    return { enabled };
}

function toToken(row: any) {
    const permissions = typeof row.permissions === "string" ? JSON.parse(row.permissions) : row.permissions;
    return {
        id: row.id as string,
        name: row.name as string,
        start: row.start as string | null,
        access: permissions?.entries?.includes("write") ? "write" as const : "read" as const,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt?.toISOString() ?? null,
        lastUsedAt: row.lastRequest?.toISOString() ?? null,
    };
}

export async function listTokens(userId: string) {
    const rows = await db.select().from(apikey).where(eq(apikey.referenceId, userId)).orderBy(desc(apikey.createdAt));
    return { items: rows.map(toToken) };
}

export async function createToken(userId: string, { name, access, expiresInDays }: { name: string; access: "read" | "write"; expiresInDays: number | null }) {
    if (!(await getExternalAccess(userId)).enabled) {
        throw new ApiError(409, "external_access_off", "Turn on external access first.");
    }
    const { items } = await listTokens(userId);
    if (items.length >= MAX_TOKENS) throw new ApiError(409, "too_many_tokens", `At most ${MAX_TOKENS} tokens: revoke one first.`);
    const { key, ...row } = await auth.api.createApiKey({
        body: {
            userId,
            name: name.trim(),
            permissions: { entries: access === "write" ? ["read", "write"] : ["read"] },
            expiresIn: expiresInDays === null ? null : expiresInDays * DAY,
        },
    });
    return { ...toToken(row), token: key as string };
}

export async function revokeToken(userId: string, id: string) {
    const rows = await db.delete(apikey).where(and(eq(apikey.referenceId, userId), eq(apikey.id, id))).returning({ id: apikey.id });
    if (rows.length === 0) throw new ApiError(404, "not_found", "No such token.");
    return { ok: true as const };
}
