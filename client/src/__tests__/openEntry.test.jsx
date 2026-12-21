// Opening /create: the text shown is the server's, never the copy kept in the browser history.
import { expect, it, vi } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from '../App'
import { entryService } from '../services/entryService'
import { getLocalDateStr } from '../utils/date'

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, loading: false, passwordRecoveryMode: false }),
}))

const today = getLocalDateStr()
const openCreate = (entry) => render(
  <MemoryRouter initialEntries={[{ pathname: '/create', state: { entry } }]}><App /></MemoryRouter>,
)
const editor = () => document.querySelector('[contenteditable]')

it.each([
  ['no entry', null],
  ['an older text', { id: 'e1', entry_date: today, professional_recap: 'old' }],
])('reload with %s in the navigation state shows the saved text', async (_name, entry) => {
  vi.spyOn(entryService, 'syncEntries')
    .mockResolvedValue([{ id: 'e1', entry_date: today, professional_recap: 'saved since' }])
  openCreate(entry)
  await waitFor(() => expect(editor()?.textContent).toBe('saved since'), { timeout: 4000 })
})

it('falls back to the navigation state when the server does not answer', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(entryService, 'syncEntries').mockRejectedValue(new Error('offline'))
  openCreate({ id: 'e1', entry_date: today, professional_recap: 'known' })
  await waitFor(() => expect(editor()?.textContent).toBe('known'), { timeout: 4000 })
})
