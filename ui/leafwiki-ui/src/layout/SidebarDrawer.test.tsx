import '@/lib/i18n'
import { HotKeyHandler } from '@/components/HotKeyHandler'
import { useAutoCloseSidebarOnMobile } from '@/lib/useAutoCloseSidebarOnMobile'
import { useHotKeysStore } from '@/stores/hotkeys'
import { useSidebarStore } from '@/stores/sidebar'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'
import { Link, MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SidebarFrame } from './SidebarFrame'

vi.mock('@/lib/registries', () => ({ SIDEBAR_TREE_PANEL_ID: 'tree' }))

function Harness({ mobile }: { mobile: boolean }) {
  const toggle = useRef<HTMLButtonElement>(null)
  useAutoCloseSidebarOnMobile(mobile)
  const visible = useSidebarStore((s) => s.sidebarVisible)
  return (
    <>
      <HotKeyHandler />
      <button
        ref={toggle}
        aria-expanded={visible}
        onClick={() => useSidebarStore.getState().setSidebarVisible(!visible)}
      >
        Menu
      </button>
      <SidebarFrame visible={visible} isMobile={mobile} toggleRef={toggle}>
        <Link to="?q=ab" replace>
          Filter
        </Link>
        <Link to="/current?q=ab" state={{ searchResult: true }}>
          Match
        </Link>
        <Link to="/current" state={{ treeNavigation: true }}>
          This page
        </Link>
        <Link to="/other">Other</Link>
      </SidebarFrame>
    </>
  )
}

const layout = (mobile: boolean) => (
  <MemoryRouter initialEntries={['/current']}>
    <Harness mobile={mobile} />
  </MemoryRouter>
)
const toggle = () => screen.getByText('Menu')
const stored = () => JSON.parse(localStorage.getItem('leafwiki-sidebar')!).state

describe('sidebar drawer', () => {
  beforeEach(() => {
    useSidebarStore.setState(useSidebarStore.getInitialState())
    useHotKeysStore.setState({ registeredHotkeys: {} })
  })
  afterEach(() => {
    localStorage.clear()
    vi.useRealTimers()
  })

  it.each([true, false])(
    'preserves desktop visibility %s, width and the storage format',
    (desktop) => {
      const { setSidebarVisible, setSidebarWidth } = useSidebarStore.getState()
      setSidebarVisible(desktop)
      setSidebarWidth(400)
      const { rerender } = render(layout(false))
      rerender(layout(true))
      expect(toggle()).toHaveAttribute('aria-expanded', 'false')
      fireEvent.click(toggle())
      expect(toggle()).toHaveAttribute('aria-expanded', 'true')
      expect(stored()).toEqual({
        sidebarVisible: desktop,
        sidebarMode: 'tree',
        sidebarWidth: 400,
        sidebarWidthCustomized: true,
      })
      if (desktop) fireEvent.click(toggle())
      rerender(layout(false))
      expect(toggle()).toHaveAttribute('aria-expanded', String(desktop))
      expect(stored().sidebarWidth).toBe(400)
      rerender(layout(true))
      expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    },
  )

  it('starts closed on a new layout without changing the saved desktop choice', () => {
    const { unmount } = render(layout(true))
    fireEvent.click(toggle())
    unmount()
    render(layout(true))
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(stored().sidebarVisible).toBe(true)
  })

  it('keeps filtering open but dismisses on a same-page result or a different document', async () => {
    const user = userEvent.setup()
    render(layout(true))
    await user.click(toggle())
    await user.click(screen.getByText('Filter'))
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    await user.click(screen.getByText('Match'))
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle())
    await user.click(screen.getByText('This page'))
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle())
    await user.click(screen.getByText('Other'))
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')
    expect(stored().sidebarVisible).toBe(true)
  })

  it('focuses the open panel, closes before the page on Escape and returns focus', async () => {
    const user = userEvent.setup()
    const close = vi.fn()
    useHotKeysStore.getState().registerHotkey({
      keyCombo: 'Escape',
      enabled: true,
      mode: ['view'],
      action: close,
    })
    render(layout(true))
    await user.click(toggle())
    const frame = document.getElementById('sidebar-container')
    expect(frame).toHaveFocus()
    await user.tab()
    expect(screen.getByText('Filter')).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(toggle()).toHaveFocus()
    expect(frame).toHaveAttribute('inert')
    expect(close).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(close).toHaveBeenCalledOnce()
  })

  it.each([true, false])(
    'ignores temporary print breakpoints when mobile is %s',
    (mobile) => {
      vi.useFakeTimers()
      const { rerender } = render(layout(mobile))
      if (mobile) fireEvent.click(toggle())
      fireEvent(window, new Event('beforeprint'))
      rerender(layout(!mobile))
      expect(toggle()).toHaveAttribute('aria-expanded', 'true')
      fireEvent(window, new Event('afterprint'))
      rerender(layout(mobile))
      act(() => vi.advanceTimersToNextFrame())
      expect(toggle()).toHaveAttribute('aria-expanded', 'true')
      expect(stored().sidebarVisible).toBe(true)
      if (mobile) fireEvent.click(toggle())
      rerender(layout(!mobile))
      expect(toggle()).toHaveAttribute('aria-expanded', String(mobile))
    },
  )
})
