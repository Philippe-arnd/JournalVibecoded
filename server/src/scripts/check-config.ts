// First boot step (Dockerfile CMD): every setting that is missing or wrong, in one message, instead
// of one crash per setting. Prints names, never values.
import "dotenv/config";

type Env = Record<string, string | undefined>;

const parse = (value: string) => (URL.canParse(value) ? new URL(value) : null);
const isPort = (value: string) => /^\d+$/.test(value) && Number(value) > 0 && Number(value) < 65536;

/** `errors` stop the start, `warnings` do not. */
export function checkConfig(env: Env): { errors: string[]; warnings: string[] } {
    const errors: string[] = [];
    const warnings: string[] = [];

    for (const [name, use] of [
        ["DATABASE_URL", "the restricted role the app uses"],
        ["DATABASE_ADMIN_URL", "the role that owns the tables, for migrations"],
    ]) {
        const value = env[name];
        if (!value) errors.push(`${name} is not set (${use}).`);
        else if (!["postgres:", "postgresql:"].includes(parse(value)?.protocol ?? "")) {
            errors.push(`${name} is not a valid postgresql:// address. Special characters in the password must be URL-encoded.`);
        }
    }

    for (const [name, use] of [
        ["BETTER_AUTH_URL", "the address of the API, the same as CLIENT_URL unless it has its own"],
        ["CLIENT_URL", "the address people type"],
    ]) {
        const value = env[name];
        const url = value ? parse(value) : null;
        if (!value) errors.push(`${name} is not set (${use}), such as https://journal.example.org`);
        else if (!url || !["http:", "https:"].includes(url.protocol)) errors.push(`${name} is not an address such as https://journal.example.org`);
        else if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
            warnings.push(`${name} does not start with https://: sign-in and the microphone may not work.`);
        }
    }

    if (!env.BETTER_AUTH_SECRET) errors.push("BETTER_AUTH_SECRET is not set. Make one: openssl rand -hex 32");
    else if (env.BETTER_AUTH_SECRET.length < 32) warnings.push("BETTER_AUTH_SECRET is shorter than 32 characters. Make a better one: openssl rand -hex 32");

    if (!env.ENTRY_ENCRYPTION_KEY) errors.push("ENTRY_ENCRYPTION_KEY is not set. Make one, and keep a copy: openssl rand -base64 32");
    else if (Buffer.from(env.ENTRY_ENCRYPTION_KEY, "base64").length !== 32) errors.push("ENTRY_ENCRYPTION_KEY must be 32 bytes in base64: openssl rand -base64 32");

    if (env.PORT && !isPort(env.PORT)) errors.push("PORT is not a port number.");
    if ((env.SMTP_HOST || env.RESEND_API_KEY) && !env.EMAIL_FROM) warnings.push("EMAIL_FROM is not set: emails may be refused.");
    if (!env.FIRST_USER_EMAIL !== !env.FIRST_USER_PASSWORD) warnings.push("FIRST_USER_EMAIL and FIRST_USER_PASSWORD go together: no account is made.");

    return { errors, warnings };
}

if (require.main === module) {
    const { errors, warnings } = checkConfig(process.env);
    for (const warning of warnings) console.warn(`[config] WARNING: ${warning}`);
    if (errors.length > 0) {
        console.error("[config] The server cannot start. To fix:");
        for (const error of errors) console.error(`[config]   - ${error}`);
        console.error("[config] Every setting is explained in docs/self-hosting.md.");
        process.exit(1);
    }
}
