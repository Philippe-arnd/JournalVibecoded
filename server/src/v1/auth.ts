import type { NextFunction, Request, Response } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { eq } from "drizzle-orm";
import { auth } from "../auth";
import { db } from "../db";
import { user } from "../db/schema";
import type { Actor } from "../entries/service";
import { ALLOWED_ORIGINS } from "../origins";
import { ApiError } from "./errors";

export type Caller = { userId: string; canWrite: boolean; actor: Actor };
export type V1Request = Request & { caller: Caller };

/** What a client says it is ("X-Client: my-app/1.2"), kept in the activity log. */
export const clientName = (value: string | undefined): string | null =>
    value?.replace(/[^\w .@/()-]/g, "").trim().slice(0, 64) || null;

/**
 * Who is calling: a personal access token if there is an Authorization header, else the browser
 * session. A bad token never falls back to the session.
 */
export async function authenticate(req: Request, res: Response, next: NextFunction) {
    const client = clientName(req.get("x-client"));
    const header = req.get("authorization");
    if (header === undefined) {
        const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
        if (!session) throw new ApiError(401, "unauthorized", 'Sign in, or send "Authorization: Bearer <token>".');
        // Any page can call this API with a token, only the app with the session.
        const origin = req.get("origin");
        if (origin !== undefined && !ALLOWED_ORIGINS.includes(origin)) {
            throw new ApiError(403, "forbidden_origin", "Another site must use a token, not the app's session.");
        }
        (req as V1Request).caller = { userId: session.user.id, canWrite: true, actor: { channel: "web", client } };
        return next();
    }

    const token = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
    const result = token ? await auth.api.verifyApiKey({ body: { key: token } }) : null;
    if ((result?.error as any)?.code === "RATE_LIMITED") {
        res.set("Retry-After", "60");
        throw new ApiError(429, "rate_limited", "Too many requests with this token: wait a minute.");
    }
    const key: any = result?.valid ? result.key : null;
    const [owner] = key ? await db.select({ on: user.externalAccess }).from(user).where(eq(user.id, key.referenceId)) : [];
    if (!owner?.on) {
        res.set("WWW-Authenticate", "Bearer");
        throw new ApiError(401, "unauthorized", "This token is unknown, revoked or expired.");
    }
    (req as V1Request).caller = {
        userId: key.referenceId,
        canWrite: key.permissions?.entries?.includes("write") === true,
        actor: { channel: "token", tokenId: key.id, tokenName: key.name, client },
    };
    next();
}

export type Access = "read" | "write" | "session";

/** `access` of an operation: read, write, or session (never a token). */
export const allow = (access: Access) => (req: Request, _res: Response, next: NextFunction) => {
    const { actor, canWrite } = (req as V1Request).caller;
    if (access === "session" && actor.channel !== "web") {
        throw new ApiError(403, "session_required", "Only a signed-in person can do this, in the app.");
    }
    if (access === "write" && !canWrite) {
        throw new ApiError(403, "read_only_token", "This token can only read. Create one with write access.");
    }
    next();
};
