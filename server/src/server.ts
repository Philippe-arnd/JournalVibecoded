import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./auth";
import entriesRouter from "./routes/entries";
import transcribeRouter from "./routes/transcribe";
import { lensRequests, lensErrors } from "./openlens";
import { LOCAL_DEV_ORIGINS } from "./origins";
import { assertEncryptionConfigured } from "./crypto/entryCrypto";

const app = express();

app.set('trust proxy', true);
app.disable('x-powered-by');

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

const allowedOrigins = [process.env.CLIENT_URL, ...LOCAL_DEV_ORIGINS].filter(Boolean) as string[];

app.use(cors({
    origin: allowedOrigins,
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Cookie", "traceparent", "tracestate", "baggage", "x-openlens-session"]
}));

// Raised from the Express default (100kb) to fit base64-encoded voice-note
// recordings (up to 4 sections x ~2MB of encrypted audio, see routes/entries.ts).
app.use(express.json({ limit: "10mb" }));

app.use("/api/auth", (req, res, next) => {
    // Never log req.body here: it carries plaintext passwords (sign-in, sign-up, reset).
    console.log(`Auth Request: ${req.method} ${req.path}`);
    next();
});

app.get("/health", (req, res) => {
    res.status(200).send("OK");
});

app.all(/^\/api\/auth\/.*/, toNodeHandler(auth));

app.use("/api/entries", entriesRouter);
// Raw audio body, parsed inside the router — express.json above only claims
// application/json, so the recording passes through untouched.
app.use("/api/transcribe", transcribeRouter);

app.all(/.*/, (req, res) => {
    res.status(404).send("Not Found");
});

// OpenLens: errors a route did not catch (after every route)
app.use(lensErrors());

export default app;

if (process.env.NODE_ENV !== "test") {
    // Refuse to start without a valid ENTRY_ENCRYPTION_KEY rather than fail at the first save.
    assertEncryptionConfigured();
    const PORT = process.env.PORT || 3000;
    const server = app.listen(PORT, () => {
        console.log(`Server running on port ${PORT}`);
    });

    // Deploys stop the old container with SIGTERM once traffic has moved to the new one.
    // Finish what is in flight (a transcription takes up to ~20s) instead of cutting it:
    // stop accepting, let open requests end, then exit. Hard exit after 25s, under the
    // 30s stop grace period (docker-compose stop_grace_period / Coolify stop timeout).
    let stopping = false;
    const shutdown = (signal: string) => {
        if (stopping) return;
        stopping = true;
        console.log(`${signal} received: draining connections`);
        server.close(() => {
            console.log("Server closed");
            process.exit(0);
        });
        server.closeIdleConnections();
        setTimeout(() => {
            console.warn("Drain timeout: exiting with requests still open");
            process.exit(0);
        }, 25_000).unref();
    };
    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
}
