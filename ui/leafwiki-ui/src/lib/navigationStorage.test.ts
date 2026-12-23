import { afterEach, expect, it, vi } from 'vitest'
import { readingPositions, sidebarPreferences } from './navigationStorage'

afterEach(() => vi.restoreAllMocks())

it('keeps preferences and reading positions separate', () => {
  const key = 'test:position'
  try {
    sidebarPreferences.setItem(key, 'open')
    readingPositions.setItem(key, '74')
    expect(localStorage.getItem(key)).toBe('open')
    expect(sessionStorage.getItem(key)).toBe('74')
  } finally {
    sidebarPreferences.removeItem(key)
    readingPositions.removeItem(key)
  }
})

it('treats inaccessible preferences as missing without breaking navigation', () => {
  for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException('Storage blocked', 'SecurityError')
    })
  }
  for (const store of [sidebarPreferences, readingPositions]) {
    expect(store.getItem('x')).toBeNull()
    expect(() => store.setItem('x', 'y')).not.toThrow()
    expect(() => store.removeItem('x')).not.toThrow()
  }
})
