// A whole instance for integration tests: the real app and real sign-in, on an empty in-memory
// Postgres (PGlite) with every migration applied. No Docker. PGlite has one role, a superuser:
// row level security is not covered here but by scripts/test-rls.ts, on a real Postgres in CI.
import path from 'path';
import { randomBytes } from 'crypto';
import type { AddressInfo } from 'net';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { vi } from 'vitest';

const realFetch = globalThis.fetch; // tests replace the global one
export const PASSWORD = 'correct horse battery';

/** Starts an instance with its own database and its own ENTRY_ENCRYPTION_KEY. */
export async function startInstance(env: Record<string, string> = {}) {
    const pg = await PGlite.create();
    await migrate(drizzle(pg), { migrationsFolder: path.join(__dirname, '../../../drizzle') });
    const socket = new PGLiteSocketServer({ db: pg, port: 0, maxConnections: 20 });
    await socket.start();

    const url = `postgresql://postgres@${socket.getServerConn()}/postgres`;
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
            return { id, email, fetch: request };
        },
        async stop() {
            server.closeAllConnections();
            await new Promise((resolve) => server.close(resolve));
            await (db.$client as any).end();
            await (adminDb.$client as any).end();
            await socket.stop();
            await pg.close();
        },
    };
}
