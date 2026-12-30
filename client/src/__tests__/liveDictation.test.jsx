// Dictation (src/speech/): the engine is replaced by a fake worker, everything else is real.
import { readFileSync } from 'node:fs'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import EntryCreationView from '../views/EntryCreationView'
import DictationStatus from '../components/DictationStatus'
import { entryService } from '../services/entryService'
import { uploadSectionAudio } from '../services/audioService'
import { setUpDictation } from '../speech/liveDictation'
import { SPEECH_CACHE_PREFIX, SPEECH_VERSION, packFor } from '../speech/packs'
import { TRANSCRIPTION_LANGUAGES, getTranscriptionLanguage, setTranscriptionLanguage } from '../utils/transcriptionLanguage'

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
// The engine's answer to a finished recording.
const transcribed = async (...texts) => {
  await waitFor(() => expect(engine.types.at(-1)).toBe('recording'))
  const { id } = engine.sent.at(-1)
  await act(async () => {
    for (const text of texts) engine.say({ type: 'text', id, text, partial: '' })
    engine.say({ type: 'done', id })
  })
}
const stop = () => fireEvent.click(screen.getByLabelText("Arrêter l'enregistrement"))

beforeEach(() => {
  answersLoad = 'loaded'
  Object.assign(window, {
    Worker: FakeWorker,
    AudioContext: FakeContext,
    AudioWorkletNode: FakeNode,
    OfflineAudioContext: FakeDecoder,
    DecompressionStream: class {},
    MediaRecorder: FakeRecorder,
    caches: {},
  })
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  save = vi.spyOn(entryService, 'saveEntry').mockImplementation(async (body) => ({ id: 'e1', ...body }))
  uploadSectionAudio.mockReset().mockResolvedValue()
  setTranscriptionLanguage('fr')
  setUpDictation()
})
afterEach(() => {
  engine?.say({ type: 'failed', error: 'end of the test' }) // ends it
  engine = null
  localStorage.clear()
  for (const name of ['Worker', 'AudioContext', 'AudioWorkletNode', 'OfflineAudioContext', 'DecompressionStream', 'caches']) delete window[name]
})

describe('dictation', () => {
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
    expect(editor().textContent).toBe('Before. Bonjour. Ça va ?')
    await waitFor(() => expect(savedText()).toBe('Before. Bonjour. Ça va ?'), { timeout: 4000 })
    expect(uploadSectionAudio).toHaveBeenCalledTimes(1) // the recording is kept as before
  })

  it('leaves alone what the user changes while dictating', async () => {
    open()
    await record()
    await waitFor(() => expect(engine.types).toContain('start'))
    await say('Un deux.', 'tr')
    await act(async () => { editor().firstChild.firstChild.data = 'Un DEUX.' })
    await say('Trois.')
    expect(editor().textContent).toBe('Un DEUX. Trois.')
    await act(async () => { editor().firstChild.textContent = 'Tout effacé' }) // the mark goes too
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

  it('waits for a pack still being downloaded, then transcribes the recording', async () => {
    answersLoad = null
    open()
    await record()
    stop()
    await screen.findByText('Transcription…')
    await act(async () => engine.say({ type: 'progress', pack: 'fr-de', received: 17.5e6 }))
    await screen.findByText('Téléchargement de la langue… 50 %')
    await act(async () => engine.say({ type: 'loaded', pack: 'fr-de' }))
    await transcribed('Enfin.')
    await waitFor(() => expect(editor().textContent).toBe('Enfin.'))
  })

  it('keeps the recording and offers to try again when the pack cannot be downloaded', async () => {
    answersLoad = 'load-failed'
    open()
    await record()
    stop()
    await screen.findByText(/audio a été conservé/)
    expect(uploadSectionAudio).toHaveBeenCalledTimes(1)
    answersLoad = 'loaded'
    fireEvent.click(screen.getByText('Réessayer la transcription'))
    await transcribed('Deuxième essai.')
    await waitFor(() => expect(editor().textContent).toBe('Deuxième essai.'))
    expect(screen.queryByText('Réessayer la transcription')).toBeNull()
  })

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

    // The next take tries a microphone of its own, and gives it back.
    const asked = vi.spyOn(navigator.mediaDevices, 'getUserMedia')
    fireEvent.click(await screen.findByLabelText('Réenregistrer'))
    await waitFor(() => expect(asked).toHaveBeenLastCalledWith({ audio: expect.objectContaining({ autoGainControl: false }) }))
    expect(asked).toHaveBeenCalledTimes(2)
  })

  it('says so when nothing was recognized', async () => {
    open()
    await record()
    stop()
    await waitFor(() => expect(engine.types.at(-1)).toBe('finish'))
    await act(async () => engine.say({ type: 'done', id: engine.id }))
    await transcribed()
    await screen.findByText(/Aucune parole/)
    expect(editor().textContent).toBe('')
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
    expect(engine.types).not.toContain('recording') // it would write the text twice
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

describe('the first recording on a device', () => {
  beforeEach(() => localStorage.clear())

  it('asks for the language, then records at once while its pack downloads', async () => {
    answersLoad = null
    open()
    fireEvent.click(screen.getByLabelText('Enregistrer un vocal'))
    const select = await screen.findByLabelText(/quelle langue/)
    expect(select.value).toBe(getTranscriptionLanguage()) // the browser's
    expect(engine).toBeNull() // nothing downloaded before the answer
    fireEvent.change(select, { target: { value: 'it' } })
    fireEvent.click(screen.getByText('Commencer à parler'))
    await screen.findByLabelText("Arrêter l'enregistrement")
    await waitFor(() => expect(engine.sent[0]).toEqual({ type: 'load', pack: 'en-es-it-pt' }))
    await act(async () => engine.say({ type: 'loaded', pack: 'en-es-it-pt' }))
    expect(engine.sent.find((m) => m.type === 'start').language).toBe('it')
    await say('Ciao.')
    expect(editor().textContent).toBe('Ciao.')
  })

  it('can record without text, and asks again next time', async () => {
    open()
    fireEvent.click(screen.getByLabelText('Enregistrer un vocal'))
    fireEvent.click(await screen.findByText('Enregistrer sans transcrire'))
    fireEvent.click(await screen.findByLabelText("Arrêter l'enregistrement"))
    await screen.findByLabelText('Réenregistrer')
    expect(uploadSectionAudio).toHaveBeenCalledTimes(1)
    expect(engine).toBeNull()
    fireEvent.click(screen.getByLabelText('Réenregistrer'))
    await screen.findByLabelText(/quelle langue/)
  })

  it('still records in a browser that cannot transcribe, and says so', async () => {
    delete window.AudioWorkletNode
    open()
    await record()
    stop()
    await screen.findByText(/navigateur ne sait pas transcrire/)
    expect(uploadSectionAudio).toHaveBeenCalledTimes(1)
  })
})

describe('the settings', () => {
  it('download what another language needs, once dictation is in use', async () => {
    const view = render(<DictationStatus language="fr" />)
    await screen.findByText(/^Ready/)
    answersLoad = null
    view.rerender(<DictationStatus language="it" />)
    await act(async () => engine.say({ type: 'progress', pack: 'en-es-it-pt', received: 17.5e6 }))
    expect(screen.getByText('Downloading… 50%')).toBeTruthy()
  })

  it('download nothing before the first recording', () => {
    localStorage.clear()
    render(<DictationStatus language="fr" />)
    expect(screen.getByText(/^Your voice/)).toBeTruthy()
    expect(engine).toBeNull()
  })

  it('no longer know automatic detection', () => {
    setTranscriptionLanguage('auto')
    expect(packFor(getTranscriptionLanguage())).toBeTruthy()
  })
})

it('has a pack for every language offered, and one version everywhere', () => {
  expect(TRANSCRIPTION_LANGUAGES.filter(({ code }) => !packFor(code))).toEqual([])
  expect(readFileSync('Dockerfile', 'utf8')).toContain(`/speech/${SPEECH_VERSION}\n`)
  expect(readFileSync('../scripts/self-host-check.sh', 'utf8')).toContain(`/speech/${SPEECH_VERSION}/`)
  expect(readFileSync('public/sw.js', 'utf8')).toContain(`'${SPEECH_CACHE_PREFIX}'`)
})
