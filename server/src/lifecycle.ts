// Shutdown state shared by the health check and the SIGTERM handler.
//
// On a rolling update the platform stops the old container once the new one is
// healthy, but its proxy (Traefik on Coolify) keeps routing to the old one until Docker reports it
// dead (plus a ~2s refresh). A server that stops listening before the process
// exits refuses those requests (502). So on SIGTERM the server keeps serving
// (and listening) for DRAIN_MS, waits for the requests in flight, then exits:
// the listener goes away with the process, when Traefik drops the container.
// /health stays 200 meanwhile: Traefik does not read it, and a 503 would show
// as downtime to uptime probes.
import type { Request, Response, NextFunction } from "express";

let draining = false;
let inflight = 0;

export const isDraining = () => draining;

export function startDraining() {
    draining = true;
}

// Counts the requests being served; first middleware of the app.
export function trackInflight(_req: Request, res: Response, next: NextFunction) {
    inflight++;
    res.once("close", () => inflight--);
    next();
}

export const inflightCount = () => inflight;

// Resolves once no request is in flight, or after maxMs.
export function waitForIdle(maxMs: number, pollMs = 100): Promise<void> {
    const deadline = Date.now() + maxMs;
    return new Promise((resolve) => {
        const check = () => {
            if (inflight <= 0 || Date.now() >= deadline) return resolve();
            setTimeout(check, pollMs);
        };
        check();
    });
}

// The container must get 30s after SIGTERM (stop_grace_period in docker-compose.app.yml). Drain (<= 9s) + in-flight wait
// (a transcription takes up to ~20s) stay under it. A missing or invalid value
// ("8s", "") falls back to the default rather than silently skipping the drain.
const DEFAULT_DRAIN_MS = 8_000;
export const MAX_DRAIN_MS = 9_000;
export const INFLIGHT_WAIT_MS = 20_000;

export function parseDrainMs(raw: string | undefined): number {
    if (raw === undefined || raw.trim() === "") return DEFAULT_DRAIN_MS;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return DEFAULT_DRAIN_MS;
    return Math.min(n, MAX_DRAIN_MS);
}

export const DRAIN_MS = parseDrainMs(process.env.SHUTDOWN_DRAIN_MS);
