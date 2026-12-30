// `npm run sandbox`: a complete instance to build and test against, with fake entries and ready
// tokens. In memory: everything is gone when it stops. It only listens on this machine, needs no
// settings, and refuses to run in production.
import { randomBytes } from "crypto";
import { existsSync } from "fs";
import path from "path";
import express from "express";

if (process.env.NODE_ENV === "production") {
    console.error("The sandbox hands out write tokens: it never runs in production.");
    process.exit(1);
}

const root = path.join(__dirname, "../..");
const PORT = Number(process.env.SANDBOX_PORT) || 3000;
const HOST = "127.0.0.1";
const EMAIL = "sandbox@example.com";
const password = randomBytes(6).toString("hex");
const address = `http://localhost:${PORT}`;

process.on("uncaughtException", (e: any) => {
    console.error(e.code === "EADDRINUSE" ? `Port ${e.port} is already used. Try: SANDBOX_PORT=4000 npm run sandbox` : e);
    process.exit(1);
});

const DAY_MS = 24 * 60 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, "0");
/** The local calendar day, n days ago. */
const day = (n: number) => {
    const d = new Date(Date.now() - n * DAY_MS);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const FAKE_ENTRIES: [number, Record<string, string>][] = [
    [1, {
        professional: "<div>Demo of the new report. <b>It worked the first time.</b></div>",
        personal: "Walked home along the river.",
        learning: "<ul><li>Ask for the constraint first</li><li>Then for the wish</li></ul>",
        gratitude: "Léa's soup.",
    }],
    [2, { professional: "Three meetings, one decision.", personal: "Called my parents." }],
    [3, { learning: "How to write &lt;b&gt;HTML&lt;/b&gt; as text &amp; keep it that way.", gratitude: "<ul><li>Sun at lunch</li></ul>" }],
    [4, { personal: "Un été à la mer, en photos.", gratitude: "A letter in the mailbox 📮" }],
    [6, { professional: "Fixed the oldest bug of the list.", gratitude: "Quiet morning." }],
    [12, { learning: "Bread needs time, not kneading.", personal: "Baked with Tom." }],
    [40, { professional: "First week in the new team.", gratitude: "They kept me a seat." }],
];

async function main() {
    const { startMemoryDb } = await import("./memory-db");
    const memory = await startMemoryDb();
    // Set before the server is imported, so nothing of a local .env is used: neither a real
    // database, nor a mail server, nor statistics. "test": the server does not listen by itself.
    Object.assign(process.env, {
        NODE_ENV: "test",
        DATABASE_URL: memory.url,
        DATABASE_ADMIN_URL: memory.url,
        BETTER_AUTH_URL: address,
        CLIENT_URL: address,
        BETTER_AUTH_SECRET: randomBytes(32).toString("base64"), // gitleaks:allow (made at each start)
        ENTRY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
        LEGACY_ENCRYPTION_KEY: "",
        SMTP_HOST: "",
        RESEND_API_KEY: "",
    });
    const { default: server } = await import("../src/server");
    const { createUser } = await import("../src/account/createUser");
    const { withRLS } = await import("../src/db");
    const { saveEntry } = await import("../src/entries/service");
    const { createToken, setExternalAccess } = await import("../src/v1/tokens");

    const userId = await createUser(EMAIL, password);
    await withRLS(userId, async (tx) => {
        for (const [ago, sections] of FAKE_ENTRIES) await saveEntry(tx, { userId, actor: { channel: "web" } }, day(ago), sections);
    });
    await setExternalAccess(userId, true);
    const writer = await createToken(userId, { name: "sandbox", access: "write", expiresInDays: 1 });
    const reader = await createToken(userId, { name: "read only", access: "read", expiresInDays: 1 });

    // The web app too, when it is built (npm run build --prefix client).
    const built = path.join(root, "client/dist");
    const withApp = existsSync(path.join(built, "index.html"));
    const site = express();
    site.get("/llms.txt", (_req, res) => res.type("text/plain").sendFile(path.join(root, "docs/api.md")));
    if (withApp) {
        // The script policy of production: what it refuses must be seen here first.
        const { contentSecurityPolicy } = await import("../../client/csp.mjs");
        const policy = contentSecurityPolicy();
        site.use((req, res, next) => {
            if (!/^\/(api\/|mcp$|health$|\.well-known\/)/.test(req.path)) res.set("Content-Security-Policy", policy);
            next();
        });
        site.use(express.static(built));
        site.get(/^\/(?!api\/|mcp$|health$|\.well-known\/)/, (_req, res) => res.sendFile(path.join(built, "index.html")));
    }
    site.use(server);
    site.listen(PORT, HOST);

    // The example runs on another port: another origin, like a front-end hosted elsewhere.
    const examples = express();
    examples.get("/week/journal-api.js", (_req, res) => res.sendFile(path.join(root, "client/src/lib/journal-api.js")));
    examples.use(express.static(path.join(root, "examples")));
    examples.listen(PORT + 1, HOST);

    console.log(`
Sandbox ready. Fake entries, in memory: stop it with Ctrl-C and everything is gone.

  App          ${withApp ? `${address}/login` : "not built (npm run build --prefix client)"}
  Sign in      ${EMAIL} / ${password}
  API          ${address}/api/v1   (guide: ${address}/llms.txt)
  MCP          ${address}/mcp
  Write token  ${writer.token}
  Read token   ${reader.token}
  Example      http://localhost:${PORT + 1}/week/#url=${encodeURIComponent(address)}&token=${writer.token}
`);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
