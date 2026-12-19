import { encrypt, decrypt, CIPHERTEXT_PREFIX, hasEncryptionKey } from '../utils/encryption';
import { readTimeline, writeTimeline } from '../utils/entryCache';

const VITE_API_URL = import.meta.env.VITE_API_URL || "http://localhost:3000";
const API_URL = `${VITE_API_URL}/api`;

const SENSITIVE_FIELDS = [
  'professional_recap',
  'professional_recap_audio',
  'personal_recap',
  'personal_recap_audio',
  'learning_reflections',
  'learning_reflections_audio',
  'gratitude',
  'gratitude_audio',
  'ai_feedback',
  'ai_cited_entries'
];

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


// A stored value that does not look like CryptoJS output was saved in clear (e.g. by a build
// without the key, or before encryption existed). It is shown as is, then re-encrypted.
const isPlaintext = (value) => typeof value === 'string' && value !== '' && !value.startsWith(CIPHERTEXT_PREFIX);

// Decrypts the sensitive fields of a client entry (pure: returns a new object).
function decryptEntry(entry) {
  const decryptedEntry = { ...entry };
  SENSITIVE_FIELDS.forEach(field => {
    if (decryptedEntry[field]) {
      const stored = decryptedEntry[field];
      const decryptedValue = isPlaintext(stored) ? stored : decrypt(stored, { entryId: entry.id, field });
      // Handle JSON fields
      if (field === 'ai_cited_entries' && typeof decryptedValue === 'string') {
        try {
          decryptedEntry[field] = JSON.parse(decryptedValue);
        } catch {
          decryptedEntry[field] = decryptedValue;
        }
      } else {
        decryptedEntry[field] = decryptedValue;
      }
    }
  });
  return decryptedEntry;
}

// snake_case client field -> camelCase server field
const toServerField = (field) => field.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

// Entries whose plaintext fields are being re-encrypted (avoids duplicate saves when
// syncEntries runs again before the first heal is done).
const healing = new Set();

// Re-saves, encrypted, the fields stored in clear. Everything else is sent back exactly as
// stored (ciphertext untouched, same date, same `completed`), so only the storage format
// of those fields changes. Fire-and-forget: a failure only means it is retried next load.
function healPlaintextFields(serverEntries) {
  if (!hasEncryptionKey) return;
  for (const serverEntry of serverEntries || []) {
    if (!serverEntry?.id || !serverEntry.entryDate || healing.has(serverEntry.id)) continue;
    const plaintextFields = SENSITIVE_FIELDS.filter((f) => isPlaintext(serverEntry[toServerField(f)]));
    if (plaintextFields.length === 0) continue;

    const body = { entry_date: serverEntry.entryDate, completed: serverEntry.completed ?? false };
    SENSITIVE_FIELDS.forEach((f) => {
      const value = serverEntry[toServerField(f)];
      body[f] = plaintextFields.includes(f) ? encrypt(value) : value;
    });

    healing.add(serverEntry.id);
    apiRequest('/entries', { method: 'POST', body: JSON.stringify(body) })
      .then(() => console.warn('Re-encrypted plaintext fields', { entryId: serverEntry.id, fields: plaintextFields.join(',') }))
      .catch((error) => console.error('Re-encryption failed', { entryId: serverEntry.id }, error))
      .finally(() => healing.delete(serverEntry.id));
  }
}

// Decrypted entries by id, reused while the stored entry is unchanged (same updatedAt): the
// cached timeline and each sync otherwise re-decrypt every entry.
const decrypted = new Map();
function decryptList(serverEntries) {
  return serverEntries.map((serverEntry) => {
    const hit = decrypted.get(serverEntry.id);
    if (hit && hit.updatedAt === serverEntry.updatedAt) return hit.entry;
    const entry = decryptEntry(toClientEntry(serverEntry));
    decrypted.set(serverEntry.id, { updatedAt: serverEntry.updatedAt, entry });
    return entry;
  });
}

const SYNC_MARGIN_MS = 5 * 60 * 1000;

export const entryService = {
  // READ: the timeline, from the local cache first, then only what changed on the server.
  // `onCached(list)` is called with the cached timeline (if any) before the network round trip;
  // the promise resolves with the up-to-date list. See utils/entryCache.js.
  async syncEntries(userId, { onCached } = {}) {
    const cached = await readTimeline(userId);
    if (cached && onCached) onCached(decryptList(cached.entries));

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

    healPlaintextFields(data.entries);
    writeTimeline(userId, merged, data.serverTime);
    return decryptList(merged);
  },

  // READ: Get today's entry if it exists
  async getTodayEntry() {
    const data = await apiRequest('/entries/today');
    if (!data) return null;

    const entry = toClientEntry(data);

    // Decrypt sensitive fields
    return decryptEntry(entry);
  },

  // CREATE / UPDATE: Save entry data
  async saveEntry(entryData) {
    const today = new Date().toISOString().split('T')[0];
    const entryDate = entryData.entry_date || today;

    // Encrypt sensitive fields
    const encryptedData = { ...entryData };
    SENSITIVE_FIELDS.forEach(field => {
      if (encryptedData[field]) {
        let valueToEncrypt = encryptedData[field];
        // Handle JSON fields
        if (field === 'ai_cited_entries' && typeof valueToEncrypt !== 'string') {
          valueToEncrypt = JSON.stringify(valueToEncrypt);
        }
        encryptedData[field] = encrypt(valueToEncrypt);
      }
    });

    const data = await apiRequest('/entries', {
        method: 'POST',
        body: JSON.stringify({
            entry_date: entryDate,
            ...encryptedData
        })
    });

    const entry = toClientEntry(data);

    // Decrypt before returning
    return decryptEntry(entry);
  },

  // DELETE: Delete an entry by ID
  async deleteEntry(id) {
    await apiRequest(`/entries/${id}`, {
        method: 'DELETE'
    });
  },
};
