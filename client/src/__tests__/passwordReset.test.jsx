// Forgotten password, signed out: from the request to the new password.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BrowserRouter } from 'react-router-dom'
import App from '../App'
import { AuthProvider } from '../contexts/AuthContext'
import { authClient } from '../lib/auth'

vi.mock('../lib/auth', () => ({
  authClient: {
    useSession: () => ({ data: null, isPending: false }),
    requestPasswordReset: vi.fn(async () => ({ error: null })),
    resetPassword: vi.fn(async () => ({ error: null })),
  },
}))

const openAt = (url) => {
  window.history.replaceState(null, '', url)
  return render(<BrowserRouter><AuthProvider><App /></AuthProvider></BrowserRouter>)
}
beforeEach(() => vi.clearAllMocks())
afterEach(() => window.history.replaceState(null, '', '/'))

it('asks for a link to this site, not to the API', async () => {
  openAt('/login')
  fireEvent.click(screen.getByText('Forgot password?'))
  const email = document.querySelector('input[type="email"]')
  fireEvent.change(email, { target: { value: 'a@b.co' } })
  fireEvent.submit(email.closest('form'))
  await waitFor(() => expect(authClient.requestPasswordReset).toHaveBeenCalledWith({
    email: 'a@b.co',
    redirectTo: `${window.location.origin}/update-password`,
  }))
})

it('sets the new password from the link while signed out, then goes to sign-in', async () => {
  openAt('/update-password?token=abc')
  await screen.findByText('Set New Password', {}, { timeout: 4000 })
  const [password, confirm] = document.querySelectorAll('input')
  fireEvent.change(password, { target: { value: 'Motdepasse1' } })
  fireEvent.change(confirm, { target: { value: 'Motdepasse1' } })
  fireEvent.submit(password.closest('form'))
  await waitFor(() => expect(authClient.resetPassword).toHaveBeenCalledWith({ newPassword: 'Motdepasse1', token: 'abc' }))
  await waitFor(() => expect(window.location.pathname).toBe('/login'))
})

it('offers a new link when this one has expired', async () => {
  openAt('/update-password?error=INVALID_TOKEN')
  await screen.findByText(/expired or was already used/)
  expect(window.location.pathname).toBe('/login')
})
