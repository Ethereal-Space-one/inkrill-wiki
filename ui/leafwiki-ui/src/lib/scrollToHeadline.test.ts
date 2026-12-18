import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { scrollToHeadlineHash } from './scrollToHeadline'

let replaceStateSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  replaceStateSpy = vi
    .spyOn(history, 'replaceState')
    .mockImplementation(() => {})
  // scrollToHeadlineHash exits early without a scroll-container
  const sc = document.createElement('div')
  sc.id = 'scroll-container'
  document.body.appendChild(sc)
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function addHeading(id: string): HTMLElement {
  const el = document.createElement('h2')
  el.id = id
  el.scrollIntoView = vi.fn()
  document.body.appendChild(el)
  return el
}

describe('scrollToHeadlineHash — hash update', () => {
  it('calls history.replaceState with the hash when heading is found', () => {
    addHeading('my-heading')
    scrollToHeadlineHash('#my-heading', { waitForStableLayout: false })
    expect(replaceStateSpy).toHaveBeenCalledWith(
      history.state,
      '',
      '#my-heading',
    )
  })

  it('does not call replaceState when heading is not found', () => {
    scrollToHeadlineHash('#nonexistent', { waitForStableLayout: false })
    expect(replaceStateSpy).not.toHaveBeenCalled()
  })

  it('passes encoded hash to replaceState as-is', () => {
    addHeading('hello world')
    scrollToHeadlineHash('#hello%20world', { waitForStableLayout: false })
    expect(replaceStateSpy).toHaveBeenCalledWith(
      history.state,
      '',
      '#hello%20world',
    )
  })
  it('waits for a late editor heading without losing router state', () => {
    vi.useFakeTimers()
    const state = { key: 'visit', idx: 2 }
    vi.spyOn(history, 'state', 'get').mockReturnValue(state)
    scrollToHeadlineHash('#late')
    vi.advanceTimersByTime(1000)
    const heading = addHeading('late')
    vi.advanceTimersByTime(3000)
    expect(heading.scrollIntoView).toHaveBeenCalledOnce()
    expect(replaceStateSpy).toHaveBeenCalledExactlyOnceWith(state, '', '#late')
  })

  it('does not let a pending shared link override a later click', () => {
    vi.useFakeTimers()
    const initial = addHeading('intro')
    const next = addHeading('intro-1')
    replaceStateSpy.mockRestore()
    const original = location.href
    try {
      scrollToHeadlineHash('#intro')
      scrollToHeadlineHash('#intro-1', { waitForStableLayout: false })
      vi.advanceTimersByTime(3100)
      expect(initial.scrollIntoView).not.toHaveBeenCalled()
      expect(next.scrollIntoView).toHaveBeenCalledOnce()
      expect(location.hash).toBe('#intro-1')
    } finally {
      history.replaceState(null, '', original)
    }
  })

  it('prefers the document heading over a matching layout id', () => {
    const article = document.createElement('article')
    const heading = addHeading('scroll-container')
    article.append(heading)
    document.body.append(article)
    scrollToHeadlineHash('#scroll-container', { waitForStableLayout: false })
    expect(heading.scrollIntoView).toHaveBeenCalledOnce()
  })
})
