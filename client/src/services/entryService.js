import { readTimeline, writeTimeline } from '../utils/entryCache';
import { getLocalDateStr } from '../utils/date';
import { trackWork } from '../utils/pendingWork';
import { api } from './api';

// The app's field names -> the sections of the API.
const SECTIONS = {
  professional_recap: 'professional',
  personal_recap: 'personal',
  learning_reflections: 'learning',
  gratitude: 'gratitude',
};
const FIELDS = Object.keys(SECTIONS);

function toClientEntry(entry) {
  return {
    id: entry.date, // one entry per day
    entry_date: entry.date,
    ...Object.fromEntries(FIELDS.map((field) => [field, entry.sections[SECTIONS[field]]])),
    // Sections with a voice note. The recordings themselves are fetched on playback
    // (services/audioService.js), never with the list.
    audio_sections: FIELDS.filter((field) => entry.recordings.includes(SECTIONS[field])).map((field) => `${field}_audio`),
    unreadable: FIELDS.filter((field) => entry.unreadable.includes(SECTIONS[field])),
    created_at: entry.createdAt,
    updated_at: entry.updatedAt,
  };
}

const lastDayFirst = (a, b) => b.date.localeCompare(a.date);

// Saves in flight, so opening an entry can wait for them instead of loading the text from before.
const savesInFlight = new Set();

export const entryService = {
  // Resolves with true once the saves in flight are done, false when there was none.
  async pendingSaves() {
    if (savesInFlight.size === 0) return false;
    await Promise.allSettled([...savesInFlight]);
    return true;
  },

  // READ: the timeline, from the local cache first, then only what changed on the server.
  // `onCached(list)` is called with the cached timeline (if any) before the network round trip;
  // the promise resolves with the up-to-date list. See utils/entryCache.js.
  async syncEntries(userId, { onCached } = {}) {
    const cached = await readTimeline(userId);
    if (cached && onCached) onCached(cached.entries.map(toClientEntry));

    const byDate = new Map((cached?.entries ?? []).map((entry) => [entry.date, entry]));
    let cursor = cached?.cursor;
    let page;
    do {
      page = await api.syncEntries({ cursor });
      for (const entry of page.changed) byDate.set(entry.date, entry);
      cursor = page.cursor;
    } while (page.hasMore);

    const alive = new Set(page.dates);
    const merged = [...byDate.values()].filter((entry) => alive.has(entry.date)).sort(lastDayFirst);
    writeTimeline(userId, merged, cursor);
    return merged.map(toClientEntry);
  },

  // CREATE / UPDATE: only the sections given; the server leaves the others alone. Sent in clear
  // over TLS, encrypted at rest by the server.
  async saveEntry(entryData, { keepalive = false } = {}) {
    const sections = Object.fromEntries(FIELDS.filter((field) => entryData[field] !== undefined)
      .map((field) => [SECTIONS[field], entryData[field]]));
    const request = api.saveEntry(entryData.entry_date || getLocalDateStr(), { sections }, { keepalive });
    savesInFlight.add(request);
    trackWork(request);
    return toClientEntry(await request.finally(() => savesInFlight.delete(request)));
  },

  // DELETE: the day and its recordings go to the trash.
  async deleteEntry(date) {
    await api.deleteEntry(date);
  },
};
