// Export and import of the whole journal as one ZIP (docs/journal-archive.md).
//
// Import: the archive is opened and checked here, all of it, before anything is sent. Then each
// day goes in its own request, stored whole or not at all, so a connection lost halfway leaves
// complete days only, and importing the same file again adds the rest.
import { API_BASE_URL } from '../lib/apiUrl';
import { getLocalDateStr } from '../utils/date';
import { settleWork } from '../utils/pendingWork';
import { ArchiveError, openZip, readZipFile } from '../utils/zip';

const API_URL = `${API_BASE_URL}/api/archive`;
const FORMAT = 'journal-export';
const VERSION = 1;
const SECTIONS = ['professionalRecap', 'personalRecap', 'learningReflections', 'gratitude'];
const TEXTS = [...SECTIONS, 'aiFeedback', 'aiCitedEntries'];
// The server's limits (server/src/archive/format.ts, routes/archive.ts), checked before sending.
const MAX_RECORDING_BYTES = 3 * 1024 * 1024;
const MAX_DAY_BYTES = 32 * 1024 * 1024;
const MAX_JOURNAL_BYTES = 256 * 1024 * 1024;

async function failure(response) {
  const body = await response.json().catch(() => null);
  const error = new Error(body?.error || `The server answered an error (HTTP ${response.status}).`);
  error.status = response.status;
  return error;
}

async function api(path, options = {}) {
  const response = await fetch(`${API_URL}${path}`, { credentials: 'include', ...options });
  if (!response.ok) throw await failure(response);
  return response;
}

const sendJson = (path, method, body) =>
  api(path, { method, headers: { 'Content-Type': 'application/json' }, body }).then((r) => r.json());

/** Downloads the whole journal. Resolves with { days, unreadable }. */
export async function exportJournal() {
  await settleWork(); // the last edits first: the archive is made from the server's copy
  const response = await api('/export');
  // A download cut short makes blob() fail, and openZip checks the end of the file is there.
  const blob = await response.blob();
  const journal = await readJournal(blob, await openZip(blob));
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `journal-${getLocalDateStr()}.zip`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { days: journal.days.length, unreadable: journal.unreadable.length };
}

// journal.json, in the archive itself or in the folder it was zipped again with.
async function readJournal(blob, files) {
  const [name] = [...files.keys()]
    .filter((n) => (n === 'journal.json' || n.endsWith('/journal.json')) && !n.startsWith('__MACOSX/'))
    .sort((a, b) => a.length - b.length);
  if (!name) throw new ArchiveError('This is not a Journal export: it has no journal.json.');
  const text = new TextDecoder().decode(await readZipFile(blob, files.get(name), MAX_JOURNAL_BYTES));
  return { ...parseJournal(text), folder: name.slice(0, -'journal.json'.length) };
}

function parseJournal(text) {
  let journal;
  try {
    journal = JSON.parse(text);
  } catch {
    throw new ArchiveError('journal.json is not valid.');
  }
  return checkJournal(journal);
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isTime = (value) => value === null || value === undefined || (typeof value === 'string' && !Number.isNaN(Date.parse(value)));
function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  // y < 100 would be read as 19xx: no journal goes that far back.
  const date = new Date(Date.UTC(y, m - 1, d));
  return y >= 100 && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** Throws an ArchiveError naming the first wrong item. */
function checkJournal(journal) {
  if (journal?.format !== FORMAT) throw new ArchiveError('This is not a Journal export.');
  if (Number.isInteger(journal.version) && journal.version > VERSION) {
    throw new ArchiveError('This export was made by a newer version of Journal. Update the app first.');
  }
  const must = (ok, item) => {
    if (!ok) throw new ArchiveError(`journal.json is not valid: ${item}.`);
  };
  must(journal.version === VERSION, 'version');
  must(Array.isArray(journal.days), 'days');
  const dates = new Set();
  journal.days.forEach((day, i) => {
    must(isObject(day) && isDate(day.date), `days[${i}].date`);
    must(!dates.has(day.date), `${day.date} appears twice`);
    dates.add(day.date);
    const { entry, recordings } = day;
    must(entry === null || isObject(entry), `${day.date}, entry`);
    if (entry) {
      for (const key of TEXTS) must(entry[key] == null || typeof entry[key] === 'string', `${day.date}, ${key}`);
      must(isTime(entry.createdAt), `${day.date}, createdAt`);
    }
    must(Array.isArray(recordings), `${day.date}, recordings`);
    const sections = new Set();
    for (const r of recordings) {
      must(isObject(r) && SECTIONS.includes(r.section) && !sections.has(r.section)
        && typeof r.file === 'string' && typeof r.mimeType === 'string', `${day.date}, recordings`);
      sections.add(r.section);
    }
  });
  const { milestones = [], unreadable = [], recordingsNotIncluded = [] } = journal;
  must(Array.isArray(milestones) && milestones.every((m) => isObject(m) && typeof m.type === 'string' && isTime(m.achievedAt)), 'milestones');
  must(Array.isArray(unreadable), 'unreadable');
  must(Array.isArray(recordingsNotIncluded), 'recordingsNotIncluded');
  return { days: journal.days, milestones, unreadable, recordingsNotIncluded, exportedAt: isTime(journal.exportedAt) ? journal.exportedAt : null };
}

/**
 * Opens an archive, or a journal.json alone (docs/mirror.md), and checks everything that would be
 * imported, without sending anything.
 * Resolves with { days (to add), present (dates left alone), recordings, unreadable, ... }.
 */
export async function openArchive(file) {
  const isJson = /^\s*\{/.test(await file.slice(0, 20).text());
  if (isJson && file.size > MAX_JOURNAL_BYTES) throw new ArchiveError('This file is too large.');
  const files = isJson ? new Map() : await openZip(file);
  const journal = isJson ? { ...parseJournal(await file.text()), folder: '' } : await readJournal(file, files);
  const { dates } = await api('/days').then((r) => r.json());
  const taken = new Set(dates);
  // A day with nothing at all in it (every part was unreadable) has nothing to add.
  const days = journal.days.filter((day) => !taken.has(day.date) && (day.entry || day.recordings.length > 0));

  const fileOf = (name) => {
    const found = files.get(journal.folder + name);
    if (!found) throw new ArchiveError(`This archive is incomplete: ${name} is missing.`);
    return found;
  };
  for (const day of days) {
    let size = new Blob([JSON.stringify(day.entry)]).size;
    for (const { file: name } of day.recordings) {
      const found = fileOf(name);
      await readZipFile(file, found, MAX_RECORDING_BYTES);
      size += Math.ceil(found.size / 3) * 4 + 1000;
    }
    if (size > MAX_DAY_BYTES) throw new ArchiveError(`${day.date} is too large to import.`);
  }
  return {
    file, fileOf, days,
    present: journal.days.filter((day) => taken.has(day.date)).map((day) => day.date),
    recordings: days.reduce((n, day) => n + day.recordings.length, 0),
    unreadable: journal.unreadable.length,
    missingRecordings: journal.recordingsNotIncluded.length,
    milestones: journal.milestones,
    exportedAt: journal.exportedAt,
  };
}

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const RETRY_DELAYS_MS = [1000, 4000, 10_000]; // a deploy takes a few seconds

async function withRetries(send, delays) {
  for (let attempt = 0; ; attempt++) {
    try {
      return { ...(await send()), retried: attempt > 0 };
    } catch (error) {
      const temporary = !error.status || error.status >= 500 || error.status === 429;
      if (!temporary || attempt >= delays.length) throw error;
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
}

const PARALLEL = 3;

/**
 * Sends the days of an opened archive. `onProgress(done, total)`. Resolves with the number of days
 * added. On failure the error carries `added`: those days are complete, and the same file can be
 * imported again for the others.
 */
export async function importArchive({ file, fileOf, days, milestones }, onProgress = () => {}, delays = RETRY_DELAYS_MS) {
  let added = 0;
  let done = 0;
  let failed = null;
  const queue = [...days];

  const importDay = async (day) => {
    const recordings = [];
    for (const { section, mimeType, file: name } of day.recordings) {
      recordings.push({ section, mimeType, data: toBase64(await readZipFile(file, fileOf(name), MAX_RECORDING_BYTES)) });
    }
    const body = JSON.stringify({ entry: day.entry, recordings });
    const { status, retried } = await withRetries(() => sendJson(`/days/${day.date}`, 'PUT', body), delays);
    // Skipped on a second attempt: the first one was stored, only its answer was lost.
    if (status === 'added' || retried) added += 1;
    onProgress(++done, days.length);
  };
  const worker = async () => {
    while (queue.length > 0 && !failed) {
      try {
        await importDay(queue.shift());
      } catch (error) {
        failed ??= error;
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  try {
    if (!failed && milestones.length > 0) await withRetries(() => sendJson('/milestones', 'POST', JSON.stringify(milestones)), delays);
  } catch (error) {
    failed = error;
  }
  if (failed) throw Object.assign(failed, { added });
  return added;
}
