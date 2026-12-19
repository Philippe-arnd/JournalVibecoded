// Local copy of the timeline, so the app shows it at once on open and only downloads what
// changed since (GET /api/entries?sync=1&since=). It holds the entries exactly as the server
// sends them: sensitive fields stay encrypted at rest, and no audio is ever in it. Cleared on
// sign-out. Every function fails soft (private browsing, quota...): the app then just fetches.
const DB_NAME = 'journal-cache';
const STORE = 'timeline';
const VERSION = 1;

let dbPromise = null;
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('No IndexedDB'));
      const request = indexedDB.open(DB_NAME, VERSION);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'userId' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

function run(mode, action) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = action(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

// -> { userId, entries: [serverEntry], syncedAt: ISO string } | null
export const readTimeline = (userId) => run('readonly', (store) => store.get(userId)).catch(() => null);

export const writeTimeline = (userId, entries, syncedAt) =>
  run('readwrite', (store) => store.put({ userId, entries, syncedAt })).catch(() => {});

export const clearTimelineCache = () => run('readwrite', (store) => store.clear()).catch(() => {});
