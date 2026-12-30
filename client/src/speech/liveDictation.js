// Dictation: speech turned into text on the device, while the user speaks (engine.worker.js). It
// works next to the recording itself and never throws into it: when it cannot do the job, `finish()`
// says why. The caller then has the finished recording transcribed, on the device too
// (`transcribeRecording`). No server ever does it.
import captureUrl from './captureWorklet.js?worker&url'
import { packFor } from './packs'

// 'on' once the user chose a language on this device, which downloads its pack. (The name dates
// from when live dictation was an option.)
const STORAGE_KEY = 'journal.transcription.live'
// How this device gives its sound to the live part: 'shared' (the recording's own stream) or 'raw'
// (a second one, without the browser's processing). Some phones give silence on one of them: a take
// without sound makes the next one try the other.
const MIC_KEY = 'journal.transcription.live.mic'
// The engine keeps ~95 MB of memory: given back when unused for a while.
const IDLE_MS = 2 * 60_000
// After "stop", without any news from the engine for this long, give up.
const STALLED_MS = 15_000
const FLUSH_MS = 500
// A finished recording waits for its pack as long as the download moves.
const DOWNLOAD_STALLED_MS = 30_000
// Below this level nothing came from the microphone (its own noise is louder).
const SILENCE = 0.0005

export const isDictationSupported = () =>
  typeof window !== 'undefined'
  && ['Worker', 'WebAssembly', 'AudioContext', 'AudioWorkletNode', 'DecompressionStream', 'caches'].every((name) => name in window)

export function isDictationSetUp() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'on' && isDictationSupported()
  } catch {
    return false
  }
}

export function setUpDictation() {
  try {
    localStorage.setItem(STORAGE_KEY, 'on')
  } catch {
    // Not kept: asked again next time.
  }
}

function microphoneMode() {
  try {
    return localStorage.getItem(MIC_KEY) === 'raw' ? 'raw' : 'shared'
  } catch {
    return 'shared'
  }
}
function tryOtherMicrophone(mode) {
  try {
    localStorage.setItem(MIC_KEY, mode === 'raw' ? 'shared' : 'raw')
  } catch {
    // Not kept: the same mode next time.
  }
}

let worker = null
let idleTimer = null
let nextId = 1
let current = null // the session being recorded or finished
const loads = new Map() // pack -> { promise, resolve, reject, ready, listeners, received }

function stopEngine(reason) {
  clearTimeout(idleTimer)
  worker?.terminate()
  worker = null
  const pending = [...loads.values()]
  loads.clear()
  for (const load of pending) load.reject(new Error(reason))
  current?.fail(reason)
}

function restartIdleTimer() {
  clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    const busy = current || [...loads.values()].some((load) => !load.ready)
    if (busy) restartIdleTimer()
    else stopEngine('idle')
  }, IDLE_MS)
}

function onMessage({ data }) {
  if (data.type === 'progress') {
    const load = loads.get(data.pack)
    if (!load) return
    load.received = data.received
    load.listeners.forEach((listener) => listener(data.received))
  } else if (data.type === 'loaded') {
    // The engine holds one pack at a time.
    for (const pack of [...loads.keys()]) if (pack !== data.pack && loads.get(pack).ready) loads.delete(pack)
    const load = loads.get(data.pack)
    if (load) {
      load.ready = true
      load.resolve()
    }
  } else if (data.type === 'load-failed') {
    const load = loads.get(data.pack)
    loads.delete(data.pack) // tried again next time
    load?.reject(new Error(data.error))
  } else if (data.type === 'failed') {
    stopEngine(data.error) // its memory can be in any state
  } else if (data.id === current?.id) {
    current.receive(data)
  }
}

// Downloads (once) and loads what `language` needs. Safe to call often. `onProgress(bytes)`.
export function prepareDictation(language, onProgress) {
  const pack = packFor(language)
  if (!pack) return Promise.reject(new Error('No pack for this language'))
  if (!worker) {
    try {
      worker = new Worker(new URL('./engine.worker.js', import.meta.url), { type: 'module' })
    } catch (error) {
      return Promise.reject(error)
    }
    worker.onmessage = onMessage
    worker.onerror = (event) => {
      event.preventDefault?.()
      stopEngine(event.message || 'speech engine stopped')
    }
  }
  restartIdleTimer()
  let load = loads.get(pack)
  if (!load) {
    load = { listeners: new Set(), received: 0, ready: false }
    load.promise = new Promise((resolve, reject) => Object.assign(load, { resolve, reject }))
    load.promise.catch(() => {}) // callers that only warm it up do not listen
    loads.set(pack, load)
    worker.postMessage({ type: 'load', pack })
  }
  if (onProgress) {
    load.listeners.add(onProgress)
    if (load.received) onProgress(load.received)
  }
  return load.promise
}

/**
 * One take. Null when dictation is not set up on this device.
 * `onText({ text, partial })`: `text` is final and new; `partial` replaces the previous partial.
 */
export function createLiveTake(language, onText) {
  if (!isDictationSetUp()) return null
  const id = nextId
  nextId += 1
  let waiting = [] // audio recorded before the engine was ready
  let ready = false
  let closed = false // no more events for the caller
  let error = null
  let heardText = false
  let peak = 0
  let heard = 0 // samples
  let context = null
  let ownStream = null
  const mode = microphoneMode()
  let node = null
  let settle = null
  let stallTimer = null

  // `reason`: why there is no text. Technical words only: it goes in the usage statistics.
  const result = () => ({
    ok: !error,
    heardText,
    reason: error || (heardText ? null : peak < SILENCE ? noSound : 'nothing recognized'),
  })
  let noSound = ''
  const close = () => {
    if (closed) return
    closed = true
    noSound = `no sound: ${mode}, ${context?.state}, ${context?.sampleRate} Hz, ${(heard / 16000).toFixed(1)} s`
    if (node && !error && peak < SILENCE) tryOtherMicrophone(mode)
    ownStream?.getTracks().forEach((track) => track.stop())
    clearTimeout(stallTimer)
    waiting = []
    node?.port.close()
    context?.close().catch(() => {})
    if (current === take) current = null
    restartIdleTimer()
    settle?.(result())
  }
  const watchStall = () => {
    clearTimeout(stallTimer)
    stallTimer = setTimeout(() => stopEngine('too slow'), STALLED_MS)
  }

  const take = {
    id,
    fail(reason) {
      if (closed) return
      error = reason
      onText({ text: '', partial: '' }) // nothing will confirm these words any more
      close()
    },
    receive(message) {
      if (closed) return
      if (settle) watchStall()
      if (message.type === 'done') close()
      else if (message.type === 'text') {
        if (message.text) heardText = true
        onText({ text: message.text, partial: message.partial })
      }
    },
    /** The microphone is open. */
    async start(stream) {
      if (closed) return
      current?.fail('replaced')
      current = take
      const send = (samples) => {
        if (closed) return
        heard += samples.length
        for (const sample of samples) if (sample > peak) peak = sample
        if (ready) worker?.postMessage({ type: 'audio', id, samples }, [samples.buffer])
        else waiting.push(samples)
      }
      prepareDictation(language).then(() => {
        if (closed) return
        worker.postMessage({ type: 'start', id, language })
        ready = true
        waiting.splice(0).forEach(send)
      }, (reason) => take.fail(`load: ${reason.message}`))
      try {
        if (mode === 'raw') {
          ownStream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          })
        }
        // Only now that the microphone is open: a context started before it got silence on an
        // Android phone (2026-12-30).
        if (!closed) context = new AudioContext()
        await context?.audioWorklet.addModule(captureUrl)
        if (closed) {
          ownStream?.getTracks().forEach((track) => track.stop())
          return
        }
        node = new AudioWorkletNode(context, 'journal-capture')
        node.port.onmessage = ({ data }) => { if (data !== 'end') send(data) }
        context.createMediaStreamSource(ownStream || stream).connect(node)
        if (context.state === 'suspended') await context.resume()
      } catch (reason) {
        take.fail(`capture: ${reason?.message || reason}`)
      }
    },
    /**
     * The user stopped: resolves once the last words are in, `{ ok, heardText, reason }`. A pack still
     * being downloaded is not waited for.
     */
    async finish() {
      if (closed) return result()
      if (node) {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, FLUSH_MS)
          const { onmessage } = node.port
          node.port.onmessage = (event) => {
            onmessage(event)
            if (event.data === 'end') {
              clearTimeout(timer)
              resolve()
            }
          }
          node.port.postMessage('flush')
        })
      }
      if (closed || !ready) {
        if (!closed) take.fail('not ready')
        return result()
      }
      return new Promise((resolve) => {
        settle = resolve
        worker.postMessage({ type: 'finish', id })
        watchStall()
      })
    },
    /** The microphone could not be opened. */
    cancel() {
      if (!closed) take.fail('cancelled')
    },
  }
  return take
}

/**
 * Transcribes a finished recording on the device. Resolves with the text (empty when no speech was
 * found); rejects when the device cannot do it. `onProgress(bytes)`: its pack is being downloaded.
 */
export async function transcribeRecording(blob, language, onProgress) {
  // At 16 kHz, this context resamples while decoding.
  const decoder = new OfflineAudioContext(1, 1, 16000)
  const audio = await decoder.decodeAudioData(await blob.arrayBuffer())
  const samples = audio.getChannelData(0).slice()
  let downloadTimer
  const watchDownload = () => {
    clearTimeout(downloadTimer)
    downloadTimer = setTimeout(() => stopEngine('download stalled'), DOWNLOAD_STALLED_MS)
  }
  watchDownload()
  try {
    await prepareDictation(language, (bytes) => {
      watchDownload()
      onProgress?.(bytes)
    })
  } finally {
    clearTimeout(downloadTimer)
  }
  current?.fail('replaced')
  return new Promise((resolve, reject) => {
    const id = nextId
    nextId += 1
    const texts = []
    let stallTimer
    const watchStall = () => {
      clearTimeout(stallTimer)
      stallTimer = setTimeout(() => stopEngine('too slow'), STALLED_MS)
    }
    const end = () => {
      clearTimeout(stallTimer)
      if (current === job) current = null
      restartIdleTimer()
    }
    const job = {
      id,
      fail(reason) {
        end()
        reject(new Error(reason))
      },
      receive(message) {
        watchStall()
        if (message.type === 'text') texts.push(message.text)
        else if (message.type === 'done') {
          end()
          resolve(texts.filter(Boolean).join(' '))
        }
      },
    }
    current = job
    watchStall()
    worker.postMessage({ type: 'recording', id, language, samples }, [samples.buffer])
  })
}
