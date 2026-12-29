// The public API on a real database: tokens, partial writes, appends, sync, activity, undo, trash.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { startInstance } from './helpers/instance';

type Instance = Awaited<ReturnType<typeof startInstance>>;
let a: Instance;
beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    a = await startInstance();
}, 60_000);
afterAll(() => a?.stop());
afterEach(() => vi.useRealTimers());

const D = '2026-03-10';
const save = (who: any, date: string, sections: object, more = {}) => who.v1('PATCH', `/entries/${date}`, { sections, ...more });
const recording = (user: any, date: string, bytes = [0, 0, 1, 2]) => user.fetch(`/api/entries/audio/${date}/gratitude_audio`, {
    method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: Buffer.from(bytes),
});

describe('tokens', () => {
    it('are off by default, shown once, stored hashed, and stop at once', async () => {
        const user = await a.signUp();
        expect((await user.v1('GET', '/external-access')).body).toEqual({ enabled: false });
        expect((await user.v1('POST', '/tokens', { name: 'x', access: 'read', expiresInDays: null })).body.error.code).toBe('external_access_off');

        const one = await user.token();
        expect(one.token).toMatch(/^jrn_/);
        expect((await a.pg.query<any>('SELECT * FROM apikey')).rows.every((row) => !JSON.stringify(row).includes(one.token))).toBe(true);
        expect((await one.v1('GET', '/entries')).status).toBe(200);
        const { body } = await user.v1('GET', '/tokens');
        expect(body.items).toMatchObject([{ id: one.id, name: 'script', access: 'write', expiresAt: null }]);
        expect(JSON.stringify(body)).not.toContain(one.token);

        await user.v1('DELETE', `/tokens/${one.id}`);
        expect((await one.v1('GET', '/entries')).status).toBe(401);

        const two = await user.token();
        await user.v1('PUT', '/external-access', { enabled: false });
        expect((await two.v1('GET', '/entries')).status).toBe(401);
        expect((await user.v1('GET', '/tokens')).body.items).toEqual([]);
        await user.v1('PUT', '/external-access', { enabled: true });
        expect((await two.v1('GET', '/entries')).status).toBe(401); // revoked, not paused
    });

    it('open nothing but the public API', async () => {
        const user = await a.signUp();
        const { token, v1 } = await user.token();
        const headers = { Authorization: `Bearer ${token}`, 'x-api-key': token };
        for (const route of ['/api/entries', '/api/entries/audio/2026-01-01/gratitude_audio', '/api/archive/export', '/api/archive/days']) {
            expect((await fetch(a.origin + route, { headers })).status, route).toBe(401);
        }
        expect(await (await fetch(`${a.origin}/api/auth/get-session`, { headers })).json()).toBeNull();
        for (const [method, route, body] of [
            ['GET', '/tokens'], ['POST', '/tokens', { name: 'x', access: 'write', expiresInDays: null }], ['GET', '/trash'], ['GET', '/activity'],
            ['PUT', '/external-access', { enabled: true }], ['POST', '/activity/1/undo'],
        ] as const) {
            expect((await v1(method, route, body)).body.error.code, route).toBe('session_required');
        }
        const created = await a.post('/api-key/create', { name: 'x' });
        expect(created.status).toBe(404);
        // A bad token never falls back to the session.
        const mixed = await user.fetch('/api/v1/entries', { headers: { Authorization: 'Bearer nope' } });
        expect(mixed.status).toBe(401);
    });

    it('with read access cannot write, and never see someone else', async () => {
        const user = await a.signUp();
        const other = await a.signUp();
        await save(other, D, { gratitude: 'secret of the other' });
        const { v1 } = await user.token('read');
        expect((await v1('PATCH', `/entries/${D}`, { sections: { gratitude: 'x' } })).body.error.code).toBe('read_only_token');
        expect((await v1('POST', `/entries/${D}/append`, { section: 'gratitude', text: 'x' })).status).toBe(403);
        expect((await v1('DELETE', `/entries/${D}`)).status).toBe(403);
        expect((await v1('GET', `/entries/${D}`)).status).toBe(404);
        expect((await v1('GET', '/sync')).body.changed).toEqual([]);
    });

    it('get a small body limit', async () => {
        const user = await a.signUp();
        const { v1 } = await user.token();
        const big = { sections: { gratitude: 'x'.repeat(1_100_000) } };
        expect((await v1('PATCH', `/entries/${D}`, big)).body.error.code).toBe('too_large');
        expect((await user.v1('PATCH', `/entries/${D}`, big)).status).toBe(200);
    });

    it('work from any site, the session only from the app', async () => {
        const user = await a.signUp();
        const elsewhere = { Origin: 'https://elsewhere.example' };
        const { token } = await user.token();
        const open = await fetch(`${a.origin}/api/v1/entries`, { headers: { ...elsewhere, Authorization: `Bearer ${token}` } });
        expect(open.status).toBe(200);
        expect(open.headers.get('access-control-allow-origin')).toBe('*');
        expect(open.headers.get('access-control-allow-credentials')).toBeNull();
        expect((await user.fetch('/api/v1/entries', { headers: elsewhere })).status).toBe(403);
        const preflight = await fetch(`${a.origin}/api/v1/entries/${D}`, {
            method: 'OPTIONS', headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'PATCH' },
        });
        expect(preflight.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
        expect(preflight.headers.get('access-control-allow-methods')).toContain('PATCH');
        const legacy = await fetch(`${a.origin}/api/entries`, { headers: elsewhere });
        expect(legacy.headers.get('access-control-allow-origin')).toBeNull();
    });
});

describe('writing', () => {
    it('keeps the sections left out, and says what is complete', async () => {
        const user = await a.signUp();
        const first = await save(user, D, { professional: '<b>Work</b>', gratitude: 'sun' });
        expect(first.body).toMatchObject({ date: D, completed: false, sections: { professional: '<b>Work</b>', personal: null, learning: null, gratitude: 'sun' } });
        const second = await save(user, D, { personal: 'home', learning: 'a thing' });
        expect(second.body).toMatchObject({ completed: true, sections: { professional: '<b>Work</b>' } });
        expect((await user.v1('GET', `/entries/${D}?format=markdown`)).body.sections.professional).toBe('**Work**');
        const { rows } = await a.pg.query<any>('SELECT professional_recap FROM entries WHERE user_id = $1', [user.id]);
        expect(a.crypto.isServerEncryptedText(rows[0].professional_recap)).toBe(true);
    });

    it('does not touch updatedAt when nothing changes, and always moves it forward otherwise', async () => {
        const user = await a.signUp();
        const { body: first } = await save(user, D, { gratitude: 'a' });
        expect((await save(user, D, { gratitude: 'a' })).body.updatedAt).toBe(first.updatedAt);
        await a.pg.query(`UPDATE entries SET updated_at = '2099-01-01' WHERE user_id = $1`, [user.id]);
        expect((await save(user, D, { gratitude: 'b' })).body.updatedAt).toBe('2099-01-01T00:00:00.001Z');
    });

    it('refuses to write over a change it has not seen', async () => {
        const user = await a.signUp();
        const { v1 } = await user.token();
        const { body: read } = await save(user, D, { gratitude: 'one' });
        await save(user, D, { gratitude: 'two' });
        const refused = await v1('PATCH', `/entries/${D}`, { sections: { gratitude: 'mine' }, ifUpdatedAt: read.updatedAt });
        expect(refused.status).toBe(409);
        expect(refused.body.error).toMatchObject({ code: 'conflict', current: { sections: { gratitude: 'two' } } });
        expect((await v1('PATCH', `/entries/${D}`, { sections: { gratitude: 'mine' }, ifUpdatedAt: null })).status).toBe(409);
        expect((await v1('PATCH', `/entries/${D}`, { sections: { gratitude: 'mine' }, ifUpdatedAt: refused.body.error.current.updatedAt })).status).toBe(200);
        expect((await v1('PATCH', '/entries/2026-03-11', { sections: { gratitude: 'new' }, ifUpdatedAt: null })).status).toBe(200);
    });

    it('refuses what is not a day, a section or a field', async () => {
        const user = await a.signUp();
        for (const date of ['2026-02-31', 'today', '2026-3-1']) {
            expect((await save(user, date, { gratitude: 'x' })).body.error.code).toBe('invalid_request');
        }
        expect((await save(user, D, { mood: 'x' })).status).toBe(400);
        expect((await save(user, D, { gratitude: 3 })).body.error.message).toMatch(/sections\.gratitude/);
        const broken = await user.fetch(`/api/v1/entries/${D}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{' });
        expect((await broken.json()).error.code).toBe('invalid_json');
        expect((await user.v1('GET', '/nope')).status).toBe(404);
    });
});

describe('appending', () => {
    const append = (who: any, body: object, date = D) => who.v1('POST', `/entries/${date}/append`, { section: 'gratitude', ...body });

    it('adds lines, or items to a list, as text', async () => {
        const user = await a.signUp();
        const { v1 } = await user.token();
        expect((await append({ v1 }, { text: 'one\n\n<b>two</b> & more' })).body.entry.sections.gratitude)
            .toBe('<div>one</div><div>&lt;b&gt;two&lt;/b&gt; &amp; more</div>');
        await save(user, D, { gratitude: '<ul><li>a</li></ul>' });
        expect((await append({ v1 }, { text: 'b' })).body.entry.sections.gratitude).toBe('<ul><li>a</li><li>b</li></ul>');
    });

    it('writes once per idempotencyKey, even at the same instant', async () => {
        const user = await a.signUp();
        const { v1 } = await user.token();
        const idempotencyKey = 'key-of-this-line';
        const answers = await Promise.all([1, 2, 3].map(() => append({ v1 }, { text: 'once', idempotencyKey })));
        expect(answers.map((r) => r.body.appended).sort()).toEqual([false, false, true]);
        expect(answers.every((r) => r.body.entry.sections.gratitude === '<div>once</div>')).toBe(true);
        expect((await append({ v1 }, { text: 'once', idempotencyKey }, '2026-03-11')).body.error.code).toBe('idempotency_key_reused');
        // Without a key, asked twice is written twice.
        await append({ v1 }, { text: 'twice' });
        expect((await append({ v1 }, { text: 'twice' })).body.entry.sections.gratitude).toBe('<div>once</div><div>twice</div><div>twice</div>');
    });

    it('never adds to a text it cannot read', async () => {
        const user = await a.signUp();
        const { v1 } = await user.token();
        await save(user, D, { gratitude: 'x' });
        await a.pg.query(`UPDATE entries SET gratitude = 'jenc1:AAAA' WHERE user_id = $1`, [user.id]);
        vi.spyOn(console, 'error').mockImplementation(() => {});
        expect((await v1('GET', `/entries/${D}`)).body).toMatchObject({ unreadable: ['gratitude'], sections: { gratitude: null } });
        expect((await append({ v1 }, { text: 'y' })).body.error.code).toBe('unreadable_section');
    });
});

describe('reading', () => {
    it('lists by range and page, and searches whatever the accents', async () => {
        const user = await a.signUp();
        for (let day = 1; day <= 5; day++) await save(user, `2026-04-0${day}`, { personal: day === 2 ? 'Un <b>été</b> à la mer' : `day ${day}` });
        const page = await user.v1('GET', '/entries?limit=2&to=2026-04-04');
        expect(page.body.items.map((e: any) => e.date)).toEqual(['2026-04-04', '2026-04-03']);
        const next = await user.v1('GET', `/entries?limit=2&to=2026-04-04&cursor=${page.body.nextCursor}`);
        expect(next.body).toMatchObject({ items: [{ date: '2026-04-02' }, { date: '2026-04-01' }], nextCursor: null });
        expect((await user.v1('GET', '/entries?q=ETE%20a%20la')).body.items.map((e: any) => e.date)).toEqual(['2026-04-02']);
        expect((await user.v1('GET', '/entries?q=div')).body.items).toEqual([]);
        expect((await user.v1('GET', '/entries?limit=500')).status).toBe(400);
        expect((await user.v1('GET', '/streak?today=2026-04-07')).body).toEqual({ days: 5, atRisk: true });
    });

    it('syncs in pages, then only what changed', async () => {
        const user = await a.signUp();
        // Old enough to be out of the margin; the same instant for all, to page inside it.
        await a.pg.query(`INSERT INTO entries (user_id, entry_date, updated_at) SELECT $1, '2025-01-01'::date + n, '2025-06-01' FROM generate_series(0, 249) n`, [user.id]);
        const first = await user.v1('GET', '/sync');
        expect(first.body).toMatchObject({ hasMore: true, dates: null });
        const second = await user.v1('GET', `/sync?cursor=${encodeURIComponent(first.body.cursor)}`);
        expect(second.body.hasMore).toBe(false);
        expect(new Set([...first.body.changed, ...second.body.changed].map((e: any) => e.date)).size).toBe(250);
        expect(second.body.dates).toHaveLength(250);

        const { cursor } = second.body;
        expect((await user.v1('GET', `/sync?cursor=${encodeURIComponent(cursor)}`)).body.changed).toEqual([]);
        await save(user, '2025-01-01', { gratitude: 'x' });
        await user.v1('DELETE', '/entries/2025-01-02');
        const third = await user.v1('GET', `/sync?cursor=${encodeURIComponent(cursor)}`);
        expect(third.body.changed.map((e: any) => e.date)).toEqual(['2025-01-01']);
        expect(third.body.dates).toHaveLength(249);
        expect((await user.v1('GET', '/sync?cursor=nope')).status).toBe(400);
    });

    it('exports the text, and says which recordings are missing', async () => {
        const user = await a.signUp();
        const { v1 } = await user.token('read');
        await save(user, D, { gratitude: 'sun' });
        await recording(user, D);
        await recording(user, '2026-03-12');
        const { body } = await v1('GET', '/export');
        expect(body).toMatchObject({
            format: 'journal-export', version: 1, days: [{ date: D, entry: { gratitude: 'sun' }, recordings: [] }], unreadable: [],
            recordingsNotIncluded: [{ date: D, section: 'gratitude' }, { date: '2026-03-12', section: 'gratitude' }],
        });
    });
});

describe('activity', () => {
    it('says when, who and which days, never what, and groups reads', async () => {
        const user = await a.signUp();
        const { v1, id } = await user.token('write', 'my script');
        await save(user, D, { gratitude: 'typed by me' }); // not listed: it is the person
        await v1('GET', `/entries/${D}`);
        await v1('GET', '/entries?from=2026-03-01');
        await v1('GET', '/entries?from=2027-01-01'); // nothing read
        await v1('POST', `/entries/${D}/append`, { section: 'gratitude', text: 'by a script' });
        const { body } = await user.v1('GET', '/activity');
        expect(body.items).toMatchObject([
            { action: 'append', channel: 'token', tokenId: id, tokenName: 'my script', dateFrom: D, dateTo: D, canUndo: true },
            { action: 'read', count: 2, canUndo: false },
        ]);
        expect(JSON.stringify(body)).not.toMatch(/typed|by a script/);
    });

    it('undoes a write, then the undo', async () => {
        const user = await a.signUp();
        const { v1 } = await user.token();
        await save(user, D, { gratitude: 'mine', personal: 'home' });
        await v1('PATCH', `/entries/${D}`, { sections: { gratitude: 'replaced', personal: null } });
        const last = async () => (await user.v1('GET', '/activity')).body.items[0];
        const write = await last();
        expect((await user.v1('GET', `/activity/${write.id}`)).body).toMatchObject({
            changedSince: false,
            changes: [{ section: 'personal', before: 'home', now: null }, { section: 'gratitude', before: 'mine', now: 'replaced' }],
        });
        await save(user, D, { learning: 'later' });
        expect((await user.v1('GET', `/activity/${write.id}`)).body.changedSince).toBe(true);

        const undone = await user.v1('POST', `/activity/${write.id}/undo`);
        expect(undone.body.entry.sections).toEqual({ gratitude: 'mine', personal: 'home', learning: 'later', professional: null });
        expect((await user.v1('POST', `/activity/${write.id}/undo`)).body.error.code).toBe('already_undone');

        const undo = await last();
        expect(undo.action).toBe('undo');
        expect((await user.v1('POST', `/activity/${undo.id}/undo`)).body.entry.sections).toMatchObject({ gratitude: 'replaced', personal: null });
    });

    it('leaves no empty day behind when it undoes the write that made it', async () => {
        const user = await a.signUp();
        const { v1 } = await user.token();
        await v1('POST', `/entries/${D}/append`, { section: 'gratitude', text: 'x' });
        const [write] = (await user.v1('GET', '/activity')).body.items;
        expect(write.action).toBe('create');
        expect((await user.v1('POST', `/activity/${write.id}/undo`)).body).toEqual({ date: D, entry: null });
        const [undo] = (await user.v1('GET', '/activity')).body.items;
        expect((await user.v1('POST', `/activity/${undo.id}/undo`)).body.entry.sections.gratitude).toBe('<div>x</div>');
    });

    it('keeps what a script wrote when an open editor saves over it', async () => {
        const user = await a.signUp();
        const { v1 } = await user.token();
        await save(user, D, { gratitude: 'mine' });
        await v1('POST', `/entries/${D}/append`, { section: 'gratitude', text: 'from the script' });
        await save(user, D, { gratitude: 'mine, longer' });
        await save(user, D, { gratitude: 'mine, even longer' });
        const { body } = await user.v1('GET', '/activity');
        expect(body.items.map((i: any) => [i.channel, i.action])).toEqual([['web', 'update'], ['token', 'append']]);
        const { body: detail } = await user.v1('GET', `/activity/${body.items[0].id}`);
        expect(detail.changes[0].before).toBe('mine<div>from the script</div>');
    });
});

describe('trash', () => {
    it('brings a day back with its text, its recordings and its dates', async () => {
        const user = await a.signUp();
        const { v1 } = await user.token();
        const { body: before } = await save(user, D, { gratitude: 'sun' });
        await recording(user, D, [0, 0, 7, 8, 9]);
        expect((await v1('DELETE', `/entries/${D}`)).body).toEqual({ deleted: true });
        expect((await v1('DELETE', `/entries/${D}`)).status).toBe(404);
        expect((await user.v1('GET', `/entries/${D}`)).status).toBe(404);
        const [item] = (await user.v1('GET', '/activity')).body.items;
        expect(item).toMatchObject({ action: 'delete', tokenName: 'script', canUndo: true });

        const { body } = await user.v1('POST', `/activity/${item.id}/undo`);
        expect(body.entry).toMatchObject({ date: D, sections: { gratitude: 'sun' }, recordings: ['gratitude'], createdAt: before.createdAt });
        expect(body.entry.updatedAt > before.updatedAt).toBe(true);
        const audio = await user.fetch(`/api/entries/audio/${D}/gratitude_audio`);
        expect([...Buffer.from(await audio.arrayBuffer())]).toEqual([0, 0, 7, 8, 9]);
        expect((await user.v1('GET', '/trash')).body.items).toEqual([]);
        expect((await user.v1('GET', '/activity')).body.items[0]).toMatchObject({ canUndo: false });
    });

    it('never puts a day back over another one', async () => {
        const user = await a.signUp();
        await save(user, D, { gratitude: 'old' });
        await user.v1('DELETE', `/entries/${D}`);
        await save(user, D, { gratitude: 'new' });
        const [item] = (await user.v1('GET', '/trash')).body.items;
        expect((await user.v1('POST', `/trash/${item.id}/restore`)).body.error.code).toBe('day_taken');
        await save(user, D, { gratitude: '<br>' });
        expect((await user.v1('POST', `/trash/${item.id}/restore`)).body.entry.sections.gratitude).toBe('old');
        expect((await user.v1('POST', `/trash/${item.id}/restore`)).status).toBe(404);
    });

    it('is emptied after 30 days, the log after 90', async () => {
        const user = await a.signUp();
        const { v1 } = await user.token();
        await v1('PATCH', `/entries/${D}`, { sections: { gratitude: 'x' } });
        await recording(user, D);
        await v1('DELETE', `/entries/${D}`);
        const { purge } = await import('../entries/maintenance');
        const count = async (table: string) => (await a.pg.query<any>(`SELECT count(*)::int n FROM ${table} WHERE user_id = $1`, [user.id])).rows[0].n;
        await purge();
        expect([await count('deleted_entries'), await count('deleted_audio'), await count('activity'), await count('entry_versions')]).toEqual([1, 1, 2, 1]);
        await a.pg.query(`UPDATE deleted_entries SET deleted_at = now() - interval '31 days'`);
        await purge();
        expect([await count('deleted_entries'), await count('deleted_audio'), await count('activity')]).toEqual([0, 0, 2]);
        await a.pg.query(`UPDATE activity SET at = now() - interval '91 days'`);
        await purge();
        expect([await count('activity'), await count('entry_versions')]).toEqual([0, 0]);
    });
});
