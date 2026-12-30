// The entry editor must never lose what was written or dictated.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import EntryCreationView from '../views/EntryCreationView'
import { entryService } from '../services/entryService'
import { uploadSectionAudio } from '../services/audioService'
import { transcribeRecording } from '../speech/liveDictation'

// Text that comes once the recording is finished. As it is spoken: liveDictation.test.jsx.
vi.mock('../speech/liveDictation', () => ({
  isDictationSupported: () => true,
  isDictationSetUp: () => true,
  setUpDictation: vi.fn(),
  prepareDictation: async () => {},
  createLiveTake: () => ({ start() {}, cancel() {}, finish: async () => ({ ok: false, heardText: false, reason: 'not ready' }) }),
  transcribeRecording: vi.fn(),
}))
vi.mock('../services/audioService', () => ({
  uploadSectionAudio: vi.fn(),
  loadSectionAudio: vi.fn(),
  rememberSectionAudio: vi.fn(),
  unlockAudioElement: vi.fn(),
}))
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

const DAY = '2026-12-21'
let save
let handlers
const editors = () => [...document.querySelectorAll('[contenteditable]')]
const editor = () => editors().at(-1)
// ProseMirror reads what the browser changed through a MutationObserver: one tick later.
const type = (text) => act(async () => { editor().firstChild.textContent = text })
const swipeNext = async () => {
  const before = editor()
  fireEvent.click(screen.getAllByLabelText('Next section').at(-1))
  await waitFor(() => {
    expect(editors()).toHaveLength(1) // the leaving card is unmounted
    expect(editor()).not.toBe(before)
  }, { timeout: 5000 })
}
const record = async () => {
  fireEvent.click(screen.getByLabelText('Enregistrer un vocal'))
  await screen.findByLabelText("Arrêter l'enregistrement")
}
const stop = () => fireEvent.click(screen.getByLabelText("Arrêter l'enregistrement"))
const savedText = (field) => save.mock.calls.map(([body]) => body[field]).filter((v) => v !== undefined).at(-1)
const open = (entry = {}) => {
  handlers = { onFinish: vi.fn(), onClose: vi.fn(), onLateSave: vi.fn() }
  return render(<EntryCreationView initialEntry={{ entry_date: DAY, ...entry }} {...handlers} />)
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  save = vi.spyOn(entryService, 'saveEntry').mockImplementation(async (body) => ({ id: 'e1', ...body }))
  uploadSectionAudio.mockReset().mockResolvedValue()
  transcribeRecording.mockReset()
  window.MediaRecorder = FakeRecorder
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
  })
})

it('shows an entry without the scripts an imported file could carry', () => {
  open({ professional_recap: '<b>ok</b><img src="x" onerror="alert(1)"><script>alert(1)</script>' })
  expect(editor().querySelector('b').textContent).toBe('ok')
  expect(editor().querySelector('img[src="x"]')).toBeTruthy()
  expect(editor().innerHTML).not.toMatch(/onerror|script/)
})

describe('voice transcripts', () => {
  it.each([['first card', 0], ['second card', 1]])('types the transcript on the %s', async (_name, swipes) => {
    transcribeRecording.mockResolvedValue('one two three')
    open()
    for (let i = 0; i < swipes; i += 1) await swipeNext()
    await record()
    expect(transcribeRecording).not.toHaveBeenCalled()
    stop()
    await waitFor(() => expect(editor().textContent).toBe('one two three'))
    expect(transcribeRecording).toHaveBeenCalledTimes(1) // the whole take, in one call
  })

  it('puts a transcript that arrives after a swipe in the section it was recorded in', async () => {
    let answer
    transcribeRecording.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    open({ professional_recap: 'before' })
    await record()
    stop()
    await waitFor(() => expect(transcribeRecording).toHaveBeenCalled())
    await swipeNext()
    await act(async () => answer('a < b'))
    expect(editor().textContent).toBe('')
    await waitFor(() => expect(savedText('professional_recap')).toBe('before a &lt; b'), { timeout: 4000 })
    expect(savedText('personal_recap')).toBeUndefined()
  })

  it('saves a transcript that arrives after closing', async () => {
    let answer
    transcribeRecording.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const view = open()
    await record()
    view.unmount() // still recording: the take is kept and transcribed
    await waitFor(() => expect(transcribeRecording).toHaveBeenCalled())
    await act(async () => answer('late words'))
    await waitFor(() => expect(savedText('professional_recap')).toBe('late words'))
    await waitFor(() => expect(handlers.onLateSave).toHaveBeenCalled())
    expect(uploadSectionAudio).toHaveBeenCalledTimes(1)
  })

  it('keeps the whole text when the card goes away while it is being revealed', async () => {
    const long = 'word '.repeat(400).trim()
    transcribeRecording.mockResolvedValue(long)
    const view = open()
    await record()
    stop()
    await waitFor(() => expect(editor().textContent.length).toBeGreaterThan(0))
    expect(editor().querySelector('[style*="opacity: 0"]')).toBeTruthy() // not all shown yet
    view.unmount()
    await waitFor(() => expect(savedText('professional_recap')).toBe(long))
  })
})

describe('leaving the editor', () => {
  it('saves what was just typed when closing', async () => {
    open()
    await type('just typed')
    fireEvent.click(screen.getByLabelText('Close'))
    await waitFor(() => expect(handlers.onClose).toHaveBeenCalledWith(expect.objectContaining({ id: 'e1' })))
    expect(savedText('professional_recap')).toBe('just typed')
  })

  it('saves what was just typed when the view goes away on its own (browser back)', async () => {
    const view = open()
    await type('just typed')
    view.unmount()
    await waitFor(() => expect(handlers.onLateSave).toHaveBeenCalled())
    expect(savedText('professional_recap')).toBe('just typed')
  })

  it('closes without a request when nothing changed', async () => {
    open()
    fireEvent.click(screen.getByLabelText('Close'))
    await waitFor(() => expect(handlers.onClose).toHaveBeenCalled())
    expect(save).not.toHaveBeenCalled()
  })

  it('stays open with a warning when the final save fails, then finishes', async () => {
    open()
    for (let i = 0; i < 3; i += 1) await swipeNext()
    save.mockRejectedValue(new Error('offline'))
    await type('grateful')
    fireEvent.click(screen.getByLabelText('Finish'))
    await screen.findByRole('alert')
    expect(handlers.onFinish).not.toHaveBeenCalled()
    expect(editor().textContent).toBe('grateful')

    save.mockImplementation(async (body) => ({ id: 'e1', ...body }))
    fireEvent.click(screen.getByLabelText('Finish'))
    await waitFor(() => expect(handlers.onFinish).toHaveBeenCalled())
    expect(savedText('gratitude')).toBe('grateful')
  })

  it('asks before closing when the save fails', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    save.mockRejectedValue(new Error('offline'))
    open()
    await type('text')
    fireEvent.click(screen.getByLabelText('Close'))
    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(handlers.onClose).not.toHaveBeenCalled()
  })

  it('warns when a recording could not be uploaded', async () => {
    uploadSectionAudio.mockRejectedValue(new Error('offline'))
    open()
    await record()
    stop()
    await screen.findByRole('alert')
  })
})
