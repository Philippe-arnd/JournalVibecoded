import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "./db";
import { sendEmail } from "./utils/send-email";
import * as schema from "./db/schema";
import { ALLOWED_ORIGINS } from "./origins";
import { deleteAccountData } from "./account/deleteAccountData";

// Without email nobody could confirm an address: sign-up is refused, never left unverified.
const canSendEmail = () => !!(process.env.SMTP_HOST || process.env.RESEND_API_KEY);
const refuse = (message: string) => { throw new APIError("BAD_REQUEST", { message }); };

export const auth = betterAuth({
    database: drizzleAdapter(db, {
        provider: "pg",
        schema: schema 
    }),
    baseURL: process.env.BETTER_AUTH_URL || "http://localhost:3000",
    emailAndPassword: {
        enabled: true,
        requireEmailVerification: true,
        async sendResetPassword({ url, user }: { url: string; user: any }) {
             await sendEmail({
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
             const frontendUrl = process.env.CLIENT_URL || "http://localhost:5173";
             const verificationUrl = new URL(url);
             verificationUrl.searchParams.set("callbackURL", frontendUrl + "/home");
             
             await sendEmail({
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
