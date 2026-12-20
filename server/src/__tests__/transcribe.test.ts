import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../utils/send-email', () => ({
    sendEmail: vi.fn().mockResolvedValue({ id: 'test-id' })
}));

// Each test gets its own user id so the in-memory per-user rate limiter, which
// persists across tests with the router module, doesn't leak between them.
let currentUserId = 'user-1';
vi.mock('../middleware/auth', () => ({
    requireAuth: (req: any, _res: any, next: any) => {
        req.session = { user: { id: currentUserId } };
        next();
    }
}));

import request from 'supertest';
import app from '../server';

const AUDIO = Buffer.from('fake-opus-bytes');

function mockWhisper(response: Partial<Response> | Error) {
    const fetchMock = vi.fn();
    if (response instanceof Error) fetchMock.mockRejectedValue(response);
    else fetchMock.mockResolvedValue(response);
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
}

const okWhisper = (text: string) => ({
    ok: true,
    status: 200,
    json: async () => ({ text })
}) as any;

beforeEach(() => {
    currentUserId = `user-${Math.random()}`;
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('POST /api/transcribe', () => {
    it('returns the transcription text from the whisper service', async () => {
        mockWhisper(okWhisper('  Bonjour le journal.  '));

        const response = await request(app)
            .post('/api/transcribe')
            .set('Content-Type', 'audio/webm')
            .send(AUDIO);

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ text: 'Bonjour le journal.' });
    });

    it('forwards the audio to whisper as a transcribe task in the configured language', async () => {
        const fetchMock = mockWhisper(okWhisper('ok'));

        await request(app).post('/api/transcribe').set('Content-Type', 'audio/webm').send(AUDIO);

        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toMatch(/\/v1\/audio\/transcriptions$/);
        expect(init.body).toBeInstanceOf(FormData);
        expect(init.body.get('file')).toBeInstanceOf(Blob);
        expect(init.body.get('language')).toBe('fr');
    });

    it('enables the VAD filter so trailing silence never reaches the decoder', async () => {
        const fetchMock = mockWhisper(okWhisper('ok'));

        await request(app).post('/api/transcribe').set('Content-Type', 'audio/webm').send(AUDIO);

        expect(fetchMock.mock.calls[0][1].body.get('chunking_strategy')).toBe('auto');
    });

    it('strips a hallucinated Amara.org subtitle credit from the end of the text', async () => {
        mockWhisper(okWhisper("Journée à Lyon, GO NO GO l'après-midi. Sous-titres réalisés par la communauté d'Amara.org"));

        const response = await request(app)
            .post('/api/transcribe')
            .set('Content-Type', 'audio/webm')
            .send(AUDIO);

        expect(response.body).toEqual({ text: "Journée à Lyon, GO NO GO l'après-midi." });
    });

    it('returns an empty string when the whole transcription is a hallucination', async () => {
        mockWhisper(okWhisper("Sous-titres réalisés par la communauté d'Amara.org"));

        const response = await request(app)
            .post('/api/transcribe')
            .set('Content-Type', 'audio/webm')
            .send(AUDIO);

        expect(response.body).toEqual({ text: '' });
    });

    it('keeps a stock phrase that appears mid-sentence', async () => {
        mockWhisper(okWhisper("J'ai dit merci d'avoir regardé cette vidéo à Yann, puis on a déjeuné."));

        const response = await request(app)
            .post('/api/transcribe')
            .set('Content-Type', 'audio/webm')
            .send(AUDIO);

        expect(response.body.text).toContain("merci d'avoir regardé cette vidéo");
    });

    it('rejects an empty body', async () => {
        const fetchMock = mockWhisper(okWhisper('ok'));

        const response = await request(app)
            .post('/api/transcribe')
            .set('Content-Type', 'audio/webm')
            .send(Buffer.alloc(0));

        expect(response.status).toBe(400);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('returns 502 when the whisper service errors', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        mockWhisper({ ok: false, status: 500 } as any);

        const response = await request(app)
            .post('/api/transcribe')
            .set('Content-Type', 'audio/webm')
            .send(AUDIO);

        expect(response.status).toBe(502);
    });

    it('returns 504 when the whisper service times out', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const timeout = new Error('timed out');
        timeout.name = 'TimeoutError';
        mockWhisper(timeout);

        const response = await request(app)
            .post('/api/transcribe')
            .set('Content-Type', 'audio/webm')
            .send(AUDIO);

        expect(response.status).toBe(504);
    });

    it('forwards a supported language chosen by the client', async () => {
        const fetchMock = mockWhisper(okWhisper('ok'));

        await request(app)
            .post('/api/transcribe?language=it')
            .set('Content-Type', 'audio/webm')
            .send(AUDIO);

        expect(fetchMock.mock.calls[0][1].body.get('language')).toBe('it');
    });

    it('omits the language parameter entirely when asked to auto-detect', async () => {
        const fetchMock = mockWhisper(okWhisper('ok'));

        await request(app)
            .post('/api/transcribe?language=auto')
            .set('Content-Type', 'audio/webm')
            .send(AUDIO);

        expect(fetchMock.mock.calls[0][1].body.has('language')).toBe(false);
    });

    it('rejects a language outside the allowlist instead of forwarding it', async () => {
        const fetchMock = mockWhisper(okWhisper('ok'));

        const response = await request(app)
            .post('/api/transcribe?language=klingon')
            .set('Content-Type', 'audio/webm')
            .send(AUDIO);

        expect(response.status).toBe(400);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('forwards the previous text of the same recording as the prompt, in the body only', async () => {
        const fetchMock = mockWhisper(okWhisper('ok'));

        await request(app)
            .post(`/api/transcribe?prompt=${encodeURIComponent("J'ai parlé de l'été")}`)
            .set('Content-Type', 'audio/webm')
            .send(AUDIO);

        const [url, init] = fetchMock.mock.calls[0];
        expect(init.body.get('prompt')).toBe("J'ai parlé de l'été");
        // Whisper's access log prints the URL: the transcript must never be in it.
        expect(url).not.toContain('?');
    });

    it('sends no prompt for a first segment, and caps a long one', async () => {
        const fetchMock = mockWhisper(okWhisper('ok'));

        await request(app).post('/api/transcribe').set('Content-Type', 'audio/webm').send(AUDIO);
        expect(fetchMock.mock.calls[0][1].body.has('prompt')).toBe(false);

        await request(app)
            .post(`/api/transcribe?prompt=${'a'.repeat(2000)}`)
            .set('Content-Type', 'audio/webm')
            .send(AUDIO);
        const forwarded = fetchMock.mock.calls[1][1].body.get('prompt');
        expect(forwarded).toHaveLength(500);
    });

    it('rate-limits a user hammering the CPU-bound endpoint', async () => {
        mockWhisper(okWhisper('ok'));

        const send = () => request(app)
            .post('/api/transcribe')
            .set('Content-Type', 'audio/webm')
            .send(AUDIO);

        for (let i = 0; i < 30; i++) {
            expect((await send()).status).toBe(200);
        }
        expect((await send()).status).toBe(429);
    });
});
