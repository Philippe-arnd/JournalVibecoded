// Moves a journal from one account to another through an export file, with the app's own import
// code, and compares. Used by scripts/self-host-check.sh.
//   node scripts/archive-roundtrip.mjs <url> <email> <password> <email> <password>
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const [base, emailA, passwordA, emailB, passwordB] = process.argv.slice(2);
const { outputFiles: [bundle] } = await build({
  stdin: {
    contents: "export * from './client/src/services/archiveService.js'; export * from './client/src/utils/zip.js';",
    resolveDir: process.cwd(),
  },
  bundle: true, format: 'esm', write: false,
  define: { 'import.meta.env.VITE_API_URL': JSON.stringify(base), 'import.meta.env.DEV': 'false' },
});
const { openArchive, importArchive, openZip, readZipFile } = await import(`data:text/javascript;base64,${Buffer.from(bundle.text).toString('base64')}`);

async function signIn(email, password) {
  const response = await fetch(`${base}/api/auth/sign-in/email`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200, `sign-in: ${response.status}`);
  const cookie = response.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return (path, init = {}) => realFetch(new URL(path, base), { ...init, headers: { ...init.headers, Cookie: cookie } });
}
const realFetch = globalThis.fetch;
async function exported(api) {
  const response = await api('/api/archive/export');
  assert.equal(response.status, 200);
  const blob = await response.blob();
  const files = await openZip(blob);
  const read = async (name) => Buffer.from(await readZipFile(blob, files.get(name), 1e9));
  const { days } = JSON.parse((await read('journal.json')).toString());
  const audio = await Promise.all([...files.keys()].filter((n) => n.startsWith('audio/')).sort().map(async (n) => [n, (await read(n)).toString('base64')]));
  return { blob, days: days.map((d) => ({ ...d, entry: d.entry && { ...d.entry, updatedAt: null } })), audio };
}

const a = await signIn(emailA, passwordA);
const saved = await a('/api/entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entry_date: '2026-01-01', gratitude: 'été 🎉' }) });
assert.equal(saved.status, 200);
// 2 MB: more than nginx accepts by default
const recording = Buffer.concat([Buffer.from([0, 9]), Buffer.from('audio/mp4'), Buffer.alloc(2_000_000, 7)]);
const kept = await a('/api/entries/audio/2026-01-01/gratitude_audio', { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: recording });
assert.equal(kept.status, 200);
const dictated = await a('/api/transcribe', { method: 'POST', headers: { 'Content-Type': 'audio/mp4' }, body: 'x' });
assert.equal(dictated.status, 501, 'without whisper, dictation says so');

const source = await exported(a);
assert.equal(source.days.length, 1);
assert.equal(source.audio.length, 1);
const b = await signIn(emailB, passwordB);
globalThis.fetch = (url, init) => b(url, init);
assert.equal(await importArchive(await openArchive(source.blob)), 1);
const copy = await exported(b);
assert.deepEqual(copy.days, source.days);
assert.deepEqual(copy.audio, source.audio);
console.log('Export and import: same journal on both sides.');
