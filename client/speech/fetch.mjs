// Puts everything live dictation serves in one folder: `node speech/fetch.mjs <folder>`. The engine
// is in this repository; the language packs (65 MB) are downloaded, at a pinned revision, from
// whichever of the two sources answers, and refused if their hash is not the expected one.
// Used by the Dockerfile, and by hand to try live dictation locally (CLAUDE.md).
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const SOURCES = [
  'https://huggingface.co/TelegramMessenger/TinyASR/resolve/0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239/models',
  'https://raw.githubusercontent.com/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/models',
]
const PACKS = {
  'fr-de.tzf.gz': 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226',
  'en-es-it-pt.tzf.gz': '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20',
  'silero_vad.onnx.gz': '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
}
const LOCAL = ['tinyasr.wasm', 'tinyasr-relaxed.wasm', 'LICENSE', 'NOTICE']

const here = import.meta.dirname
const target = process.argv[2]
if (!target) throw new Error('Usage: node speech/fetch.mjs <folder>')
const isExpected = (bytes, hash) => createHash('sha256').update(bytes).digest('hex') === hash

async function fetchPack(name, hash) {
  const file = path.join(target, name)
  const existing = await readFile(file).catch(() => null)
  if (existing && isExpected(existing, hash)) return
  const problems = []
  for (const source of [...SOURCES, ...SOURCES]) {
    try {
      const response = await fetch(`${source}/${name}`, { signal: AbortSignal.timeout(120_000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const bytes = Buffer.from(await response.arrayBuffer())
      if (!isExpected(bytes, hash)) throw new Error('not the expected file')
      await writeFile(file, bytes)
      console.log(`${name}: ${(bytes.length / 1e6).toFixed(1)} MB`)
      return
    } catch (error) {
      problems.push(`${source}: ${error.message}`)
    }
  }
  throw new Error(`${name} could not be downloaded\n${problems.join('\n')}`)
}

await mkdir(target, { recursive: true })
await Promise.all([
  ...LOCAL.map((name) => copyFile(path.join(here, name), path.join(target, name))),
  ...Object.entries(PACKS).map(([name, hash]) => fetchPack(name, hash)),
])
