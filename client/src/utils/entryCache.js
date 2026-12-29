// Local copy of the timeline, so the app shows it at once on open and only downloads what
// changed since (GET /api/v1/sync). No audio is ever in it. Cleared on sign-out.
//
// The API now sends entries in clear (the server encrypts at rest), so the copy is encrypted
// here with AES-GCM under a key generated on this device, stored in IndexedDB as a
// non-extractable CryptoKey: the page can use it, but it can never be read out or exported.
// Every function fails soft (private browsing, quota, no WebCrypto): the app then just fetches.
const DB_NAME = 'journal-cache';
const STORE = 'timeline';
const KEY_STORE = 'keys';
const VERSION = 2;

let dbPromise = null;
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('No IndexedDB'));
      const request = indexedDB.open(DB_NAME, VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        // v1 held entries in the server's former (browser-encrypted) format: drop it.
        if (db.objectStoreNames.contains(STORE)) db.deleteObjectStore(STORE);
        db.createObjectStore(STORE, { keyPath: 'userId' });
        if (!db.objectStoreNames.contains(KEY_STORE)) db.createObjectStore(KEY_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

function run(storeName, mode, action) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const request = action(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

let keyPromise = null;
function deviceKey() {
  if (!keyPromise) {
    keyPromise = (async () => {
      const existing = await run(KEY_STORE, 'readonly', (store) => store.get('timeline'));
      if (existing) return existing;
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await run(KEY_STORE, 'readwrite', (store) => store.put(key, 'timeline'));
      return key;
    })();
    keyPromise.catch(() => { keyPromise = null; });
  }
  return keyPromise;
}

async function seal(value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(value));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deviceKey(), data);
  return { iv, cipher };
}

async function open({ iv, cipher }) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await deviceKey(), cipher);
  return JSON.parse(new TextDecoder().decode(plain));
}

// Under its own key: a bundle from before /api/v1 cannot read this shape, nor this one its own.
const keyOf = (userId) => `${userId}|v1`;

// -> { entries: [v1 entry], cursor } | null
export const readTimeline = (userId) =>
  run(STORE, 'readonly', (store) => store.get(keyOf(userId)))
    .then((record) => (record ? open(record.payload) : null))
    .catch(() => null);

export const writeTimeline = (userId, entries, cursor) =>
  seal({ entries, cursor })
    .then((payload) => run(STORE, 'readwrite', (store) => {
      store.delete(userId); // the copy of an older bundle
      return store.put({ userId: keyOf(userId), payload });
    }))
    .catch(() => {});

// Sign-out: the copy and the device key both go.
export const clearTimelineCache = () =>
  Promise.all([
    run(STORE, 'readwrite', (store) => store.clear()),
    run(KEY_STORE, 'readwrite', (store) => store.clear()),
  ]).then(() => { keyPromise = null; }).catch(() => {});
