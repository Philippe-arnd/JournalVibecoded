// The entry editor must never lose what was written or dictated.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import EntryCreationView from '../views/EntryCreationView'
import { entryService } from '../services/entryService'
import { uploadSectionAudio } from '../services/audioService'
import { transcribeAudio } from '../services/transcriptionService'

vi.mock('../services/transcriptionService', () => ({ transcribeAudio: vi.fn() }))
vi.mock('../services/audioService', () => ({
  uploadSectionAudio: vi.fn(),
  loadSectionAudio: vi.fn(),
  rememberSectionAudio: vi.fn(),
  unlockAudioElement: vi.fn(),
}))
// Segments are pushed by hand: `segment()` is a pause detected while recording.
let segment
vi.mock('../utils/speechSegmenter', () => ({
  createSegmenter: (_stream, { onSegment }) => {
    segment = () => onSegment(new Blob(['segment']))
    return { stop: async () => {} }
  },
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
const type = (html) => {
  editor().innerHTML = html
  fireEvent.input(editor())
}
const swipeNext = async () => {
  const before = editor()
  fireEvent.click(screen.getAllByLabelText('Next section').at(-1))
  await waitFor(() => {
    expect(editors()).toHaveLength(1) // the leaving card is unmounted
    expect(editor()).not.toBe(before)
  }, { timeout: 5000 })
}
const record = async () => {
  segment = null
  fireEvent.click(screen.getByLabelText('Enregistrer un vocal'))
  await waitFor(() => expect(segment).toBeTypeOf('function'))
}
const savedText = (field) => save.mock.calls.map(([body]) => body[field]).filter((v) => v !== undefined).at(-1)
const open = (entry = {}) => {
  handlers = { onFinish: vi.fn(), onClose: vi.fn(), onLateSave: vi.fn() }
  return render(<EntryCreationView initialEntry={{ entry_date: DAY, ...entry }} {...handlers} />)
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  save = vi.spyOn(entryService, 'saveEntry').mockImplementation(async (body) => ({ id: 'e1', ...body }))
  uploadSectionAudio.mockReset().mockResolvedValue()
  transcribeAudio.mockReset()
  window.MediaRecorder = FakeRecorder
  window.AudioContext = class { close() { return Promise.resolve() } }
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
  })
})

describe('voice transcripts', () => {
  it.each([['first card', 0], ['second card', 1]])('keeps every segment on the %s', async (_name, swipes) => {
    transcribeAudio.mockResolvedValueOnce('one').mockResolvedValueOnce('two').mockResolvedValueOnce('three')
    open()
    for (let i = 0; i < swipes; i += 1) await swipeNext()
    await record()
    // One at a time, with nothing in between that re-renders the view.
    for (const expected of ['one', 'one two', 'one two three']) {
      act(() => segment())
      await waitFor(() => expect(editor().textContent).toBe(expected))
    }
  })

  it('puts a transcript that arrives after a swipe in the section it was recorded in', async () => {
    let answer
    transcribeAudio.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    open({ professional_recap: 'before' })
    await record()
    act(() => segment())
    await swipeNext()
    await act(async () => answer('a < b'))
    expect(editor().textContent).toBe('')
    await waitFor(() => expect(savedText('professional_recap')).toBe('before a &lt; b'), { timeout: 4000 })
    expect(savedText('personal_recap')).toBeUndefined()
  })

  it('saves a transcript that arrives after closing', async () => {
    let answer
    transcribeAudio.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const view = open()
    await record()
    act(() => segment())
    view.unmount()
    await act(async () => answer('late words'))
    await waitFor(() => expect(savedText('professional_recap')).toBe('late words'))
    await waitFor(() => expect(handlers.onLateSave).toHaveBeenCalled())
    expect(uploadSectionAudio).toHaveBeenCalledTimes(1) // the unfinished take is kept too
  })

  it('keeps the whole text when the card goes away while it is being revealed', async () => {
    const long = 'word '.repeat(400).trim()
    transcribeAudio.mockResolvedValue(long)
    const view = open()
    await record()
    act(() => segment())
    await waitFor(() => expect(editor().textContent.length).toBeGreaterThan(0))
    expect(editor().textContent.length).toBeLessThan(long.length)
    view.unmount()
    await waitFor(() => expect(savedText('professional_recap')).toBe(long))
  })
})

describe('leaving the editor', () => {
  it('saves what was just typed when closing', async () => {
    open()
    type('just typed')
    fireEvent.click(screen.getByLabelText('Close'))
    await waitFor(() => expect(handlers.onClose).toHaveBeenCalledWith(expect.objectContaining({ id: 'e1' })))
    expect(savedText('professional_recap')).toBe('just typed')
  })

  it('saves what was just typed when the view goes away on its own (browser back)', async () => {
    const view = open()
    type('just typed')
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
    type('grateful')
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
    type('text')
    fireEvent.click(screen.getByLabelText('Close'))
    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(handlers.onClose).not.toHaveBeenCalled()
  })

  it('warns when a recording could not be uploaded', async () => {
    uploadSectionAudio.mockRejectedValue(new Error('offline'))
    open()
    await record()
    fireEvent.click(screen.getByLabelText("Arrêter l'enregistrement"))
    await screen.findByRole('alert')
  })
})
