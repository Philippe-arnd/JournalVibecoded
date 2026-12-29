// The v1 API, one entry per operation. The router (index.ts) and the OpenAPI file (openapi.ts) are
// both made from this list, so they cannot disagree.
//
// access: 'read' (any token or session), 'write' (session or write token), 'session' (a signed-in
// person, never a token). `run` works inside withRLS; `account` without a transaction, for tokens.
import type { z } from "zod";
import { ACTIVITY_DAYS, TRASH_DAYS } from "../entries/maintenance";
import * as service from "../entries/service";
import { listConnections, revokeConnection } from "../oauth";
import type { Access } from "./auth";
import { ApiError } from "./errors";
import * as s from "./schemas";
import * as tokens from "./tokens";

type Valid = { params: any; query: any; body: any };
export type Operation = {
    id: string;
    method: "get" | "post" | "put" | "patch" | "delete";
    path: string;
    access: Access;
    summary: string;
    description?: string;
    params?: z.ZodObject;
    query?: z.ZodObject;
    body?: z.ZodObject;
    status?: number;
    answer: z.ZodObject;
    run?: (args: Valid & { tx: any; ctx: service.Ctx }) => unknown;
    account?: (userId: string, args: Valid) => unknown;
};

const TITLES: Record<service.Section, string> = { professional: "Professional", personal: "Personal", learning: "Learning", gratitude: "Gratitude" };

export const operations: Operation[] = [
    {
        id: "getMeta", method: "get", path: "/meta", access: "read",
        summary: "Sections and limits",
        answer: s.meta,
        run: () => ({
            sections: service.SECTION_NAMES.map((id) => ({ id, title: TITLES[id] })),
            limits: { appendLength: s.MAX_APPEND, trashDays: TRASH_DAYS, activityDays: ACTIVITY_DAYS, tokens: tokens.MAX_TOKENS },
        }),
    },
    {
        id: "listEntries", method: "get", path: "/entries", access: "read",
        summary: "List or search entries, last day first",
        query: s.listQuery, answer: s.entryList,
        run: ({ tx, ctx, query }) => service.listEntries(tx, ctx, query),
    },
    {
        id: "getEntry", method: "get", path: "/entries/{date}", access: "read",
        summary: "Read a day",
        description: "404 when nothing is written that day.",
        params: s.dayParams, query: s.readQuery, answer: s.entry,
        run: ({ tx, ctx, params, query }) => service.getEntry(tx, ctx, params.date, query.format),
    },
    {
        id: "saveEntry", method: "patch", path: "/entries/{date}", access: "write",
        summary: "Write sections of a day",
        description: "Creates the day if needed. To add a line, use append: it cannot erase anything.",
        params: s.dayParams, body: s.saveEntry, answer: s.entry,
        run: ({ tx, ctx, params, body }) => service.saveEntry(tx, ctx, params.date, body.sections, body),
    },
    {
        id: "deleteEntry", method: "delete", path: "/entries/{date}", access: "write",
        summary: "Move a day to the trash, recordings included",
        description: `The person can bring it back in the app for ${TRASH_DAYS} days.`,
        params: s.dayParams, answer: s.deleted,
        async run({ tx, ctx, params }) {
            if (!(await service.deleteDay(tx, ctx, params.date))) throw new ApiError(404, "not_found", `Nothing is written on ${params.date}.`);
            return { deleted: true };
        },
    },
    {
        id: "appendToEntry", method: "post", path: "/entries/{date}/append", access: "write",
        summary: "Add text at the end of a section",
        description: "Creates the day if needed. Safe to retry with an idempotencyKey.",
        params: s.dayParams, body: s.append, answer: s.appended,
        run: ({ tx, ctx, params, body }) => service.appendToEntry(tx, ctx, params.date, body),
    },
    {
        id: "syncEntries", method: "get", path: "/sync", access: "read",
        summary: "What changed since the last call",
        description: "Without a cursor: the whole journal. Repeat while hasMore is true, then keep the cursor for next time. An entry may come twice.",
        query: s.syncQuery, answer: s.syncAnswer,
        run: ({ tx, ctx, query }) => service.syncEntries(tx, ctx, query),
    },
    {
        id: "getStreak", method: "get", path: "/streak", access: "read",
        summary: "Days written in a row",
        query: s.streakQuery, answer: s.streak,
        run: ({ tx, ctx, query }) => service.getStreak(tx, ctx, query.today),
    },
    {
        id: "exportText", method: "get", path: "/export", access: "read",
        summary: "The text of the whole journal as one file",
        description: "The same journal.json as in the app's export, which can import it. Recordings are listed, not included.",
        answer: s.exportFile,
        run: ({ tx, ctx }) => service.exportText(tx, ctx),
    },
    {
        id: "listTrash", method: "get", path: "/trash", access: "session",
        summary: "Deleted days, last deleted first",
        answer: s.trashList,
        run: ({ tx, ctx }) => service.listTrash(tx, ctx),
    },
    {
        id: "restoreEntry", method: "post", path: "/trash/{id}/restore", access: "session",
        summary: "Bring a deleted day back",
        params: s.trashParams, answer: s.restored,
        run: ({ tx, ctx, params }) => service.restoreDay(tx, ctx, params.id),
    },
    {
        id: "listActivity", method: "get", path: "/activity", access: "session",
        summary: "What tokens and agents did, last first. Never a text",
        query: s.activityQuery, answer: s.activityList,
        run: ({ tx, ctx, query }) => service.listActivity(tx, ctx, query),
    },
    {
        id: "getActivity", method: "get", path: "/activity/{id}", access: "session",
        summary: "What a write changed: the texts before it, and now",
        params: s.activityParams, answer: s.activityDetail,
        run: ({ tx, ctx, params }) => service.getActivity(tx, ctx, params.id),
    },
    {
        id: "undoActivity", method: "post", path: "/activity/{id}/undo", access: "session",
        summary: "Undo a write or a deletion",
        params: s.activityParams, answer: s.restored,
        run: ({ tx, ctx, params }) => service.undoActivity(tx, ctx, params.id),
    },
    {
        id: "getExternalAccess", method: "get", path: "/external-access", access: "session",
        summary: "Whether tokens and connected applications may be used",
        answer: s.externalAccess,
        account: (userId) => tokens.getExternalAccess(userId),
    },
    {
        id: "setExternalAccess", method: "put", path: "/external-access", access: "session",
        summary: "Allow external access, or revoke every token and application",
        body: s.externalAccess, answer: s.externalAccess,
        account: (userId, { body }) => tokens.setExternalAccess(userId, body.enabled),
    },
    {
        id: "listTokens", method: "get", path: "/tokens", access: "session",
        summary: "Your personal access tokens",
        answer: s.tokenList,
        account: (userId) => tokens.listTokens(userId),
    },
    {
        id: "createToken", method: "post", path: "/tokens", access: "session",
        summary: "Create a personal access token",
        body: s.createToken, status: 201, answer: s.createdToken,
        account: (userId, { body }) => tokens.createToken(userId, body),
    },
    {
        id: "revokeToken", method: "delete", path: "/tokens/{id}", access: "session",
        summary: "Revoke a token, at once",
        params: s.tokenParams, answer: s.ok,
        account: (userId, { params }) => tokens.revokeToken(userId, params.id),
    },
    {
        id: "listConnections", method: "get", path: "/connections", access: "session",
        summary: "Applications you connected, such as claude.ai",
        answer: s.connectionList,
        account: (userId) => listConnections(userId),
    },
    {
        id: "revokeConnection", method: "delete", path: "/connections/{id}", access: "session",
        summary: "Disconnect an application, at once",
        params: s.tokenParams, answer: s.ok,
        account: (userId, { params }) => revokeConnection(userId, params.id),
    },
];
