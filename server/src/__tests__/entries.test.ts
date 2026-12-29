import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../server';
import { auth } from '../auth';
import { withRLS } from '../db';
import { isServerEncryptedText, openText, encryptText, sealAudio, openAudio, packAudio } from '../crypto/entryCrypto';

// The client's plain packed audio format: [0][mime length][mime][bytes].
const plainAudio = (bytes: number[]) => Buffer.concat([Buffer.from([0]), packAudio('audio/webm', Buffer.from(bytes))]);

// Mock auth
vi.mock('../auth', () => ({
    auth: {
        api: {
            getSession: vi.fn()
        }
    }
}));

// Mock db
vi.mock('../db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../db')>();
    return {
        ...actual,
        withRLS: vi.fn()
    };
});

// Chainable stand-in for a Drizzle transaction: every builder method returns the builder, and
// awaiting a builder resolves to the next queued result (in await order). `calls` records
// [method, firstArg] for assertions.
function fakeTx(results: any[]) {
    const calls: [string, any][] = [];
    const builder = () => {
        const q: any = {};
        for (const m of ['select', 'from', 'where', 'orderBy', 'insert', 'values', 'onConflictDoUpdate',
            'update', 'set', 'delete', 'returning']) {
            q[m] = vi.fn((arg?: any) => { calls.push([m, arg]); return q; });
        }
        q.then = (resolve: any, reject: any) => Promise.resolve(results.shift()).then(resolve, reject);
        return q;
    };
    const tx: any = {};
    for (const m of ['select', 'insert', 'update', 'delete']) {
        tx[m] = (arg?: any) => builder()[m](arg);
    }
    return { tx, calls };
}

describe('Entries Routes', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    const mockUser = { id: 'user-1', email: 'test@example.com' };
    const mockSession = { user: mockUser };

    it('GET /api/entries should return 401 if unauthorized', async () => {
        (auth.api.getSession as any).mockResolvedValue(null);

        const response = await request(app).get('/api/entries');
        expect(response.status).toBe(401);
    });

    it('GET /api/entries should return entries without audio, with audioSections', async () => {
        (auth.api.getSession as any).mockResolvedValue(mockSession);
        const rows = [
            { id: '1', userId: 'user-1', entryDate: '2026-01-02', professionalRecap: 'Work',
              'legacy:professional_recap_audio': true, 'legacy:personal_recap_audio': false, 'legacy:learning_reflections_audio': false, 'legacy:gratitude_audio': false },
            { id: '2', userId: 'user-1', entryDate: '2026-01-01', professionalRecap: 'More',
              'legacy:professional_recap_audio': false, 'legacy:personal_recap_audio': false, 'legacy:learning_reflections_audio': false, 'legacy:gratitude_audio': false },
        ];
        const { tx, calls } = fakeTx([rows, [{ entryDate: '2026-01-01', section: 'gratitude_audio' }]]);
        (withRLS as any).mockImplementation(async (_userId: string, cb: any) => cb(tx));

        const response = await request(app).get('/api/entries');
        expect(response.status).toBe(200);
        expect(response.body).toEqual([
            { id: '1', userId: 'user-1', entryDate: '2026-01-02', professionalRecap: 'Work', audioSections: ['professional_recap_audio'] },
            { id: '2', userId: 'user-1', entryDate: '2026-01-01', professionalRecap: 'More', audioSections: ['gratitude_audio'] },
        ]);
        expect(withRLS).toHaveBeenCalledWith('user-1', expect.any(Function));
        // The list never selects the audio columns themselves.
        const selected = Object.keys(calls.find(([m]) => m === 'select')![1]);
        expect(selected).not.toContain('professionalRecapAudio');
        expect(selected).not.toContain('gratitudeAudio');
    });

    it('GET /api/entries?sync=1&since= returns changed entries plus every id', async () => {
        (auth.api.getSession as any).mockResolvedValue(mockSession);
        const rows = [{ id: '2', userId: 'user-1', entryDate: '2026-01-02',
            'legacy:professional_recap_audio': false, 'legacy:personal_recap_audio': false, 'legacy:learning_reflections_audio': false, 'legacy:gratitude_audio': false }];
        const { tx } = fakeTx([rows, [], [{ id: '1' }, { id: '2' }]]);
        (withRLS as any).mockImplementation(async (_userId: string, cb: any) => cb(tx));

        const response = await request(app).get('/api/entries?sync=1&since=2026-01-01T00:00:00.000Z');
        expect(response.status).toBe(200);
        expect(response.body.entries).toEqual([{ id: '2', userId: 'user-1', entryDate: '2026-01-02', audioSections: [] }]);
        expect(response.body.ids).toEqual(['1', '2']);
        expect(typeof response.body.serverTime).toBe('string');
    });

    it('GET /api/entries?sync=1 rejects an invalid since', async () => {
        (auth.api.getSession as any).mockResolvedValue(mockSession);
        const response = await request(app).get('/api/entries?sync=1&since=nope');
        expect(response.status).toBe(400);
        expect(withRLS).not.toHaveBeenCalled();
    });

    it('POST /api/entries should create an entry and answer in the list shape', async () => {
        (auth.api.getSession as any).mockResolvedValue(mockSession);
        const saved = { id: '1', userId: 'user-1', entryDate: '2026-01-01', professionalRecap: 'New work',
            'legacy:professional_recap_audio': false, 'legacy:personal_recap_audio': false, 'legacy:learning_reflections_audio': false, 'legacy:gratitude_audio': false };
        // upsert, then the list query and its audio query
        const { tx, calls } = fakeTx([undefined, [saved], []]);
        (withRLS as any).mockImplementation(async (_userId: string, cb: any) => cb(tx));

        const response = await request(app)
            .post('/api/entries')
            .send({ entry_date: '2026-01-01', professional_recap: 'New work' });

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ id: '1', userId: 'user-1', entryDate: '2026-01-01', professionalRecap: 'New work', audioSections: [] });
        // Stored sealed with the server key, never in clear.
        const inserted = calls.find(([m]) => m === 'values')![1];
        expect(isServerEncryptedText(inserted.professionalRecap)).toBe(true);
        expect(openText(inserted.professionalRecap)).toBe('New work');
    });

    it('POST /api/entries stores text in the stored format as ordinary text', async () => {
        (auth.api.getSession as any).mockResolvedValue(mockSession);
        const { tx, calls } = fakeTx([undefined, [], []]);
        (withRLS as any).mockImplementation(async (_userId: string, cb: any) => cb(tx));

        const text = encryptText('something else');
        const response = await request(app)
            .post('/api/entries')
            .send({ entry_date: '2026-01-01', gratitude: text, ai_feedback: text });

        expect(response.status).toBe(200);
        const inserted = calls.find(([m]) => m === 'values')![1];
        expect(openText(inserted.gratitude)).toBe(text);
        expect(openText(inserted.aiFeedback)).toBe(text);
    });

    it('POST /api/entries rejects a legacy recording that is not a data URL', async () => {
        (auth.api.getSession as any).mockResolvedValue(mockSession);

        const response = await request(app)
            .post('/api/entries')
            .send({ entry_date: '2026-01-01', gratitude_audio: encryptText('data:audio/webm;base64,AAAA') });

        expect(response.status).toBe(400);
        expect(withRLS).not.toHaveBeenCalled(); // the text is not half saved
    });

    it('POST /api/entries moves legacy audio fields from older clients to entry_audio', async () => {
        (auth.api.getSession as any).mockResolvedValue(mockSession);
        // entry upsert, audio upsert, legacy column clear, list, list audio
        const { tx, calls } = fakeTx([undefined, undefined, undefined, [], []]);
        (withRLS as any).mockImplementation(async (_userId: string, cb: any) => cb(tx));

        const audio = 'data:audio/webm;base64,ZmFrZS1hdWRpby1kYXRh';
        const response = await request(app)
            .post('/api/entries')
            .send({ entry_date: '2026-01-01', professional_recap_audio: audio });

        expect(response.status).toBe(200);
        const stored = calls.filter(([m]) => m === 'values').map(([, v]) => v).find((v) => v.section)!;
        expect(stored.section).toBe('professional_recap_audio');
        expect(stored.data[0]).toBe(0x81);
        expect([...openAudio(stored.data)]).toEqual([...plainAudio([...Buffer.from('fake-audio-data')])]);
        const sets = calls.filter(([m]) => m === 'set').map(([, v]) => v);
        expect(sets.some((v) => v.professionalRecapAudio === null)).toBe(true);
        expect(sets.every((v) => v.professionalRecapAudio !== audio)).toBe(true);
    });

    it('POST /api/entries should reject an oversized audio field', async () => {
        (auth.api.getSession as any).mockResolvedValue(mockSession);

        const response = await request(app)
            .post('/api/entries')
            .send({ gratitude_audio: 'a'.repeat(2_000_001) });

        expect(response.status).toBe(400);
        expect(response.body.error).toMatch(/gratitude_audio/);
        expect(withRLS).not.toHaveBeenCalled();
    });

    it('DELETE /api/entries/:id deletes the entry and that day\'s recordings', async () => {
        (auth.api.getSession as any).mockResolvedValue(mockSession);
        const { tx, calls } = fakeTx([[{ entryDate: '2026-01-01' }], undefined]);
        (withRLS as any).mockImplementation(async (_userId: string, cb: any) => cb(tx));

        const response = await request(app).delete('/api/entries/1');
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ success: true });
        expect(calls.filter(([m]) => m === 'delete')).toHaveLength(2);
    });

    describe('audio', () => {
        it('PUT stores raw bytes and clears the legacy column', async () => {
            (auth.api.getSession as any).mockResolvedValue(mockSession);
            const { tx, calls } = fakeTx([undefined, undefined]);
            (withRLS as any).mockImplementation(async (_userId: string, cb: any) => cb(tx));

            const bytes = plainAudio([1, 2, 3, 4]);
            const response = await request(app)
                .put('/api/entries/audio/2026-01-01/gratitude_audio')
                .set('Content-Type', 'application/octet-stream')
                .send(bytes);

            expect(response.status).toBe(200);
            const values = calls.find(([m]) => m === 'values')![1];
            expect(values.data[0]).toBe(0x81); // sealed by the server
            expect(Buffer.compare(openAudio(values.data), bytes)).toBe(0);
            expect(values.section).toBe('gratitude_audio');
            expect(calls.find(([m]) => m === 'onConflictDoUpdate')![1].set.data).toBe(values.data);
            const legacyClear = calls.find(([m]) => m === 'set')![1];
            expect(legacyClear.gratitudeAudio).toBeNull();
        });

        it('PUT rejects a payload that is not in the client format', async () => {
            (auth.api.getSession as any).mockResolvedValue(mockSession);
            const { tx, calls } = fakeTx([undefined, undefined]);
            (withRLS as any).mockImplementation(async (_userId: string, cb: any) => cb(tx));

            const response = await request(app)
                .put('/api/entries/audio/2026-01-01/gratitude_audio')
                .set('Content-Type', 'application/octet-stream')
                .send(sealAudio(plainAudio([1, 2, 3, 4])));

            expect(response.status).toBe(400);
            expect(calls).toEqual([]);
        });

        it('rejects an unknown section or a bad date', async () => {
            (auth.api.getSession as any).mockResolvedValue(mockSession);
            const bad1 = await request(app).get('/api/entries/audio/2026-01-01/password');
            const bad2 = await request(app).get('/api/entries/audio/yesterday/gratitude_audio');
            expect(bad1.status).toBe(400);
            expect(bad2.status).toBe(400);
            expect(withRLS).not.toHaveBeenCalled();
        });

        it('GET returns the stored bytes', async () => {
            (auth.api.getSession as any).mockResolvedValue(mockSession);
            const { tx } = fakeTx([[{ data: sealAudio(plainAudio([9, 8, 7])) }]]);
            (withRLS as any).mockImplementation(async (_userId: string, cb: any) => cb(tx));

            const response = await request(app).get('/api/entries/audio/2026-01-01/gratitude_audio')
                .buffer(true).parse((res, done) => {
                    const chunks: Buffer[] = [];
                    res.on('data', (c: Buffer) => chunks.push(c));
                    res.on('end', () => done(null, Buffer.concat(chunks)));
                });
            expect(response.status).toBe(200);
            expect(response.headers['content-type']).toMatch(/octet-stream/);
            expect([...response.body]).toEqual([...plainAudio([9, 8, 7])]);
        });

        it('GET converts a legacy column value on the fly, then 404', async () => {
            (auth.api.getSession as any).mockResolvedValue(mockSession);
            const dataUrl = 'data:audio/webm;base64,' + Buffer.from([5, 6]).toString('base64');
            const { tx } = fakeTx([[], [{ value: dataUrl }], [], []]);
            (withRLS as any).mockImplementation(async (_userId: string, cb: any) => cb(tx));

            const legacy = await request(app).get('/api/entries/audio/2026-01-01/gratitude_audio')
                .buffer(true).parse((res, done) => {
                    const chunks: Buffer[] = [];
                    res.on('data', (c: Buffer) => chunks.push(c));
                    res.on('end', () => done(null, Buffer.concat(chunks)));
                });
            expect(legacy.status).toBe(200);
            expect([...legacy.body]).toEqual([...plainAudio([5, 6])]);

            const none = await request(app).get('/api/entries/audio/2026-01-01/gratitude_audio');
            expect(none.status).toBe(404);
        });
    });

    it('should handle errors and return 500', async () => {
        (auth.api.getSession as any).mockResolvedValue(mockSession);
        (withRLS as any).mockRejectedValue(new Error('DB Error'));

        const response = await request(app).get('/api/entries');
        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: 'Failed to fetch entries' });
    });
});
