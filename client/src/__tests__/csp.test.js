import { expect, it } from 'vitest'
import { contentSecurityPolicy } from '../../csp.mjs'

const directive = (policy, name) => policy.split('; ').find((d) => d.startsWith(`${name} `))

it('allows the API and OpenLens on their own domains, as in production', () => {
  const policy = contentSecurityPolicy({ VITE_API_URL: 'https://api.example.org/', VITE_OPENLENS_HOST: 'https://stats.example.org' })
  expect(directive(policy, 'connect-src')).toBe("connect-src 'self' https://api.example.org https://stats.example.org")
  expect(directive(policy, 'script-src')).toBe("script-src 'self' 'wasm-unsafe-eval' https://stats.example.org")
})

it('allows only its own address when neither is set, as in the published image', () => {
  const policy = contentSecurityPolicy({ VITE_API_URL: '' })
  expect(directive(policy, 'connect-src')).toBe("connect-src 'self'")
  expect(directive(policy, 'script-src')).toBe("script-src 'self' 'wasm-unsafe-eval'")
})
