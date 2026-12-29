// Where the API is. Set at build time when it is on another origin; else this one, where nginx
// forwards /api (nginx.conf).
export const API_BASE_URL = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:3000' : '');
