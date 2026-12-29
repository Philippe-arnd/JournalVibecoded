// Settings: external access (tokens, what they did, undo) and the trash.
import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import ExternalAccessPanel from '../components/ExternalAccessPanel'
import TrashPanel from '../components/TrashPanel'
import { api } from '../services/api'

vi.mock('../services/api', async () => {
  const { createJournalApi } = await import('../lib/journal-api')
  return { api: Object.fromEntries(Object.keys(createJournalApi({ baseUrl: '' })).map((name) => [name, vi.fn()])) }
})
const button = (name) => screen.getByRole('button', { name })
const write = {
  id: 7, at: '2026-01-02T10:00:00.000Z', channel: 'mcp', action: 'update', tokenName: 'My agent', client: 'agent/1',
  dateFrom: '2026-01-02', dateTo: '2026-01-02', count: 1, canUndo: true, undoneAt: null,
}
const token = { id: 't', name: 'My agent', access: 'read', lastUsedAt: null, expiresAt: null }

beforeEach(() => {
  vi.resetAllMocks()
  api.getExternalAccess.mockResolvedValue({ enabled: true })
  api.listTokens.mockResolvedValue({ items: [] })
  api.listConnections.mockResolvedValue({ items: [] })
  api.listActivity.mockResolvedValue({ items: [], nextCursor: null })
})

it('warns before anything is turned on', async () => {
  api.getExternalAccess.mockResolvedValue({ enabled: false })
  render(<ExternalAccessPanel onChanged={vi.fn()} />)
  await waitFor(() => button('Turn on external access'))
  expect(screen.getByText(/reads your entries in clear/)).toBeTruthy()
  expect(screen.getByText(/can be tricked/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Create a token' })).toBeNull()

  api.getExternalAccess.mockResolvedValue({ enabled: true })
  fireEvent.click(button('Turn on external access'))
  await waitFor(() => button('Create a token'))
  expect(api.setExternalAccess).toHaveBeenCalledWith({ enabled: true })
})

it('creates a read-only token by default, shows it, and revokes all', async () => {
  render(<ExternalAccessPanel onChanged={vi.fn()} />)
  await waitFor(() => button('Create a token'))
  api.createToken.mockResolvedValue({ ...token, token: 'jrn_secret' })
  fireEvent.change(screen.getByLabelText(/Name of the app/), { target: { value: 'My agent' } })
  fireEvent.click(button('Create a token'))
  await screen.findByText('jrn_secret')
  expect(api.createToken).toHaveBeenCalledWith({ name: 'My agent', access: 'read', expiresInDays: 90 })

  api.getExternalAccess.mockResolvedValue({ enabled: false })
  fireEvent.click(button('Turn off and cut all access'))
  await screen.findByText(/Every token is revoked/)
  expect(api.setExternalAccess).toHaveBeenCalledWith({ enabled: false })
  expect(screen.queryByText('jrn_secret')).toBeNull()
})

it('lists connected applications and disconnects them', async () => {
  api.listConnections.mockResolvedValueOnce({ items: [{ id: 'c', name: 'Claude', host: 'claude.ai', access: 'read', createdAt: '2026-01-02T10:00:00.000Z' }] })
  render(<ExternalAccessPanel onChanged={vi.fn()} />)
  await screen.findByText(/claude\.ai · read only/)
  fireEvent.click(button('Disconnect'))
  await waitFor(() => expect(screen.queryByText('Claude')).toBeNull())
  expect(api.revokeConnection).toHaveBeenCalledWith('c')
})

it('shows what a tool changed, says when the day changed since, and undoes it', async () => {
  api.listActivity.mockResolvedValue({ items: [write], nextCursor: null })
  api.getActivity.mockResolvedValue({ ...write, changedSince: true, changes: [{ section: 'personal', before: '<b>old</b><img src=x onerror=alert(1)>', now: 'new' }] })
  const onChanged = vi.fn()
  render(<ExternalAccessPanel onChanged={onChanged} />)
  const line = await screen.findByText('My agent changed Jan 2, 2026')
  const details = line.parentElement.querySelector('details')
  details.open = true
  fireEvent(details, new Event('toggle'))
  await screen.findByText('old')
  expect(details.innerHTML).not.toContain('onerror')
  expect(screen.getByText(/This day changed since/)).toBeTruthy()
  fireEvent.click(button('Undo'))
  await screen.findByText('Jan 2, 2026 is as it was before.')
  expect(api.undoActivity).toHaveBeenCalledWith(7)
  expect(onChanged).toHaveBeenCalledOnce()
})

it('brings back a deleted day, and says why when it cannot', async () => {
  api.getMeta.mockResolvedValue({ limits: { trashDays: 30 } })
  api.listTrash.mockResolvedValue({ items: [{ id: 'd', date: '2026-01-02', deletedAt: '2026-01-03T10:00:00.000Z', sections: { personal: 'text' }, recordings: ['personal'], unreadable: [] }] })
  const onChanged = vi.fn()
  render(<TrashPanel onChanged={onChanged} />)
  await screen.findByText(/with 1 recording/)
  api.restoreEntry.mockRejectedValueOnce(new Error('That day has a new entry.'))
  fireEvent.click(button('Bring it back'))
  await screen.findByText('That day has a new entry.')
  expect(onChanged).not.toHaveBeenCalled()
  fireEvent.click(button('Bring it back'))
  await screen.findByText('Jan 2, 2026 is back in your journal.')
  expect(onChanged).toHaveBeenCalledOnce()
})
