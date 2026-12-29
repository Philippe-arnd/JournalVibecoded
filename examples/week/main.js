// The last seven days, and one line of gratitude. The whole client: journal-api.js is generated
// (client/src/lib/journal-api.js) and served next to this file by `npm run sandbox`.
import { createJournalApi } from './journal-api.js'

const $ = (id) => document.getElementById(id)

// The day where the person is, never the UTC one.
function day(ago = 0) {
  const d = new Date()
  d.setDate(d.getDate() - ago)
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
}

// #url=...&token=... opens it directly (the sandbox prints such a link). The token stays in this
// tab: it is taken out of the address and never stored.
let api
function connect(url, token) {
  api = createJournalApi({ baseUrl: url.replace(/\/+$/, ''), token, client: 'example-week/1.0' })
  return show()
}

async function show() {
  $('message').textContent = ''
  try {
    const { items } = await api.listEntries({ from: day(6), to: day(), format: 'markdown' })
    $('days').replaceChildren(...items.flatMap(render))
    if (items.length === 0) $('message').textContent = 'Nothing written in the last seven days.'
    $('connect').hidden = true
    $('add').hidden = false
  } catch (e) {
    $('connect').hidden = false
    $('message').textContent = e.message
  }
}

const element = (name, text) => Object.assign(document.createElement(name), { textContent: text })
function render(entry) {
  const written = Object.entries(entry.sections).filter(([, text]) => text)
  // textContent: what a person wrote is shown, never run.
  return [element('h2', entry.date), ...written.flatMap(([name, text]) => [element('h3', name), element('p', text)])]
}

$('connect').addEventListener('submit', (event) => {
  event.preventDefault()
  const { url, token } = Object.fromEntries(new FormData(event.target))
  connect(url, token)
})

// One key per line, kept until the line is in: a second try never adds it twice.
let pending = null
$('add').addEventListener('submit', async (event) => {
  event.preventDefault()
  const text = new FormData(event.target).get('text')
  if (pending?.text !== text) pending = { text, date: day(), idempotencyKey: crypto.randomUUID() }
  const { date, idempotencyKey } = pending
  try {
    await api.appendToEntry(date, { section: 'gratitude', text, idempotencyKey })
    pending = null
    event.target.reset()
    await show()
  } catch (e) {
    $('message').textContent = `Not added, try again. ${e.message}`
  }
})

const given = new URLSearchParams(location.hash.slice(1))
history.replaceState(null, '', location.pathname)
if (given.get('url') && given.get('token')) connect(given.get('url'), given.get('token'))
else $('connect').hidden = false
