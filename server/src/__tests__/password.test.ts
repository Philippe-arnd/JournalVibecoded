import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const { sendEmail } = vi.hoisted(() => ({ sendEmail: vi.fn() }));
vi.mock('../utils/send-email', () => ({ sendEmail }));

import { PASSWORD, startInstance } from './helpers/instance';

let instance: Awaited<ReturnType<typeof startInstance>>;

beforeAll(async () => { instance = await startInstance(); }, 60_000);
afterAll(() => instance?.stop());

it('signs out every device when the password is reset', async () => {
    const user = await instance.signUp();
    await instance.post('/sign-in/email', { email: user.email, password: PASSWORD });
    sendEmail.mockClear();
    await instance.post('/request-password-reset', { email: user.email, redirectTo: 'http://localhost:5173/update-password' });
    await expect.poll(() => sendEmail.mock.calls.length).toBe(1);
    const token = new URL(sendEmail.mock.calls[0][0].data.url).pathname.split('/').pop();

    const reset = await instance.post('/reset-password', { token, newPassword: 'another long password' });
    expect(reset.status).toBe(200);
    const { rows } = await instance.pg.query('SELECT id FROM session WHERE user_id = $1', [user.id]);
    expect(rows).toEqual([]);
    expect((await user.v1('GET', '/entries')).status).toBe(401);
});

it('answers before the email leaves, so that the time says nothing about the account', async () => {
    const user = await instance.signUp();
    sendEmail.mockReturnValue(new Promise(() => {})); // a mail server that never answers
    const answer = (email: string) => Promise.race([
        instance.post('/request-password-reset', { email }).then((r) => r.status),
        new Promise((resolve) => setTimeout(resolve, 3000, 'still waiting for the email')),
    ]);
    expect(await answer('nobody@example.com')).toBe(200);
    expect(await answer(user.email)).toBe(200);
    sendEmail.mockReset();
});

it('survives an email that cannot be sent', async () => {
    const user = await instance.signUp();
    sendEmail.mockRejectedValue(new Error('refused'));
    expect((await instance.post('/request-password-reset', { email: user.email })).status).toBe(200);
    sendEmail.mockReset();
});
