import { TooltipProvider } from '@/components/ui/tooltip'
import Sidebar from '@/features/sidebar/Sidebar'
import { useDialogsStore } from '@/stores/dialogs'
import { useHotKeysStore } from '@/stores/hotkeys'
import { useSidebarStore } from '@/stores/sidebar'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select'
import { HotKeyHandler } from './HotKeyHandler'

vi.mock('@/features/tree/TreeView', () => ({
  default: () => <div data-testid="tree-view-stub" />,
}))

vi.mock('@/lib/api/tags', () => ({
  fetchTags: vi.fn().mockResolvedValue([]),
}))

vi.hoisted(() => {
  const store = new Map<string, string>()
  const localStorage = {
    get length() {
      return store.size
    },
    clear: () => {
      store.clear()
    },
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key)
    },
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
  }

  Object.defineProperty(globalThis, 'localStorage', {
    value: localStorage,
    configurable: true,
  })
})

function renderApp() {
  render(
    <MemoryRouter initialEntries={['/docs/getting-started']}>
      <TooltipProvider>
        <HotKeyHandler />
        <Sidebar />
      </TooltipProvider>
    </MemoryRouter>,
  )
}

describe('HotKeyHandler', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation(() => ({
      matches: false,
      media: '(max-width: 767px)',
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))

    useSidebarStore.setState({ sidebarVisible: true, sidebarMode: 'search' })
    useHotKeysStore.setState({ registeredHotkeys: {} })
    useDialogsStore.setState({ dialogType: null, dialogProps: null })
  })

  it('lets the open role selector handle Enter and Escape before the dialog', async () => {
    // Radix scrolls the selected option into view when the portal opens.
    window.HTMLElement.prototype.scrollIntoView = vi.fn()
    const user = userEvent.setup({ delay: null })
    const confirm = vi.fn()
    const cancel = vi.fn()
    const onChange = vi.fn()
    useDialogsStore.setState({ dialogType: 'user-form' })
    const { registerHotkey } = useHotKeysStore.getState()
    registerHotkey({
      keyCombo: 'Enter',
      mode: ['dialog'],
      enabled: true,
      action: confirm,
    })
    registerHotkey({
      keyCombo: 'Escape',
      mode: ['dialog'],
      enabled: true,
      action: cancel,
    })
    render(
      <MemoryRouter>
        <HotKeyHandler />
        <input aria-label="Name" data-allow-hotkeys="Enter" />
        <Select defaultValue="viewer" onValueChange={onChange}>
          <SelectTrigger aria-label="Role">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="viewer">Viewer</SelectItem>
            <SelectItem value="editor">Editor</SelectItem>
          </SelectContent>
        </Select>
      </MemoryRouter>,
    )

    const trigger = screen.getByRole('combobox')
    trigger.focus()
    await user.keyboard('{Enter}')
    const editor = await screen.findByRole('option', { name: 'Editor' })
    await user.keyboard('{ArrowDown}')
    await waitFor(() => expect(editor).toHaveFocus())
    await user.keyboard('{Enter}')
    expect(confirm).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenCalledWith('editor')
    await waitFor(() => expect(trigger).toHaveFocus())

    await user.keyboard('{Enter}')
    await waitFor(() =>
      expect(screen.getByRole('option', { name: 'Editor' })).toHaveFocus(),
    )
    await user.keyboard('{Escape}')
    expect(cancel).not.toHaveBeenCalled()
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await user.keyboard('{Escape}')
    expect(cancel).toHaveBeenCalledTimes(1)
    screen.getByRole('textbox').focus()
    await user.keyboard('{Shift>}{Enter}{/Shift}')
    expect(confirm).not.toHaveBeenCalled()
    await user.keyboard('{Enter}')
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('registers the keydown listener in the capture phase', () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    render(
      <MemoryRouter initialEntries={['/docs/getting-started']}>
        <HotKeyHandler />
      </MemoryRouter>,
    )
    expect(addSpy).toHaveBeenCalledWith('keydown', expect.any(Function), true)
    addSpy.mockRestore()
  })

  it('prevents the default browser action for Ctrl+Alt+P when registered', () => {
    const action = vi.fn()
    useHotKeysStore.getState().registerHotkey({
      keyCombo: 'Mod+Alt+KeyP',
      enabled: true,
      mode: ['view'],
      action,
    })

    render(
      <MemoryRouter initialEntries={['/docs/getting-started']}>
        <HotKeyHandler />
      </MemoryRouter>,
    )

    const event = new KeyboardEvent('keydown', {
      key: 'p',
      code: 'KeyP',
      ctrlKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(event)

    expect(action).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(true)
  })

  it('switches to the Explorer panel on Ctrl+Shift+E while the search field is focused', async () => {
    renderApp()

    const searchInput = await screen.findByTestId('search-input')
    searchInput.focus()
    expect(searchInput).toHaveFocus()

    fireEvent.keyDown(searchInput, {
      key: 'e',
      code: 'KeyE',
      ctrlKey: true,
      shiftKey: true,
    })

    await waitFor(() => {
      expect(useSidebarStore.getState().sidebarMode).toBe('tree')
    })
  })
})
