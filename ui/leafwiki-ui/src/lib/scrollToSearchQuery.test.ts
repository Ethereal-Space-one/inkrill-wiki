import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest'
import {
  findSearchQueryRange,
  searchQueryHits,
  revealTableHit,
  scrollToSearchQuery,
  SEARCH_QUERY_HIGHLIGHT,
} from './scrollToSearchQuery'

const CONTENT_HTML =
  '<p>Hello world</p><p>Find the keyword here please</p><p>keyword again</p>'

// jsdom implements neither the CSS Custom Highlight API nor layout, so the
// registry, Highlight, Range rects and Element.scrollTo are stubbed.
class FakeHighlight {
  readonly ranges: Range[]
  constructor(...ranges: Range[]) {
    this.ranges = ranges
  }
}

// jsdom has neither method; vi.spyOn needs them on the prototype first, and
// restoreAllMocks puts these placeholders back after each test.
Range.prototype.getBoundingClientRect = () => new DOMRect()
Element.prototype.scrollTo = () => {}

let highlights: Map<string, FakeHighlight>
let scrollTo: MockInstance

function content(): HTMLElement {
  return document.querySelector('.page-viewer__content') as HTMLElement
}

function highlightedTexts(): string[] {
  const highlight = highlights.get(SEARCH_QUERY_HIGHLIGHT)
  return highlight ? highlight.ranges.map((range) => range.toString()) : []
}

beforeEach(() => {
  const sc = document.createElement('div')
  sc.id = 'scroll-container'
  document.body.appendChild(sc)

  const article = document.createElement('article')
  article.className = 'page-viewer__content'
  article.innerHTML = CONTENT_HTML
  document.body.appendChild(article)

  highlights = new Map()
  vi.stubGlobal('CSS', { highlights })
  vi.stubGlobal('Highlight', FakeHighlight)
  // The match sits 400px below the container's top edge and is 20px tall.
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 400, 50, 20),
  )
  scrollTo = vi
    .spyOn(Element.prototype, 'scrollTo')
    .mockImplementation(() => {})
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('findSearchQueryRange', () => {
  it('covers the first case-insensitive match', () => {
    const range = findSearchQueryRange(content(), 'Keyword')

    expect(range?.toString()).toBe('keyword')
    const firstMatchParagraph = content().querySelectorAll('p')[1]
    expect(firstMatchParagraph.contains(range!.startContainer)).toBe(true)
  })

  it('returns null when no match exists', () => {
    expect(findSearchQueryRange(content(), 'missing')).toBeNull()
  })

  it.each([
    [
      'across an element boundary',
      '<p>foo <strong>bar</strong></p>',
      'foo bar',
      'foo bar',
    ],
    [
      'inside a code block',
      '<pre><code>let needle = 1</code></pre>',
      'needle',
      'needle',
    ],
    [
      'inside a collapsed details element',
      '<details><summary>s</summary><p>hidden needle</p></details>',
      'needle',
      'needle',
    ],
    ['across separate paragraphs', '<p>foo</p><p> bar</p>', 'foo bar', null],
    ['across a hard line break', '<p>foo<br> bar</p>', 'foo bar', null],
    ['with a two-character query', '<p>字段包含梅花内容</p>', '梅花', '梅花'],
    ['in a script', '<script>needle</script><p>x</p>', 'needle', null],
    ['with Unicode in the query', '<p>Grüße aus Köln</p>', 'KÖLN', 'Köln'],
    // Lowercasing İ (U+0130) yields two UTF-16 units; offsets must not shift.
    ['after a dotted capital I', '<p>İab xyz</p>', 'xyz', 'xyz'],
    ['right after a dotted capital I', '<p>İstanbul</p>', 'stan', 'stan'],
    ['with a final sigma', '<p>ΟΔΟΣ</p>', 'οδος', 'ΟΔΟΣ'],
    [
      'with regex characters in the query',
      '<p>use a+b (c)</p>',
      'A+B (C)',
      'a+b (c)',
    ],
  ])('handles a match %s', (_name, html, query, expected) => {
    const root = document.createElement('div')
    root.innerHTML = html

    expect(findSearchQueryRange(root, query)?.toString() ?? null).toBe(expected)
  })
})

describe('scrollToSearchQuery', () => {
  it.each(['pointerdown', 'keydown', 'wheel'])(
    'does not send a delayed miss to the viewer after %s',
    (event) => {
      vi.useFakeTimers()
      try {
        const onLocated = vi.fn()
        const cancel = scrollToSearchQuery('not-in-the-body', { onLocated })
        document
          .getElementById('scroll-container')!
          .dispatchEvent(new Event(event, { bubbles: true }))
        vi.runAllTimers()
        expect(onLocated).not.toHaveBeenCalled()
        cancel()
      } finally {
        vi.useRealTimers()
      }
    },
  )
  it.each(['ready', 'late', 'inline', 'cancelled'])(
    'checks mounted reading content on the first frame and waits for delayed targets (%s)',
    (scenario) => {
      vi.useFakeTimers()
      try {
        vi.stubGlobal(
          'ResizeObserver',
          class {
            observe() {}
            disconnect() {}
          },
        )
        const viewer = document.createElement('div')
        viewer.className = 'page-viewer'
        if (scenario === 'inline') viewer.dataset.inline = 'true'
        const article = content()
        viewer.append(article)
        document.getElementById('scroll-container')!.append(viewer)
        if (scenario === 'late' || scenario === 'cancelled')
          article.innerHTML = ''
        const onLocated = vi.fn()
        const cancel = scrollToSearchQuery('keyword', { onLocated })
        vi.advanceTimersToNextFrame()
        if (scenario === 'ready') {
          expect(onLocated).toHaveBeenCalledWith(true)
        } else {
          expect(onLocated).not.toHaveBeenCalled()
          if (scenario === 'cancelled') cancel()
          article.innerHTML = CONTENT_HTML
        }
        vi.runAllTimers()
        expect(scrollTo).toHaveBeenCalledTimes(scenario === 'cancelled' ? 0 : 1)
        expect(onLocated.mock.calls).toEqual(
          scenario === 'cancelled' ? [] : [[true]],
        )
        cancel()
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it('reveals the matched details only and scrolls the table, not the document, horizontally', () => {
    content().innerHTML =
      '<details><summary>First</summary><p>Other</p></details>' +
      '<details><summary>Second</summary><div class="table-wrapper"><table><tbody><tr><td>keyword</td></tr></tbody></table></div></details>'
    const table = content().querySelector<HTMLElement>('.table-wrapper')!
    vi.spyOn(table, 'scrollWidth', 'get').mockReturnValue(1000)
    vi.spyOn(table, 'clientWidth', 'get').mockReturnValue(200)
    vi.spyOn(table, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(100, 100, 200, 100),
    )
    vi.spyOn(Range.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(650, 150, 50, 20),
    )
    scrollToSearchQuery('keyword', { waitForStableLayout: false })
    const details = content().querySelectorAll('details')
    expect(details[0].open).toBe(false)
    expect(details[1].open).toBe(true)
    expect(table.scrollLeft).toBe(475)
    expect(document.documentElement.scrollLeft).toBe(0)
  })

  it('keeps table matches out from behind a pinned row label', () => {
    content().innerHTML =
      '<div class="tableWrapper" style="--table-inset:80px"><table><tbody><tr><td>row</td><td>target</td></tr></tbody></table></div>'
    const wrapper = content().querySelector<HTMLElement>('.tableWrapper')!
    wrapper.scrollLeft = 420
    vi.spyOn(wrapper, 'scrollWidth', 'get').mockReturnValue(900)
    vi.spyOn(wrapper, 'clientWidth', 'get').mockReturnValue(300)
    vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(10, 100, 300, 80),
    )
    const range = document.createRange()
    const cells = wrapper.querySelectorAll('td')
    range.selectNodeContents(cells[0].firstChild!)
    revealTableHit(range, new DOMRect(20, 105, 30, 20))
    expect(wrapper.scrollLeft).toBe(420)
    range.selectNodeContents(cells[1].firstChild!)
    revealTableHit(range, new DOMRect(40, 105, 60, 20))
    expect(wrapper.scrollLeft).toBe(290)
  })

  it('corrects late media displacement only while the reader has not taken over', () => {
    vi.useFakeTimers()
    try {
      const sc = document.getElementById('scroll-container')!
      vi.spyOn(sc, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 800, 600),
      )
      const disconnect = vi.fn()
      let resize!: () => void
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(fn: () => void) {
            resize = fn
          }
          observe() {}
          disconnect = disconnect
        },
      )
      const cancel = scrollToSearchQuery('keyword')
      vi.runAllTimers()
      resize()
      expect(scrollTo).toHaveBeenCalledTimes(1)
      vi.spyOn(Range.prototype, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 850, 50, 20),
      )
      resize()
      expect(scrollTo).toHaveBeenCalledTimes(2)
      sc.dispatchEvent(new Event('wheel'))
      expect(disconnect).toHaveBeenCalled()
      resize()
      expect(scrollTo).toHaveBeenCalledTimes(2)
      cancel()
      expect(highlightedTexts()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['replace', 'wheel', 'cancel'])(
    'tracks the preview-to-editor handoff once, unless the reader took over (%s)',
    async (mode) => {
      vi.useFakeTimers()
      try {
        const sc = document.getElementById('scroll-container')!
        const viewer = document.createElement('div')
        viewer.className = 'page-viewer'
        viewer.dataset.inline = 'true'
        viewer.append(content())
        sc.append(viewer)
        const cancel = scrollToSearchQuery('keyword')
        vi.runAllTimers()
        expect(scrollTo).toHaveBeenCalledTimes(1)
        if (mode === 'wheel') sc.dispatchEvent(new Event('wheel'))
        if (mode === 'cancel') cancel()
        content().innerHTML = `<div class="inline-document"><div class="live-editor">${CONTENT_HTML}</div></div>`
        await Promise.resolve()
        if (mode === 'replace') {
          expect(highlightedTexts()).toEqual(['keyword'])
          expect(scrollTo).toHaveBeenCalledTimes(2)
          content().append(document.createElement('div'))
          await Promise.resolve()
          expect(scrollTo).toHaveBeenCalledTimes(2)
        } else {
          expect(scrollTo).toHaveBeenCalledTimes(1)
        }
        cancel()
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it('does not undo a manual scroll while the page is still settling', () => {
    vi.useFakeTimers()
    try {
      const cancel = scrollToSearchQuery('keyword')
      document
        .getElementById('scroll-container')!
        .dispatchEvent(new Event('touchstart'))
      vi.runAllTimers()
      expect(scrollTo).not.toHaveBeenCalled()
      expect(highlightedTexts()).toEqual(['keyword'])
      cancel()
    } finally {
      vi.useRealTimers()
    }
  })

  it('highlights and scrolls to the first match without changing the DOM', () => {
    scrollToSearchQuery('Keyword', { waitForStableLayout: false })

    expect(highlightedTexts()).toEqual(['keyword'])
    // jsdom's container has no height, so centring puts the match's middle
    // (400 + 20 / 2) at the container's top.
    expect(scrollTo).toHaveBeenCalledWith({ top: 410, behavior: 'auto' })
    expect(content().innerHTML).toBe(CONTENT_HTML)
  })

  it('centres the match in a scrolled container', () => {
    const container = document.getElementById('scroll-container')!
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 100, 800, 600),
    )
    vi.spyOn(container, 'clientHeight', 'get').mockReturnValue(600)
    vi.spyOn(container, 'scrollTop', 'get').mockReturnValue(250)
    vi.spyOn(Range.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 900, 50, 20),
    )

    scrollToSearchQuery('keyword', {
      behavior: 'auto',
      waitForStableLayout: false,
    })

    // The match is 800px into the visible area; centring leaves
    // (600 - 20) / 2 = 290px above it: 250 + 800 - 290.
    expect(scrollTo).toHaveBeenCalledWith({ top: 760, behavior: 'auto' })
  })

  it.each([
    ['a query shorter than 2 characters', 'k'],
    ['a query without a match', 'missing'],
  ])('does nothing for %s', (_name, query) => {
    scrollToSearchQuery(query, { waitForStableLayout: false })

    expect(highlights.has(SEARCH_QUERY_HIGHLIGHT)).toBe(false)
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('replaces the previous highlight with the new match', () => {
    scrollToSearchQuery('keyword', { waitForStableLayout: false })
    scrollToSearchQuery('Hello', { waitForStableLayout: false })

    expect(highlightedTexts()).toEqual(['Hello'])
  })

  it('cleanup removes the highlight', () => {
    const cancel = scrollToSearchQuery('keyword', {
      waitForStableLayout: false,
    })
    expect(highlightedTexts()).toEqual(['keyword'])

    cancel()

    expect(highlights.has(SEARCH_QUERY_HIGHLIGHT)).toBe(false)
    expect(content().innerHTML).toBe(CONTENT_HTML)
  })

  it('cleanup leaves a newer highlight alone', () => {
    const cancelFirst = scrollToSearchQuery('keyword', {
      waitForStableLayout: false,
    })
    scrollToSearchQuery('Hello', { waitForStableLayout: false })

    cancelFirst()

    expect(highlightedTexts()).toEqual(['Hello'])
  })

  it('cleanup does not throw after the content re-rendered under the highlight', () => {
    const cancel = scrollToSearchQuery('keyword', {
      waitForStableLayout: false,
    })
    // React replaces the text nodes the range points into.
    content().innerHTML = '<p>Different page</p>'

    expect(cancel).not.toThrow()
    expect(highlights.has(SEARCH_QUERY_HIGHLIGHT)).toBe(false)
  })

  it('cancelling before the layout settles neither highlights nor scrolls', () => {
    vi.useFakeTimers()
    try {
      const cancelFirst = scrollToSearchQuery('keyword')
      cancelFirst()
      const cancelSecond = scrollToSearchQuery('Hello')
      cancelSecond()
      scrollToSearchQuery('again')

      vi.runAllTimers()

      expect(highlightedTexts()).toEqual(['again'])
      expect(scrollTo).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('only scrolls when the browser lacks CSS custom highlights', () => {
    vi.stubGlobal('CSS', {})

    const cancel = scrollToSearchQuery('keyword', {
      waitForStableLayout: false,
    })

    expect(scrollTo).toHaveBeenCalled()
    expect(content().innerHTML).toBe(CONTENT_HTML)
    expect(cancel).not.toThrow()
  })
})

it('walks repeated reader hits across formatting but skips hidden text and paragraph boundaries', () => {
  const article = document.createElement('article')
  article.innerHTML =
    '<p>试<b>用</b>试用试</p><p>用</p><span hidden>试用</span><p>试用</p>'
  const hits = Array.from(searchQueryHits(article, '试用'))
  expect(hits.map((hit) => hit().toString())).toEqual(['试用', '试用', '试用'])
  expect(hits[0]().endContainer.parentElement?.tagName).toBe('B')
  expect(hits[2]().startContainer.parentElement).toBe(article.lastElementChild)
})
