// Server errors and route stats must never carry the account (#352): the real SDK runs against a
// fake OpenLens, and everything it sends is read back.
import { createServer } from 'http';
import { gunzipSync } from 'zlib';
import { once } from 'events';
import type { AddressInfo } from 'net';
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { DrizzleQueryError } from 'drizzle-orm';

const USER = 'user-4f2a-secret-id';

describe('OpenLens on the server', () => {
    it('sends errors without the user id', async () => {
        const received: string[] = [];
        const server = createServer(async (req, res) => {
            const chunks: Buffer[] = [];
            for await (const chunk of req) chunks.push(chunk);
            const body = Buffer.concat(chunks);
            received.push(req.url + (req.headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body).toString());
            res.end('{}');
        }).listen(0, '127.0.0.1');
        await once(server, 'listening');
        vi.stubEnv('NODE_ENV', 'production');
        vi.stubEnv('OPENLENS_HOST', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
        vi.stubEnv('OPENLENS_KEY', 'pk_test');
        vi.resetModules();
        try {
            const { lens, lensRequests, lensErrors, lensCapture } = await import('../openlens');
            const app = express();
            app.use(lensRequests());
            app.use((req: any, _res, next) => {
                req.session = { user: { id: USER } }; // as requireAuth does
                next();
            });
            app.get('/caught', (req, res) => { lensCapture(new Error('caught one'), req); res.status(500).end(); });
            app.get('/thrown', () => { throw new Error('thrown one'); });
            app.get('/query', (req, res) => {
                lensCapture(new DrizzleQueryError('select 1', [USER], new Error('connection refused')), req);
                res.status(500).end();
            });
            app.use(lensErrors());
            app.use((_err: any, _req: any, res: any, _next: any) => res.status(500).end());
            await request(app).get('/caught').set('x-openlens-session', 'old-session');
            await request(app).get('/thrown');
            await request(app).get('/query');
            await lens!.shutdown();
            const all = received.join('\n');
            expect(all).toMatch(/caught one/);
            expect(all).toMatch(/thrown one/);
            expect(all).toMatch(/connection refused/);
            expect(all).not.toContain(USER);
        } finally {
            vi.unstubAllEnvs();
            server.close();
        }
    }, 20_000);
});
