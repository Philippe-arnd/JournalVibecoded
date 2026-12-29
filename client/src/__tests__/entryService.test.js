// The timeline and saves on the public API: what is merged, sent and dropped.
import { beforeEach, expect, it, vi } from 'vitest'
import { entryService } from '../services/entryService'
import { readTimeline, writeTimeline } from '../utils/entryCache'
import { api } from '../services/api'

vi.mock('../utils/entryCache', () => ({ readTimeline: vi.fn(), writeTimeline: vi.fn() }))
vi.mock('../services/api', () => ({ api: { syncEntries: vi.fn(), saveEntry: vi.fn() } }))

const entry = (date, professional = date) => ({
  date, completed: false, recordings: ['gratitude'], unreadable: [], createdAt: null, updatedAt: `${date}T20:00:00.000Z`,
  sections: { professional, personal: null, learning: null, gratitude: null },
})
beforeEach(() => vi.resetAllMocks())

it('shows the copy, then adds every page of changes and drops deleted days', async () => {
  const cached = [entry('2026-01-02'), entry('2026-01-01')]
  readTimeline.mockResolvedValue({ entries: cached, cursor: 'c0' })
  api.syncEntries
    .mockResolvedValueOnce({ changed: [entry('2026-01-02', 'new')], dates: ['2026-01-02', '2026-01-03'], cursor: 'c1', hasMore: true })
    .mockResolvedValueOnce({ changed: [entry('2026-01-03')], dates: ['2026-01-02', '2026-01-03'], cursor: 'c2', hasMore: false })
  const onCached = vi.fn()

  const list = await entryService.syncEntries('u', { onCached })

  expect(onCached.mock.calls[0][0].map((e) => e.entry_date)).toEqual(['2026-01-02', '2026-01-01'])
  expect(api.syncEntries.mock.calls.map(([query]) => query.cursor)).toEqual(['c0', 'c1'])
  expect(list.map((e) => [e.entry_date, e.professional_recap])).toEqual([['2026-01-03', '2026-01-03'], ['2026-01-02', 'new']])
  expect(list[0].audio_sections).toEqual(['gratitude_audio'])
  expect(writeTimeline).toHaveBeenCalledWith('u', [entry('2026-01-03'), entry('2026-01-02', 'new')], 'c2')
})

it('saves only the sections that changed, an emptied one included', async () => {
  api.saveEntry.mockResolvedValue(entry('2026-01-02'))
  await entryService.saveEntry({ entry_date: '2026-01-02', learning_reflections: 'x', gratitude: '' }, { keepalive: true })
  expect(api.saveEntry).toHaveBeenCalledWith('2026-01-02', { sections: { learning: 'x', gratitude: '' } }, { keepalive: true })
})
