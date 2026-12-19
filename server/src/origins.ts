// Local dev origins are trusted (CORS with credentials, better-auth trustedOrigins) only when the
// app itself runs locally: in production any page served from localhost on a user's machine
// could otherwise call the API with their session cookie.
const clientUrl = process.env.CLIENT_URL || "";
const isLocal = !clientUrl || /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(clientUrl);

export const LOCAL_DEV_ORIGINS: string[] = isLocal
    ? ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:3000", "http://127.0.0.1:3000"]
    : [];

// Origins allowed to call the API with credentials: CORS and better-auth's trustedOrigins share
// this one list so they can never drift apart.
export const ALLOWED_ORIGINS: string[] = [clientUrl, ...LOCAL_DEV_ORIGINS].filter(Boolean);
