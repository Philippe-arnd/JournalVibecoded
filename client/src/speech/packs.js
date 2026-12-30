// Dictation: what the engine needs for each transcription language. A pack covers several
// languages and only the one in use is downloaded. Files: client/speech/fetch.mjs.

// In the address of every file, which browsers keep for good: change it when a file changes, here
// and in the Dockerfile.
export const SPEECH_VERSION = 'tinyasr-10'
export const SPEECH_CACHE_PREFIX = 'journal-speech-' // public/sw.js must not erase these caches

const PACK_OF_LANGUAGE = { fr: 'fr-de', de: 'fr-de', en: 'en-es-it-pt', es: 'en-es-it-pt', it: 'en-es-it-pt' }
// Compressed, with the engine and the voice detector.
export const DOWNLOAD_MB = 35

export const downloadPercent = (bytes) => Math.min(99, Math.round(bytes / 1e4 / DOWNLOAD_MB))

export const packFor = (language) => PACK_OF_LANGUAGE[language]
