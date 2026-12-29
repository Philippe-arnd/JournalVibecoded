// Connecting an application (claude.ai) to /mcp through OAuth: the whole flow on a real server.
import { createHash, randomBytes } from 'crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PASSWORD, startInstance } from './helpers/instance';

// The only outside call: the document in which a client describes itself.
const CLIENT = 'https://claude.example/oauth/client.json';
const CALLBACK = 'https://claude.example/callback';
vi.mock('@better-auth/cimd/node', () => ({
    fetchClientMetadataResource: async () => Response.json({
        client_id: CLIENT, client_name: 'Claude', redirect_uris: [CALLBACK], grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'], token_endpoint_auth_method: 'none',
    }),
}));

const RESOURCE = 'http://localhost:3000/mcp';
const APP = 'http://localhost:5173'; // the web app, on another origin than the API
const D = '2026-01-02';
const hash = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');
const newVerifier = () => randomBytes(32).toString('base64url');

describe('OAuth for MCP clients', () => {
    let instance: Awaited<ReturnType<typeof startInstance>>;
    type User = Awaited<ReturnType<typeof instance.signUp>>;
    beforeAll(async () => { instance = await startInstance(); }, 30_000);
    afterAll(() => instance.stop());

    const authorizePath = (verifier: string) => `/api/auth/oauth2/authorize?${new URLSearchParams({
        response_type: 'code', client_id: CLIENT, redirect_uri: CALLBACK, scope: 'journal:read journal:write offline_access',
        state: 'xyz', resource: RESOURCE, code_challenge: hash(verifier), code_challenge_method: 'S256',
    })}`;
    // better-auth answers a fetch with { url }, and a page load with a redirect to it.
    const ask = async (user: User, verifier: string) => (await (await user.fetch(authorizePath(verifier))).json() as any).url as string;
    const consent = async (user: User, oauth_query: string, body: object = {}, origin = APP) => {
        const response = await user.fetch('/api/auth/oauth2/consent', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ accept: true, ...body, oauth_query }),
        });
        return { status: response.status, body: await response.json().catch(() => null) as any };
    };
    const token = async (body: Record<string, string>) => {
        const response = await fetch(`${instance.origin}/api/auth/oauth2/token`, {
            method: 'POST', body: new URLSearchParams({ client_id: CLIENT, resource: RESOURCE, ...body }),
        });
        return { status: response.status, body: await response.json() as any };
    };
    /** What the browser, then the application do. Asks for writing unless `scope` says otherwise. */
    async function connect(user: User, { scope, on = true }: { scope?: string; on?: boolean } = {}) {
        if (on) await user.v1('PUT', '/external-access', { enabled: true });
        const verifier = newVerifier();
        let back = await ask(user, verifier);
        if (back.startsWith(`${APP}/connect?`)) back = (await consent(user, back.split('?')[1], scope ? { scope } : {})).body.url;
        expect(back.startsWith(CALLBACK)).toBe(true);
        expect(new URL(back).searchParams.get('state')).toBe('xyz');
        const code = new URL(back).searchParams.get('code')!;
        const answer = await token({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CALLBACK });
        expect(answer.status).toBe(200);
        return answer.body as { access_token: string; refresh_token: string };
    }
    const callMcp = async (bearer: string | null, method = 'tools/list', params = {}) => {
        const response = await fetch(`${instance.origin}/mcp`, {
            method: 'POST',
            headers: { ...(bearer && { Authorization: `Bearer ${bearer}` }), Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        return { status: response.status, challenge: response.headers.get('www-authenticate') ?? '', text: await response.text() };
    };

    it('tells a client without a token where to connect', async () => {
        const refused = await callMcp(null);
        expect(refused.status).toBe(401);
        const metadata = new URL(/resource_metadata="([^"]+)"/.exec(refused.challenge)![1]);
        const get = async (path: string) => (await fetch(instance.origin + path)).json() as any;
        const body = await get(metadata.pathname);
        expect(body.resource).toBe(RESOURCE);
        const [issuer] = body.authorization_servers;
        const server = await get(`/.well-known/oauth-authorization-server${new URL(issuer).pathname}`);
        expect(server).toMatchObject({ issuer, client_id_metadata_document_supported: true, code_challenge_methods_supported: ['S256'] });
        expect(server.token_endpoint_auth_methods_supported).toContain('none');
        expect(server.registration_endpoint).toBeUndefined();
    });

    it('sends a visitor to sign in, and a signed-in person to the consent page of the app', async () => {
        const visitor = await (await fetch(instance.origin + authorizePath(newVerifier()))).json() as any;
        expect(visitor.url).toMatch(/^http:\/\/localhost:5173\/login\?/);
        const me = await instance.signUp();
        expect(await ask(me, newVerifier())).toMatch(/^http:\/\/localhost:5173\/connect\?/);
        const client = await me.fetch(`/api/auth/oauth2/public-client?client_id=${encodeURIComponent(CLIENT)}`);
        expect((await client.json() as any).client_name).toBe('Claude');
    });

    it('connects, writes, shows up in the app, and is revoked at once', async () => {
        const me = await instance.signUp();
        const access = await connect(me);
        const added = await callMcp(access.access_token, 'tools/call', { name: 'append_to_entry', arguments: { date: D, section: 'personal', text: 'From chat' } });
        expect(added.text).toContain('added');
        expect((await me.v1('GET', `/entries/${D}?format=markdown`)).body.sections.personal).toBe('From chat');
        expect((await me.v1('GET', '/activity')).body.items[0]).toMatchObject({ channel: 'mcp', tokenName: 'Claude', canUndo: true });

        const [mine] = (await me.v1('GET', '/connections')).body.items;
        expect(mine).toMatchObject({ name: 'Claude', host: 'claude.example', access: 'write' });
        const other = await instance.signUp();
        expect((await other.v1('GET', '/connections')).body.items).toEqual([]);
        expect((await other.v1('DELETE', `/connections/${mine.id}`)).status).toBe(404);
        expect((await callMcp(access.access_token)).status).toBe(200);

        expect((await me.v1('DELETE', `/connections/${mine.id}`)).status).toBe(200);
        const refused = await callMcp(access.access_token);
        expect(refused.status).toBe(401);
        expect(refused.challenge).toContain('resource_metadata');
        expect((await token({ grant_type: 'refresh_token', refresh_token: access.refresh_token })).status).toBe(400);
    });

    it('gives a read-only connection the read tools only', async () => {
        const me = await instance.signUp();
        const { access_token } = await connect(me, { scope: 'journal:read offline_access' });
        const { text } = await callMcp(access_token);
        expect(text).toContain('list_entries');
        expect(text).not.toContain('append_to_entry');
        expect((await me.v1('GET', '/connections')).body.items[0].access).toBe('read');
    });

    it('is refused while external access is off, which also disconnects everything', async () => {
        const never = await instance.signUp();
        expect((await callMcp((await connect(never, { on: false })).access_token)).status).toBe(401);

        const me = await instance.signUp();
        const access = await connect(me);
        expect((await callMcp(access.access_token)).status).toBe(200);
        await me.v1('PUT', '/external-access', { enabled: false });
        await me.v1('PUT', '/external-access', { enabled: true });
        expect((await callMcp(access.access_token)).status).toBe(401);
        expect((await me.v1('GET', '/connections')).body.items).toEqual([]);
        expect((await token({ grant_type: 'refresh_token', refresh_token: access.refresh_token })).status).toBe(400);
    });

    it('stays connected after the person signs out of the browser', async () => {
        const me = await instance.signUp();
        const access = await connect(me);
        await me.fetch('/api/auth/sign-out', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: APP }, body: '{}' });
        const renewed = await token({ grant_type: 'refresh_token', refresh_token: access.refresh_token });
        expect(renewed.status).toBe(200);
        expect((await callMcp(renewed.body.access_token)).status).toBe(200);
    });

    it('opens nothing but /mcp', async () => {
        const me = await instance.signUp();
        const { access_token } = await connect(me);
        const status = async (path: string, init: RequestInit = {}) =>
            (await fetch(instance.origin + path, { ...init, headers: { Authorization: `Bearer ${access_token}` } })).status;
        for (const path of ['/api/v1/entries', '/api/v1/connections', '/api/entries', '/api/archive/export', `/api/entries/audio/${D}/gratitude_audio`]) {
            expect([path, await status(path)]).toEqual([path, 401]);
        }
        expect((await callMcp(`${access_token.slice(0, -6)}AAAAAA`)).status).toBe(401);
        // No way to add a client, nor to turn a session into a signed token
        for (const path of ['/token', '/oauth2/register', '/oauth2/create-client']) {
            const response = await me.fetch(`/api/auth${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: APP }, body: '{}' });
            expect([path, response.status]).toEqual([path, 404]);
        }
    });

    it('refuses a consent sent from another site, a changed request, and a wrong code verifier', async () => {
        const me = await instance.signUp();
        const query = (await ask(me, newVerifier())).split('?')[1];
        expect((await consent(me, query, {}, 'https://evil.example')).status).toBe(403);
        const forged = query.replace('claude.example%2Fcallback', 'evil.example%2Fcallback');
        expect(forged).not.toBe(query);
        expect((await consent(me, forged)).status).toBe(400);

        const { body } = await consent(me, query);
        const stolen = await token({
            grant_type: 'authorization_code', code: new URL(body.url).searchParams.get('code')!, code_verifier: 'x'.repeat(43), redirect_uri: CALLBACK,
        });
        expect(stolen.status).toBeGreaterThanOrEqual(400);
        expect(stolen.body.access_token).toBeUndefined();
    });

    it('goes away with the account', async () => {
        const me = await instance.signUp();
        const { access_token } = await connect(me);
        const gone = await me.fetch('/api/auth/delete-user', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Origin: APP }, body: JSON.stringify({ password: PASSWORD }),
        });
        expect(gone.status).toBe(200);
        expect((await callMcp(access_token)).status).toBe(401);
        expect((await instance.pg.query('SELECT 1 FROM oauth_consent WHERE user_id = $1', [me.id])).rows).toEqual([]);
    });
});

it('stays off where it cannot work, instead of stopping the server', async () => {
    const { mcpResource, oauthPlugins } = await import('../oauth-config');
    expect(mcpResource('https://journal.example.org/')).toBe('https://journal.example.org/mcp');
    expect(mcpResource('http://localhost:3000')).toBe(RESOURCE);
    for (const url of [undefined, 'nonsense', 'http://192.168.1.20:3000']) expect(oauthPlugins(url, APP)).toEqual([]);
});
