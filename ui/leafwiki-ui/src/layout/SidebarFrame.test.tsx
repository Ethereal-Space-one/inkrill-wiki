import '@/lib/i18n'
import { useSidebarStore } from '@/stores/sidebar'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SidebarFrame } from './SidebarFrame'

vi.mock('@/lib/registries', () => ({ SIDEBAR_TREE_PANEL_ID: 'tree' }))

function Layout({ visible = true, isMobile = false }) {
  const toggle = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={toggle}>Menu</button>
      <SidebarFrame visible={visible} isMobile={isMobile} toggleRef={toggle}>
        <input aria-label="Page name" />
      </SidebarFrame>
    </>
  )
}

function viewport(width: number) {
  vi.stubGlobal('innerWidth', width)
  fireEvent(window, new Event('resize'))
}

describe('sidebar width', () => {
  beforeEach(() => {
    useSidebarStore.setState(useSidebarStore.getInitialState())
    viewport(1280)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('is reachable by Tab and uses unmodified navigation keys only', async () => {
    const user = userEvent.setup()
    render(<Layout />)
    const grip = screen.getByRole('separator', { name: 'Resize sidebar' })
    screen.getByText('Menu').focus()
    await user.tab()
    expect(grip).toHaveFocus()
    expect(grip).toHaveAttribute('aria-valuenow', '345')
    await user.keyboard('{ArrowRight}')
    expect(grip).toHaveAttribute('aria-valuetext', '355 px')
    expect(fireEvent.keyDown(grip, { key: 'ArrowLeft', altKey: true })).toBe(
      true,
    )
    expect(fireEvent.keyDown(grip, { key: 'Home', isComposing: true })).toBe(
      true,
    )
    expect(fireEvent.keyDown(grip, { key: 'End', ctrlKey: true })).toBe(true)
    expect(useSidebarStore.getState().sidebarWidth).toBe(355)
    await user.keyboard('{Home}{ArrowLeft}')
    expect(grip).toHaveAttribute('aria-valuenow', '220')
    await user.keyboard('{End}{ArrowRight}')
    expect(grip).toHaveAttribute('aria-valuenow', '800')
    await user.tab()
    expect(screen.getByRole('textbox')).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(useSidebarStore.getState().sidebarWidth).toBe(800)
  })

  it('narrows the default tree on tablets without persisting a temporary width', () => {
    render(<Layout />)
    const grip = screen.getByRole('separator')
    viewport(820)
    expect(grip).toHaveAttribute('aria-valuenow', '220')
    expect(useSidebarStore.getState().sidebarWidth).toBe(345)
    viewport(1280)
    expect(grip).toHaveAttribute('aria-valuenow', '345')
    viewport(820)
    fireEvent.keyDown(grip, { key: 'ArrowRight' })
    expect(grip).toHaveAttribute('aria-valuenow', '230')
    viewport(1280)
    expect(grip).toHaveAttribute('aria-valuenow', '230')
    fireEvent.mouseDown(grip, { clientX: 230 })
    fireEvent.mouseMove(document, { clientX: 345 })
    fireEvent.mouseUp(document)
    viewport(820)
    expect(grip).toHaveAttribute('aria-valuenow', '345')
  })

  it('reserves space for the article without overwriting a wider preference', () => {
    useSidebarStore.getState().setSidebarWidth(700)
    render(<Layout />)
    const grip = screen.getByRole('separator')
    viewport(800)
    expect(grip).toHaveAttribute('aria-valuemax', '480')
    expect(grip).toHaveAttribute('aria-valuenow', '480')
    fireEvent.keyDown(grip, { key: 'ArrowRight' })
    viewport(1280)
    expect(grip).toHaveAttribute('aria-valuenow', '700')
    viewport(800)
    fireEvent.keyDown(grip, { key: 'ArrowLeft' })
    expect(useSidebarStore.getState().sidebarWidth).toBe(470)
    expect(document.getElementById('sidebar-panel')).toHaveStyle({
      width: '470px',
    })
  })

  it('previews a drag, saves on release and cancels when the sidebar closes', () => {
    const { rerender } = render(<Layout />)
    const grip = screen.getByRole('separator')
    fireEvent.mouseDown(grip, { clientX: 343 })
    fireEvent.mouseMove(document, { clientX: 380 })
    expect(grip).toHaveAttribute('aria-valuenow', '382')
    expect(useSidebarStore.getState().sidebarWidth).toBe(345)
    fireEvent.mouseUp(document)
    expect(useSidebarStore.getState().sidebarWidth).toBe(382)
    fireEvent.mouseDown(grip, { clientX: 380 })
    fireEvent.mouseMove(document, { clientX: 0 })
    expect(grip).toHaveAttribute('aria-valuenow', '220')
    rerender(<Layout visible={false} />)
    fireEvent.mouseUp(document)
    expect(screen.queryByRole('separator')).toBeNull()
    expect(useSidebarStore.getState().sidebarWidth).toBe(382)
  })

  it('returns focus to the toggle when switching to mobile without a separator', () => {
    const { rerender } = render(<Layout />)
    screen.getByRole('separator').focus()
    rerender(<Layout isMobile />)
    expect(screen.getByText('Menu')).toHaveFocus()
    expect(screen.queryByRole('separator')).toBeNull()
    expect(document.getElementById('sidebar-panel')).toHaveStyle({
      width: '320px',
    })
  })
})
