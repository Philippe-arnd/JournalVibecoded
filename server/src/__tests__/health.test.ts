import { describe, it, expect, vi } from 'vitest';

vi.mock('../utils/send-email', () => ({
    sendEmail: vi.fn().mockResolvedValue({ id: 'test-id' })
}));

const { pingDb } = vi.hoisted(() => ({ pingDb: vi.fn() }));
vi.mock('../db', async (importOriginal) => ({ ...(await importOriginal<typeof import('../db')>()), pingDb }));

import request from 'supertest';
import app from '../server';

describe('Server Health', () => {
    it('should return OK for /health', async () => {
        const response = await request(app).get('/health');
        expect(response.status).toBe(200);
        expect(response.text).toBe('OK');
        expect(pingDb).toHaveBeenCalledOnce();
    });

    // A new version that cannot reach the database must never replace the one that serves.
    it('should answer 503 when the database is unreachable', async () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
        pingDb.mockRejectedValueOnce(new Error('ECONNREFUSED'));
        const response = await request(app).get('/health');
        expect(response.status).toBe(503);
        spy.mockRestore();
    });

    it('should log auth requests', async () => {
        const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
        await request(app).get('/api/auth/test');
        expect(spy).toHaveBeenCalledWith(expect.stringContaining('Auth Request: GET /test'));
        spy.mockRestore();
    });

    it('should never log auth request bodies (plaintext passwords)', async () => {
        const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
        await request(app)
            .post('/api/auth/sign-in/email')
            .send({ email: 'someone@example.com', password: 'hunter2-should-not-leak' });
        const logged = JSON.stringify(spy.mock.calls);
        expect(logged).toContain('Auth Request: POST /sign-in/email');
        expect(logged).not.toContain('hunter2-should-not-leak');
        spy.mockRestore();
    });

    it('should return 404 for unknown routes', async () => {
        const response = await request(app).get('/api/unknown');
        expect(response.status).toBe(404);
    });
});

describe('Server Health while draining', () => {
    it('stays OK but closes the connection after SIGTERM', async () => {
        const { startDraining } = await import('../lifecycle');
        startDraining();
        const response = await request(app).get('/health');
        expect(response.status).toBe(200);
        expect(response.headers.connection).toBe('close');
    });
});
