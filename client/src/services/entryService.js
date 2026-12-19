import { readTimeline, writeTimeline } from '../utils/entryCache';
import { getLocalDateStr } from '../utils/date';

const VITE_API_URL = import.meta.env.VITE_API_URL || "http://localhost:3000";
const API_URL = `${VITE_API_URL}/api`;

async function apiRequest(endpoint, options = {}) {
    const res = await fetch(`${API_URL}${endpoint}`, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            ...options.headers
        },
        credentials: 'include'
    });
    if (!res.ok) {
        const error = await res.json().catch(() => ({}));
        throw new Error(error.message || `API Error: ${res.statusText}`);
    }
    return res.json();
}

// Helper to map camelCase (server) to snake_case (client legacy)
function toClientEntry(serverEntry) {
    if (!serverEntry) return null;
    return {
        id: serverEntry.id,
        user_id: serverEntry.userId,
        entry_date: serverEntry.entryDate,
        professional_recap: serverEntry.professionalRecap,
        professional_recap_audio: serverEntry.professionalRecapAudio,
        personal_recap: serverEntry.personalRecap,
        personal_recap_audio: serverEntry.personalRecapAudio,
        learning_reflections: serverEntry.learningReflections,
        learning_reflections_audio: serverEntry.learningReflectionsAudio,
        gratitude: serverEntry.gratitude,
        gratitude_audio: serverEntry.gratitudeAudio,
        ai_feedback: serverEntry.aiFeedback,
        ai_cited_entries: serverEntry.aiCitedEntries,
        // Sections with a voice note. The recordings themselves are fetched on playback
        // (services/audioService.js), never with the list.
        audio_sections: serverEntry.audioSections || [],
        created_at: serverEntry.createdAt,
        updated_at: serverEntry.updatedAt
    };
}


// Entries come from the API in clear (the server decrypts what it stores encrypted, see
// server/src/crypto/entryCrypto.ts). Only ai_cited_entries needs parsing (JSON string).
function parseEntry(entry) {
  if (typeof entry.ai_cited_entries !== 'string') return entry;
  try {
    return { ...entry, ai_cited_entries: JSON.parse(entry.ai_cited_entries) };
  } catch {
    return entry;
  }
}

const toClientList = (serverEntries) => serverEntries.map((e) => parseEntry(toClientEntry(e)));

const SYNC_MARGIN_MS = 5 * 60 * 1000;

export const entryService = {
  // READ: the timeline, from the local cache first, then only what changed on the server.
  // `onCached(list)` is called with the cached timeline (if any) before the network round trip;
  // the promise resolves with the up-to-date list. See utils/entryCache.js.
  async syncEntries(userId, { onCached } = {}) {
    const cached = await readTimeline(userId);
    if (cached && onCached) onCached(toClientList(cached.entries));

    // A margin before the last sync covers writes committed while that sync was running.
    const since = cached?.syncedAt
      ? new Date(new Date(cached.syncedAt).getTime() - SYNC_MARGIN_MS).toISOString()
      : null;
    const data = await apiRequest(`/entries?sync=1${since ? `&since=${encodeURIComponent(since)}` : ''}`);

    const byId = new Map((since ? cached.entries : []).map(e => [e.id, e]));
    for (const entry of data.entries) byId.set(entry.id, entry);
    const alive = new Set(data.ids);
    const merged = [...byId.values()]
      .filter(e => alive.has(e.id))
      .sort((a, b) => String(b.entryDate).localeCompare(String(a.entryDate)));

    writeTimeline(userId, merged, data.serverTime);
    return toClientList(merged);
  },

  // CREATE / UPDATE: Save entry data
  async saveEntry(entryData, { keepalive = false } = {}) {
    const entryDate = entryData.entry_date || getLocalDateStr();

    const payload = { ...entryData };
    if (payload.ai_cited_entries && typeof payload.ai_cited_entries !== 'string') {
      payload.ai_cited_entries = JSON.stringify(payload.ai_cited_entries);
    }

    // Sent in clear over TLS; the server encrypts at rest.
    const data = await apiRequest('/entries', {
        method: 'POST',
        keepalive,
        body: JSON.stringify({
            entry_date: entryDate,
            ...payload
        })
    });

    const entry = toClientEntry(data);

    return parseEntry(entry);
  },

  // DELETE: Delete an entry by ID
  async deleteEntry(id) {
    await apiRequest(`/entries/${id}`, {
        method: 'DELETE'
    });
  },
};
