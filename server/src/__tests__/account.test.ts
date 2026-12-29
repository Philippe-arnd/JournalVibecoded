// Leaving: the account and everything it owns go at once, and nothing of the others.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { startInstance, PASSWORD } from './helpers/instance';

type Instance = Awaited<ReturnType<typeof startInstance>>;
type User = Awaited<ReturnType<Instance['signUp']>>;
let a: Instance;

beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.doMock('../utils/send-email', () => ({ sendEmail: async () => {} }));
    a = await startInstance();
}, 60_000);
afterAll(() => a?.stop());

// Tables that point at an account, from the database itself: a new one must be covered too.
async function ownedTables() {
    const { rows } = await a.pg.query<{ table_name: string; column_name: string }>(`
        SELECT k.table_name, k.column_name FROM information_schema.key_column_usage k
        JOIN information_schema.referential_constraints r USING (constraint_name)
        JOIN information_schema.constraint_column_usage u ON u.constraint_name = r.unique_constraint_name
        WHERE u.table_name = 'user' UNION
        SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'user_id'`);
    return rows;
}
async function rowsOf(id: string) {
    const counts: Record<string, number> = {};
    for (const { table_name: table, column_name: column } of await ownedTables()) {
        const { rows } = await a.pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}" WHERE "${column}" = $1`, [id]);
        counts[table] = rows[0].n;
    }
    const { rows } = await a.pg.query<{ n: number }>('SELECT count(*)::int AS n FROM verification WHERE value = $1', [id]);
    return { ...counts, verification: rows[0].n };
}
async function fill(user: User) {
    await user.fetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entry_date: '2026-01-01', gratitude: 'x' }) });
    await user.fetch('/api/entries/audio/2026-01-02/gratitude_audio', { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: Buffer.from([0, 0, 1, 2, 3]) });
    await a.pg.query(`INSERT INTO milestones (user_id, milestone_type) VALUES ($1, 'first_week')`, [user.id]);
    // A token that writes, a deleted day with a recording: activity, versions, trash.
    const { v1 } = await user.token();
    await v1('POST', '/entries/2026-01-01/append', { section: 'gratitude', text: 'y' });
    await user.fetch('/api/entries/audio/2026-01-03/gratitude_audio', { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: Buffer.from([0, 0, 1, 2, 3]) });
    await v1('DELETE', '/entries/2026-01-03');
    // A connected application (the whole flow is in oauth.test.ts).
    const client = `https://${user.id}.example/client.json`;
    await a.pg.query(`INSERT INTO oauth_client (id, client_id, redirect_uris, user_id) VALUES ($1, $1, '{}', $2)`, [client, user.id]);
    await a.pg.query(`INSERT INTO oauth_consent (id, client_id, user_id, scopes) VALUES ($1, $1, $2, '{}')`, [client, user.id]);
    await a.pg.query(`INSERT INTO oauth_refresh_token (id, token, client_id, user_id, scopes) VALUES ($1, $1, $1, $2, '{}')`, [client, user.id]);
    await a.pg.query(`INSERT INTO oauth_access_token (id, token, client_id, user_id, scopes) VALUES ($1, $1, $1, $2, '{}')`, [client, user.id]);
    await a.post('/request-password-reset', { email: user.email });
}
const remove = (user: User, body: object) => user.fetch('/api/auth/delete-user', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' }, body: JSON.stringify(body),
});

describe('account deletion', () => {
    it('needs the right password, even just after signing in', async () => {
        const user = await a.signUp();
        await fill(user);
        const before = await rowsOf(user.id);
        for (const body of [{}, { password: '' }, { password: 'wrong password' }]) {
            expect((await remove(user, body)).status).toBe(400);
        }
        expect(await rowsOf(user.id)).toEqual(before);
    });

    it('leaves no row behind, spares everyone else, and frees the email', async () => {
        const user = await a.signUp();
        const other = await a.signUp();
        await fill(user);
        await fill(other);
        const kept = await rowsOf(other.id);
        // Every table holds something, or the check below would prove nothing.
        expect(Object.entries(await rowsOf(user.id)).filter(([, n]) => n === 0)).toEqual([]);

        const response = await remove(user, { password: PASSWORD });
        expect(response.status).toBe(200);
        expect(Object.values(await rowsOf(user.id)).every((n) => n === 0)).toBe(true);
        expect((await a.pg.query('SELECT 1 FROM "user" WHERE id = $1', [user.id])).rows).toEqual([]);
        expect((await user.fetch('/api/entries')).status).toBe(401);
        expect(await rowsOf(other.id)).toEqual(kept);

        const again = await a.signUp(user.email);
        expect(await (await again.fetch('/api/entries')).json()).toEqual([]);
    });
});
