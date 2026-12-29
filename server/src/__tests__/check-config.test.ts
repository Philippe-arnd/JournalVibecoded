import { describe, it, expect } from 'vitest';
import { checkConfig } from '../scripts/check-config';

const good = {
    DATABASE_URL: 'postgresql://app_user:pw@db:5432/journal',
    DATABASE_ADMIN_URL: 'postgres://owner:pw@db:5432/journal?sslmode=verify-full',
    BETTER_AUTH_URL: 'https://journal.example.org',
    CLIENT_URL: 'https://journal.example.org',
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    ENTRY_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};

describe('checkConfig', () => {
    it('accepts a complete configuration, and a local one', () => {
        expect(checkConfig(good)).toEqual({ errors: [], warnings: [] });
        const local = { ...good, BETTER_AUTH_URL: 'http://localhost:8080', CLIENT_URL: 'http://localhost:8080' };
        expect(checkConfig(local)).toEqual({ errors: [], warnings: [] });
    });

    it('names every missing setting at once', () => {
        const { errors } = checkConfig({});
        for (const name of Object.keys(good)) expect(errors.some((e) => e.startsWith(`${name} is not set`)), name).toBe(true);
        expect(errors).toHaveLength(6);
    });

    it('refuses wrong values without printing them', () => {
        const { errors } = checkConfig({
            DATABASE_URL: 'mysql://hunter2@db/x', DATABASE_ADMIN_URL: 'hunter2', BETTER_AUTH_URL: 'hunter2.example.org',
            CLIENT_URL: 'ftp://hunter2', BETTER_AUTH_SECRET: good.BETTER_AUTH_SECRET, ENTRY_ENCRYPTION_KEY: 'hunter2', PORT: 'hunter2',
        });
        expect(errors).toHaveLength(6);
        expect(errors.join()).not.toContain('hunter2');
    });

    it('only warns about what may still work', () => {
        const { errors, warnings } = checkConfig({
            ...good, CLIENT_URL: 'http://192.168.1.20:8080', BETTER_AUTH_SECRET: 'short', SMTP_HOST: 'smtp.example.org', FIRST_USER_EMAIL: 'me@example.org',
        });
        expect(errors).toEqual([]);
        expect(warnings).toHaveLength(4);
    });
});
