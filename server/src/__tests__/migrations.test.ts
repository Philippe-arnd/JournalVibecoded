import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { baselineColumns } from '../db/baseline';

const drizzleDir = path.join(__dirname, '../../drizzle');

describe('versioned migrations', () => {
    it('reads the baseline tables and columns', () => {
        const tables = baselineColumns(fs.readFileSync(path.join(drizzleDir, '0000_baseline.sql'), 'utf8'));
        expect([...tables.keys()].sort()).toEqual(
            expect.arrayContaining(['account', 'entries', 'entry_audio', 'session', 'user'])
        );
        expect(tables.get('account')).toContain('issuer');
        expect(tables.get('entry_audio')).toContain('user_id');
    });

    // drizzle's migrator only runs a migration newer than the last applied one: a migration
    // generated on an older branch and merged after a newer one would be skipped silently.
    // Regenerate it after rebasing (delete it, `npm run db:generate`).
    it('keeps migration timestamps strictly increasing', () => {
        const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta/_journal.json'), 'utf8'));
        const whens = journal.entries.map((e: { when: number }) => e.when);
        for (let i = 1; i < whens.length; i++) expect(whens[i]).toBeGreaterThan(whens[i - 1]);
        expect(journal.entries.map((e: { idx: number }) => e.idx)).toEqual(whens.map((_: number, i: number) => i));
    });
});
