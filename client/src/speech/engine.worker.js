// Live dictation, off the main thread: downloads the engine and a language pack, then turns 16 kHz
// audio into text. The engine is TinyASR (client/speech/NOTICE), a WebAssembly module whose only
// import is a clock: it can reach neither the network nor the page.
//
// In:  { type: 'load', pack } | { type: 'start', id, language } | { type: 'audio', id, samples }
//      | { type: 'finish', id } | { type: 'cancel', id } | { type: 'recording', id, language, samples }
// Out: { type: 'progress', pack, received } | { type: 'loaded', pack } | { type: 'load-failed', pack, error }
//      | { type: 'text', id, text, partial } | { type: 'done', id } | { type: 'failed', id, error }
import { SPEECH_CACHE_PREFIX, SPEECH_VERSION } from './packs'

const BASE = `${import.meta.env.BASE_URL}speech/${SPEECH_VERSION}/`
const CACHE = SPEECH_CACHE_PREFIX + SPEECH_VERSION
const BEAM = 1 // greedy: the fastest

let wasm = null
let vad = null
let models = 0
let loadedPack = null
let session = 0
let sessionId = null

const memory = () => new Uint8Array(wasm.memory.buffer) // a new view each time: the memory can grow
function put(bytes) {
  const pointer = wasm.tinyasr_alloc(bytes.length)
  memory().set(bytes, pointer)
  return pointer
}
function read(pointer) {
  const bytes = memory()
  return new TextDecoder().decode(bytes.slice(pointer, bytes.indexOf(0, pointer)))
}
// Calls `make(error, size)`, which returns 0 on failure with the reason in `error`.
function orThrow(make) {
  const size = 512
  const error = put(new Uint8Array(size))
  const result = make(error, size)
  const reason = read(error)
  wasm.tinyasr_dealloc(error, size)
  if (!result) throw new Error(reason || 'speech engine error')
  return result
}

async function download(name, onBytes) {
  const url = BASE + name
  // No cache in some private windows: then download each time.
  const cache = await caches.open(CACHE).catch(() => null)
  const cached = await cache?.match(url)
  if (cached) return new Uint8Array(await cached.arrayBuffer())
  // no-store: the browser's own cache would keep a second copy.
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`)
  const parts = []
  const reader = response.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    onBytes(value.length)
  }
  const blob = new Blob(parts)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  // A server without the files may answer with the app's page.
  if (bytes[0] === 0x3c) throw new Error(`${name}: not on this server`)
  await cache?.put(url, new Response(blob)).catch(() => {}) // storage full: works, but not kept
  return bytes
}

async function unzip(bytes) {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes // already done by the server
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function forgetOldVersions() {
  const names = await caches.keys().catch(() => [])
  await Promise.all(names.filter((n) => n.startsWith(SPEECH_CACHE_PREFIX) && n !== CACHE).map((n) => caches.delete(n)))
}

async function loadEngine(onBytes) {
  if (wasm) return
  const vadBytes = await unzip(await download('silero_vad.onnx.gz', onBytes))
  // The faster build where the browser takes it, else the plain one. Same results.
  let code = await download('tinyasr-relaxed.wasm', onBytes)
  if (!WebAssembly.validate(code)) code = await download('tinyasr.wasm', onBytes)
  const { instance } = await WebAssembly.instantiate(code, { env: { now: () => performance.now() / 1000 } })
  vad = vadBytes
  wasm = instance.exports
}

async function load(pack) {
  if (loadedPack === pack) return
  let received = 0
  const onBytes = (n) => {
    received += n
    postMessage({ type: 'progress', pack, received })
  }
  const [packed] = await Promise.all([download(`${pack}.tzf.gz`, onBytes), loadEngine(onBytes)])
  const bytes = await unzip(packed)
  endSession()
  if (models) wasm.tinyasr_free(models) // one pack at a time: ~90 MB each
  models = 0
  loadedPack = null
  const model = put(bytes)
  const detector = put(vad)
  try {
    models = orThrow((error, size) => wasm.tinyasr_load(model, bytes.length, detector, vad.length, error, size))
  } catch (error) {
    await caches.delete(CACHE).catch(() => {}) // a damaged file: download it again next time
    throw error
  } finally {
    wasm.tinyasr_dealloc(model, bytes.length)
    wasm.tinyasr_dealloc(detector, vad.length)
  }
  loadedPack = pack
  forgetOldVersions()
}

function endSession() {
  if (session) wasm.tinyasr_session_free(session)
  session = 0
  sessionId = null
}

// Calls `make(language, error, size)` with the language as the engine wants it.
function withLanguage(language, make) {
  const code = new TextEncoder().encode(`${language}\0`)
  const pointer = put(code)
  try {
    return orThrow((error, size) => make(pointer, error, size))
  } finally {
    wasm.tinyasr_dealloc(pointer, code.length)
  }
}

function start({ id, language }) {
  endSession()
  session = withLanguage(language, (code, error, size) =>
    wasm.tinyasr_session_new(models, code, wasm.tinyasr_clock(), BEAM, 0, error, size))
  sessionId = id
}

const joinWords = (words) => words.map((word, i) => (i > 0 && !word.join ? ' ' : '') + word.text).join('')

// Final words are sent once; the ones that may still change are sent whole each time.
function report(events) {
  const final = []
  let partial = null
  for (const event of events) {
    if (event.type === 'commit') {
      final.push(...event.words)
      partial = []
    } else if (event.type === 'partial') partial = [...event.open, ...event.tail]
  }
  if (final.length || partial) {
    postMessage({ type: 'text', id: sessionId, text: joinWords(final), partial: joinWords(partial || []) })
  }
}

function withSamples(samples, action) {
  const size = samples.length * 4
  const pointer = wasm.tinyasr_alloc(size)
  new Float32Array(wasm.memory.buffer, pointer, samples.length).set(samples)
  try {
    return action(pointer)
  } finally {
    wasm.tinyasr_dealloc(pointer, size)
  }
}

const hear = (samples) => withSamples(samples, (pointer) =>
  report(JSON.parse(read(wasm.tinyasr_session_push(session, pointer, samples.length)))))

// A whole recording, several times faster than live. Text goes out as it comes.
const PIECE = 5 * 16000
function transcribeRecording({ id, language, samples }) {
  endSession()
  const file = withLanguage(language, (code, error, size) => wasm.tinyasr_file_new(models, code, BEAM, error, size))
  const drain = () => {
    for (let words; (words = wasm.tinyasr_file_next(file));) {
      postMessage({ type: 'text', id, text: joinWords(JSON.parse(read(words))), partial: '' })
    }
  }
  for (let from = 0; from < samples.length; from += PIECE) {
    const piece = samples.subarray(from, from + PIECE)
    withSamples(piece, (pointer) => wasm.tinyasr_file_push(file, pointer, piece.length))
    drain()
  }
  wasm.tinyasr_file_finish(file)
  drain()
  wasm.tinyasr_file_free(file)
  postMessage({ type: 'done', id })
}

async function handle(message) {
  const { type, id } = message
  if (type === 'load') {
    try {
      await load(message.pack)
      postMessage({ type: 'loaded', pack: message.pack })
    } catch (error) {
      postMessage({ type: 'load-failed', pack: message.pack, error: String(error?.message || error) })
    }
    return
  }
  try {
    if (type === 'start') start(message)
    else if (type === 'recording') transcribeRecording(message)
    else if (id !== sessionId) return // cancelled, or failed
    else if (type === 'audio') hear(message.samples)
    else if (type === 'finish') {
      report(JSON.parse(read(wasm.tinyasr_session_finish(session))))
      endSession()
      postMessage({ type: 'done', id })
    } else if (type === 'cancel') endSession()
  } catch (error) {
    sessionId = null
    postMessage({ type: 'failed', id, error: String(error?.message || error) })
  }
}

// One message at a time, in order: audio recorded during a download waits here for its pack.
let queue = Promise.resolve()
onmessage = ({ data }) => { queue = queue.then(() => handle(data)) }
