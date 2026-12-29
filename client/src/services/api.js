import { API_BASE_URL } from '../lib/apiUrl';
import { createJournalApi } from '../lib/journal-api';

/** The public API (docs/api.md), with the browser's session. */
export const api = createJournalApi({ baseUrl: API_BASE_URL });
