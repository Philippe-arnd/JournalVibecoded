import { expect, it } from "vitest";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

// The API and the web app are on two origins: the emailed link must end on the web app's page.
it("sends the reset link back to the absolute page the client asked for", async () => {
    let link = "";
    const auth = betterAuth({
        database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
        secret: "test-secret-key-minimum-32-characters-long",
        baseURL: "https://api.example.com",
        trustedOrigins: ["https://app.example.com"],
        emailAndPassword: { enabled: true, sendResetPassword: async ({ url }) => { link = url; } },
    });
    const post = (path: string, body: object) => auth.handler(new Request(`https://api.example.com/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://app.example.com" },
        body: JSON.stringify(body),
    }));
    await post("/sign-up/email", { email: "a@example.com", password: "Password123", name: "a" });
    await post("/request-password-reset", { email: "a@example.com", redirectTo: "https://app.example.com/update-password" });
    await expect.poll(() => link).not.toBe("");

    const opened = await auth.handler(new Request(link));
    expect(opened.status).toBe(302);
    expect(opened.headers.get("location")).toMatch(/^https:\/\/app\.example\.com\/update-password\?token=.+/);
});
