import { spawn, type ChildProcess } from 'child_process';
import path from 'path';
import { describe, it, expect, afterAll } from 'vitest';

const PORT = 20_000 + Math.floor(Math.random() * 20_000);
const children: ChildProcess[] = [];
function start(env: Record<string, string>) {
    const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/sandbox.ts'], {
        cwd: path.join(__dirname, '../..'), env: { PATH: process.env.PATH, SANDBOX_PORT: String(PORT), ...env },
    });
    children.push(child);
    const result = { child, output: '' };
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { result.output += d; });
    return result;
}
afterAll(() => children.forEach((c) => c.kill('SIGKILL')));

describe('npm run sandbox', () => {
    it('refuses to run in production', async () => {
        const run = start({ NODE_ENV: 'production' });
        expect(await new Promise((resolve) => run.child.on('close', resolve))).toBe(1);
        expect(run.output).toMatch(/never runs in production/);
    }, 30_000);

    it('gives a journal of fake entries and working tokens, with no settings', async () => {
        // A real database in the environment must not be used.
        const run = start({ DATABASE_URL: 'postgresql://nobody@127.0.0.1:1/none' });
        await expect.poll(() => run.output, { timeout: 45_000 }).toMatch(/Example/);
        const token = (kind: string) => new RegExp(`${kind} token\\s+(\\S+)`).exec(run.output)![1];
        const call = (key: string, route: string, body?: object) => fetch(`http://127.0.0.1:${PORT}/api/v1${route}`, {
            method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
        });
        const { items } = await (await call(token('Read'), '/entries')).json() as any;
        expect(items.length).toBeGreaterThan(5);
        const line = { section: 'gratitude', text: 'new' };
        expect((await call(token('Read'), '/entries/2026-01-01/append', line)).status).toBe(403);
        expect((await call(token('Write'), '/entries/2026-01-01/append', line)).status).toBe(200);
        const example = await fetch(`http://127.0.0.1:${PORT + 1}/week/journal-api.js`);
        expect(await example.text()).toContain('createJournalApi');
        expect(await (await fetch(`http://127.0.0.1:${PORT}/llms.txt`)).text()).toContain('# Journal API guide');
    }, 60_000);
});
