// The languages the speech engine has a pack for (src/speech/packs.js).
export const TRANSCRIPTION_LANGUAGES = [
  { code: 'fr', label: 'Français' },
  { code: 'en', label: 'English' },
  { code: 'it', label: 'Italiano' },
  { code: 'es', label: 'Español' },
  { code: 'de', label: 'Deutsch' },
];

const STORAGE_KEY = 'journal.transcription.language';

// Read at record time rather than cached in component state, so changing the
// preference in Settings takes effect on the next recording without any plumbing
// between the modal and the cards. ('auto', offered until 2026-12, falls back to the browser's.)
export function getTranscriptionLanguage() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && TRANSCRIPTION_LANGUAGES.some((entry) => entry.code === stored)) return stored;
  } catch {
    // Storage throws in private mode; fall through to the browser default.
  }
  const browser = (navigator.language || '').slice(0, 2).toLowerCase();
  return TRANSCRIPTION_LANGUAGES.some((entry) => entry.code === browser) ? browser : 'fr';
}

export function setTranscriptionLanguage(code) {
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // Preference just won't persist; not worth surfacing.
  }
}
