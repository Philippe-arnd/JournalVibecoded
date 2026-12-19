import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "./db";
import { sendEmail } from "./utils/send-email";
import * as schema from "./db/schema";
import { LOCAL_DEV_ORIGINS } from "./origins";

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
    trustedOrigins: [process.env.CLIENT_URL, ...LOCAL_DEV_ORIGINS].filter(Boolean) as string[],
    // better-auth only rate-limits by default when NODE_ENV=production, which the image never
    // set: sign-in was open to brute force. Its built-in stricter rules for sign-in/sign-up/
    // password reset apply on top of this global limit.
    rateLimit: {
        enabled: process.env.NODE_ENV !== "test",
        window: 60,
        max: 100,
    },
});
