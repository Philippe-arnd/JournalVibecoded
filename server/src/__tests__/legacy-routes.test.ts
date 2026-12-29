// The routes of older web clients, on a real database: they must keep working as they did.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { startInstance } from './helpers/instance';

type Instance = Awaited<ReturnType<typeof startInstance>>;
let a: Instance;
let user: Awaited<ReturnType<Instance['signUp']>>;
beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    a = await startInstance();
    user = await a.signUp();
}, 60_000);
afterAll(() => a?.stop());

const post = (body: object) => user.fetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const row = async (date: string) => (await a.pg.query<any>('SELECT * FROM entries WHERE entry_date = $1 AND user_id = $2', [date, user.id])).rows[0];

describe('POST /api/entries', () => {
    it('saves encrypted, answers in the list shape, and leaves the other fields alone', async () => {
        const first = await (await post({ entry_date: '2026-01-01', professional_recap: '<b>Work</b>', completed: false })).json();
        expect(first).toMatchObject({ userId: user.id, entryDate: '2026-01-01', professionalRecap: '<b>Work</b>', gratitude: null, audioSections: [] });
        const second = await (await post({ entry_date: '2026-01-01', gratitude: 'sun' })).json();
        expect(second).toMatchObject({ id: first.id, professionalRecap: '<b>Work</b>', gratitude: 'sun' });
        const stored = await row('2026-01-01');
        expect(a.crypto.isServerEncryptedText(stored.professional_recap)).toBe(true);
        expect(stored.professional_recap).not.toContain('Work');
    });

    it('decides itself whether the day is complete', async () => {
        const all = { professional_recap: 'a', personal_recap: 'b', learning_reflections: 'c', gratitude: 'd' };
        expect((await (await post({ entry_date: '2026-01-02', ...all })).json()).completed).toBe(true);
        expect((await (await post({ entry_date: '2026-01-02', gratitude: 'e' })).json()).completed).toBe(true);
        expect((await (await post({ entry_date: '2026-01-02', gratitude: '<br>', completed: true })).json()).completed).toBe(false);
    });

    it('stores text that looks encrypted as ordinary text', async () => {
        const text = a.crypto.encryptText('something else', user.id);
        expect((await (await post({ entry_date: '2026-01-03', gratitude: text, ai_feedback: text })).json())).toMatchObject({ gratitude: text, aiFeedback: text });
    });

    it('moves a data URL recording to entry_audio', async () => {
        const answer = await (await post({ entry_date: '2026-01-04', professional_recap_audio: 'data:audio/webm;base64,ZmFrZQ==' })).json();
        expect(answer.audioSections).toEqual(['professional_recap_audio']);
        const audio = await user.fetch('/api/entries/audio/2026-01-04/professional_recap_audio');
        expect(Buffer.from(await audio.arrayBuffer()).toString('latin1')).toContain('fake');
        expect((await row('2026-01-04')).professional_recap_audio).toBeNull();
    });

    it('refuses what is not a day or not text', async () => {
        expect((await post({ entry_date: '2026-02-31' })).status).toBe(400);
        expect((await post({ entry_date: '2026-01-05', gratitude: 12 })).status).toBe(400);
        expect(await row('2026-01-05')).toBeUndefined();
    });
});

describe('DELETE /api/entries/:id', () => {
    it('moves the day and its recordings to the trash', async () => {
        const { id } = await (await post({ entry_date: '2026-01-06', gratitude: 'x', gratitude_audio: 'data:audio/webm;base64,ZmFrZQ==' })).json();
        const response = await user.fetch(`/api/entries/${id}`, { method: 'DELETE' });
        expect(await response.json()).toEqual({ success: true });
        expect(await row('2026-01-06')).toBeUndefined();
        expect((await user.fetch('/api/entries/audio/2026-01-06/gratitude_audio')).status).toBe(404);
        const { body } = await user.v1('GET', '/trash');
        expect(body.items).toMatchObject([{ date: '2026-01-06', sections: { gratitude: 'x' }, recordings: ['gratitude'] }]);
        // Gone already: still a success, as before.
        expect((await user.fetch(`/api/entries/${id}`, { method: 'DELETE' })).status).toBe(200);
    });
});
