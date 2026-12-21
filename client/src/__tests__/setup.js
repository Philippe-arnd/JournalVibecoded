import { afterEach, vi } from 'vitest'
import { cleanup } from '@testing-library/react'

// What jsdom lacks and the app uses.
window.scrollTo = () => {}
window.matchMedia = () => ({
  matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
})
URL.createObjectURL = () => 'blob:test'
URL.revokeObjectURL = () => {}
HTMLMediaElement.prototype.load = () => {}
HTMLMediaElement.prototype.pause = () => {}
HTMLMediaElement.prototype.play = async () => {}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
