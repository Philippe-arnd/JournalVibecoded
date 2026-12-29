// A whole instance for integration tests: the real app and real sign-in, on an empty in-memory
// Postgres (PGlite) with every migration applied. No Docker. PGlite has one role, a superuser:
// row level security is not covered here but by scripts/test-rls.ts, on a real Postgres in CI.
import { randomBytes } from 'crypto';
import type { AddressInfo } from 'net';
import { vi } from 'vitest';
import { startMemoryDb } from '../../../scripts/memory-db';

const realFetch = globalThis.fetch; // tests replace the global one
export const PASSWORD = 'correct horse battery';

/** Starts an instance with its own database and its own ENTRY_ENCRYPTION_KEY. */
export async function startInstance(env: Record<string, string> = {}) {
    const { pg, url, stop } = await startMemoryDb();
    vi.stubEnv('DATABASE_URL', url);
    vi.stubEnv('DATABASE_ADMIN_URL', url);
    vi.stubEnv('ENTRY_ENCRYPTION_KEY', randomBytes(32).toString('base64'));
    vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-of-more-than-32-characters');
    vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
    vi.stubEnv('SMTP_HOST', '');
    vi.stubEnv('RESEND_API_KEY', 're_test');
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    // Fresh modules: the encryption key and the database settings are read once.
    vi.resetModules();
    const { default: app } = await import('../../server');
    const crypto = await import('../../crypto/entryCrypto');
    const { db, adminDb } = await import('../../db');
    // One connection each: pglite-socket shares one session between all of them, and a new
    // connection opened while others are busy sometimes gets an empty answer.
    for (const { $client } of [db, adminDb]) ($client as any).options.max = 1;
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const post = (route: string, body: object) => realFetch(`${origin}/api/auth${route}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' }, body: JSON.stringify(body),
    });

    async function callV1(method: string, route: string, headers: Record<string, string>, body?: object) {
        const response = await realFetch(`${origin}/api/v1${route}`, {
            method, headers: { ...headers, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body),
        });
        return { status: response.status, headers: response.headers, body: await response.json() as any };
    }

    return {
        app, pg, crypto, origin, url, post,
        /** A signed-in user: a fetch that sends the session cookie, and the user id. */
        async signUp(email = `${randomBytes(4).toString('hex')}@example.com`) {
            const created = await post('/sign-up/email', { email, password: PASSWORD, name: 'Test' });
            if (!created.ok) throw new Error(`sign-up: ${created.status} ${await created.text()}`);
            await pg.query('UPDATE "user" SET email_verified = true WHERE email = $1', [email]);
            const signedIn = await post('/sign-in/email', { email, password: PASSWORD });
            if (!signedIn.ok) throw new Error(`sign-in: ${signedIn.status} ${await signedIn.text()}`);
            const cookie = signedIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
            const id: string = (await signedIn.json()).user.id;
            const request = (route: string, init: RequestInit = {}) =>
                realFetch(origin + route, { ...init, headers: { ...(init.headers as any), Cookie: cookie } });
            /** A v1 call as the web app makes it: { status, body }. */
            const v1 = (method: string, route: string, body?: object) => callV1(method, route, { Cookie: cookie, Origin: 'http://localhost:5173' }, body);
            return {
                id, email, fetch: request, v1,
                /** Turns external access on, and gives a token and the v1 calls made with it. */
                async token(access: 'read' | 'write' = 'write', name = 'script') {
                    await v1('PUT', '/external-access', { enabled: true });
                    const { status, body: created } = await v1('POST', '/tokens', { name, access, expiresInDays: null });
                    if (status !== 201) throw new Error(`token: ${status} ${JSON.stringify(created)}`);
                    const call = (method: string, route: string, body?: object) =>
                        callV1(method, route, { Authorization: `Bearer ${created.token}` }, body);
                    return { id: created.id as string, token: created.token as string, v1: call };
                },
            };
        },
        async stop() {
            server.closeAllConnections();
            await new Promise((resolve) => server.close(resolve));
            await (db.$client as any).end();
            await (adminDb.$client as any).end();
            await stop();
        },
    };
}
