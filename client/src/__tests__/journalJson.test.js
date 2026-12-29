// journal.json alone, as the mirror writes it (docs/mirror.md).
import { expect, it, vi } from 'vitest'
import { importArchive, openArchive } from '../services/archiveService'

const entry = {
  completed: false, createdAt: null, updatedAt: '2026-01-02T20:00:00.000Z', professionalRecap: 'x', personalRecap: null,
  learningReflections: null, gratitude: null, aiFeedback: null, aiCitedEntries: null,
}
const journal = {
  format: 'journal-export', version: 1, exportedAt: '2026-01-03T00:00:00.000Z', appVersion: 'x', milestones: [], unreadable: [],
  days: [{ date: '2026-01-02', entry, recordings: [] }],
  recordingsNotIncluded: [{ date: '2026-01-02', section: 'gratitude' }],
}
const file = (text) => new File([text], 'journal.json')

it('imports its texts and says which recordings are missing', async () => {
  const sent = []
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (init?.method === 'PUT') sent.push(String(url))
    return Response.json(init?.method === 'PUT' ? { imported: true } : { dates: [] })
  }))
  const archive = await openArchive(file(`\n${JSON.stringify(journal, null, 2)}`))
  expect(archive.days.map((d) => d.date)).toEqual(['2026-01-02'])
  expect(archive.missingRecordings).toBe(1)
  await importArchive(archive)
  expect(sent.length).toBe(1)
  expect(sent[0]).toContain('/api/archive/days/2026-01-02')
})

it('refuses any other JSON', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ dates: [] })))
  await expect(openArchive(file('{"a":1}'))).rejects.toThrow(/Journal export/)
  await expect(openArchive(file('{"a":'))).rejects.toThrow()
})
