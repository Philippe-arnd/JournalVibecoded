import { expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import PrivacyPolicyView from '../views/PrivacyPolicyView'

const text = (props) => render(<MemoryRouter><PrivacyPolicyView {...props} /></MemoryRouter>).container.textContent

it('makes the maintainer’s commitments on the hosted instance only', () => {
  expect(text({ hostname: 'journal.philapps.com', analytics: true })).toMatch(/the maintainer commits not to use the key/)
  cleanup()
  const other = text({ hostname: 'journal.example.org', analytics: false })
  expect(other).not.toMatch(/maintainer|Scaleway|14 copies|our own server/)
  expect(other).toMatch(/This instance collects none/)
})
