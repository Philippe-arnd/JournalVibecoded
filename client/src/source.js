// AGPL-3.0, section 13: people who use a modified version over a network must be offered its
// source. If you change the app, set VITE_SOURCE_URL at build time to where your version's code is.
export const SOURCE_URL = import.meta.env.VITE_SOURCE_URL || 'https://github.com/Philippe-arnd/JournalVibecoded';

// The maintainer's own instance: only there do we speak for who hosts it.
export const isHostedByMaintainer = (hostname = window.location.hostname) => hostname === 'journal.philapps.com';
