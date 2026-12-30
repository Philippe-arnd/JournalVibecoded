import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./auth";
import archiveRouter from "./routes/archive";
import entriesRouter from "./routes/entries";
import { lensRequests, lensErrors } from "./openlens";
import { ALLOWED_ORIGINS } from "./origins";
import { pingDb } from "./db";
import { assertEncryptionConfigured } from "./crypto/entryCrypto";
import { schedulePurge } from "./entries/maintenance";
import { mcp } from "./mcp";
import { v1 } from "./v1";
import { v1Errors } from "./v1/errors";
import { DRAIN_MS, INFLIGHT_WAIT_MS, isDraining, startDraining, trackInflight, waitForIdle } from "./lifecycle";

const app = express();

app.set('trust proxy', true);
app.disable('x-powered-by');

// While draining (SIGTERM), close each connection after its response so no idle keep-alive
// socket from the proxy is cut under a request at close time.
app.use(trackInflight);
app.use((_req, res, next) => {
    if (isDraining()) res.set("Connection", "close");
    next();
});

// API responses are JSON or audio bytes, never pages: nothing may sniff, frame or embed them.
app.use((_req, res, next) => {
    res.set({
        "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
        "Cross-Origin-Resource-Policy": "same-site",
    });
    next();
});

// OpenLens route stats and runtime health: first, so every request counts
app.use(lensRequests());

const allowedHeaders = ["Content-Type", "Authorization", "X-Client", "traceparent", "tracestate", "baggage", "x-openlens-session"];
const appCors = {
    origin: ALLOWED_ORIGINS,
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders,
    // A save sent while the page closes must not wait for a new preflight.
    maxAge: 600,
};
// Any site may call /api/v1 with a token, never with the app's cookies.
const tokenCors = { origin: "*", methods: appCors.methods, allowedHeaders, exposedHeaders: ["Retry-After"], maxAge: 600 };
app.use(cors<express.Request>((req, done) => {
    const origin = req.headers.origin;
    const open = req.path.startsWith("/api/v1/") && !!origin && !ALLOWED_ORIGINS.includes(origin);
    done(null, open ? tokenCors : appCors);
}));

// Before express.json below, like the archive: they parse a body once they know who sends it.
app.use("/api/v1", v1);
app.all("/mcp", ...mcp, v1Errors);

// Before express.json below: an imported day can be larger than its limit, and this router only
// parses a body once it knows who is sending it.
app.use("/api/archive", archiveRouter);

// Raised from the Express default (100kb) to fit base64-encoded voice-note
// recordings (up to 4 sections x ~2MB of encrypted audio, see routes/entries.ts).
app.use(express.json({ limit: "10mb" }));

app.use("/api/auth", (req, res, next) => {
    // Never log req.body here: it carries plaintext passwords (sign-in, sign-up, reset).
    console.log(`Auth Request: ${req.method} ${req.path}`);
    next();
});

// Docker and rolling updates wait on this: a version that cannot reach the database, with the
// app's own role, must not replace the one that serves.
app.get("/health", async (_req, res) => {
    try {
        await pingDb();
        res.status(200).send("OK");
    } catch (error) {
        console.error("[health] database unreachable:", (error as Error).message);
        res.status(503).send("Database unreachable");
    }
});

// Auth routes, and the public documents that tell an MCP client how to connect.
app.all([/^\/api\/auth\/.*/, /^\/\.well-known\/oauth-.*/], toNodeHandler(auth));

app.use("/api/entries", entriesRouter);
// Dictation happens in the browser since 2026-12-30. Older bundles still open somewhere call this:
// on 501 they tell the user that there is no dictation and that the recording is kept. To remove
// once they are gone.
app.post("/api/transcribe", (_req, res) => {
    res.status(501).json({ error: "Dictation happens in the app: update it" });
});

app.all(/.*/, (req, res) => {
    res.status(404).send("Not Found");
});

// OpenLens: errors a route did not catch (after every route)
app.use(lensErrors());

export default app;

if (process.env.NODE_ENV !== "test") {
    // Refuse to start without a valid ENTRY_ENCRYPTION_KEY rather than fail at the first save.
    assertEncryptionConfigured();
    schedulePurge();
    const PORT = process.env.PORT || 3000;
    const server = app.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
    });

    // Node's default keep-alive (5s) is shorter than a proxy's idle timeout (90s for Traefik), which would
    // reuse a socket Node just closed and answer 502.
    server.keepAliveTimeout = 95_000;
    server.headersTimeout = 96_000;

    // Deploys stop the old container with SIGTERM once the new one is healthy, but the proxy
    // keeps routing here until it sees it gone (src/lifecycle.ts). So: keep serving for
    // DRAIN_MS (/health stays 200: uptime probes would count a 503 as downtime), wait for the
    // requests in flight (a whole journal being exported, say), then exit. The listener stays open
    // until the process exits: closing it earlier refuses requests the proxy still sends.
    // 8s + 20s max, under a 30s stop timeout. Ctrl-C (SIGINT, local dev) skips the
    // drain; a second signal exits at once.
    let stopping = false;
    const shutdown = (signal: string) => {
        if (stopping) {
            console.log(`${signal} received again: exiting now`);
            process.exit(1);
        }
        stopping = true;
        const drain = signal === "SIGTERM" ? DRAIN_MS : 0;
        console.log(`${signal} received: serving ${drain}ms more, then waiting for open requests`);
        startDraining();
        setTimeout(async () => {
            server.closeIdleConnections();
            await waitForIdle(INFLIGHT_WAIT_MS);
            console.log("Shutdown: no request left open, exiting");
            process.exit(0);
        }, drain);
    };
    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
}
