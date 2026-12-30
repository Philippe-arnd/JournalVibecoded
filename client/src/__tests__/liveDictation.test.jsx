// Live dictation (src/speech/): the engine is replaced by a fake worker, everything else is real.
import { readFileSync } from 'node:fs'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import EntryCreationView from '../views/EntryCreationView'
import LiveDictationSetting from '../components/LiveDictationSetting'
import { entryService } from '../services/entryService'
import { uploadSectionAudio } from '../services/audioService'
import { transcribeAudio } from '../services/transcriptionService'
import { setLiveDictation } from '../speech/liveDictation'
import { SPEECH_CACHE_PREFIX, SPEECH_VERSION, packFor } from '../speech/packs'
import { TRANSCRIPTION_LANGUAGES, setTranscriptionLanguage } from '../utils/transcriptionLanguage'

vi.mock('../services/transcriptionService', () => ({ transcribeAudio: vi.fn() }))
vi.mock('../services/audioService', () => ({
  uploadSectionAudio: vi.fn(),
  loadSectionAudio: vi.fn(),
  rememberSectionAudio: vi.fn(),
  unlockAudioElement: vi.fn(),
}))

let engine // the last worker
let answersLoad
class FakeWorker {
  constructor() {
    this.sent = []
    engine = this
  }
  postMessage(message) {
    this.sent.push(message)
    if (message.type === 'load' && answersLoad) queueMicrotask(() => this.say({ type: answersLoad, pack: message.pack }))
  }
  say(data) { this.onmessage?.({ data }) }
  terminate() { this.terminated = true }
  get types() { return this.sent.map((message) => message.type) }
  get id() { return this.sent.findLast((message) => message.type === 'start').id }
}
class FakeContext {
  audioWorklet = { addModule: async () => {} }
  resume = async () => {}
  close = async () => {}
  createMediaStreamSource = () => ({ connect() {} })
}
let capture
class FakeNode {
  constructor() {
    capture = this
    this.port = {
      close() {},
      postMessage: () => queueMicrotask(() => {
        this.port.onmessage({ data: new Float32Array(3) })
        this.port.onmessage({ data: 'end' })
      }),
    }
  }
}
class FakeRecorder {
  static isTypeSupported() { return true }
  state = 'inactive'
  mimeType = 'audio/webm'
  start() { this.state = 'recording' }
  stop() {
    if (this.state === 'inactive') return
    this.state = 'inactive'
    queueMicrotask(() => {
      this.ondataavailable({ data: new Blob(['take']) })
      this.onstop()
    })
  }
}

class FakeDecoder {
  decodeAudioData = async () => ({ getChannelData: () => new Float32Array(16000) })
}

let save
let deleted
const editor = () => [...document.querySelectorAll('[contenteditable="true"], [contenteditable=""]')].at(-1)
const savedText = () => save.mock.calls.map(([body]) => body.professional_recap).filter((v) => v !== undefined).at(-1)
const say = (text, partial = '') => act(async () => engine.say({ type: 'text', id: engine.id, text, partial }))
const open = (text = '') => render(
  <EntryCreationView initialEntry={{ entry_date: '2026-12-30', professional_recap: text }}
    onFinish={vi.fn()} onClose={vi.fn()} onLateSave={vi.fn()} />)
const record = async () => {
  fireEvent.click(screen.getByLabelText('Enregistrer un vocal'))
  await screen.findByLabelText("Arrêter l'enregistrement")
}
const stop = () => fireEvent.click(screen.getByLabelText("Arrêter l'enregistrement"))

beforeEach(async () => {
  answersLoad = 'loaded'
  deleted = []
  Object.assign(window, {
    Worker: FakeWorker,
    AudioContext: FakeContext,
    AudioWorkletNode: FakeNode,
    OfflineAudioContext: FakeDecoder,
    DecompressionStream: class {},
    MediaRecorder: FakeRecorder,
    caches: { keys: async () => ['journal-shell-v3', 'journal-speech-old'], delete: async (name) => deleted.push(name) },
  })
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  save = vi.spyOn(entryService, 'saveEntry').mockImplementation(async (body) => ({ id: 'e1', ...body }))
  uploadSectionAudio.mockReset().mockResolvedValue()
  transcribeAudio.mockReset().mockResolvedValue('from the server')
  setTranscriptionLanguage('fr')
  await setLiveDictation(true)
})
afterEach(async () => {
  await setLiveDictation(false) // also ends the engine
  for (const name of ['Worker', 'AudioContext', 'AudioWorkletNode', 'OfflineAudioContext', 'DecompressionStream', 'caches']) delete window[name]
})

describe('live dictation', () => {
  it('writes final words, shows the others, and saves only the final ones', async () => {
    open('Before.')
    await record()
    await waitFor(() => expect(engine.types).toContain('start'))
    expect(engine.sent.find((m) => m.type === 'load').pack).toBe('fr-de')
    expect(engine.sent.find((m) => m.type === 'start').language).toBe('fr')
    await say('', 'bonj')
    expect(editor().textContent).toBe('Before. bonj')
    await say('Bonjour.', 'ça')
    expect(editor().textContent).toBe('Before. Bonjour. ça')
    await waitFor(() => expect(savedText()).toBe('Before. Bonjour.'), { timeout: 4000 })
    stop()
    await waitFor(() => expect(engine.types.at(-1)).toBe('finish'))
    await say('Ça va ?')
    await act(async () => engine.say({ type: 'done', id: engine.id }))
    await screen.findByLabelText('Réenregistrer')
    expect(editor().innerHTML).toBe('Before. Bonjour. Ça va ?')
    expect(transcribeAudio).not.toHaveBeenCalled()
    expect(uploadSectionAudio).toHaveBeenCalledTimes(1) // the recording is kept as before
  })

  it('leaves alone what the user changes while dictating', async () => {
    open()
    await record()
    await waitFor(() => expect(engine.types).toContain('start'))
    await say('Un deux.', 'tr')
    editor().firstChild.data = 'Un DEUX.'
    fireEvent.input(editor())
    await say('Trois.')
    expect(editor().textContent).toBe('Un DEUX. Trois.')
    editor().innerHTML = 'Tout effacé' // the mark goes too
    fireEvent.input(editor())
    await say('Quatre.')
    expect(editor().textContent).toBe('Tout effacé Quatre.')
  })

  it('keeps the audio heard before the engine is ready', async () => {
    answersLoad = null
    open()
    await record()
    await waitFor(() => expect(capture.port.onmessage).toBeTruthy())
    capture.port.onmessage({ data: new Float32Array(1) })
    expect(engine.types).toEqual(['load'])
    await act(async () => engine.say({ type: 'loaded', pack: 'fr-de' }))
    expect(engine.types).toEqual(['load', 'start', 'audio'])
    stop()
    await waitFor(() => expect(engine.types).toEqual(['load', 'start', 'audio', 'audio', 'finish']))
  })

  it.each([
    ['the pack cannot be loaded', async () => { answersLoad = 'load-failed' }],
    ['the language is detected automatically', async () => setTranscriptionLanguage('auto')],
    ['it is turned off', () => setLiveDictation(false)],
  ])('lets the server transcribe when %s', async (_name, given) => {
    await given()
    open()
    await record()
    stop()
    await waitFor(() => expect(editor().textContent).toBe('from the server'))
    expect(transcribeAudio).toHaveBeenCalledTimes(1)
  })

  it('gives up on a pack that takes too long, and says why', async () => {
    answersLoad = null
    open()
    await record()
    stop()
    await waitFor(() => expect(editor().textContent).toBe('from the server'), { timeout: 6000 })
    await screen.findByText(/par le serveur.*not ready/)
  }, 10_000)

  it('transcribes the recording on the device when the live part got no sound', async () => {
    open('Avant.')
    await record()
    stop()
    await waitFor(() => expect(engine.types.at(-1)).toBe('finish'))
    await act(async () => engine.say({ type: 'done', id: engine.id }))
    await waitFor(() => expect(engine.types.at(-1)).toBe('recording'))
    const { id, language } = engine.sent.at(-1)
    expect(language).toBe('fr')
    await act(async () => {
      engine.say({ type: 'text', id, text: 'Un.', partial: '' })
      engine.say({ type: 'text', id, text: 'Deux.', partial: '' })
      engine.say({ type: 'done', id })
    })
    await waitFor(() => expect(editor().textContent).toBe('Avant. Un. Deux.'))
    await screen.findByText(/pas en direct \(no sound: shared/)
    expect(transcribeAudio).not.toHaveBeenCalled()

    // The next take tries a microphone of its own, and gives it back.
    const asked = vi.spyOn(navigator.mediaDevices, 'getUserMedia')
    fireEvent.click(screen.getByLabelText('Réenregistrer'))
    await waitFor(() => expect(asked).toHaveBeenLastCalledWith({ audio: expect.objectContaining({ autoGainControl: false }) }))
    expect(asked).toHaveBeenCalledTimes(2)
  })

  it('lets the server transcribe when nothing was recognized', async () => {
    open()
    await record()
    stop()
    await waitFor(() => expect(engine.types.at(-1)).toBe('finish'))
    await act(async () => engine.say({ type: 'done', id: engine.id }))
    await waitFor(() => expect(engine.types.at(-1)).toBe('recording'))
    await act(async () => engine.say({ type: 'done', id: engine.sent.at(-1).id }))
    await waitFor(() => expect(editor().textContent).toBe('from the server'))
  })

  it('keeps the text, without a second copy, when the engine breaks midway', async () => {
    open()
    await record()
    await waitFor(() => expect(engine.types).toContain('start'))
    await say('Gardé.', 'perdu')
    await act(async () => engine.say({ type: 'failed', id: engine.id, error: 'trap' }))
    expect(engine.terminated).toBe(true)
    expect(editor().textContent).toBe('Gardé.')
    stop()
    await screen.findByText(/interrompue/)
    expect(transcribeAudio).not.toHaveBeenCalled()
  })

  it('saves the last words when the view is closed while recording', async () => {
    const view = open()
    await record()
    await waitFor(() => expect(engine.types).toContain('start'))
    await say('Un.', 'de')
    view.unmount()
    await waitFor(() => expect(engine.types.at(-1)).toBe('finish'))
    await say('Deux.')
    await act(async () => engine.say({ type: 'done', id: engine.id }))
    await waitFor(() => expect(savedText()).toBe('Un. Deux.'))
  })
})

describe('the setting', () => {
  it('follows the language, and removes the files when turned off', async () => {
    const view = render(<LiveDictationSetting language="fr" />)
    await screen.findByText(/^Ready on this device/)
    answersLoad = null
    view.rerender(<LiveDictationSetting language="it" />)
    await act(async () => engine.say({ type: 'progress', pack: 'en-es-it-pt', received: 17.5e6 }))
    expect(screen.getByText('Downloading… 50%')).toBeTruthy()
    view.rerender(<LiveDictationSetting language="auto" />)
    expect(screen.getByText(/^Pick a language/)).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox'))
    await waitFor(() => expect(deleted).toEqual(['journal-speech-old']))
  })
})

it('has a pack for every language offered, and one version everywhere', () => {
  expect(TRANSCRIPTION_LANGUAGES.filter(({ code }) => !packFor(code)).map(({ code }) => code)).toEqual(['auto'])
  expect(readFileSync('Dockerfile', 'utf8')).toContain(`/speech/${SPEECH_VERSION}\n`)
  expect(readFileSync('../scripts/self-host-check.sh', 'utf8')).toContain(`/speech/${SPEECH_VERSION}/`)
  expect(readFileSync('public/sw.js', 'utf8')).toContain(`'${SPEECH_CACHE_PREFIX}'`)
})
