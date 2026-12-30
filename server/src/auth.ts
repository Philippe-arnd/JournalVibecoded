import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { apiKey } from "@better-auth/api-key";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "./db";
import { sendEmail } from "./utils/send-email";
import * as schema from "./db/schema";
import { ALLOWED_ORIGINS } from "./origins";
import { deleteAccountData } from "./account/deleteAccountData";
import { OAUTH_DISABLED_PATHS, oauthPlugins } from "./oauth-config";

// Without email nobody could confirm an address: sign-up is refused, never left unverified.
const canSendEmail = () => !!(process.env.SMTP_HOST || process.env.RESEND_API_KEY);
const refuse = (message: string) => { throw new APIError("BAD_REQUEST", { message }); };

const baseURL = process.env.BETTER_AUTH_URL || "http://localhost:3000";
const appUrl = process.env.CLIENT_URL || "http://localhost:5173";

// Not awaited: the response time would otherwise tell whether the account exists.
// sendEmail logs its own failures.
function sendInBackground(message: Parameters<typeof sendEmail>[0]) {
    void (async () => sendEmail(message))().catch(() => {});
}

export const auth = betterAuth({
    database: drizzleAdapter(db, {
        provider: "pg",
        schema: schema 
    }),
    baseURL,
    plugins: [
        // Personal access tokens. Never set enableSessionForAPIKeys: a token must not act as a
        // session, or it could reach /api/auth, the recordings and the token management.
        apiKey({
            defaultPrefix: "jrn_",
            rateLimit: { enabled: true, timeWindow: 60_000, maxRequests: 300 },
        }),
        // "Connect an application": claude.ai and other MCP clients.
        ...oauthPlugins(baseURL, appUrl),
    ],
    // Tokens are managed by /api/v1/tokens only, which sets their permissions.
    disabledPaths: [
        ...["create", "get", "list", "update", "delete", "delete-all-expired-api-keys"].map((p) => `/api-key/${p}`),
        ...OAUTH_DISABLED_PATHS,
    ],
    emailAndPassword: {
        enabled: true,
        requireEmailVerification: true,
        // A new password signs out every device: someone else may have been in.
        revokeSessionsOnPasswordReset: true,
        async sendResetPassword({ url, user }: { url: string; user: any }) {
             sendInBackground({
                 to: user.email,
                 subject: "Reset Password",
                 templateName: "reset_password.html",
                 data: { url }
             });
        },
    },
    emailVerification: {
        async sendVerificationEmail({ url, user }: { url: string; user: any }) {
             // Append the correct callbackURL to the generated verification link
             const verificationUrl = new URL(url);
             verificationUrl.searchParams.set("callbackURL", appUrl + "/home");
             
             sendInBackground({
                 to: user.email,
                 subject: "Verify Email",
                 templateName: "confirm_signup.html",
                 data: { url: verificationUrl.toString() }
             });
        },
        autoSignInAfterVerification: true,
    },
    user: {
        deleteUser: {
            enabled: true,
            // Everything goes in this one transaction; better-auth then finds nothing left to delete.
            beforeDelete: ({ id }) => deleteAccountData(id),
        },
    },
    hooks: {
        before: createAuthMiddleware(async (ctx) => {
            // better-auth would accept a recent sign-in instead of the password.
            if (ctx.path === "/delete-user" && !ctx.body?.password) refuse("Your password is required.");
            if (canSendEmail()) return;
            if (ctx.path === "/sign-up/email") refuse("This server sends no email: ask its administrator to create your account.");
            if (ctx.path === "/request-password-reset") refuse("This server sends no email: ask its administrator for a new password.");
        }),
    },
    trustedOrigins: ALLOWED_ORIGINS,
    // The default, except under tests, where better-auth turns it off.
    advanced: { disableOriginCheck: false },
    // better-auth only rate-limits by default when NODE_ENV=production, which the image never
    // set: sign-in was open to brute force. Its built-in stricter rules for sign-in/sign-up/
    // password reset apply on top of this global limit.
    rateLimit: {
        enabled: process.env.NODE_ENV !== "test",
        window: 60,
        max: 100,
        customRules: { "/delete-user": { window: 10, max: 3 } }, // it checks a password
    },
});
