// Applications connected through OAuth: who is calling /mcp with such an access, and what the
// person sees and revokes in the app. Settings: oauth-config.ts.
import type { NextFunction, Request as Req, Response as Res } from "express";
import { and, desc, eq, inArray, lt } from "drizzle-orm";
import { requireMcpAuth } from "@better-auth/mcp";
import { auth } from "./auth";
import { db } from "./db";
import * as schema from "./db/schema";
import { READ, WRITE, mcpResource } from "./oauth-config";
import type { V1Request } from "./v1/auth";
import { ApiError } from "./v1/errors";

const { oauthAccessToken, oauthClient, oauthClientAssertion, oauthConsent, oauthRefreshToken, user } = schema;

const resource = mcpResource(process.env.BETTER_AUTH_URL || "http://localhost:3000");
export const oauthEnabled = resource !== null;

// Verifies signature, issuer, audience, expiry and scope. Hands back the claims, or the refusal: a
// Response whose WWW-Authenticate starts the connection.
const claimsOf = new WeakMap<Request, any>();
const verify = resource === null ? null : requireMcpAuth(
    auth as any,
    (request: Request, payload: any) => {
        claimsOf.set(request, payload);
        return new Response(null);
    },
    { resource, requiredScopes: [READ], challengeScopes: [READ, WRITE, "offline_access"] },
);

async function check(authorization?: string) {
    const request = new Request(resource!, { method: "POST", headers: authorization ? { authorization } : {} });
    const answer = await verify!(request);
    return { claims: claimsOf.get(request), challenge: answer.headers.get("www-authenticate") };
}

/** The WWW-Authenticate value telling a client where to connect. */
export const challenge = async () => (oauthEnabled && (await check()).challenge) || "Bearer";

// Same allowance as a token: 300 requests a minute, per connection.
const WINDOW_MS = 60_000;
const MAX_REQUESTS = 300;
const windows = new Map<string, { start: number; count: number }>();
function tooMany(id: string) {
    const now = Date.now();
    let w = windows.get(id);
    if (!w || now - w.start > WINDOW_MS) {
        if (windows.size > 10_000) windows.clear();
        windows.set(id, (w = { start: now, count: 0 }));
    }
    return ++w.count > MAX_REQUESTS;
}

/**
 * For /mcp only. Sets req.caller like v1/auth.ts does. The person's consent is read each time: a
 * revoked application is refused at once, although its signed access has not expired.
 */
export async function authenticateOAuth(req: Req, res: Res, next: NextFunction) {
    const refuse = (header: string | null, message: string): never => {
        res.set("WWW-Authenticate", header ?? "Bearer");
        throw new ApiError(401, "unauthorized", message);
    };
    if (!oauthEnabled) refuse(null, "This token is unknown, revoked or expired.");

    const { claims, challenge: refusal } = await check(req.get("authorization"));
    if (!claims) refuse(refusal, "This access is unknown or expired: connect again.");

    const [consent] = await db.select({ id: oauthConsent.id, scopes: oauthConsent.scopes, name: oauthClient.name })
        .from(oauthConsent)
        .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
        .innerJoin(user, and(eq(user.id, oauthConsent.userId), eq(user.externalAccess, true)))
        .where(and(eq(oauthConsent.userId, claims.sub), eq(oauthConsent.clientId, claims.azp)))
        .limit(1);
    if (!consent) return refuse(await challenge(), "This access was revoked: connect again.");
    if (tooMany(consent.id)) {
        res.set("Retry-After", "60");
        throw new ApiError(429, "rate_limited", "Too many requests: wait a minute.");
    }

    // Both must allow it: the access, and what the person allows today.
    const granted = String(claims.scope ?? "").split(" ");
    (req as V1Request).caller = {
        userId: claims.sub,
        canWrite: granted.includes(WRITE) && consent.scopes.includes(WRITE),
        actor: { channel: "mcp", tokenId: consent.id, tokenName: consent.name ?? hostOf(claims.azp), client: null },
    };
    next();
}

const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : url);

export async function listConnections(userId: string) {
    const rows = await db.select({ consent: oauthConsent, name: oauthClient.name })
        .from(oauthConsent)
        .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
        .where(eq(oauthConsent.userId, userId))
        .orderBy(desc(oauthConsent.createdAt));
    return {
        items: rows.map(({ consent, name }) => ({
            id: consent.id,
            name: name ?? hostOf(consent.clientId),
            host: hostOf(consent.clientId),
            access: consent.scopes.includes(WRITE) ? "write" as const : "read" as const,
            createdAt: consent.createdAt!.toISOString(),
        })),
    };
}

/** Removes an application's consent and everything it holds; without `id`, every application's. */
export async function removeConnections(tx: any, userId: string, id?: string): Promise<number> {
    const gone: { clientId: string }[] = await tx.delete(oauthConsent)
        .where(and(eq(oauthConsent.userId, userId), id === undefined ? undefined : eq(oauthConsent.id, id)))
        .returning({ clientId: oauthConsent.clientId });
    const clients = gone.map((c) => c.clientId);
    for (const table of [oauthAccessToken, oauthRefreshToken]) {
        await tx.delete(table).where(and(eq(table.userId, userId), id === undefined ? undefined : inArray(table.clientId, clients)));
    }
    return gone.length;
}

export async function revokeConnection(userId: string, id: string) {
    const gone = await db.transaction((tx) => removeConnections(tx, userId, id));
    if (gone === 0) throw new ApiError(404, "not_found", "No such connection.");
    return { ok: true as const };
}

/** Expired accesses and used client assertions: the plugin never removes them. */
export async function purgeOAuth() {
    const now = new Date();
    for (const table of [oauthAccessToken, oauthRefreshToken, oauthClientAssertion]) {
        await db.delete(table).where(lt(table.expiresAt, now));
    }
}
