// The timeline draws a long journal in steps, and opening it asks the server once.
import { expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from '../App'
import { entryService } from '../services/entryService'
import { getLocalDateStr } from '../utils/date'

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, loading: false, passwordRecoveryMode: false }),
}))

const year = Array.from({ length: 365 }, (_, i) => {
  const date = getLocalDateStr(new Date(2026, 5, 30 - i, 12))
  return { id: date, entry_date: date, professional_recap: `text ${i}` }
})
const open = () => render(<MemoryRouter initialEntries={['/home']}><App /></MemoryRouter>)
const weeks = () => screen.queryAllByText(/^\d+ Entries$/).length

// First in this file: the code of the home page is then not loaded yet, and arrives after the first
// answer of the server, as in a real visit.
it('asks the server once when the journal opens', async () => {
  const sync = vi.spyOn(entryService, 'syncEntries').mockResolvedValue(year.slice(0, 3))
  open()
  await waitFor(() => expect(weeks()).toBeGreaterThan(0), { timeout: 4000 })
  await act(() => new Promise((done) => setTimeout(done, 50)))
  expect(sync).toHaveBeenCalledTimes(1)
})

it('draws the first weeks, then all the others on request', async () => {
  vi.spyOn(entryService, 'syncEntries').mockResolvedValue(year)
  open()
  await waitFor(() => expect(weeks()).toBe(6), { timeout: 4000 })
  fireEvent.click(screen.getByText('Show earlier weeks'))
  expect(weeks()).toBe(12)
  for (let more; (more = screen.queryByText('Show earlier weeks'));) fireEvent.click(more)
  expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(365)
})

it('goes on by itself when the end comes near', async () => {
  let seen
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback) { seen = callback }
    observe() {}
    disconnect() {}
  })
  vi.spyOn(entryService, 'syncEntries').mockResolvedValue(year)
  open()
  await waitFor(() => expect(weeks()).toBe(6), { timeout: 4000 })
  act(() => seen([{ isIntersecting: false }]))
  expect(weeks()).toBe(6)
  act(() => seen([{ isIntersecting: true }]))
  expect(weeks()).toBe(12)
  vi.unstubAllGlobals()
})
