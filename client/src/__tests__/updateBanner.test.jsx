import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Link, MemoryRouter } from 'react-router-dom'
import UpdateBanner from '../components/UpdateBanner'
import { trackWork } from '../utils/pendingWork'

const page = (hash) => `<html><head><script type="module" crossorigin src="/assets/index-${hash}.js"></script></head></html>`
let online
let reload
const show = (path = '/home') => render(
  <MemoryRouter initialEntries={[path]}><Link to="/home">home</Link><UpdateBanner reload={reload} /></MemoryRouter>,
)
const comeBack = async (afterMs = 61_000) => {
  vi.setSystemTime(Date.now() + afterMs)
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(10)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  document.head.innerHTML = '<script type="module" src="/assets/index-old.js"></script>'
  online = 'old'
  reload = vi.fn()
  vi.spyOn(window, 'fetch').mockImplementation(async () => new Response(page(online)))
})
afterEach(() => {
  vi.useRealTimers()
  document.head.innerHTML = ''
})

it('says nothing while the app is up to date or offline', async () => {
  show()
  await comeBack()
  expect(window.fetch).toHaveBeenCalledTimes(1)
  window.fetch.mockRejectedValue(new Error('offline'))
  await comeBack()
  expect(screen.queryByRole('status')).toBeNull()
})

it('offers the new version on coming back, and reloads only when asked', async () => {
  show()
  online = 'new'
  await comeBack(1000)
  expect(window.fetch).not.toHaveBeenCalled() // checked at most once a minute
  await comeBack()
  screen.getByText('A new version is available')
  expect(reload).not.toHaveBeenCalled()
  await act(async () => fireEvent.click(screen.getByText('Update')))
  expect(reload).toHaveBeenCalledTimes(1)
})

it('stays hidden while an entry is being written', async () => {
  show('/create')
  online = 'new'
  await comeBack()
  expect(screen.queryByRole('status')).toBeNull()
  fireEvent.click(screen.getByText('home'))
  screen.getByRole('status')
})

it('waits for a transcript still on its way, and the save it starts', async () => {
  let transcribed
  let saved
  trackWork(new Promise((resolve) => { transcribed = resolve }).then(() => {
    trackWork(new Promise((resolve) => { saved = resolve }))
  }))
  show()
  online = 'new'
  await comeBack()
  await act(async () => fireEvent.click(screen.getByText('Update')))
  await act(async () => transcribed())
  expect(reload).not.toHaveBeenCalled()
  await act(async () => saved())
  expect(reload).toHaveBeenCalledTimes(1)
})
