// The MCP server, driven by the official client.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startInstance } from './helpers/instance';

type Instance = Awaited<ReturnType<typeof startInstance>>;
let a: Instance;
beforeAll(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    a = await startInstance();
}, 60_000);
afterAll(() => a?.stop());

async function connect(token: string) {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${a.origin}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${token}`, 'X-Client': 'my-agent' } },
    }));
    return {
        client,
        async call(name: string, args: object) {
            const result: any = await client.callTool({ name, arguments: args as any });
            const text = result.content[0].text;
            return result.isError ? { error: text } : JSON.parse(text);
        },
    };
}
const D = '2026-05-02';

describe('MCP', () => {
    it('reads a week and adds one line, and nothing else changes', async () => {
        const user = await a.signUp();
        await user.v1('PATCH', `/entries/${D}`, { sections: { professional: '<b>Shipped</b> it', gratitude: '<ul><li>sun</li></ul>' } });
        const { client, call } = await connect((await user.token()).token);
        expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['get_entry', 'list_entries', 'search_entries', 'append_to_entry']);
        expect(await call('list_entries', { from: '2026-04-28', to: '2026-05-04' }))
            .toEqual({ entries: [{ date: D, professional: '**Shipped** it', gratitude: '- sun' }] });

        const line = { date: D, section: 'gratitude', text: 'a friend called' };
        expect(await call('append_to_entry', line)).toEqual({ date: D, section: 'gratitude', added: true });
        expect(await call('append_to_entry', line)).toMatchObject({ added: false });
        expect((await user.v1('GET', `/entries/${D}`)).body.sections)
            .toEqual({ professional: '<b>Shipped</b> it', personal: null, learning: null, gratitude: '<ul><li>sun</li><li>a friend called</li></ul>' });
        expect(await call('search_entries', { query: 'FRIEND' })).toMatchObject({ entries: [{ date: D }] });

        const { body } = await user.v1('GET', '/activity');
        expect(body.items).toMatchObject([{ channel: 'mcp', client: 'my-agent', action: 'append', canUndo: true }, { channel: 'mcp', action: 'read' }]);
        await client.close();
    });

    it('needs an explicit day, and explains what is wrong', async () => {
        const { client, call } = await connect((await (await a.signUp()).token()).token);
        expect((await call('get_entry', { date: D })).error).toMatch(/not_found/);
        expect((await call('append_to_entry', { section: 'gratitude', text: 'x' })).error).toMatch(/date/);
        expect((await call('append_to_entry', { date: 'today', section: 'gratitude', text: 'x' })).error).toMatch(/YYYY-MM-DD/);
        await client.close();
    });

    it('shows no writing tool to a read token', async () => {
        const { client } = await connect((await (await a.signUp()).token('read')).token);
        expect((await client.listTools()).tools.map((t) => t.name)).not.toContain('append_to_entry');
        await client.close();
    });

    it('opens to a token only, never to a page of another site', async () => {
        const user = await a.signUp();
        const { token } = await user.token();
        const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
        const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
        expect((await user.fetch('/mcp', { method: 'POST', headers, body })).status).toBe(401);
        expect((await fetch(`${a.origin}/mcp`, { method: 'POST', headers: { ...headers, Authorization: 'Bearer nope' }, body })).status).toBe(401);
        expect((await fetch(`${a.origin}/mcp`, { method: 'POST', headers: { ...headers, Authorization: `Bearer ${token}`, Origin: 'https://elsewhere.example' }, body })).status).toBe(403);
    });
});
