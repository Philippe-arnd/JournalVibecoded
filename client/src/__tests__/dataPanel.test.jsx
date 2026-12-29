// "Your data": nothing is imported before the user has seen what it would add.
import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import DataPanel from '../components/DataPanel'
import { exportJournal, importArchive, openArchive } from '../services/archiveService'

vi.mock('../services/archiveService', () => ({ exportJournal: vi.fn(), importArchive: vi.fn(), openArchive: vi.fn() }))

const { deleteAccount } = vi.hoisted(() => ({ deleteAccount: vi.fn() }))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ deleteAccount }) }))

const archive = { days: [{ date: '2026-01-02' }, { date: '2026-01-03' }], present: ['2026-01-01'], recordings: 1, unreadable: 0 }
const choose = () => fireEvent.change(screen.getByLabelText('Exported file'), { target: { files: [new File(['x'], 'journal.zip')] } })
const button = (name) => screen.getByRole('button', { name })

let onImported
beforeEach(() => {
  vi.resetAllMocks()
  onImported = vi.fn()
  render(<MemoryRouter><DataPanel onImported={onImported} /></MemoryRouter>)
})

it('says the export is not encrypted, and what could not be read', async () => {
  expect(screen.getByText('The file is not encrypted.')).toBeTruthy()
  exportJournal.mockResolvedValue({ days: 3, unreadable: 1 })
  fireEvent.click(button('Export my journal'))
  await screen.findByText(/3 days\. 1 text or recording could not be decrypted/)
})

it('shows what a file would add, then adds it', async () => {
  openArchive.mockResolvedValue(archive)
  importArchive.mockResolvedValue(2)
  choose()
  await screen.findByText(/1 day already in your journal, left as it is/)
  expect(screen.getByText('Jan 1, 2026')).toBeTruthy()
  expect(importArchive).not.toHaveBeenCalled()

  fireEvent.click(button('Add 2 days'))
  await screen.findByText('2 days added to your journal.')
  expect(onImported).toHaveBeenCalledOnce()
})

it('says why a file is refused', async () => {
  openArchive.mockRejectedValue(new Error('This is not a Journal export.'))
  choose()
  await screen.findByText('This is not a Journal export.')
})

it('after a cut, says what is in and how to finish', async () => {
  openArchive.mockResolvedValue(archive)
  importArchive.mockRejectedValue(Object.assign(new TypeError('Failed to fetch'), { added: 1 }))
  choose()
  await waitFor(() => button('Add 2 days'))
  fireEvent.click(button('Add 2 days'))
  await screen.findByText(/1 day of 2 added, each one complete\. Import the same file again/)
  expect(onImported).toHaveBeenCalledOnce() // the timeline shows the day that made it
})

it('deletes the account only with the password, after offering the export', async () => {
  fireEvent.click(button('Delete my account…'))
  expect(screen.getByText('Export your journal first')).toBeTruthy()
  expect(button('Delete everything').disabled).toBe(true)
  deleteAccount.mockResolvedValue({ error: { message: 'Invalid password' } })
  fireEvent.change(screen.getByLabelText(/Your password/), { target: { value: 'nope' } })
  fireEvent.click(button('Delete everything'))
  await screen.findByText('Invalid password')
  expect(deleteAccount).toHaveBeenCalledWith('nope')
})
