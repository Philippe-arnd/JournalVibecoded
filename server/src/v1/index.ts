// The versioned API, /api/v1. Changes within v1 are additive only: see docs/api.md. Its operations
// are listed in operations.ts.
import express, { type NextFunction, type Request, type Response } from "express";
import type { z } from "zod";
import { withRLS } from "../db";
import type { Ctx } from "../entries/service";
import { allow, authenticate, type V1Request } from "./auth";
import { ApiError, v1Errors } from "./errors";
import { openapi } from "./openapi";
import { operations, type Operation } from "./operations";

// ['sections', 'gratitude'] -> 'sections.gratitude'
const pathOf = (path: PropertyKey[]) =>
    path.reduce<string>((out, key) => (typeof key === "number" ? `${out}[${key}]` : out ? `${out}.${String(key)}` : String(key)), "");

function check(schema: z.ZodType, value: unknown, where: string) {
    const result = schema.safeParse(value);
    if (result.success) return result.data;
    const [issue] = result.error.issues;
    throw new ApiError(400, "invalid_request", `${pathOf(issue.path) || where}: ${issue.message}. See /llms.txt.`);
}

// The body is read once the caller is known: a token gets a much smaller limit than the web app.
const tokenBody = express.json({ limit: "1mb" });
const sessionBody = express.json({ limit: "10mb" });
const parseBody = (req: Request, res: Response, next: NextFunction) =>
    ((req as V1Request).caller.actor.channel === "web" ? sessionBody : tokenBody)(req, res, next);

const respond = (op: Operation) => async (req: Request, res: Response) => {
    const { userId, actor } = (req as V1Request).caller;
    const ctx: Ctx = { userId, actor };
    const valid = {
        params: op.params && check(op.params, req.params, "address"),
        query: op.query && check(op.query, req.query, "query"),
        body: op.body && check(op.body, req.body, "body"),
    } as any;
    const answer = op.account ? await op.account(userId, valid) : await withRLS(userId, async (tx) => op.run!({ tx, ctx, ...valid }));
    // The documented shape is checked under test.
    if (process.env.NODE_ENV === "test") op.answer.strict().parse(answer);
    res.status(op.status ?? 200).json(answer);
};

export const v1 = express.Router();

let spec: object | undefined;
v1.get("/openapi.json", (_req, res) => { res.json(spec ??= openapi()); });

// Answers hold the journal: never kept by a cache.
v1.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});
v1.use(authenticate);
for (const op of operations) {
    const steps = op.body ? [allow(op.access), parseBody] : [allow(op.access)];
    v1[op.method](op.path.replace(/\{(\w+)\}/g, ":$1"), ...steps, respond(op));
}
v1.use(() => {
    throw new ApiError(404, "not_found", "No such operation. See /api/v1/openapi.json.");
});
v1.use(v1Errors);
