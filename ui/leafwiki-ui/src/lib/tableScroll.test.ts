import { afterEach, expect, it, vi } from 'vitest'
import { observeTableScroll } from './tableScroll'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('reads every table before styling any of them and drops pending work on unmount', () => {
  vi.useFakeTimers()
  const frame = vi.spyOn(window, 'requestAnimationFrame')
  const resize: Array<() => void> = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(notify: () => void) {
        resize.push(notify)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )

  const article = document.createElement('article')
  article.className = 'page-viewer__content'
  let width = 300
  const read = vi.fn()
  function table(merged = false) {
    const wrapper = article.appendChild(document.createElement('div'))
    wrapper.innerHTML = '<table><tr><td>Label</td><td>Value</td></tr></table>'
    const cell = wrapper.querySelector('td')!
    if (merged) cell.colSpan = 2
    const measure = (value: number) => {
      read(wrapper)
      return value
    }
    Object.defineProperties(wrapper, {
      clientWidth: { get: () => measure(width) },
      scrollWidth: { get: () => measure(500) },
      scrollLeft: { get: () => measure(100) },
    })
    Object.defineProperty(cell, 'offsetWidth', { get: () => measure(90) })
    const write = vi.spyOn(wrapper.style, 'setProperty')
    const stop = observeTableScroll(wrapper)!
    const css = (name: string) =>
      wrapper.style.getPropertyValue('--table-' + name)
    return { wrapper, write, stop, css }
  }

  const a = table()
  const b = table(true)
  const removed = table()
  try {
    for (const notify of resize) {
      notify()
      notify()
    }
    removed.stop()
    vi.advanceTimersToNextFrame()
    expect(frame).toHaveBeenCalledTimes(1)
    expect(read).not.toHaveBeenCalledWith(removed.wrapper)
    expect(removed.write).not.toHaveBeenCalled()
    const lastRead = Math.max(...read.mock.invocationCallOrder)
    for (const t of [a, b]) {
      expect(t.write.mock.invocationCallOrder[0]).toBeGreaterThan(lastRead)
      expect(t.css('position')).toBe('50%')
      expect(t.css('track')).toBe('block')
    }
    expect(a.css('pin')).toBe('sticky')
    expect(a.css('inset')).toBe('90px')
    expect(b.css('pin')).toBe('relative')
    expect(b.css('left')).toBe('12px')

    // Expanding the reading column removes a previously necessary pin.
    width = 500
    resize[0]()
    vi.advanceTimersToNextFrame()
    expect(a.css('track')).toBe('none')
    expect(a.css('inset')).toBe('0px')
    expect(a.css('right')).toBe('0px')
    a.write.mockClear()
    resize[0]()
    vi.advanceTimersToNextFrame()
    expect(a.write).not.toHaveBeenCalled()
  } finally {
    a.stop()
    b.stop()
  }
})
