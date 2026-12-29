import { HotKeyHandler } from '@/components/HotKeyHandler'
import { InlineFind } from '@/features/collaboration/InlineFind'
import i18next from '@/lib/i18n'
import { ApiLocalizedError } from '@/lib/api/errors'
import { getSearchStatus, searchPages } from '@/lib/api/search'
import { fetchTags } from '@/lib/api/tags'
import { useTreeStore } from '@/stores/tree'
import { useResyncStore } from '@/stores/resync'
import { useHotKeysStore } from '@/stores/hotkeys'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import Search from './Search'

vi.mock('@/lib/api/search', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/search')>()),
  searchPages: vi.fn(),
  getSearchStatus: vi.fn(),
}))

vi.mock('@/lib/api/tags', () => ({
  fetchTags: vi.fn(() => Promise.resolve([])),
}))

const ready = {
  active: false,
  indexed: 5,
  failed: 0,
  finished_at: '2026-12-15T00:00:00Z',
}
const statusMock = vi.mocked(getSearchStatus)
const searchPagesMock = vi.mocked(searchPages)

// Longer than the search input's debounce, so a request that is going to
// be sent has been sent by the time the assertions run.
const PAST_DEBOUNCE_MS = 400

function renderSearch(initialEntry = '/') {
  const ui = (searchActive: boolean) => (
    <MemoryRouter initialEntries={[initialEntry]}>
      <HotKeyHandler />
      <Search active={searchActive} />
    </MemoryRouter>
  )
  const view = render(ui(true))
  return {
    ...view,
    setActive: (searchActive: boolean) => view.rerender(ui(searchActive)),
  }
}

// The history page registers Escape (history.page.close) before the sidebar
// with the search panel is used, and the sidebar stays visible there.
function renderOnHistoryPage() {
  const exitHistory = vi.fn()
  useHotKeysStore.getState().registerHotkey({
    keyCombo: 'Escape',
    enabled: true,
    mode: ['history'],
    action: exitHistory,
  })
  return { exitHistory, ...renderSearch('/history/docs/page') }
}

async function typeQuery(query: string) {
  fireEvent.change(screen.getByTestId('search-input'), {
    target: { value: query },
  })
  await act(async () => {
    vi.advanceTimersByTime(PAST_DEBOUNCE_MS)
  })
}

const twoResults = {
  count: 2,
  items: [
    {
      page_id: 'p1',
      path: 'docs/pi',
      title: 'Raspberry Pi',
      kind: 'page' as const,
      excerpt: '',
      rank: 1,
      tags: [],
    },
    {
      page_id: 'p2',
      path: 'docs/pin',
      title: 'Pinning',
      kind: 'page' as const,
      excerpt: '',
      rank: 0.5,
      tags: [],
    },
  ],
  limit: 10,
  offset: 0,
  tag_facets: [],
}

describe('Search', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // jsdom has no layout; the result list scrolls the active card into view.
    Element.prototype.scrollIntoView = vi.fn()
    statusMock.mockReset().mockResolvedValue(ready)
    searchPagesMock.mockReset()
    useHotKeysStore.setState({ registeredHotkeys: {} })
    searchPagesMock.mockResolvedValue({
      count: 0,
      items: [],
      limit: 10,
      offset: 0,
      tag_facets: [],
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows an empty result once and broadens the search without dropping the query', async () => {
    const { container } = renderSearch(
      '/?q=manual&owner=Alice&tags=review&status=todo',
    )
    await act(async () => {
      vi.advanceTimersByTime(PAST_DEBOUNCE_MS)
    })
    expect(screen.getAllByText('No results found.')).toHaveLength(1)
    expect(container.querySelector('.browse-results__summary-count')).toBeNull()
    expect(screen.getByTestId('search-index-time')).not.toBeVisible()
    fireEvent.click(screen.getByTestId('search-syntax-help-button'))
    expect(screen.getByTestId('search-index-time')).toBeVisible()
    expect(screen.getByTestId('search-syntax-help')).toHaveTextContent(
      'review_date',
    )
    fireEvent.click(screen.getByTestId('search-start-over'))
    await act(async () => {
      vi.advanceTimersByTime(PAST_DEBOUNCE_MS)
    })
    expect(searchPagesMock).toHaveBeenLastCalledWith('manual', 0, 10, [], {})
    expect(screen.getByTestId('search-input')).toHaveFocus()
    fireEvent.click(screen.getByTestId('search-start-over'))
    await act(async () => {
      vi.advanceTimersByTime(PAST_DEBOUNCE_MS)
    })
    expect(screen.getByTestId('search-input')).toHaveValue('')
    expect(screen.queryByText('No results found.')).toBeNull()
  })

  it('shows the parent name, canonical route, title and matching body text together', async () => {
    const previous = useTreeStore.getState().byId
    const item = {
      ...twoResults.items[0],
      title: '<b>采购</b>计划',
      excerpt: '年度<b>采购</b>安排',
    }
    const docs = {
      id: 'docs',
      slug: 'docs',
      path: 'docs',
      version: 'v1',
      kind: 'section' as const,
      title: '项目资料',
      children: null,
    }
    useTreeStore.setState({
      byId: {
        docs,
        p1: {
          ...docs,
          id: 'p1',
          kind: 'page',
          parentId: 'docs',
          path: item.path,
          title: '采购计划',
        },
      },
    })
    onTestFinished(() => {
      useTreeStore.setState({ byId: previous })
    })
    searchPagesMock.mockResolvedValue({
      ...twoResults,
      count: 1,
      items: [item],
    })
    renderSearch()
    await typeQuery('采购')
    const result = screen.getByTestId('search-result-card-p1')
    expect(result).toHaveTextContent('项目资料 · /docs/pi')
    expect([...result.querySelectorAll('b')].map((b) => b.textContent)).toEqual(
      ['采购', '采购'],
    )
  })

  it.each([
    { name: 'two-letter word', query: 'Pi' },
    { name: 'two characters with a symbol', query: 'C#' },
    { name: 'longer word', query: 'install' },
    { name: 'two non-ASCII letters', query: 'üb' },
    { name: 'two CJK characters', query: '搜索' },
    { name: 'pasted long query', query: 'backup '.repeat(200).trim() },
  ])('sends a search request for a $name', async ({ query }) => {
    renderSearch()

    await typeQuery(query)

    expect(searchPagesMock).toHaveBeenCalledWith(query, 0, 10, [], {})
    expect(screen.queryByTestId('search-min-length-hint')).toBeNull()
  })

  it.each([
    { name: 'a single character', query: 'a' },
    { name: 'a single character surrounded by spaces', query: ' a ' },
    { name: 'a single non-ASCII letter', query: 'ü' },
    { name: 'a single CJK character', query: '中' },
    { name: 'a single supplementary CJK character', query: '𠮷' },
  ])(
    'shows the minimum length hint and sends no request for $name',
    async ({ query }) => {
      renderSearch()

      await typeQuery(query)

      expect(searchPagesMock).not.toHaveBeenCalled()
      expect(screen.getByTestId('search-min-length-hint')).toHaveTextContent(
        'Type at least 2 characters',
      )
      expect(screen.queryByText('No results found.')).toBeNull()
    },
  )

  it('replaces the previous results with the hint when the query gets too short', async () => {
    searchPagesMock.mockResolvedValue({
      count: 1,
      items: [
        {
          page_id: 'p1',
          path: 'docs/pi',
          title: 'Raspberry Pi',
          kind: 'page',
          excerpt: '',
          rank: 1,
          tags: [],
        },
      ],
      limit: 10,
      offset: 0,
      tag_facets: [],
    })
    renderSearch()

    await typeQuery('Pi')
    expect(screen.getByTestId('search-results-list')).toBeInTheDocument()

    await typeQuery('P')

    expect(screen.queryByTestId('search-results-list')).toBeNull()
    expect(screen.getByTestId('search-min-length-hint')).toBeInTheDocument()
    expect(searchPagesMock).toHaveBeenCalledTimes(1)
  })

  it('announces the hint in a status region that exists before the hint', async () => {
    renderSearch()
    const status = screen.getByRole('status')
    expect(status).toBeEmptyDOMElement()

    await typeQuery('a')

    expect(screen.getByRole('status')).toBe(status)
    expect(status).toHaveTextContent('Type at least 2 characters')
  })

  it('keeps IME candidates out of the URL and API until composition ends', async () => {
    function Address() {
      return <span data-testid="address">{useLocation().search}</span>
    }
    render(
      <MemoryRouter>
        <Address />
        <Search active />
      </MemoryRouter>,
    )
    const input = screen.getByTestId('search-input')
    expect(input).toHaveAccessibleName('Search documents')
    fireEvent.compositionStart(input)
    await typeQuery('moxi')
    expect(input).toHaveValue('moxi')
    expect(screen.getByTestId('address')).toBeEmptyDOMElement()
    expect(searchPagesMock).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: '墨溪' } })
    fireEvent.compositionEnd(input, { data: '墨溪' })
    await act(async () => {
      vi.advanceTimersByTime(PAST_DEBOUNCE_MS)
    })
    expect(screen.getByTestId('address')).toHaveTextContent(
      '?q=' + encodeURIComponent('墨溪'),
    )
    expect(searchPagesMock).toHaveBeenCalledTimes(1)
    expect(searchPagesMock).toHaveBeenCalledWith('墨溪', 0, 10, [], {})
  })

  it('announces the arrow selection, without moving focus or reading highlight markup', async () => {
    searchPagesMock.mockResolvedValue({
      ...twoResults,
      items: [
        twoResults.items[0],
        { ...twoResults.items[1], title: '<b>Pi</b>nning &amp; links' },
      ],
    })
    const view = renderSearch()
    const current = screen.getByTestId('search-current-result')
    expect(current).toHaveAttribute('aria-live', 'polite')
    expect(current).toBeEmptyDOMElement()
    await typeQuery('Pi')
    expect(current).toHaveTextContent('Result 1 of 2 · Raspberry Pi · docs/pi')
    const input = screen.getByTestId('search-input')
    fireEvent.compositionStart(input)
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.compositionEnd(input)
    expect(current).toHaveTextContent('Result 1 of 2')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(current).toHaveTextContent(
      'Result 2 of 2 · Pinning & links · docs/pin',
    )
    expect(input).toHaveFocus()
    view.setActive(false)
    expect(current).toBeEmptyDOMElement()
  })

  it('cancels filter edits before leaving history and ignores IME Escape', () => {
    const { exitHistory } = renderOnHistoryPage()
    const toggle = screen.getByTestId('search-filters-toggle')
    fireEvent.click(toggle)
    const owner = screen.getByTestId('search-filter-owner')
    fireEvent.change(owner, { target: { value: 'draft' } })
    fireEvent.keyDown(owner, { key: 'Escape', isComposing: true })
    expect(owner).toHaveValue('draft')
    fireEvent.keyDown(owner, { key: 'Escape' })
    expect(toggle).toHaveFocus()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(exitHistory).not.toHaveBeenCalled()
    fireEvent.keyDown(toggle, { key: 'Escape' })
    expect(exitHistory).toHaveBeenCalledTimes(1)
  })

  it('debounces fast typing into a single request', async () => {
    renderSearch()
    const input = screen.getByTestId('search-input')

    for (const value of ['Pi', 'Pin', 'Ping']) {
      fireEvent.change(input, { target: { value } })
      await act(async () => {
        vi.advanceTimersByTime(100)
      })
    }
    await act(async () => {
      vi.advanceTimersByTime(PAST_DEBOUNCE_MS)
    })

    expect(searchPagesMock).toHaveBeenCalledTimes(1)
    expect(searchPagesMock).toHaveBeenCalledWith('Ping', 0, 10, [], {})
  })

  it.each([
    ['tags=ops,review', ['ops', 'review']],
    ['tags=ops%2Creview&tags=active', ['ops', 'review', 'active']],
    ['tags=ops%2Creview&tag_mode=exact&tags=active', ['ops,review', 'active']],
    ['tags=ops&tags=ops&tags=%20&tags=review', ['ops', 'review']],
  ] as const)('opens a saved search with %s', async (query, tags) => {
    renderSearch('/?' + query)
    await act(async () => {})
    expect(searchPagesMock).toHaveBeenCalledWith('', 0, 10, tags, {})
  })

  it('shows one selected facet and clears it once for a mixed-case saved tag', async () => {
    searchPagesMock.mockResolvedValue({
      ...twoResults,
      tag_facets: [{ tag: 'ops,review', count: 2 }],
    })
    renderSearch('/?tags=OPS%2CReview&tag_mode=exact&q=manual')
    await act(async () => {})
    fireEvent.click(screen.getByTestId('search-tags-accordion-trigger'))
    const chip = screen.getByTestId('tags-filter-ops,review')
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByTestId('tags-filter-OPS,Review')).toBeNull()
    fireEvent.click(chip)
    await act(async () => {
      vi.advanceTimersByTime(PAST_DEBOUNCE_MS)
    })
    expect(searchPagesMock).toHaveBeenLastCalledWith('manual', 0, 10, [], {})
  })

  it('ignores blank tag parameters instead of issuing an invalid request', async () => {
    renderSearch('/?tags=&tags=%20')
    await act(async () => {
      vi.advanceTimersByTime(PAST_DEBOUNCE_MS)
    })
    expect(searchPagesMock).not.toHaveBeenCalled()
  })

  it('distinguishes a line break from a space while filtering by the original value', async () => {
    vi.mocked(fetchTags).mockResolvedValueOnce([
      { tag: 'ops\nreview', count: 1 },
      { tag: 'ops review', count: 1 },
    ])
    renderSearch()
    await act(async () => {})
    fireEvent.click(screen.getByTestId('search-tags-accordion-trigger'))
    const multiline = screen.getByTestId('tags-filter-ops\nreview', {
      collapseWhitespace: false,
    })
    expect(multiline).toHaveTextContent('ops ↵ review')
    expect(
      screen.getByTestId('tags-filter-ops review', {
        collapseWhitespace: false,
      }),
    ).toHaveTextContent('ops review')
    fireEvent.click(multiline)
    await act(async () => {
      vi.advanceTimersByTime(PAST_DEBOUNCE_MS)
    })
    expect(searchPagesMock).toHaveBeenLastCalledWith(
      '',
      0,
      10,
      ['ops\nreview'],
      {},
    )
  })

  it('keeps a literal tag when typing before the router commits', async () => {
    vi.mocked(fetchTags).mockResolvedValueOnce([
      { tag: 'ops,review', count: 1 },
    ])
    renderSearch()
    await act(async () => {})
    fireEvent.click(screen.getByTestId('search-tags-accordion-trigger'))

    // Batch two actions to simulate clicking again during a slow transition.
    await act(async () => {
      fireEvent.click(screen.getByTestId('tags-filter-ops,review'))
      fireEvent.change(screen.getByTestId('search-input'), {
        target: { value: '收货核对' },
      })
    })
    await act(async () => vi.advanceTimersByTime(PAST_DEBOUNCE_MS))

    expect(searchPagesMock).toHaveBeenLastCalledWith(
      '收货核对',
      0,
      10,
      ['ops,review'],
      {},
    )
  })

  it('keeps the applied owner when paging before the router commits', async () => {
    searchPagesMock.mockResolvedValue({ ...twoResults, count: 21 })
    renderSearch('/?q=manual&tags=ops%2Creview&tag_mode=exact')
    await act(async () => {})
    fireEvent.click(screen.getByTestId('search-filters-toggle'))
    fireEvent.change(screen.getByTestId('search-filter-owner'), {
      target: { value: 'Alex' },
    })
    const next = screen.getByRole('button', {
      name: i18next.t('pagination.next', { ns: 'common' }),
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('search-filters-apply'))
      fireEvent.click(next)
    })

    expect(searchPagesMock).toHaveBeenLastCalledWith(
      'manual',
      10,
      10,
      ['ops,review'],
      { owner: 'Alex' },
    )
  })

  it('preserves an imported multiline tag as a single search filter', async () => {
    renderSearch('/?tags=ops%0Areview')
    await act(async () => {})

    expect(searchPagesMock).toHaveBeenCalledWith('', 0, 10, ['ops\nreview'], {})
  })

  it('refreshes when a multiline tag becomes two distinct tags', async () => {
    function Navigate() {
      const navigate = useNavigate()
      return (
        <button onClick={() => navigate('/?tags=ops&tags=review')}>
          Two tags
        </button>
      )
    }
    render(
      <MemoryRouter initialEntries={['/?tags=ops%0Areview']}>
        <Navigate />
        <Search active />
      </MemoryRouter>,
    )
    await act(async () => {})
    expect(searchPagesMock).toHaveBeenCalledWith('', 0, 10, ['ops\nreview'], {})
    await act(async () => {
      fireEvent.click(screen.getByText('Two tags'))
    })
    await act(async () => vi.advanceTimersByTime(PAST_DEBOUNCE_MS))
    expect(searchPagesMock).toHaveBeenCalledTimes(2)
    expect(searchPagesMock).toHaveBeenLastCalledWith(
      '',
      0,
      10,
      ['ops', 'review'],
      {},
    )

    await typeQuery('abc')
    expect(searchPagesMock).toHaveBeenLastCalledWith(
      'abc',
      0,
      10,
      ['ops', 'review'],
      {},
    )
  })

  it('keeps filtering by tag and shows the hint when a tag is combined with a too-short query', async () => {
    renderSearch('/?tags=howto')

    await typeQuery('a')

    expect(screen.getByTestId('search-min-length-hint')).toBeInTheDocument()
    expect(searchPagesMock).toHaveBeenLastCalledWith('', 0, 10, ['howto'], {})
  })

  it.each([
    { name: 'an empty query', query: '' },
    { name: 'a whitespace-only query', query: '   ' },
  ])('shows no hint for $name', async ({ query }) => {
    renderSearch()

    await typeQuery(query)

    expect(screen.queryByTestId('search-min-length-hint')).toBeNull()
    expect(searchPagesMock).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'a one-character', url: '/?q=a', sent: false },
    { name: 'a two-character', url: '/?q=ab', sent: true },
  ])('handles $name query in a deep link', async ({ url, sent }) => {
    renderSearch(url)
    await act(async () => {
      vi.advanceTimersByTime(PAST_DEBOUNCE_MS)
    })

    expect(screen.getByTestId('search-input')).toHaveValue(
      new URLSearchParams(url.slice(1)).get('q'),
    )
    if (sent) {
      expect(searchPagesMock).toHaveBeenCalledWith('ab', 0, 10, [], {})
      expect(screen.queryByTestId('search-min-length-hint')).toBeNull()
    } else {
      expect(searchPagesMock).not.toHaveBeenCalled()
      expect(screen.getByTestId('search-min-length-hint')).toBeInTheDocument()
      expect(screen.queryByText('Loading results...')).toBeNull()
    }
  })

  it('ignores an in-flight response once the query is cut down below the minimum', async () => {
    let resolveSearch: (value: typeof twoResults) => void = () => {}
    searchPagesMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSearch = resolve
      }),
    )
    renderSearch()

    await typeQuery('Pin')
    expect(searchPagesMock).toHaveBeenCalledTimes(1)
    fireEvent.change(screen.getByTestId('search-input'), {
      target: { value: 'P' },
    })
    await act(async () => {
      resolveSearch(twoResults)
    })

    expect(screen.queryByTestId('search-results-list')).toBeNull()
    expect(screen.getByTestId('search-min-length-hint')).toBeInTheDocument()
  })

  // Regression: the debounced query never changed, so no request settled
  // the loading state.
  it('searches again when a too-short query is typed back within the debounce', async () => {
    searchPagesMock.mockResolvedValue(twoResults)
    renderSearch()
    const input = screen.getByTestId('search-input')

    await typeQuery('Pi')
    expect(screen.getByTestId('search-results-list')).toBeInTheDocument()

    fireEvent.change(input, { target: { value: 'P' } })
    fireEvent.change(input, { target: { value: 'Pi' } })
    await act(async () => {
      vi.advanceTimersByTime(PAST_DEBOUNCE_MS)
    })

    expect(screen.queryByText('Loading results...')).toBeNull()
    expect(screen.getByTestId('search-results-list')).toBeInTheDocument()
  })

  it('leaves the arrow and confirmation keys to the input method', async () => {
    searchPagesMock.mockResolvedValue(twoResults)
    renderSearch()
    await typeQuery('Pi')
    const input = screen.getByTestId('search-input')
    const open = vi.fn()
    screen.getByTestId('search-result-card-p1').addEventListener('click', open)
    fireEvent.keyDown(input, { key: 'ArrowDown', isComposing: true })
    expect(screen.getByTestId('search-result-card-p1')).toHaveClass(
      'search-result-card--selected',
    )
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })
    expect(open).not.toHaveBeenCalled()
  })

  it('allows a failed tag list to recover without leaving search', async () => {
    vi.mocked(fetchTags)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([{ tag: 'ops', count: 2 }])
    renderSearch()
    await act(async () => {})
    fireEvent.click(screen.getByTestId('search-tags-accordion-trigger'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('search-tags-retry'))
    })
    expect(screen.getByTestId('search-input')).toHaveFocus()
    expect(screen.queryByTestId('tags-available-error')).toBeNull()
    expect(screen.getByTestId('tags-filter-ops')).toHaveTextContent('ops')
  })

  it('does not scroll to a different result when the list moves under a stationary pointer', async () => {
    searchPagesMock.mockResolvedValue(twoResults)
    renderSearch()
    await typeQuery('Pi')
    vi.mocked(Element.prototype.scrollIntoView).mockClear()
    fireEvent.mouseEnter(screen.getByTestId('search-result-card-p2'))
    expect(screen.getByTestId('search-result-card-p1')).toHaveClass(
      'search-result-card--selected',
    )
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByTestId('search-input'), { key: 'ArrowDown' })
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('reveals a single match again on either arrow key', async () => {
    searchPagesMock.mockResolvedValue({
      ...twoResults,
      count: 1,
      items: twoResults.items.slice(0, 1),
    })
    renderSearch('/docs/pi')
    await typeQuery('Pi')
    const input = screen.getByTestId('search-input')
    const card = screen.getByTestId('search-result-card-p1')
    const reveal = vi.fn()
    card.scrollIntoView = reveal
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(reveal).toHaveBeenCalledTimes(2)
    expect(card).toHaveClass('search-result-card--selected')
  })

  it('moves the selection with ArrowDown without marking the open page as a second selection', async () => {
    searchPagesMock.mockResolvedValue(twoResults)
    renderSearch('/docs/pi')

    await typeQuery('Pi')
    fireEvent.keyDown(screen.getByTestId('search-input'), {
      key: 'ArrowDown',
    })

    expect(screen.getByTestId('search-result-card-p2')).toHaveClass(
      'search-result-card--selected',
    )
    expect(screen.getByTestId('search-result-card-p1')).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByTestId('search-result-card-p1')).not.toHaveClass(
      'search-result-card--selected',
    )
  })

  it('retains filter-only pagination and reports incomplete indexing separately', async () => {
    vi.mocked(getSearchStatus).mockResolvedValue({
      active: false,
      indexed: 99,
      failed: 1,
      finished_at: '2026-12-14T11:10:00Z',
    })
    searchPagesMock.mockResolvedValue({ ...twoResults, count: 12 })
    renderSearch(
      '/?section=store&owner=Alice&status=approved&review_date=2026-12-14&searchPage=2',
    )
    await act(async () => {
      vi.advanceTimersByTime(PAST_DEBOUNCE_MS)
    })
    expect(searchPagesMock).toHaveBeenCalledWith('', 10, 10, [], {
      section: 'store',
      owner: 'Alice',
      status: 'approved',
      review_date: '2026-12-14',
    })
    expect(screen.getByTestId('search-index-status')).toHaveTextContent(
      /99.*1 failed/,
    )
    expect(screen.getByTestId('search-results-list')).toBeInTheDocument()
    expect(screen.queryByTestId('retry-search-index')).toBeNull()
  })

  it('shows the rebuild time, distinguishes failed attempts and hides invalid timestamps', async () => {
    renderSearch()
    await typeQuery('archive')
    expect(screen.getByTestId('search-index-time')).toHaveTextContent(
      'Last index rebuild',
    )
    expect(
      screen.getByTestId('search-index-time').querySelector('time'),
    ).toHaveAttribute('datetime', ready.finished_at)
    statusMock.mockResolvedValue({ ...ready, failed: 1 })
    await typeQuery('folder')
    expect(screen.getByTestId('search-index-time')).toHaveTextContent(
      'Last rebuild attempt',
    )
    expect(screen.getByTestId('search-index-status')).toHaveTextContent('1')
    for (const finished_at of ['0001-01-01T00:00:00Z', 'invalid']) {
      statusMock.mockResolvedValue({ ...ready, finished_at })
      await typeQuery(finished_at)
      expect(screen.queryByTestId('search-index-time')).toBeNull()
    }
  })

  it('renders a natural Chinese count and separates the active query', async () => {
    const language = i18next.language
    await i18next.changeLanguage('zh')
    try {
      searchPagesMock.mockResolvedValue(twoResults)
      const { container } = renderSearch()
      await typeQuery('报销')
      expect(
        container.querySelector('.browse-results__summary'),
      ).toHaveTextContent('找到 2 条结果 · “报销”')
    } finally {
      await act(async () => {
        await i18next.changeLanguage(language)
      })
    }
  })

  it('does not announce an empty result while indexing, then refreshes the query', async () => {
    vi.mocked(getSearchStatus).mockResolvedValueOnce({
      active: true,
      indexed: 3,
      failed: 0,
      finished_at: '',
    })
    renderSearch('/?q=sample')
    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(screen.getByTestId('search-index-status')).toHaveTextContent(
      'Indexing',
    )
    expect(screen.queryByText('No results found.')).toBeNull()
    searchPagesMock.mockResolvedValue(twoResults)
    await act(async () => {
      vi.advanceTimersByTime(1600)
    })
    expect(screen.queryByTestId('search-index-status')).toBeNull()
    expect(screen.getByTestId('search-results-list')).toBeInTheDocument()
  })

  describe('over-long query', () => {
    const tooLong = new ApiLocalizedError({
      code: 'search_query_too_long',
      message: 'Search query is too long: at most 256 characters and 12 terms',
      template: 'search query is too long: at most %s characters and %s terms',
      args: ['256', '12'],
    })
    const tooLongHint =
      'Search query is too long: at most 256 characters and 12 terms'

    it('caps the input at the backend limit of 256 characters', () => {
      renderSearch()

      expect(screen.getByTestId('search-input')).toHaveAttribute(
        'maxLength',
        '256',
      )
    })

    it('shows the localized limit in the status region instead of no results', async () => {
      const consoleError = vi.spyOn(console, 'error')
      onTestFinished(() => consoleError.mockRestore())
      searchPagesMock.mockRejectedValue(tooLong)
      renderSearch()

      await typeQuery('pi '.repeat(13).trim())

      expect(screen.getByRole('status')).toHaveTextContent(tooLongHint)
      expect(screen.queryByText('No results found.')).toBeNull()
      expect(consoleError).not.toHaveBeenCalled()
    })

    it('clears the limit hint when the query changes', async () => {
      searchPagesMock.mockRejectedValueOnce(tooLong)
      renderSearch()

      await typeQuery('pi '.repeat(13).trim())
      expect(screen.getByRole('status')).toHaveTextContent(tooLongHint)

      await typeQuery('pi')

      expect(screen.getByRole('status')).toBeEmptyDOMElement()
      expect(screen.getByText('No results found.')).toBeInTheDocument()
    })

    it('clears the limit hint with the clear button', async () => {
      searchPagesMock.mockRejectedValueOnce(tooLong)
      renderSearch()

      await typeQuery('pi '.repeat(13).trim())
      expect(screen.getByRole('status')).toHaveTextContent(tooLongHint)

      fireEvent.click(screen.getByTestId('search-clear-button'))

      expect(screen.queryByTestId('search-query-limit-hint')).toBeNull()
      expect(screen.getByRole('status')).toBeEmptyDOMElement()
    })

    it('shows the limit hint for an over-long query from the URL', async () => {
      searchPagesMock.mockRejectedValue(tooLong)
      renderSearch(`/?q=${encodeURIComponent('pi '.repeat(13).trim())}`)

      await act(async () => {
        vi.advanceTimersByTime(PAST_DEBOUNCE_MS)
      })

      expect(screen.getByRole('status')).toHaveTextContent(tooLongHint)
      expect(screen.queryByText('No results found.')).toBeNull()
    })

    it.each([
      { name: 'a short query', url: '/?q=pi' },
      { name: 'no query', url: '/' },
    ])(
      'clears the limit hint when the URL changes to $name',
      async ({ url }) => {
        // Stands in for a link or history step that changes q while the
        // search panel stays mounted.
        function NavigateButton() {
          const navigate = useNavigate()
          return <button data-testid="navigate" onClick={() => navigate(url)} />
        }
        searchPagesMock.mockRejectedValueOnce(tooLong)
        render(
          <MemoryRouter
            initialEntries={[
              `/?q=${encodeURIComponent('pi '.repeat(13).trim())}`,
            ]}
          >
            <NavigateButton />
            <Search active />
          </MemoryRouter>,
        )
        await act(async () => {
          vi.advanceTimersByTime(PAST_DEBOUNCE_MS)
        })
        expect(screen.getByRole('status')).toHaveTextContent(tooLongHint)

        fireEvent.click(screen.getByTestId('navigate'))
        await act(async () => {
          vi.advanceTimersByTime(PAST_DEBOUNCE_MS)
        })

        expect(screen.queryByTestId('search-query-limit-hint')).toBeNull()
        expect(screen.getByRole('status')).toBeEmptyDOMElement()
      },
    )

    it('ignores a limit rejection for a query that was replaced meanwhile', async () => {
      let rejectStale: (err: unknown) => void = () => {}
      searchPagesMock
        .mockImplementationOnce(
          () =>
            new Promise((_, reject) => {
              rejectStale = reject
            }),
        )
        .mockResolvedValueOnce(twoResults)
      renderSearch()

      await typeQuery('pi '.repeat(13).trim())
      await typeQuery('pi')
      await act(async () => {
        rejectStale(tooLong)
      })

      expect(screen.queryByTestId('search-query-limit-hint')).toBeNull()
      expect(screen.getByText('Raspberry Pi')).toBeInTheDocument()
    })

    it('shows a retry action instead of no results for other search errors', async () => {
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {})
      onTestFinished(() => consoleError.mockRestore())
      searchPagesMock.mockRejectedValue(
        new ApiLocalizedError({
          code: 'search_unavailable',
          message: 'Search is currently unavailable',
          template: 'search is currently unavailable',
          args: [],
        }),
      )
      renderSearch()

      await typeQuery('pi')

      expect(screen.queryByTestId('search-query-limit-hint')).toBeNull()
      expect(screen.queryByText('No results found.')).toBeNull()
      expect(screen.getByTestId('search-error')).toBeInTheDocument()
      searchPagesMock.mockResolvedValue(twoResults)
      await act(async () =>
        fireEvent.click(screen.getByRole('button', { name: 'Retry' })),
      )
      expect(screen.getByText('Raspberry Pi')).toBeInTheDocument()
      expect(consoleError).toHaveBeenCalled()
    })
  })

  it.each([
    [{ ...ready, active: true }, 'Indexing'],
    [{ ...ready, failed: 1 }, 'incomplete'],
  ] as const)(
    'checks text index status before claiming an empty result (%o)',
    async (status, hint) => {
      statusMock.mockResolvedValueOnce(status)
      const { container } = renderSearch('/?tags=notes&q=pi')
      await act(async () => {})
      expect(screen.getByTestId('search-index-status')).toHaveTextContent(hint)
      expect(screen.queryByText('No results found.')).toBeNull()
      expect(
        container.querySelector('.browse-results__summary-count'),
      ).toBeNull()
      await act(async () => {
        fireEvent.click(screen.getByTestId('search-retry'))
      })
      expect(searchPagesMock).toHaveBeenLastCalledWith(
        'pi',
        0,
        10,
        ['notes'],
        {},
      )
      expect(screen.getByText('No results found.')).toBeInTheDocument()
    },
  )

  it('retains query, tags, document filters and offset across a failed request and retry', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => log.mockRestore())
    searchPagesMock
      .mockResolvedValueOnce({ ...twoResults, count: 12 })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ...twoResults, offset: 10, count: 12 })
    renderSearch('/?tags=notes&q=pi&owner=Alice&section=store')
    await act(async () => {})
    await act(async () => {
      fireEvent.click(screen.getByText('Next →'))
    })
    expect(screen.queryByText('No results found.')).toBeNull()
    await act(async () => {
      fireEvent.click(screen.getByTestId('search-retry'))
    })
    expect(searchPagesMock).toHaveBeenLastCalledWith('pi', 10, 10, ['notes'], {
      owner: 'Alice',
      section: 'store',
    })
    expect(screen.getByText('Raspberry Pi')).toBeInTheDocument()
    expect(screen.getByTestId('search-input')).toHaveFocus()
  })

  it('returns to page one when a failed second page now has fewer matches', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => log.mockRestore())
    searchPagesMock
      .mockResolvedValueOnce({ ...twoResults, count: 12 })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ...twoResults, count: 2, offset: 10, items: [] })
      .mockResolvedValueOnce(twoResults)
    renderSearch('/?tags=notes&q=pi&owner=Alice&section=store')
    await act(async () => {})
    const input = screen.getByTestId('search-input')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    await act(async () => {
      fireEvent.click(screen.getByText('Next →'))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('search-retry'))
    })
    expect(searchPagesMock.mock.calls).toEqual(
      [0, 10, 10, 0].map((offset) => [
        'pi',
        offset,
        10,
        ['notes'],
        { owner: 'Alice', section: 'store' },
      ]),
    )
    expect(screen.getByTestId('search-result-card-p1')).toHaveClass(
      'search-result-card--selected',
    )
    expect(screen.getByText('Raspberry Pi')).toBeInTheDocument()
    const link = new URL(
      screen.getByTestId('search-result-card-p1').getAttribute('href')!,
      'http://localhost',
    )
    expect(link.searchParams.has('searchPage')).toBe(false)
    expect(link.searchParams.get('owner')).toBe('Alice')
    expect(screen.queryByText('Next →')).toBeNull()
    expect(screen.queryByText('No results found.')).toBeNull()
    expect(input).toHaveFocus()
  })

  it('keeps the corrected page selected when matching pages grow again during fallback', async () => {
    searchPagesMock
      .mockResolvedValueOnce({ ...twoResults, count: 12 })
      .mockResolvedValueOnce({ ...twoResults, count: 2, offset: 10, items: [] })
      .mockResolvedValueOnce({ ...twoResults, count: 12 })
      .mockResolvedValueOnce({ ...twoResults, count: 12, offset: 10 })
    renderSearch('/?q=pi')
    await act(async () => {})
    await act(async () => {
      fireEvent.click(screen.getByText('Next →'))
    })
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(screen.getByText('Next →'))
    })
    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument()
    expect(searchPagesMock.mock.calls.map(([, offset]) => offset)).toEqual([
      0, 10, 0, 10,
    ])
  })

  it('stops after one inconsistent fallback response instead of retrying indefinitely', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => log.mockRestore())
    searchPagesMock
      .mockResolvedValueOnce({ ...twoResults, count: 12 })
      .mockResolvedValueOnce({ ...twoResults, count: 2, offset: 10, items: [] })
      .mockResolvedValue({ ...twoResults, count: 2, offset: 0, items: [] })
    renderSearch('/?q=pi')
    await act(async () => {})
    await act(async () => {
      fireEvent.click(screen.getByText('Next →'))
    })
    expect(searchPagesMock).toHaveBeenCalledTimes(3)
    expect(screen.getByTestId('search-error')).toHaveTextContent(
      'Search is unavailable.',
    )
    expect(screen.getByTestId('search-retry')).toBeInTheDocument()
    expect(screen.queryByText('No results found.')).toBeNull()
  })

  it('never retries a late out-of-range page response for an abandoned query', async () => {
    let finish!: (response: typeof twoResults) => void
    searchPagesMock
      .mockResolvedValueOnce({ ...twoResults, count: 12 })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
      .mockResolvedValueOnce(twoResults)
    renderSearch('/?q=pi')
    await act(async () => {})
    await act(async () => {
      fireEvent.click(screen.getByText('Next →'))
    })
    await typeQuery('pine')
    await act(async () => {
      finish({ ...twoResults, count: 2, offset: 10, items: [] })
    })
    expect(
      searchPagesMock.mock.calls.map(([query, offset]) => [query, offset]),
    ).toEqual([
      ['pi', 0],
      ['pi', 10],
      ['pine', 0],
    ])
    expect(screen.getByText('Raspberry Pi')).toBeInTheDocument()
    expect(screen.queryByTestId('search-index-status')).toBeNull()
  })

  it('does not depend on the text index for a tag-only empty result', async () => {
    renderSearch('/?tags=notes')
    await act(async () => {})
    expect(screen.getByText('No results found.')).toBeInTheDocument()
    expect(statusMock).not.toHaveBeenCalled()
  })

  it('ignores a late status reply when a newer search succeeded', async () => {
    let finish!: (status: typeof ready) => void
    statusMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const { container } = renderSearch('/?q=none')
    await act(async () => {})
    expect(screen.queryByText('No results found.')).toBeNull()
    expect(container.querySelector('.browse-results__summary-count')).toBeNull()
    searchPagesMock.mockResolvedValueOnce(twoResults)
    await typeQuery('pi')
    await act(async () => {
      finish({ ...ready, active: true })
    })
    expect(screen.queryByTestId('search-index-status')).toBeNull()
    expect(screen.getByText('Raspberry Pi')).toBeInTheDocument()
  })

  it('does not mistake a failed index lookup for a rebuild or a verified zero', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => log.mockRestore())
    statusMock.mockRejectedValueOnce(new Error('offline'))
    renderSearch('/?q=pi')
    await act(async () => {})
    expect(screen.getByTestId('search-index-status')).toHaveTextContent(
      'Index status unavailable.',
    )
    expect(screen.queryByText('No results found.')).toBeNull()
    expect(screen.getByTestId('search-retry')).toBeInTheDocument()
  })

  it('refreshes after a local rebuild that completed between status polls', async () => {
    onTestFinished(() => useResyncStore.setState({ isLoading: false }))
    renderSearch('/?q=pi')
    await act(async () => {})
    expect(screen.getByText('No results found.')).toBeInTheDocument()
    await act(async () => useResyncStore.setState({ isLoading: true }))
    expect(screen.getByTestId('search-index-status')).toHaveTextContent(
      'Indexing',
    )
    expect(screen.queryByText('No results found.')).toBeNull()
    searchPagesMock.mockResolvedValue(twoResults)
    await act(async () => useResyncStore.setState({ isLoading: false }))
    expect(searchPagesMock).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Raspberry Pi')).toBeInTheDocument()
    expect(screen.queryByTestId('search-index-status')).toBeNull()
  })

  // jsdom computes no layout, so this only proves the class survives
  // tailwind-merge against the Input's px-3; whether text clears the button
  // is checked visually.
  it('reserves right padding on the input for the clear button', () => {
    renderSearch()

    expect(screen.getByTestId('search-input')).toHaveClass('pr-8')
  })

  describe('syntax help', () => {
    const examples = [
      'install',
      'wiki backup',
      '"exact phrase"',
      'title:word',
      'docker OR podman',
      'wiki NOT draft',
      'instal*',
    ]

    const getHelpButton = () =>
      screen.getByRole('button', { name: 'Search syntax help' })
    const getHelpPanel = () => screen.getByTestId('search-syntax-help')

    it('is collapsed by default', () => {
      renderSearch()

      expect(getHelpButton()).toHaveAttribute('aria-expanded', 'false')
      expect(getHelpPanel()).not.toBeVisible()
    })

    it('opens on a click, lists every example and closes on a second click', () => {
      renderSearch()
      const helpButton = getHelpButton()

      fireEvent.click(helpButton)

      expect(helpButton).toHaveAttribute('aria-expanded', 'true')
      expect(helpButton).toHaveAttribute('aria-controls', getHelpPanel().id)
      expect(getHelpPanel()).toBeVisible()
      for (const example of examples) {
        expect(getHelpPanel()).toHaveTextContent(example)
      }

      fireEvent.click(helpButton)

      expect(helpButton).toHaveAttribute('aria-expanded', 'false')
      expect(getHelpPanel()).not.toBeVisible()
    })

    it.each([
      { name: 'the help button', target: getHelpButton },
      { name: 'the help panel', target: getHelpPanel },
    ])('closes on Escape while focus is on $name', ({ target }) => {
      renderSearch()
      fireEvent.click(getHelpButton())

      fireEvent.keyDown(target(), { key: 'Escape' })

      expect(getHelpButton()).toHaveAttribute('aria-expanded', 'false')
      expect(getHelpPanel()).not.toBeVisible()
    })

    it('keeps the query when Escape closes the panel', async () => {
      renderSearch()
      await typeQuery('install')
      fireEvent.click(getHelpButton())

      fireEvent.keyDown(getHelpPanel(), { key: 'Escape' })

      expect(screen.getByTestId('search-input')).toHaveValue('install')
      expect(getHelpButton()).toHaveFocus()
    })

    it('closes on Escape on a page that also exits on Escape, without exiting it', () => {
      const { exitHistory } = renderOnHistoryPage()
      fireEvent.click(getHelpButton())

      fireEvent.keyDown(getHelpPanel(), { key: 'Escape' })

      expect(getHelpPanel()).not.toBeVisible()
      expect(exitHistory).not.toHaveBeenCalled()
    })

    it('closes on Escape while focus is outside the search panel', () => {
      renderSearch()
      fireEvent.click(getHelpButton())

      fireEvent.keyDown(document.body, { key: 'Escape' })

      expect(getHelpPanel()).not.toBeVisible()
      expect(getHelpButton()).toHaveFocus()
    })

    it.each([
      {
        name: 'Escape',
        close: () => fireEvent.keyDown(getHelpPanel(), { key: 'Escape' }),
      },
      { name: 'a second click', close: () => fireEvent.click(getHelpButton()) },
    ])(
      'hands Escape back to the page once the panel is closed by $name',
      ({ close }) => {
        const { exitHistory } = renderOnHistoryPage()
        fireEvent.click(getHelpButton())
        close()

        fireEvent.keyDown(document.body, { key: 'Escape' })

        expect(exitHistory).toHaveBeenCalledTimes(1)
      },
    )

    it('keeps the page Escape registered after the panel opened when the button closes it', () => {
      renderSearch('/history/docs/page')
      fireEvent.click(getHelpButton())
      // The history page registers its Escape above the open panel, e.g.
      // when navigating there with the panel open.
      const exitHistory = vi.fn()
      useHotKeysStore.getState().registerHotkey({
        keyCombo: 'Escape',
        enabled: true,
        mode: ['history'],
        action: exitHistory,
      })

      fireEvent.click(getHelpButton())
      fireEvent.keyDown(document.body, { key: 'Escape' })

      expect(exitHistory).toHaveBeenCalledTimes(1)
    })

    it('leaves Escape to the page while the sidebar shows another panel', () => {
      const { exitHistory, setActive } = renderOnHistoryPage()
      fireEvent.click(getHelpButton())

      setActive(false)
      fireEvent.keyDown(document.body, { key: 'Escape' })

      expect(exitHistory).toHaveBeenCalledTimes(1)
      expect(getHelpButton()).toHaveAttribute('aria-expanded', 'true')
    })

    it.each(['live-find-query', 'live-replacement', 'live-find-expand'])(
      'leaves Escape to the document find bar while focus is on %s',
      (target) => {
        renderSearch('/docs/page')
        fireEvent.click(getHelpButton())
        const onClose = vi.fn()
        render(
          <InlineFind
            session={{ current: null }}
            revision="1"
            onClose={onClose}
          />,
        )
        fireEvent.click(screen.getByTestId('live-find-expand'))
        const control = screen.getByTestId(target)
        control.focus()

        fireEvent.keyDown(control, { key: 'Escape' })

        expect(onClose).toHaveBeenCalledOnce()
        expect(getHelpPanel()).toBeVisible()
        expect(getHelpButton()).not.toHaveFocus()

        const input = screen.getByTestId('search-input')
        input.focus()
        fireEvent.keyDown(input, { key: 'Escape' })
        expect(getHelpPanel()).not.toBeVisible()
        expect(getHelpButton()).toHaveFocus()
        expect(onClose).toHaveBeenCalledOnce()
      },
    )

    it('leaves Escape to CodeMirror while focus is in the editor', () => {
      renderSearch('/e/docs/page')
      const editor = document.createElement('div')
      editor.className = 'cm-editor'
      const content = document.createElement('div')
      content.tabIndex = 0
      editor.appendChild(content)
      document.body.appendChild(editor)
      onTestFinished(() => editor.remove())
      fireEvent.click(getHelpButton())
      content.focus()

      const notPrevented = fireEvent.keyDown(content, { key: 'Escape' })

      expect(notPrevented).toBe(true)
      expect(getHelpPanel()).toBeVisible()
    })

    it('removes its Escape hotkey when unmounted while open', () => {
      const { exitHistory, unmount } = renderOnHistoryPage()
      fireEvent.click(getHelpButton())

      unmount()

      expect(useHotKeysStore.getState().registeredHotkeys.Escape).toEqual([
        expect.objectContaining({ action: exitHistory }),
      ])
    })

    it('ignores Escape on the button while the panel is closed', () => {
      renderSearch()
      const helpButton = getHelpButton()

      fireEvent.keyDown(helpButton, { key: 'Escape' })

      expect(helpButton).toHaveAttribute('aria-expanded', 'false')
    })

    it('comes after the input and clear button and before the panel in focus order', async () => {
      renderSearch()
      await typeQuery('install')
      fireEvent.click(getHelpButton())

      const order = [
        screen.getByTestId('search-input'),
        screen.getByTestId('search-clear-button'),
        getHelpButton(),
        getHelpPanel(),
      ]
      for (let i = 1; i < order.length; i++) {
        expect(
          order[i - 1].compareDocumentPosition(order[i]) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy()
      }
      // The panel is a programmatic focus target, not a tab stop.
      expect(getHelpPanel()).toHaveAttribute('tabindex', '-1')
    })

    it('stays open while typing a query', async () => {
      renderSearch()
      fireEvent.click(getHelpButton())

      await typeQuery('install')

      expect(getHelpButton()).toHaveAttribute('aria-expanded', 'true')
      expect(getHelpPanel()).toBeVisible()
    })
  })

  it.each(['click', 'Enter'])(
    'does not reopen a stale result on %s before a new filter commits',
    async (action) => {
      function Address() {
        const location = useLocation()
        return (
          <output data-testid="address">
            {location.pathname}
            {location.search}
          </output>
        )
      }
      searchPagesMock.mockResolvedValue(twoResults)
      render(
        <MemoryRouter
          initialEntries={['/docs/start?q=Pi&tag_mode=exact&tags=ops%2Creview']}
        >
          <Address />
          <Search active />
        </MemoryRouter>,
      )
      await act(async () => {})
      const previous = screen.getByTestId('search-result-card-p1')
      const input = screen.getByTestId('search-input')
      fireEvent.click(screen.getByTestId('search-filters-toggle'))
      fireEvent.change(screen.getByTestId('search-filter-owner'), {
        target: { value: 'Alex' },
      })

      await act(async () => {
        fireEvent.click(screen.getByTestId('search-filters-apply'))
        if (action === 'click') fireEvent.click(previous)
        else fireEvent.keyDown(input, { key: 'Enter' })
      })

      const url = () =>
        new URL(screen.getByTestId('address').textContent!, 'http://localhost')
      expect(url().pathname).toBe('/docs/start')
      expect(url().searchParams.get('owner')).toBe('Alex')
      expect(url().searchParams.getAll('tags')).toEqual(['ops,review'])
      // Once the matching list commits the same card must work normally.
      fireEvent.click(screen.getByTestId('search-result-card-p1'))
      await act(async () => {})
      expect(url().pathname).toBe('/docs/pi')
      expect(url().searchParams.get('owner')).toBe('Alex')
    },
  )
})
