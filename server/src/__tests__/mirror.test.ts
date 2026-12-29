// scripts/journal-mirror.mjs, run as a person would, against a real instance.
import { execFile } from 'child_process';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { dayToMarkdown } from '../archive/format';
import { startInstance } from './helpers/instance';

type Instance = Awaited<ReturnType<typeof startInstance>>;
let a: Instance;
let user: Awaited<ReturnType<Instance['signUp']>>;
let token: { id: string; token: string };
let dir: string;
let env: Record<string, string>;

type Result = { code: number; stdout: string; stderr: string };
const mirror = (more = {}) => new Promise<Result>((resolve) => {
    execFile(process.execPath, [path.join(__dirname, '../../../scripts/journal-mirror.mjs')],
        { env: { PATH: process.env.PATH, ...env, ...more } },
        (error, stdout, stderr) => resolve({ code: Number(error?.code ?? 0), stdout, stderr }));
});
/** Every file: its content and when it was written. */
async function snapshot() {
    const files: Record<string, [string, number]> = {};
    for (const name of await readdir(dir, { recursive: true })) {
        const info = await stat(path.join(dir, name));
        if (info.isFile()) files[name] = [await readFile(path.join(dir, name), 'utf8'), info.mtimeMs];
    }
    return files;
}
const save = (date: string, sections: object) => user.v1('PATCH', `/entries/${date}`, { sections });

beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    a = await startInstance();
    user = await a.signUp();
    token = await user.token('read', 'mirror');
    dir = await mkdtemp(path.join(os.tmpdir(), 'mirror-'));
    env = { JOURNAL_URL: `${a.origin}/`, JOURNAL_TOKEN_FILE: `${dir}.token`, JOURNAL_DIR: dir };
    await writeFile(env.JOURNAL_TOKEN_FILE, `${token.token}\n`);
}, 60_000);
afterAll(async () => {
    await a?.stop();
    await rm(dir, { recursive: true, force: true });
    await rm(env.JOURNAL_TOKEN_FILE, { force: true });
});

describe('journal-mirror', { timeout: 40_000 }, () => {
    it('writes a page per day and a file to import, and nothing when nothing changed', async () => {
        await save('2026-01-01', { professional: '<div>Réunion &amp; <b>démo</b></div><ul><li>un</li><li>deux 🎉</li></ul>', gratitude: 'sun' });
        await save('2026-01-02', { personal: 'home' });
        await user.fetch('/api/entries/audio/2026-01-02/personal_recap_audio', { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: Buffer.from([0, 0, 1]) });
        expect(await mirror()).toMatchObject({ code: 0, stderr: '' });

        const first = await snapshot();
        expect(Object.keys(first).sort()).toEqual(['entries/2026-01-01.md', 'entries/2026-01-02.md', 'journal.json']);
        expect(first['entries/2026-01-02.md'][0]).toBe(
            '---\ndate: 2026-01-02\nrecordings: [personal]\nsource: journal-mirror\n---\n\n# 2026-01-02\n\n## Personal\n\nhome\n\n*(There is also a recording, in the app.)*\n');
        const journal = JSON.parse(first['journal.json'][0]);
        // The same page as in the app's own export.
        expect(first['entries/2026-01-01.md'][0]).toContain(dayToMarkdown(journal.days[0], []));

        expect((await mirror()).stdout).toMatch(/no change/);
        expect(await snapshot()).toEqual(first);
    });

    it('moves a deleted day aside, and never touches a note it did not write', async () => {
        await writeFile(path.join(dir, 'entries/2026-01-03.md'), 'my own note');
        await writeFile(path.join(dir, 'entries/2020-05-05.md'), 'my own old note');
        await save('2026-01-03', { gratitude: 'x' });
        await user.v1('DELETE', '/entries/2026-01-02');
        const page = (await snapshot())['entries/2026-01-02.md'][0];
        const run = await mirror();
        expect(run.code).toBe(1);
        expect(run.stderr).toMatch(/2026-01-03\.md/);
        const files = await snapshot();
        expect(files['deleted/2026-01-02.md'][0]).toBe(page);
        expect(files['entries/2026-01-02.md']).toBeUndefined();
        expect(files['entries/2026-01-03.md'][0]).toBe('my own note');
        expect(files['entries/2020-05-05.md'][0]).toBe('my own old note');
        expect(JSON.parse(files['journal.json'][0]).days.map((d: any) => d.date)).toEqual(['2026-01-01', '2026-01-03']);
        await user.v1('DELETE', '/entries/2026-01-03');
        expect((await mirror()).code).toBe(0);
    });

    it('leaves the previous copy alone when it fails, and says why', async () => {
        const before = await snapshot();
        const down = await mirror({ JOURNAL_URL: 'http://127.0.0.1:1' });
        expect(down).toMatchObject({ code: 1 });
        expect(down.stderr).toMatch(/previous copy is kept/);
        expect((await mirror({ JOURNAL_URL: 'http://journal.example.org' })).stderr).toMatch(/https/);

        // A server that lost its key must not wipe good pages.
        const { rows } = await a.pg.query<any>(`SELECT gratitude FROM entries WHERE entry_date = '2026-01-01'`);
        await a.pg.query(`UPDATE entries SET gratitude = 'jenc1:AAAA'`);
        expect(await mirror()).toMatchObject({ code: 1, stderr: expect.stringMatching(/can no longer decrypt/) });
        await a.pg.query('UPDATE entries SET gratitude = $1', [rows[0].gratitude]);

        await user.v1('DELETE', `/tokens/${token.id}`);
        const revoked = await mirror();
        expect(revoked).toMatchObject({ code: 1 });
        expect(revoked.stderr).toMatch(/401: This token is unknown, revoked or expired/);
        expect(revoked.stderr + revoked.stdout).not.toContain(token.token);
        expect(await snapshot()).toEqual(before);
    });
});
