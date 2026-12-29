import { readFileSync } from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { generatedDocs } from '../../scripts/generate-docs';
import { breakingChanges } from '../../../scripts/check-api-compat.mjs';

const read = (file: string) => readFileSync(path.join(__dirname, '../../..', file), 'utf8');

describe('generated documents', () => {
    it('are up to date (run `npm run docs:generate`)', () => {
        for (const [file, content] of Object.entries(generatedDocs())) expect(read(file), file).toBe(content);
    });

    it('the guide names every error code a token can meet, and only real operations', () => {
        const guide = read('docs/api.md');
        for (const code of ['invalid_request', 'conflict', 'idempotency_key_reused', 'unreadable_section', 'read_only_token', 'rate_limited']) {
            expect(guide).toContain(`\`${code}\``);
        }
        const paths = Object.keys(JSON.parse(read('docs/openapi.json')).paths);
        for (const [, route] of guide.matchAll(/`(?:GET|POST|PATCH|DELETE) (\/[^`?]*)/g)) {
            expect(paths, route).toContain(route.trim().replace(/\d{4}-\d{2}-\d{2}/, '{date}'));
        }
    });
});

describe('breaking changes of the API', () => {
    const spec = JSON.parse(read('docs/openapi.json'));
    const changed = (edit: (s: any) => void) => {
        const copy = structuredClone(spec);
        edit(copy);
        return copy;
    };
    const body = (s: any, route: string, verb: string) => s.paths[route][verb].requestBody.content['application/json'].schema;
    const answer = (s: any, route: string, verb: string) => s.paths[route][verb].responses[200].content['application/json'].schema;

    it('accepts no change, and additions', () => {
        expect(breakingChanges(spec, spec)).toEqual([]);
        expect(breakingChanges(spec, changed((s) => {
            s.paths['/new'] = { get: {} };
            body(s, '/entries/{date}/append', 'post').properties.mood = { type: 'string' };
            answer(s, '/entries/{date}', 'get').properties.mood = { type: 'string' };
        }))).toEqual([]);
    });

    it.each<[string, (s: any) => void, RegExp]>([
        ['a removed operation', (s) => delete s.paths['/sync'], /GET \/sync: removed/],
        ['a removed answer field', (s) => delete answer(s, '/entries/{date}', 'get').properties.completed, /completed: removed/],
        ['a removed section', (s) => body(s, '/entries/{date}/append', 'post').properties.section.enum.pop(), /no longer accepts gratitude/],
        ['a newly required field', (s) => body(s, '/entries/{date}/append', 'post').required.push('idempotencyKey'), /idempotencyKey: became required/],
        ['a changed type', (s) => { answer(s, '/entries/{date}', 'get').properties.date.type = 'number'; }, /date: type string became number/],
        ['a stricter access', (s) => { s.paths['/export'].get['x-access'] = 'session'; }, /access went from read to session/],
    ])('refuses %s', (_, edit, message) => {
        expect(breakingChanges(spec, changed(edit)).join('\n')).toMatch(message);
    });
});
