// What an instance needs, or can do without: email through any SMTP server, accounts made on the
// command line when there is none, dictation only where whisper runs, and backups that restore.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { execFile } from 'child_process';
import path from 'path';
import type { AddressInfo } from 'net';
import { SMTPServer } from 'smtp-server';
import { simpleParser, type ParsedMail } from 'mailparser';
import { startInstance, PASSWORD } from './helpers/instance';

type Instance = Awaited<ReturnType<typeof startInstance>>;

const script = (name: string, args: string[], env: Record<string, string>) =>
    new Promise<{ code: number; out: string }>((resolve) => {
        execFile(path.join(__dirname, '../../node_modules/.bin/tsx'), [`src/scripts/${name}.ts`, ...args],
            { cwd: path.join(__dirname, '../..'), env: { ...process.env, ...env } },
            (error, stdout, stderr) => resolve({ code: error ? 1 : 0, out: stdout + stderr }));
    });

describe('with an SMTP server', () => {
    const inbox: ParsedMail[] = [];
    const smtp = new SMTPServer({
        authOptional: true,
        disabledCommands: ['STARTTLS'],
        onData: (stream, _session, done) => { simpleParser(stream).then((mail) => { inbox.push(mail); done(); }, done); },
    });
    let a: Instance;
    const logged: string[] = [];

    beforeAll(async () => {
        for (const level of ['log', 'error'] as const) vi.spyOn(console, level).mockImplementation((...args) => { logged.push(args.join(' ')); });
        await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve));
        a = await startInstance({
            SMTP_HOST: '127.0.0.1', SMTP_PORT: String((smtp.server.address() as AddressInfo).port), RESEND_API_KEY: '',
            EMAIL_FROM: 'Journal <journal@example.org>', CLIENT_URL: 'http://localhost:5173',
        });
    }, 60_000);
    afterAll(async () => {
        await a?.stop();
        await new Promise<void>((resolve) => smtp.close(() => resolve()));
    });

    const nextMail = async () => {
        await vi.waitFor(() => expect(inbox.length).toBeGreaterThan(0), { timeout: 5000 });
        return inbox.shift()!;
    };
    const linkIn = (mail: ParsedMail) => {
        const link = new URL(/<a href="([^"]+)"/.exec(mail.html as string)![1].replaceAll('&amp;', '&'));
        return a.origin + link.pathname + link.search;
    };

    it('confirms an address and resets a password by email, without logging who', async () => {
        const email = 'someone@example.com';
        expect((await a.post('/sign-up/email', { email, password: PASSWORD, name: 'S' })).status).toBe(200);
        const confirmation = await nextMail();
        expect(confirmation.from?.text).toContain('journal@example.org');
        expect(confirmation.html).not.toMatch(/philapps|googleapis|{{/);
        expect((await a.post('/sign-in/email', { email, password: PASSWORD })).status).toBe(403);
        inbox.length = 0;
        expect((await fetch(linkIn(confirmation), { redirect: 'manual' })).status).toBe(302);
        expect((await a.post('/sign-in/email', { email, password: PASSWORD })).status).toBe(200);

        inbox.length = 0;
        await a.post('/request-password-reset', { email, redirectTo: 'http://localhost:5173/update-password' });
        const landing = await fetch(linkIn(await nextMail()), { redirect: 'manual' });
        const token = new URL(landing.headers.get('location')!).searchParams.get('token');
        expect((await a.post('/reset-password', { newPassword: 'another battery staple', token })).status).toBe(200);
        expect((await a.post('/sign-in/email', { email, password: 'another battery staple' })).status).toBe(200);
        expect(logged.join('\n')).not.toMatch(/someone@example\.com|token=/);
    }, 20_000);
});

describe('without email or whisper', () => {
    let a: Instance;
    beforeAll(async () => {
        vi.spyOn(console, 'log').mockImplementation(() => {});
        a = await startInstance({ SMTP_HOST: '', RESEND_API_KEY: '', WHISPER_URL: '' });
    }, 60_000);
    afterAll(() => a?.stop());

    it('refuses to sign anyone up unverified', async () => {
        const response = await a.post('/sign-up/email', { email: 'x@example.com', password: PASSWORD, name: 'X' });
        expect(response.status).toBe(400);
        expect((await response.json()).message).toMatch(/ask its administrator/);
        expect((await a.post('/request-password-reset', { email: 'x@example.com' })).status).toBe(400);
        expect((await a.pg.query('SELECT 1 FROM "user"')).rows).toEqual([]);
    });

    it('creates accounts and resets passwords on the command line, and says dictation is off', async () => {
        const env = { DATABASE_URL: a.url, DATABASE_ADMIN_URL: a.url };
        const password = async (command: string) => {
            const { code, out } = await script('user', [command, 'Admin@example.com'], env);
            expect(code, out).toBe(0);
            return /^Password: (\S+)$/m.exec(out)![1];
        };
        const signIn = (secret: string) => a.post('/sign-in/email', { email: 'admin@example.com', password: secret });
        const first = await password('create');
        const signedIn = await signIn(first);
        expect(signedIn.status).toBe(200);
        const Cookie = signedIn.headers.getSetCookie()[0].split(';')[0];
        const dictation = await fetch(`${a.origin}/api/transcribe`, { method: 'POST', headers: { Cookie, 'Content-Type': 'audio/webm' }, body: 'x' });
        expect(dictation.status).toBe(501);

        expect((await script('user', ['create', 'admin@example.com'], env)).code).toBe(1);
        const second = await password('reset-password');
        expect((await signIn(first)).status).toBe(401);
        expect((await signIn(second)).status).toBe(200);
    }, 40_000);
});

describe('backup check', () => {
    let a: Instance;
    let env: Record<string, string>;
    const check = (more: Record<string, string> = {}) => script('check-backup', [], { ...env, ...more });
    beforeAll(async () => {
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.doMock('../utils/send-email', () => ({ sendEmail: async () => {} }));
        a = await startInstance();
        env = { DATABASE_URL: a.url, DATABASE_ADMIN_URL: a.url, ENTRY_ENCRYPTION_KEY: process.env.ENTRY_ENCRYPTION_KEY!, LEGACY_ENCRYPTION_KEY: '' };
        await a.signUp();
    }, 60_000);
    afterAll(() => a?.stop());

    it('fails on an empty journal, missing protection or the wrong key, and never prints content', async () => {
        const empty = await check();
        expect(empty.code).toBe(1);
        expect(empty.out).toMatch(/entries is empty/);

        const user = await a.signUp();
        await user.fetch('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entry_date: '2026-01-01', gratitude: 'very private' }) });
        await user.fetch('/api/entries/audio/2026-01-01/gratitude_audio', { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: Buffer.from([0, 0, 1, 2, 3]) });
        expect((await check()).out).toMatch(/no row level security/);
        expect((await script('apply-rls-prod', [], env)).code).toBe(0);

        const good = await check();
        expect(good.out).toMatch(/2 readable, 0 unreadable[\s\S]*BACKUP OK/);
        expect(good.code).toBe(0);
        const wrong = await check({ ENTRY_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') });
        expect(wrong.code).toBe(1);
        expect(wrong.out).toMatch(/2 values cannot be decrypted/);
        expect(good.out + wrong.out).not.toMatch(/very private|jenc1:/);
    }, 60_000);
});
