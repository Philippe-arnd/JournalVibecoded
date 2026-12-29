// Connecting an application (OAuth): what the person sees, and what is sent.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import ConnectView from '../views/ConnectView'
import { authorizationUrl } from '../utils/authorizationUrl'

const QUERY = new URLSearchParams({
  client_id: 'https://claude.example/client.json', redirect_uri: 'https://claude.example/callback',
  scope: 'journal:read journal:write offline_access', sig: 'signed',
}).toString()

let sent
beforeEach(() => {
  sent = []
  window.history.replaceState(null, '', `/connect?${QUERY}`)
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (!init?.body) return Response.json({ client_name: 'Claude <b>' })
    sent.push([new URL(url, 'http://x').pathname, JSON.parse(init.body)])
    return String(url).includes('consent') ? Response.json({ error: 'invalid_signature' }, { status: 400 }) : Response.json({ enabled: true })
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})
const open = (user = { id: 'u' }) => render(
  <MemoryRouter>
    <Routes>
      <Route path="/" element={<ConnectView user={user} />} />
      <Route path="/home" element={<p>TIMELINE</p>} />
      <Route path="/login" element={<p>SIGN IN</p>} />
    </Routes>
  </MemoryRouter>,
)
const CONSENT = '/api/auth/oauth2/consent'

it('says who asks and what it means, and only gives reading unless the box is ticked', async () => {
  open()
  await screen.findByText('Claude <b>')
  expect(screen.getAllByText('claude.example')).toHaveLength(2)
  expect(screen.getByText(/such as an AI provider/)).toBeTruthy()
  fireEvent.click(screen.getByText('Allow'))
  await screen.findByRole('alert') // the refusal is shown, not swallowed
  expect(sent).toEqual([
    ['/api/v1/external-access', { enabled: true }],
    [CONSENT, { accept: true, scope: 'journal:read offline_access', oauth_query: QUERY }],
  ])
  sent.length = 0
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByText('Allow'))
  await waitFor(() => expect(sent[1]?.[1].scope).toBe('journal:read journal:write offline_access'))
})

it('refuses without turning anything on', async () => {
  open()
  fireEvent.click(await screen.findByText('Refuse'))
  await waitFor(() => expect(sent).toEqual([[CONSENT, { accept: false, oauth_query: QUERY }]]))
})

it('asks to sign in first, and goes home when no application asked', () => {
  open(null)
  expect(screen.getByText('SIGN IN')).toBeTruthy()
  window.history.replaceState(null, '', '/connect')
  open()
  expect(screen.getByText('TIMELINE')).toBeTruthy()
})

it('resumes the request after signing in, without what the server had added', () => {
  const next = new URL(authorizationUrl(`?${QUERY}&exp=1&ba_iat=2&ba_param=scope&prompt=login`), 'http://x')
  expect(next.pathname).toBe('/api/auth/oauth2/authorize')
  expect([...next.searchParams.keys()]).toEqual(['client_id', 'redirect_uri', 'scope'])
  expect(authorizationUrl('?utm_source=x')).toBeNull()
})
