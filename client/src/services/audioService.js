// Voice notes are stored apart from entries (see server/src/routes/entries.ts) and fetched one
// at a time, only when the user presses play: the timeline never downloads audio.
import { packAudio, unpackAudio } from '../utils/audioFormat';
import { API_BASE_URL } from '../lib/apiUrl';

const audioUrl = (date, field) =>
  `${API_BASE_URL}/api/entries/audio/${encodeURIComponent(date)}/${encodeURIComponent(field)}`;

// `${date}|${field}` -> Promise<string | null> (a playable src). Kept for the session, so
// replaying, or reopening the same entry, does not download it again.
const cache = new Map();
const key = (date, field) => `${date}|${field}`;

export async function uploadSectionAudio(date, field, blob) {
  const body = await packAudio(blob);
  const response = await fetch(audioUrl(date, field), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream' },
    body,
    credentials: 'include',
  });
  if (!response.ok) throw new Error(`Audio upload failed (${response.status})`);
}

// A take just recorded: its src (owned and revoked by the caller) is what plays for that section
// from now on, uploaded or not, so loadSectionAudio never downloads it back.
export function rememberSectionAudio(date, field, src) {
  cache.set(key(date, field), Promise.resolve(src));
}

async function fetchSectionAudio(date, field) {
  const response = await fetch(audioUrl(date, field), { credentials: 'include' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Audio download failed (${response.status})`);

  // The server decrypts and converts any stored format (legacy ones included) to this one.
  const blob = unpackAudio(await response.arrayBuffer());
  return URL.createObjectURL(blob);
}

export function loadSectionAudio(date, field) {
  const k = key(date, field);
  if (!cache.has(k)) {
    const pending = fetchSectionAudio(date, field);
    cache.set(k, pending);
    pending.catch(() => cache.delete(k)); // a failure is retried on the next press
  }
  return cache.get(k);
}

// iOS Safari only lets an <audio> element play from a user gesture. Loading first and calling
// play() afterwards would lose the gesture, so: start a silent clip synchronously in the tap
// (which unlocks the element), then swap in the real source once it has arrived.
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
export function unlockAudioElement(el) {
  if (!el || el.src) return;
  el.src = SILENT_WAV;
  el.play().catch(() => {});
}
