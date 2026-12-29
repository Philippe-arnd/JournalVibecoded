// Email: SMTP when SMTP_HOST is set, else the Resend API when RESEND_API_KEY is set. With neither,
// auth.ts refuses what needs an email (sign-up, password reset) and says what to do instead.
import nodemailer from "nodemailer";
import { Resend } from "resend";
import fs from "fs";
import path from "path";

async function deliver(message: { from: string; to: string; subject: string; html: string }) {
    const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, RESEND_API_KEY } = process.env;
    if (SMTP_HOST) {
        const port = Number(SMTP_PORT) || 587;
        const auth = SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASS || "" } : undefined;
        await nodemailer.createTransport({
            host: SMTP_HOST,
            port,
            secure: port === 465, // elsewhere, STARTTLS
            requireTLS: !!auth, // never send a password in clear
            auth,
            connectionTimeout: 15_000,
        }).sendMail(message);
        return;
    }
    // The SDK reports a refusal in its answer instead of throwing.
    const { error } = await new Resend(RESEND_API_KEY).emails.send(message);
    if (error) throw new Error(error.message);
}

export async function sendEmail({
    to,
    subject,
    templateName,
    data
}: {
    to: string;
    subject: string;
    templateName: string;
    data: Record<string, string>;
}) {
    // Neither the recipient nor the data is logged: the links hold live tokens.
    try {
        const values: Record<string, string> = { clientUrl: process.env.CLIENT_URL || "http://localhost:5173", ...data };
        const html = fs.readFileSync(path.join(process.cwd(), "src/templates", templateName), "utf-8")
            .replace(/{{(\w+)}}/g, (whole, name) => values[name] ?? whole);
        await deliver({ from: process.env.EMAIL_FROM || "onboarding@resend.dev", to, subject, html });
        console.log(`[email] ${templateName} sent`);
    } catch (error) {
        console.error(`[email] ${templateName} not sent:`, (error as any)?.code ?? "", (error as any)?.responseCode ?? (error as Error).name);
        throw error;
    }
}
