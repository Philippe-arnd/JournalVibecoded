// Goes through the built app in a real browser, with the script policy of production (client/csp.mjs):
// signing in, reading, writing, settings, recording and dictation. Fails on anything the policy
// refuses and on any page error. Needs, as in .github/workflows/ci.yml: the client built with
// VITE_OPENLENS_HOST=http://localhost:4710 and VITE_OPENLENS_KEY=check, its dictation files in
// client/dist/speech/tinyasr-10, and Playwright.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const { AxeBuilder } = require('@axe-core/playwright')
const PORT = 4700
const STATS_PORT = 4710
const app = `http://localhost:${PORT}`
const stats = `http://localhost:${STATS_PORT}`
const problems = []

/** The colours of a contrast problem, to fix it without opening the browser. */
const contrast = ({ any }) => {
  const { fgColor, bgColor, contrastRatio } = any[0]?.data ?? {}
  return contrastRatio ? ` ${fgColor} on ${bgColor}: ${contrastRatio}` : ''
}

// Stands for OpenLens: a script from another address, which then sends something back there.
let statsReceived = 0
const statsServer = createServer((request, response) => {
  if (request.method === 'POST') statsReceived += 1
  response.writeHead(200, { 'Content-Type': 'application/javascript', 'Access-Control-Allow-Origin': '*' })
  response.end(request.url === '/c.js'
    ? `window.openlens = { init() { fetch('${stats}/capture', { method: 'POST', body: 'x' }) }, track() {} }`
    : '')
}).listen(STATS_PORT)

const sandbox = spawn(process.execPath, ['--import', 'tsx', 'scripts/sandbox.ts'], {
  cwd: path.join(import.meta.dirname, '../server'),
  env: { PATH: process.env.PATH, SANDBOX_PORT: String(PORT), VITE_OPENLENS_HOST: stats },
})
let output = ''
for (const stream of [sandbox.stdout, sandbox.stderr]) stream.on('data', (data) => { output += data })

async function until(what, test, seconds = 30) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    const result = await test()
    if (result) return result
  }
  throw new Error(`Not seen after ${seconds} s: ${what}`)
}

let browser
try {
  const password = await until('the sandbox', () => /Sign in\s+\S+ \/ (\w+)/.exec(output)?.[1], 60)
  browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, permissions: ['microphone'] })
  // Workers have no page to listen to: their refusals show in the console.
  context.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) problems.push(`refused: ${message.text()}`)
  })
  context.on('weberror', (error) => problems.push(`page error: ${error.error()}`))
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error(`Content Security Policy: ${e.effectiveDirective} ${e.blockedURI} ${e.sourceFile}`)
    })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  const step = (name) => console.log(`- ${name}`)

  // What a screen reader or poor eyesight would trip on (WCAG 2.1 AA, as far as a program can
  // tell): buttons without a name, text too pale, fields without a label.
  const seen = new Set()
  const accessible = async (screen) => {
    await page.waitForTimeout(700) // the end of the animations: a fading text is pale
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
    for (const { id, help, nodes } of violations)
      for (const node of nodes)
      {
        const where = `${id} ${node.html}`
        if (seen.has(where)) continue // the same thing on every screen
        seen.add(where)
        problems.push(
          `accessibility, ${screen}: ${help} (${id}): ${node.html.slice(0, 200)}${contrast(node)}`
        )
      }
  }

  step('pages without an account')
  for (const route of ['/', '/signup', '/privacy', '/terms']) {
    await page.goto(app + route)
    await page.locator('h1').first().waitFor()
    await accessible(route)
  }

  step('sign in')
  const policy = (await page.goto(`${app}/login`)).headers()['content-security-policy']
  if (!policy?.includes('script-src')) throw new Error(`No script policy: ${policy}`)
  await accessible('sign in')
  await page.locator('input[type=email]').fill('sandbox@example.com')
  await page.locator('input[type=password]').fill(password)
  await page.locator('input[type=password]').press('Enter')
  await page.waitForURL('**/home')
  await page.getByText(/Entries$/).first().waitFor()

  await accessible('home')
  await page.getByRole('button', { name: 'Insights' }).click()
  await accessible('insights')
  await page.getByRole('button', { name: 'Calendar' }).click()
  await accessible('calendar')

  step('write')
  await page.goto(`${app}/create`)
  const editor = page.locator('[contenteditable=true]').first()
  await editor.click()
  await page.keyboard.type('Written by the browser check')
  await until('the entry on the server', async () => {
    const answer = await context.request.get(`${app}/api/v1/entries`)
    return (await answer.text()).includes('Written by the browser check')
  })

  await accessible('writing')

  step('record and dictate')
  await page.getByLabel('Enregistrer un vocal').first().click()
  await accessible('dictation language')
  await page.getByText('Commencer à parler').click()
  await page.getByLabel("Arrêter l'enregistrement").waitFor()
  await page.waitForTimeout(2000)
  await page.getByLabel("Arrêter l'enregistrement").click()
  await page.getByLabel('Écouter', { exact: true }).first().click({ timeout: 60_000 })
  await accessible('recording')

  step('dictation engine')
  await page.goto(`${app}/home`)
  await page.getByText(/Entries$/).first().waitFor()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByText('Ready: your voice is turned into text on this device.').waitFor({ timeout: 60_000 })
  await accessible('settings')

  step('statistics')
  await until('what the statistics script sends', () => statsReceived)
  if (problems.length) throw new Error([...new Set(problems)].join('\n'))
  console.log('Browser check: OK')
} catch (error) {
  console.error(`Browser check: FAILED\n${error.stack}\n${[...new Set(problems)].join('\n')}`)
  process.exitCode = 1
} finally {
  await browser?.close()
  statsServer.close()
  sandbox.kill()
}
