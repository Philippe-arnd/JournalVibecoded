// Which addresses the app may load from and talk to: anything else, the browser refuses. The API
// and OpenLens addresses are known when the client is built, so the Dockerfile writes the policy
// then (`node csp.mjs security-headers.conf > <file>`). The sandbox sends the same one, and
// scripts/browser-check.mjs goes through the app with it.
import { readFileSync } from 'node:fs'

/** The origin of an absolute address; nothing for an empty one (the API on the app's own address). */
const originOf = (address) => (address && URL.canParse(address) ? [new URL(address).origin] : [])

export function contentSecurityPolicy({ VITE_API_URL, VITE_OPENLENS_HOST } = process.env) {
  const api = originOf(VITE_API_URL)
  const openlens = originOf(VITE_OPENLENS_HOST)
  return Object.entries({
    'default-src': ["'self'"],
    // wasm-unsafe-eval: the dictation engine is a WebAssembly module. It does not allow eval().
    'script-src': ["'self'", "'wasm-unsafe-eval'", ...openlens],
    'connect-src': ["'self'", ...api, ...openlens],
    // Animations and editor formatting write style attributes.
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    // Recordings are played from memory; the silent sound that unlocks playback is a data: address.
    'media-src': ["'self'", 'blob:', 'data:'],
    'frame-ancestors': ["'none'"],
    'base-uri': ["'self'"],
    'object-src': ["'none'"],
    'form-action': ["'self'"],
  }).map(([name, sources]) => `${name} ${sources.join(' ')}`).join('; ')
}

if (import.meta.main) {
  const template = readFileSync(process.argv[2], 'utf8')
  if (!template.includes('__CSP__')) throw new Error(`No __CSP__ in ${process.argv[2]}`)
  process.stdout.write(template.replace('__CSP__', contentSecurityPolicy()))
}
