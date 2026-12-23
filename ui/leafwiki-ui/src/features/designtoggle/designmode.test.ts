import { afterEach, describe, expect, it, vi } from 'vitest'
import { useDesignModeStore } from './designmode'

const { loadMode, setMode } = useDesignModeStore.getState()
const mode = () => useDesignModeStore.getState().mode

describe('design mode', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    loadMode(null)
  })

  it('keeps the legacy preference until each account makes a choice', () => {
    localStorage.setItem('design-mode', 'dark')
    loadMode('a')
    expect(mode()).toBe('dark')
    setMode('light')
    loadMode('b')
    expect(mode()).toBe('dark')
    setMode('system')
    loadMode(null)
    expect(mode()).toBe('dark')
    loadMode('a')
    expect(mode()).toBe('light')
    loadMode('b')
    expect(mode()).toBe('system')
    expect(localStorage.getItem('design-mode')).toBe('dark')
  })

  it('supports session-only changes when storage is full', () => {
    loadMode('a')
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    setMode('dark')
    expect(mode()).toBe('dark')
    loadMode('b')
    expect(mode()).toBe('system')
  })
})
