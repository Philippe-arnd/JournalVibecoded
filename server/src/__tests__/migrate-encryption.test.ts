import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import CryptoJS from 'crypto-js';
import { createCipheriv, createHash, randomBytes } from 'crypto';
import { startInstance } from './helpers/instance';

type Instance = Awaited<ReturnType<typeof startInstance>>;

const LEGACY = 'legacy-test-passphrase';
const D = '2026-01-01';
const NOTHING = { textConverted: 0, audioMoved: 0, audioResealed: 0, failures: 0 };

let a: Instance;
let migrate: () => Promise<typeof NOTHING>;
beforeAll(async () => {
    vi.doMock('../utils/send-email', () => ({ sendEmail: async () => {} }));
    a = await startInstance({ LEGACY_ENCRYPTION_KEY: LEGACY });
    const { migrateEncryption } = await import('../scripts/migrate-encryption');
    migrate = () => migrateEncryption();
});
beforeEach(() => { a.crypto.format.perUser = false; });
afterEach(async () => {
    await a.pg.exec('DELETE FROM deleted_entries; DELETE FROM activity; DELETE FROM entry_audio; DELETE FROM entries');
    vi.restoreAllMocks();
});
afterAll(() => a.stop());

const rowsOf = async (table: string) => (await a.pg.query<any>(`SELECT * FROM ${table}`)).rows;

describe('migrateEncryption', () => {
    it('converts every older stored format, and leaves what it cannot read untouched', async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const user = await a.signUp();
        const { crypto } = a;
        const already = crypto.encryptText('already sealed', user.id);
        const lost = CryptoJS.AES.encrypt('lost', 'another-passphrase').toString();
        const packed = crypto.packAudio('audio/webm', Buffer.from([1, 2, 3]));
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', createHash('sha256').update(LEGACY).digest(), iv);
        const clientV1 = Buffer.concat([Buffer.from([1]), iv, cipher.update(packed), cipher.final(), cipher.getAuthTag()]);
        await a.pg.query(
            `INSERT INTO entries (user_id, entry_date, professional_recap, personal_recap, learning_reflections, gratitude, gratitude_audio, updated_at)
             VALUES ($1, $2, $3, 'plain text', $4, $5, $6, '2026-01-02 03:04:05')`,
            [user.id, D, CryptoJS.AES.encrypt('old text', LEGACY).toString(), already, lost, CryptoJS.AES.encrypt('data:audio/webm;base64,AQID', LEGACY).toString()],
        );
        for (const [section, data] of [['professional_recap_audio', Buffer.concat([Buffer.from([0]), packed])], ['personal_recap_audio', clientV1]]) {
            await a.pg.query('INSERT INTO entry_audio (user_id, entry_date, section, data) VALUES ($1, $2, $3, $4)', [user.id, D, section, data]);
        }
        const stamp = async () => (await a.pg.query<any>('SELECT updated_at::text AS at FROM entries')).rows[0].at;
        const before = await stamp();

        expect(await migrate()).toEqual({ textConverted: 2, audioMoved: 1, audioResealed: 2, failures: 1 });

        const [entry] = await rowsOf('entries');
        expect(crypto.isServerEncryptedText(entry.professional_recap)).toBe(true);
        expect(crypto.toPlaintext(entry.professional_recap, user.id)).toBe('old text');
        expect(crypto.toPlaintext(entry.personal_recap, user.id)).toBe('plain text');
        expect(entry).toMatchObject({ learning_reflections: already, gratitude: lost, gratitude_audio: null });
        expect(await stamp()).toBe(before);
        const audio = await rowsOf('entry_audio');
        expect(audio).toHaveLength(3);
        for (const { data } of audio) {
            expect(data[0]).toBe(0x81);
            expect(crypto.audioToPacked(Buffer.from(data), user.id)).toEqual(packed);
        }
        // Counts and ids only.
        expect(JSON.stringify(errors.mock.calls)).not.toMatch(/old text|plain text|U2FsdGVkX1/);
    });

    it('moves every table to one key per user, and nothing the user sees changes', async () => {
        const [user, other] = [await a.signUp(), await a.signUp()];
        const app = await user.token();
        const audio = Buffer.concat([Buffer.from([0]), a.crypto.packAudio('audio/webm', Buffer.from([1, 2, 3]))]);
        const record = (date: string) => user.fetch(`/api/entries/audio/${date}/gratitude_audio`, {
            method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: audio,
        });
        for (const date of [D, '2026-01-02']) {
            await user.v1('PATCH', `/entries/${date}`, { sections: { gratitude: `first ${date}`, personal: 'home' } });
            expect((await record(date)).status).toBe(200);
        }
        await app.v1('PATCH', `/entries/${D}`, { sections: { gratitude: 'second' } }); // keeps a version
        expect((await user.v1('DELETE', '/entries/2026-01-02')).status).toBeLessThan(300);
        await other.v1('PATCH', `/entries/${D}`, { sections: { gratitude: 'theirs' } });
        const seen = async () => ({
            day: (await user.v1('GET', `/entries/${D}`)).body, trash: (await user.v1('GET', '/trash')).body, theirs: (await other.v1('GET', `/entries/${D}`)).body,
        });
        const before = await seen();
        expect(before.trash.items).toHaveLength(1);
        expect(await migrate()).toEqual(NOTHING); // the shared key is still the format written

        a.crypto.format.perUser = true;
        // entries: 2 + 1, the kept version, the deleted day: 2
        expect(await migrate()).toEqual({ textConverted: 6, audioMoved: 0, audioResealed: 2, failures: 0 });
        expect(await migrate()).toEqual(NOTHING);
        const stored = JSON.stringify([await rowsOf('entries'), await rowsOf('entry_versions'), await rowsOf('deleted_entries')]);
        expect(stored).not.toContain('jenc1:');
        expect(stored.match(/jenc2:/g)).toHaveLength(6);
        for (const { data } of [...await rowsOf('entry_audio'), ...await rowsOf('deleted_audio')]) expect(data[0]).toBe(0x82);
        expect(await seen()).toEqual(before);

        // Back to the previous version: it reads what was converted.
        a.crypto.format.perUser = false;
        expect(await seen()).toEqual(before);
        expect(await migrate()).toEqual(NOTHING);

        a.crypto.format.perUser = true;
        const [{ id }] = before.trash.items;
        expect((await user.v1('POST', `/trash/${id}/restore`)).status).toBe(200);
        expect((await user.v1('GET', '/entries/2026-01-02')).body.sections.gratitude).toBe('first 2026-01-02');
        const back = await user.fetch('/api/entries/audio/2026-01-02/gratitude_audio');
        expect(Buffer.from(await back.arrayBuffer())).toEqual(audio);
    });

    it('does not show a text copied into another user\'s row', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        a.crypto.format.perUser = true;
        const [user, other] = [await a.signUp(), await a.signUp()];
        for (const u of [user, other]) await u.v1('PATCH', `/entries/${D}`, { sections: { gratitude: 'private' } });
        await a.pg.query('UPDATE entries SET gratitude = (SELECT gratitude FROM entries WHERE user_id = $1) WHERE user_id = $2', [user.id, other.id]);
        expect((await other.v1('GET', `/entries/${D}`)).body).toMatchObject({ sections: { gratitude: null }, unreadable: ['gratitude'] });
    });
});
