// The RLS test must be able to fail (#358): PGlite's only role is a superuser, which ignores the
// policies, so here it has to end with an error. On a real Postgres CI expects it to pass.
import { execFile } from 'child_process';
import path from 'path';
import { it, expect } from 'vitest';
import { startMemoryDb } from '../../scripts/memory-db';

it('test:rls exits with 1 when another user can read the rows', async () => {
    const memory = await startMemoryDb();
    try {
        const { code, output } = await new Promise<{ code: unknown; output: string }>((resolve) => {
            execFile(process.execPath, ['--import', 'tsx', 'src/scripts/test-rls.ts'], {
                cwd: path.join(__dirname, '../..'), env: { PATH: process.env.PATH, DATABASE_URL: memory.url, DATABASE_ADMIN_URL: memory.url },
            }, (error, stdout, stderr) => resolve({ code: error?.code, output: stdout + stderr }));
        });
        expect(code).toBe(1);
        expect(output).toMatch(/FAIL entries: another user does not/);
        expect(output).toMatch(/RLS NOT OK/);
        expect((await memory.pg.query('SELECT 1 FROM "user"')).rows).toEqual([]); // cleaned up all the same
    } finally {
        await memory.stop();
    }
}, 60_000);
