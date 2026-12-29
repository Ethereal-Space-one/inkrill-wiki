import { searchPages, getSearchStatus } from '@/lib/api/search'
import { DIALOG_PAGE_QUICK_SWITCHER } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PageQuickSwitcherDialog } from './PageQuickSwitcherDialog'

vi.mock('@/lib/api/search', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/search')>()),
  searchPages: vi.fn(),
  getSearchStatus: vi.fn(),
}))

const navigateMock = vi.fn()
let currentSearch = ''
vi.mock('react-router', () => ({
  useLocation: () => ({ search: currentSearch }),
  useNavigate: () => navigateMock,
}))

describe('PageQuickSwitcherDialog', () => {
  const callOrder: string[] = []

  afterEach(() => {
    vi.useRealTimers()
  })
  beforeEach(() => {
    vi.clearAllMocks()
    currentSearch = ''
    Element.prototype.scrollIntoView = vi.fn()
    callOrder.length = 0
    vi.mocked(searchPages).mockReset().mockResolvedValue({
      count: 0,
      offset: 0,
      limit: 20,
      items: [],
      tag_facets: [],
    })
    vi.mocked(getSearchStatus).mockReset().mockResolvedValue({
      active: false,
      indexed: 1,
      failed: 0,
      finished_at: '2026-12-10T13:40:00Z',
    })

    navigateMock.mockImplementation(() => {
      callOrder.push('navigate')
    })

    useDialogsStore.setState({
      dialogType: DIALOG_PAGE_QUICK_SWITCHER,
      dialogProps: null,
      closeDialog: () => {
        callOrder.push('closeDialog')
        useDialogsStore.setState({ dialogType: null, dialogProps: null })
      },
    })

    useTreeStore.setState({
      openAncestorsForPath: vi.fn(),
      flatPages: [
        {
          id: 'page-1',
          title: 'Target Page',
          path: 'target-page',
          kind: 'page',
          breadcrumb: 'Target Page',
          searchText: 'target page',
          normalizedTitle: 'target page',
          normalizedPath: 'target-page',
          normalizedBreadcrumb: 'target page',
        },
      ],
    })
  })

  it('closes the dialog before navigating to the selected page', async () => {
    const user = userEvent.setup()
    render(<PageQuickSwitcherDialog />)

    await user.click(await screen.findByRole('option'))

    const firstCloseIndex = callOrder.indexOf('closeDialog')
    const navigateIndex = callOrder.indexOf('navigate')

    expect(firstCloseIndex).toBeGreaterThanOrEqual(0)
    expect(navigateIndex).toBeGreaterThanOrEqual(0)
    // Closing before navigating avoids a render race between the route
    // transition and the dialog's own close/exit-animation state, which
    // otherwise causes the dialog to visibly flash back open once (#flicker).
    expect(firstCloseIndex).toBeLessThan(navigateIndex)
  })

  it('leaves the current filters and page intact with no new keyword', async () => {
    currentSearch = '?tags=review&q=old&searchPage=3'
    render(<PageQuickSwitcherDialog />)
    expect(screen.getByTestId('knowledge-scope-hint')).toBeVisible()
    fireEvent.click(
      screen.getByRole('button', { name: 'Back to current filters' }),
    )
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it.each([
    'tags=red%2Cgreen&tag_mode=exact&tags=review',
    'owner=Jane&section=one&review_date=2026-12-12&status=approved',
  ])('transfers the global query independently of %s', async (filters) => {
    currentSearch = '?q=pi&searchPage=2&' + filters + '&unrelated=keep'
    render(<PageQuickSwitcherDialog />)
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: ' pi ' },
    })
    fireEvent.click(
      screen.getByRole('button', { name: 'View all library results' }),
    )
    expect(navigateMock).toHaveBeenCalledWith(
      { search: 'q=pi&unrelated=keep' },
      { replace: false },
    )
  })

  it('keeps draft IME text out of the query and leaves Enter to the input method', async () => {
    render(<PageQuickSwitcherDialog />)
    const input = await screen.findByRole('combobox')
    vi.useFakeTimers()
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: 'jihu' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await act(() => vi.advanceTimersByTimeAsync(400))
    expect(searchPages).not.toHaveBeenCalled()
    expect(navigateMock).not.toHaveBeenCalled()
    expect(screen.getByRole('option')).toHaveTextContent('Target Page')
    fireEvent.compositionEnd(input, { target: { value: '计划' } })
    await act(() => vi.advanceTimersByTimeAsync(400))
    expect(searchPages).toHaveBeenCalledExactlyOnceWith('计划', 0, 20)
    expect(screen.getByText('No matching page found.')).toBeVisible()
    fireEvent.click(
      screen.getByRole('button', { name: 'Clear and try another keyword' }),
    )
    expect(input).toHaveValue('')
    expect(input).toHaveFocus()
  })

  it('shows an index failure instead of a false empty state and refocuses on retry', async () => {
    vi.mocked(getSearchStatus).mockRejectedValueOnce(new Error('unavailable'))
    render(<PageQuickSwitcherDialog />)
    const input = await screen.findByRole('combobox')
    vi.useFakeTimers()
    fireEvent.change(input, { target: { value: '报销' } })
    await act(() => vi.advanceTimersByTimeAsync(400))
    expect(screen.queryByText('No matching page found.')).toBeNull()
    const retry = screen.getByRole('button', { name: 'Retry' })
    retry.focus()
    fireEvent.click(retry)
    expect(input).toHaveFocus()
    await act(() => vi.advanceTimersByTimeAsync(400))
    expect(screen.getByText('No matching page found.')).toBeVisible()
  })

  it('marks literal title matches immediately while preserving typed case', async () => {
    render(<PageQuickSwitcherDialog />)
    const input = await screen.findByRole('combobox')
    fireEvent.change(input, { target: { value: 't' } })
    expect(screen.getByRole('option').querySelector('b')).toHaveTextContent('T')
    expect(searchPages).not.toHaveBeenCalled()
  })
})
