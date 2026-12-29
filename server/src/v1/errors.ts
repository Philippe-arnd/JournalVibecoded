import type { NextFunction, Request, Response } from "express";
import { lensCapture } from "../openlens";

/**
 * An error the client can act on: a stable `code` to branch on and a `message` that says how to fix
 * the request. Never put journal text in the message.
 */
export class ApiError extends Error {
    constructor(readonly status: number, readonly code: string, message: string, readonly extra?: object) {
        super(message);
    }
}

const body = (code: string, message: string, extra?: object) => ({ error: { code, message, ...extra } });

/** Last middleware of the v1 router and of /mcp. */
export function v1Errors(err: any, req: Request, res: Response, next: NextFunction) {
    if (res.headersSent) return next(err);
    if (err instanceof ApiError) return res.status(err.status).json(body(err.code, err.message, err.extra));
    if (err.type === "entity.too.large") {
        return res.status(413).json(body("too_large", `The request is larger than ${Math.round(err.limit / 1024 / 1024)} MB.`));
    }
    if (err.type === "entity.parse.failed") return res.status(400).json(body("invalid_json", "The request body is not valid JSON."));
    if (err.type && err.status >= 400 && err.status < 500) return res.status(err.status).json(body("bad_request", "The request body cannot be read."));
    const cause = err.cause ?? err;
    // The account was deleted meanwhile: the foreign key to "user" refuses the write.
    if (cause.code === "23503") return res.status(401).json(body("unauthorized", "This account no longer exists."));
    // Two requests with the same idempotency key at the same instant, on two different days.
    if (cause.code === "23505") return res.status(409).json(body("conflict", "Another request did this at the same time. Read again, then retry."));
    // A failed query's message holds its parameters: only its cause is logged.
    console.error(`v1 ${req.method} ${req.route?.path ?? ""}:`, cause.message);
    lensCapture(err, req);
    res.status(500).json(body("internal", "Something went wrong on our side. Try again."));
}
