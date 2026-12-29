// Export and import of a whole journal, on real instances: the archive leaves one with its own
// database and key, and enters another. The client's own code opens and sends it.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import CryptoJS from 'crypto-js';
import Ajv from 'ajv/dist/2020';
import { startInstance } from './helpers/instance';
import { openArchive, importArchive } from '../../../client/src/services/archiveService.js';
import { openZip, readZipFile } from '../../../client/src/utils/zip.js';

type Instance = Awaited<ReturnType<typeof startInstance>>;
type User = Awaited<ReturnType<Instance['signUp']>>;

const LEGACY = 'legacy-test-passphrase';
const audio = (seed: number, size = 3000) => Buffer.from(Array.from({ length: size }, (_, i) => (i * seed) % 256));

// The client code talks to this user's instance.
function as(user: User) {
    const sent: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
        if (init.method) sent.push(`${init.method} ${new URL(url).pathname}`);
        return user.fetch(new URL(url).pathname, init);
    });
    return sent;
}

async function exportOf(user: User) {
    const response = await user.fetch('/api/archive/export');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const blob = await response.blob();
    const files = await openZip(blob);
    const read = async (name: string) => Buffer.from(await readZipFile(blob, files.get(name)!, 1e9));
    return { blob, files, read, journal: JSON.parse((await read('journal.json')).toString()) };
}

// What must be the same on both sides: everything but the dates of the copy itself.
const content = ({ days, milestones }: any) => ({
    days: days.map((d: any) => ({ ...d, entry: d.entry && { ...d.entry, updatedAt: null } })), milestones,
});

async function putAudio(user: User, date: string, section: string, mime: string, bytes: Buffer) {
    const m = Buffer.from(mime);
    const response = await user.fetch(`/api/entries/audio/${date}/${section}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' },
        body: Buffer.concat([Buffer.from([0, m.length]), m, bytes]),
    });
    expect(response.status).toBe(200);
}
const save = (user: User, body: object) => user.fetch('/api/entries', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

let source: Awaited<ReturnType<typeof exportOf>>;
let b: Instance;

beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.doMock('../utils/send-email', () => ({ sendEmail: async () => {} }));
    const a = await startInstance();
    const user = await a.signUp();
    const stranger = await a.signUp();
    await save(stranger, { entry_date: '2026-01-01', gratitude: 'not yours' });

    await save(user, {
        entry_date: '2026-01-01', completed: true, professional_recap: '<div>Réunion &amp; <b>démo</b></div><ul><li>un</li><li>deux 🎉</li></ul>',
        personal_recap: '', gratitude: 'jenc1: typed by hand', ai_cited_entries: '["x"]',
    });
    await putAudio(user, '2026-01-01', 'professional_recap_audio', 'audio/webm;codecs=opus', audio(7));
    await putAudio(user, '2026-01-01', 'gratitude_audio', 'audio/mp4', audio(11));
    // A recording saved before its entry exists.
    await putAudio(user, '2026-01-02', 'personal_recap_audio', '', audio(13));
    // Data from before server-side encryption, some of it unreadable; missing dates.
    const encrypt = (text: string, key = LEGACY) => CryptoJS.AES.encrypt(text, key).toString();
    await a.pg.query(
        `INSERT INTO entries (user_id, entry_date, professional_recap, gratitude, learning_reflections_audio, personal_recap_audio, completed, created_at)
         VALUES ($1, '2025-12-31', $2, $3, $4, $5, NULL, NULL)`,
        [user.id, encrypt('old text'), encrypt('lost', 'other key'), encrypt(`data:audio/webm;base64,${audio(17).toString('base64')}`), encrypt('lost', 'other key')],
    );
    await a.pg.query(`INSERT INTO milestones (user_id, milestone_type, achieved_at) VALUES ($1, 'first_week', '2026-01-07T10:00:00.123456')`, [user.id]);

    source = await exportOf(user);
    await a.stop();
    b = await startInstance();
}, 60_000);
afterAll(() => b?.stop());
afterEach(() => vi.unstubAllGlobals());

describe('export', () => {
    it('holds every entry and recording, whatever their age, and nobody else\'s', async () => {
        const { journal, files, read } = source;
        expect(journal.days.map((d: any) => d.date)).toEqual(['2025-12-31', '2026-01-01', '2026-01-02']);
        const [old, day, audioOnly] = journal.days;
        expect(old.entry).toMatchObject({ professionalRecap: 'old text', completed: false, createdAt: null });
        expect(old.recordings).toEqual([{ section: 'learningReflections', file: 'audio/2025-12-31-learning.webm', mimeType: 'audio/webm', size: 3000 }]);
        expect(day.entry).toMatchObject({ gratitude: 'jenc1: typed by hand', personalRecap: null, completed: false, aiCitedEntries: '["x"]' });
        expect(audioOnly).toMatchObject({ entry: null, recordings: [{ section: 'personalRecap', mimeType: '' }] });
        expect(journal.milestones).toEqual([{ type: 'first_week', achievedAt: '2026-01-07T10:00:00.123Z' }]);

        expect(await read('audio/2026-01-01-gratitude.m4a')).toEqual(audio(11)); // a playable file, not our packing
        expect([...files.keys()].at(-1)).toBe('journal.json');
        expect(JSON.stringify(journal)).not.toContain('not yours');
    });

    it('reports what cannot be decrypted, in the list and on the page', async () => {
        const { journal, read } = source;
        expect(journal.unreadable).toEqual([
            { date: '2025-12-31', item: 'gratitude' },
            { date: '2025-12-31', item: 'personalRecap recording' },
        ]);
        expect(journal.days[0].entry.gratitude).toBeNull();
        expect((await read('entries/2025-12-31.md')).toString()).toContain('could not be decrypted');
    });

    it('has a readable page per day', async () => {
        expect((await source.read('entries/2026-01-01.md')).toString()).toBe(
            '# 2026-01-01\n\n## Professional\n\nRéunion & **démo**\n- un\n- deux 🎉\n\n[Recording](../audio/2026-01-01-professional.webm)\n\n'
            + '## Gratitude\n\njenc1: typed by hand\n\n[Recording](../audio/2026-01-01-gratitude.m4a)\n',
        );
    });

    it('matches the published schema', () => {
        const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../docs/journal-archive.schema.json'), 'utf8'));
        const ajv = new Ajv({ strict: false, validateFormats: false });
        expect(ajv.validate(schema, source.journal), ajv.errorsText()).toBe(true);
    });

    it('needs a session', async () => {
        for (const [method, route] of [['GET', 'export'], ['GET', 'days'], ['PUT', 'days/2026-01-01'], ['POST', 'milestones']]) {
            expect((await fetch(`${b.origin}/api/archive/${route}`, { method })).status).toBe(401);
        }
    });
});

describe('import', () => {
    it('restores the same journal for another user, database and key; a second time adds nothing', async () => {
        const user = await b.signUp();
        as(user);
        const before = new Date(Date.now() - 1000).toISOString();

        const opened = await openArchive(source.blob);
        expect(opened).toMatchObject({ present: [], recordings: 4, unreadable: 2 });
        const steps: number[] = [];
        expect(await importArchive(opened, (done: number) => steps.push(done))).toBe(3);
        expect(steps).toEqual([1, 2, 3]);

        const copy = await exportOf(user);
        expect(content(copy.journal)).toEqual(content(source.journal));
        for (const name of source.files.keys()) {
            if (name.startsWith('audio/')) expect(await copy.read(name)).toEqual(await source.read(name));
        }
        // Devices already in use fetch what changed since their last sync.
        const sync = await (await user.fetch(`/api/entries?sync=1&since=${before}`)).json();
        expect(sync.entries).toHaveLength(2);
        // Encrypted again, with this instance's key.
        const { rows } = await b.pg.query<any>('SELECT professional_recap FROM entries WHERE user_id = $1 ORDER BY entry_date', [user.id]);
        expect(b.crypto.openText(rows[0].professional_recap, user.id)).toBe('old text');
        expect(rows[0].professional_recap).toMatch(/^jenc\d:/);

        const again = await openArchive(source.blob);
        expect(again).toMatchObject({ days: [], present: ['2025-12-31', '2026-01-01', '2026-01-02'] });
        expect(await importArchive(again)).toBe(0);
        expect(content((await exportOf(user)).journal)).toEqual(content(source.journal));
    });

    it('leaves days already written untouched, even if written after the preview', async () => {
        const user = await b.signUp();
        as(user);
        await save(user, { entry_date: '2026-01-01', gratitude: 'mine' });
        const opened = await openArchive(source.blob);
        expect(opened.present).toEqual(['2026-01-01']);
        await putAudio(user, '2026-01-02', 'gratitude_audio', 'audio/webm', audio(3));

        expect(await importArchive(opened)).toBe(1);
        const { journal } = await exportOf(user);
        expect(journal.days[1]).toMatchObject({ entry: { gratitude: 'mine', professionalRecap: null }, recordings: [] });
        expect(journal.days[2].recordings).toMatchObject([{ section: 'gratitude' }]);
    });

    it('goes on after a passing failure, and can be run again after a lasting one', async () => {
        const user = await b.signUp();
        let down = 2;
        vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
            const { pathname } = new URL(url);
            if (pathname.endsWith('2026-01-01')) {
                if (down-- === 2) throw new TypeError('network');
                if (down === 0) { await user.fetch(pathname, init); throw new TypeError('answer lost'); }
            }
            return user.fetch(pathname, init);
        });
        expect(await importArchive(await openArchive(source.blob), undefined, [1, 1])).toBe(3);

        const other = await b.signUp();
        as(other);
        const opened = await openArchive(source.blob);
        const through = globalThis.fetch;
        vi.stubGlobal('fetch', async (url: string, init: any) =>
            url.endsWith('2026-01-01') ? new Response('{}', { status: 400 }) : through(url, init));
        await expect(importArchive(opened)).rejects.toMatchObject({ added: 2 });
        vi.stubGlobal('fetch', through);
        expect(await importArchive(await openArchive(source.blob))).toBe(1);
        expect(content((await exportOf(other)).journal)).toEqual(content(source.journal));
    });

    it('sends nothing from a damaged, incomplete, foreign or newer archive', async () => {
        const user = await b.signUp();
        const sent = as(user);
        const bytes = Buffer.from(await source.blob.arrayBuffer());
        const corrupt = Buffer.from(bytes);
        corrupt[bytes.indexOf(audio(11).subarray(0, 64)) + 500] ^= 1; // one bit of a recording
        const patched = (from: string, to: string) => {
            // journal.json rewritten in place, stored rather than packed, by the server's own writer
            return zipOf(JSON.stringify(source.journal).replace(from, to));
        };
        for (const [blob, message] of [
            [new Blob([bytes.subarray(0, bytes.length - 30)]), /damaged/],
            [new Blob([bytes.subarray(0, 5000)]), /damaged/],
            [new Blob(['hello']), /damaged/],
            [new Blob([corrupt]), /damaged/],
            [await patched('"version":1', '"version":2'), /newer version/],
            [await patched('journal-export', 'something'), /not a Journal export/],
            [await patched('2025-12-31', '2025-02-31'), /days\[0\]\.date/],
            [await patched('audio/2026-01-01-gratitude.m4a', '../../etc/passwd'), /is missing/],
        ] as [Blob, RegExp][]) {
            await expect(openArchive(blob)).rejects.toThrow(message);
        }
        expect(sent).toEqual([]);
        expect((await exportOf(user)).journal.days).toEqual([]);
    });

    it('checks every value again on the server', async () => {
        const user = await b.signUp();
        const put = (date: string, body: unknown) => user.fetch(`/api/archive/days/${date}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        const recording = { section: 'gratitude', mimeType: 'audio/webm', data: 'AAAA' };
        const entry = { gratitude: 'ok' };
        for (const [date, body] of [
            ['2026-02-30', { entry, recordings: [] }],
            ['2026-01-01', { entry: null, recordings: [] }],
            ['2026-01-01', { entry: { gratitude: 3 }, recordings: [] }],
            ['2026-01-01', { entry: { createdAt: 'yesterday' }, recordings: [] }],
            ['2026-01-01', { entry }],
            ['2026-01-01', { entry, recordings: [{ ...recording, section: 'password' }] }],
            ['2026-01-01', { entry, recordings: [recording, recording] }],
            ['2026-01-01', { entry, recordings: [{ ...recording, data: '%%%' }] }],
            ['2026-01-01', { entry, recordings: [{ ...recording, data: Buffer.alloc(3 * 1024 * 1024 + 1).toString('base64') }] }],
        ] as [string, unknown][]) {
            expect((await put(date, body)).status, JSON.stringify(body).slice(0, 80)).toBe(400);
        }
        expect((await put('2026-01-01', { entry: { gratitude: 'a'.repeat(33 * 1024 * 1024) }, recordings: [] })).status).toBe(413);
        expect((await exportOf(user)).journal.days).toEqual([]);
    });
});

async function zipOf(journal: string) {
    const { ZipWriter } = await import('../archive/zip');
    const chunks: Buffer[] = [];
    const zip = new ZipWriter(async (c) => { chunks.push(c); });
    for (const name of source.files.keys()) {
        if (name.startsWith('audio/')) await zip.add(name, await source.read(name));
    }
    await zip.add('journal.json', Buffer.from(journal));
    await zip.end();
    return new Blob(chunks as any);
}
