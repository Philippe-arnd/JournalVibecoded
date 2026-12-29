#!/usr/bin/env node
// Keeps a copy of your journal's text in a folder you control. One file, no dependency: copy it
// anywhere with Node.js 20 or later. How to run it: docs/mirror.md.
//
//   JOURNAL_URL         the address of the API, e.g. https://journal.example.org
//   JOURNAL_TOKEN_FILE  a file holding a read token (or JOURNAL_TOKEN: the token)
//   JOURNAL_DIR         the folder to write to
//
// Writes entries/YYYY-MM-DD.md (to read) and journal.json (importable in the app). A day deleted
// in the app is moved to deleted/. Nothing is touched when the journal has not changed, nor when
// the download fails: the previous copy stays, and the exit code is 1.
import { access, mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'

const TITLES = { professionalRecap: 'Professional', personalRecap: 'Personal', learningReflections: 'Learning', gratitude: 'Gratitude' }
const MARK = 'source: journal-mirror'
const DAY = /^\d{4}-\d{2}-\d{2}$/

async function settings(env) {
  const { JOURNAL_URL: url, JOURNAL_DIR: dir, JOURNAL_TOKEN_FILE: tokenFile } = env
  if (!url || !dir) throw new Error('Set JOURNAL_URL and JOURNAL_DIR.')
  const { protocol, hostname } = new URL(url)
  if (protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(hostname)) {
    throw new Error('JOURNAL_URL must start with https://: the token would travel in clear.')
  }
  const token = (tokenFile ? await readFile(tokenFile, 'utf8') : (env.JOURNAL_TOKEN ?? '')).trim()
  if (!token) throw new Error('Set JOURNAL_TOKEN_FILE or JOURNAL_TOKEN.')
  return { url: url.replace(/\/+$/, ''), dir: path.resolve(dir), token }
}

async function download({ url, token }) {
  const res = await fetch(`${url}/api/v1/export`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Client': 'journal-mirror/1.0' },
    redirect: 'error',
    signal: AbortSignal.timeout(60_000),
  })
  if (!res.ok) {
    const { error } = await res.json().catch(() => ({}))
    throw new Error(`The server answered ${res.status}: ${error?.message ?? 'no details'}`)
  }
  const file = await res.json()
  if (file?.format !== 'journal-export' || !Array.isArray(file.days) || !file.days.every((d) => DAY.test(d.date))) {
    throw new Error('The answer is not a journal export.')
  }
  return file
}

// The editor's HTML -> Markdown, as in the app's own export (server/src/archive/markdown.ts).
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decode = (text) =>
  text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (whole, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? whole
    const code = dec ? Number(dec) : parseInt(hex, 16)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })

function htmlToMarkdown(html) {
  const lists = []
  let out = ''
  const newline = () => { if (out && !out.endsWith('\n')) out += '\n' }
  for (const [token] of html.matchAll(/<!--[\s\S]*?-->|<\/?[a-z][^>]*>|[^<]+|</gi)) {
    const tag = /^<(\/?)([a-z][a-z0-9]*)/i.exec(token)
    if (token.startsWith('<!--')) continue
    if (!tag) {
      out += decode(token.replace(/\s+/g, ' '))
      continue
    }
    const closing = tag[1] === '/'
    const name = tag[2].toLowerCase()
    if (name === 'br') out += '\n'
    else if (name === 'b' || name === 'strong') out += '**'
    else if (name === 'i' || name === 'em') out += '*'
    else if (name === 'ul' || name === 'ol') {
      if (closing) lists.pop()
      else lists.push({ ordered: name === 'ol', n: 0 })
      newline()
      if (closing && lists.length === 0) out += '\n'
    } else if (name === 'li') {
      newline()
      if (!closing) {
        const list = lists.at(-1)
        if (list) list.n += 1
        out += '  '.repeat(Math.max(0, lists.length - 1)) + (list?.ordered ? `${list.n}. ` : '- ')
      }
    } else if (['p', 'div', 'h1', 'h2', 'h3', 'blockquote'].includes(name)) newline()
  }
  return out.replace(/\*{4}/g, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
}

function toPage(day, journal) {
  const of = (list, key) => new Set((list ?? []).filter((x) => x.date === day.date).map((x) => x[key]))
  const lost = of(journal.unreadable, 'item')
  const recorded = of(journal.recordingsNotIncluded, 'section')
  const recordings = Object.keys(TITLES).filter((section) => recorded.has(section)).map((section) => TITLES[section].toLowerCase())
  const parts = [`---\ndate: ${day.date}\nrecordings: [${recordings.join(', ')}]\n${MARK}\n---`, `# ${day.date}`]
  for (const [section, title] of Object.entries(TITLES)) {
    const lines = [day.entry?.[section] ? htmlToMarkdown(day.entry[section]) : '']
    if (lost.has(section)) lines.push('*(This text could not be decrypted.)*')
    if (recorded.has(section)) lines.push('*(There is also a recording, in the app.)*')
    const body = lines.filter(Boolean).join('\n\n')
    if (body) parts.push(`## ${title}`, body)
  }
  return `${parts.join('\n\n')}\n`
}

// What tells two journals apart: not when, nor by which version, they were exported.
const contentOf = ({ exportedAt: _, appVersion: __, ...content }) => JSON.stringify(content)
const readText = (file) => readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return null; throw e })
const isOurs = (text) => text.startsWith('---\n') && text.slice(0, text.indexOf('\n---', 4)).split('\n').includes(MARK)

async function readJournal(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null // absent or damaged: written again
  }
}

/** The new file replaces the old one in one step: never a half-written copy. */
async function replace(file, text) {
  const temporary = `${file}.tmp-${process.pid}`
  try {
    const handle = await open(temporary, 'w', 0o600)
    try {
      await handle.writeFile(text)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temporary, file)
  } catch (e) {
    await rm(temporary, { force: true })
    throw e
  }
}

async function moveAside(file, folder, date) {
  await mkdir(folder, { recursive: true, mode: 0o700 })
  for (let n = 1; ; n++) {
    const target = path.join(folder, `${date}${n > 1 ? `-${n}` : ''}.md`)
    if (await access(target).then(() => true, () => false)) continue
    return rename(file, target)
  }
}

async function main() {
  const { dir, ...server } = await settings(process.env)
  const journal = await download(server)
  const current = path.join(dir, 'journal.json')
  const before = await readJournal(current)

  // A server that lost its key would replace good pages with "could not be decrypted".
  const had = new Map((before?.days ?? []).map((day) => [day.date, day.entry]))
  const lost = (journal.unreadable ?? []).filter(({ date, item }) => had.get(date)?.[item])
  if (lost.length > 0) throw new Error(`The server can no longer decrypt ${lost.length} texts that this copy holds.`)

  const entries = path.join(dir, 'entries')
  await mkdir(entries, { recursive: true, mode: 0o700 })
  const notOurs = []
  for (const day of journal.days) {
    const file = path.join(entries, `${day.date}.md`)
    const text = toPage(day, journal)
    const existing = await readText(file)
    if (existing === text) continue
    if (existing !== null && !isOurs(existing)) notOurs.push(file)
    else await replace(file, text)
  }
  const alive = new Set(journal.days.map((day) => day.date))
  for (const name of await readdir(entries)) {
    const date = name.replace(/\.md$/, '')
    if (!name.endsWith('.md') || !DAY.test(date) || alive.has(date)) continue
    const file = path.join(entries, name)
    if (isOurs((await readText(file)) ?? '')) await moveAside(file, path.join(dir, 'deleted'), date)
  }
  // Last: a run stopped before this point starts again next time.
  const changed = !before || contentOf(before) !== contentOf(journal)
  if (changed) await replace(current, `${JSON.stringify(journal, null, 2)}\n`)

  const recordings = journal.recordingsNotIncluded?.length ?? 0
  console.log(`${journal.days.length} days, ${changed ? 'copy updated' : 'no change'}: ${dir}`)
  if (recordings > 0) console.log(`${recordings} recordings are not in this copy: only the export made in the app has them.`)
  if (journal.unreadable?.length > 0) console.error(`${journal.unreadable.length} texts could not be decrypted by the server.`)
  if (notOurs.length > 0) {
    console.error(`Left alone, because this script did not write them: ${notOurs.join(', ')}`)
    process.exitCode = 1
  }
}

main().catch((e) => {
  console.error(`Mirror failed, the previous copy is kept. ${e.cause?.message ?? e.message}`)
  process.exitCode = 1
})
