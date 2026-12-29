import '@/lib/i18n'
import { DialogManager } from '@/components/DialogManager'
import { HotKeyHandler } from '@/components/HotKeyHandler'
import { usePageOrganization } from '@/features/page/usePageOrganization'
import type { PageNode } from '@/lib/api/pages'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import { MemoryRouter } from 'react-router'
import { returnToPageActions } from './returnToPageActions'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useToolbarActions } from '@/features/viewer/useToolbarActions'
import { useViewerStore } from '@/features/viewer/viewer'
import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { Toolbar } from './Toolbar'
import { useToolbarStore } from './toolbarStore'

vi.mock('@/lib/useIsMobile', () => ({ useIsMobile: () => false }))
vi.mock('@/lib/useAppMode', () => ({ useAppMode: () => 'view' }))

const editor = {
  id: 'editor',
  username: 'editor',
  role: 'editor',
  email: '',
  totpEnabled: false,
} as const
const actions = {
  pageKind: 'page',
  printPage: vi.fn(),
  editPage: vi.fn(),
  showHistory: vi.fn(),
  canOpenHistory: true,
  findInPreview: vi.fn(),
  showPermalink: vi.fn(),
  deletePage: vi.fn(),
  copyPage: vi.fn(),
  isPinned: false,
  onPinToggle: vi.fn(),
} as const

const node: PageNode = {
  id: 'a',
  kind: 'page',
  title: 'Title',
  path: 'a',
  slug: 'a',
  version: '1',
  parentId: 'root',
  children: [
    {
      id: 'b',
      kind: 'page',
      title: 'Child',
      path: 'a/b',
      slug: 'b',
      version: '1',
      children: null,
    },
  ],
}
const tree: PageNode = {
  id: 'root',
  kind: 'section',
  title: 'Root',
  path: '',
  slug: '',
  version: '1',
  children: [node],
}

beforeEach(() => {
  useTreeStore.setState({ tree, byId: { root: tree, a: node } })
  useDialogsStore.setState({ dialogType: null, dialogProps: null })
  useSessionStore.setState({ user: editor })
  useConfigStore.setState({ enableRevision: true, publicAccess: true })
  useViewerStore.setState({
    page: {
      id: 'a',
      slug: 'a',
      path: 'a',
      kind: 'page',
      content: '',
      version: '1',
      title: 'a',
    },
    documentTools: {
      id: 'a',
      open: vi.fn(),
      focusEditor: vi.fn(),
      refreshMetadata: vi.fn(),
    },
  })
})

function DocumentActions({
  compact = false,
  inline = true,
}: {
  compact?: boolean
  inline?: boolean
}) {
  useToolbarActions({ ...actions, ...usePageOrganization(node), inline })
  return (
    <TooltipProvider>
      <div className="app-layout__page-actions">
        <Toolbar compact={compact} />
      </div>
      <button>After</button>
    </TooltipProvider>
  )
}

const more = () => screen.getByTestId('toolbar-overflow-button')
const share = () => screen.getByTestId('page-permalink-button')
const find = () => screen.getByTestId('live-find-button')

it.each([true, false])(
  'places each available action exactly once in stable groups, compact=%s',
  async (compact) => {
    const user = userEvent.setup()
    render(<DocumentActions compact={compact} />)
    const primary = ['page-permalink', 'live-find']
    const rest = [
      'live-preview',
      'live-source',
      'live-details',
      'page-history',
      'rename-page',
      'copy-page',
      'move-page',
      'sort-children',
      'pin-page',
      'live-download',
      'print-page',
      'delete-page',
    ]
    const toolbar = screen.getByRole('toolbar')
    expect(
      Array.from(toolbar.querySelectorAll('button'), (b) => b.dataset.testid),
    ).toEqual([
      ...(compact ? [] : primary.map((id) => id + '-button')),
      'toolbar-overflow-button',
    ])
    await user.click(more())
    const items = screen.getAllByRole('menuitem')
    expect(items.map((el) => el.dataset.testid)).toEqual(
      [...(compact ? primary : []), ...rest].map((id) => id + '-menu-item'),
    )
    expect(
      items
        .filter(
          (el) =>
            el.previousElementSibling?.getAttribute('role') === 'separator',
        )
        .map((el) => el.dataset.testid),
    ).toEqual([
      'rename-page-menu-item',
      'live-download-menu-item',
      'delete-page-menu-item',
    ])
    await user.click(screen.getByTestId('live-source-menu-item'))
    expect(useViewerStore.getState().documentTools?.open).toHaveBeenCalledWith(
      'source',
    )
  },
)

it('offers a single tab stop without intercepting IME, shortcuts or portalled menu keys', async () => {
  const user = userEvent.setup()
  render(<DocumentActions />)
  await user.tab()
  expect(share()).toHaveFocus()
  fireEvent.keyDown(share(), { key: 'ArrowRight', isComposing: true })
  fireEvent.keyDown(share(), { key: 'End', ctrlKey: true })
  expect(share()).toHaveFocus()
  await user.keyboard('{ArrowRight}')
  expect(find()).toHaveFocus()
  await user.tab()
  expect(screen.getByText('After')).toHaveFocus()
  await user.tab({ shift: true })
  expect(find()).toHaveFocus()
  await user.keyboard('{End}')
  expect(more()).toHaveFocus()
  await user.keyboard('{Home}')
  expect(share()).toHaveFocus()
  await user.keyboard('{ArrowLeft}{Enter}')
  await waitFor(() =>
    expect(screen.getByTestId('live-preview-menu-item')).toHaveFocus(),
  )
  await user.keyboard('{End}')
  await waitFor(() =>
    expect(screen.getByTestId('delete-page-menu-item')).toHaveFocus(),
  )
  await user.tab()
  await waitFor(() => expect(more()).toHaveFocus())
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
})

it('hands focus to More on overflow, without stealing focus from elsewhere', async () => {
  const user = userEvent.setup()
  const { rerender } = render(<DocumentActions />)
  await user.tab()
  await user.keyboard('{ArrowRight}')
  expect(find()).toHaveFocus()
  rerender(<DocumentActions compact />)
  expect(more()).toHaveFocus()
  await user.keyboard('{Enter}')
  await waitFor(() =>
    expect(screen.getByTestId('page-permalink-menu-item')).toHaveFocus(),
  )
  rerender(<DocumentActions />)
  await waitFor(() => expect(more()).toHaveFocus())
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(more()).toHaveAttribute('tabindex', '0')
  await user.click(screen.getByText('After'))
  rerender(<DocumentActions compact />)
  expect(screen.getByText('After')).toHaveFocus()
})

it('skips disabled tools for another document, then drops all actions on permission loss', async () => {
  useViewerStore.setState({
    documentTools: {
      id: 'other',
      open: vi.fn(),
      focusEditor: vi.fn(),
      refreshMetadata: vi.fn(),
    },
  })
  const user = userEvent.setup()
  render(<DocumentActions />)
  expect(find()).toBeDisabled()
  await user.tab()
  await user.keyboard('{ArrowRight}')
  expect(more()).toHaveFocus()
  await user.click(more())
  expect(screen.getByTestId('live-source-menu-item')).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  act(() => useSessionStore.setState({ user: { ...editor, role: 'viewer' } }))
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(useToolbarStore.getState().buttons.map((b) => b.id)).toEqual([
    'page-permalink',
    'live-find',
    'page-history',
    'print-page',
  ])
  await user.click(find())
  expect(actions.findInPreview).toHaveBeenCalledOnce()
  await user.click(more())
  expect(screen.queryByTestId('delete-page-menu-item')).not.toBeInTheDocument()
  await user.click(screen.getByTestId('page-history-menu-item'))
  expect(actions.showHistory).toHaveBeenCalledWith(true)
})

it('keeps standalone editing and history available without inline commands', async () => {
  const user = userEvent.setup()
  render(<DocumentActions inline={false} />)
  expect(screen.getByTestId('edit-page-button')).toBeEnabled()
  expect(share()).toBeEnabled()
  await user.click(more())
  expect(screen.getByTestId('page-history-menu-item')).toBeInTheDocument()
  expect(screen.queryAllByTestId(/^live-/)).toHaveLength(0)
})

it.each(['rename-page', 'move-page', 'sort-children'])(
  'returns to More after closing the %s dialog from the page menu',
  async (action) => {
    Element.prototype.scrollIntoView = vi.fn()
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <HotKeyHandler />
        <DocumentActions />
        <DialogManager />
      </MemoryRouter>,
    )
    await user.click(more())
    await user.click(screen.getByTestId(action + '-menu-item'))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() =>
      expect(dialog).toContainElement(document.activeElement as HTMLElement),
    )
    await user.keyboard('{Escape}')
    await waitFor(() => expect(more()).toHaveFocus())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  },
)

it('does not move focus away from a later action or a new popup', async () => {
  const user = userEvent.setup()
  render(<DocumentActions />)
  const after = screen.getByText('After')
  await user.click(after)
  returnToPageActions(new Event('close'))
  expect(after).toHaveFocus()
  after.blur()
  render(<div role="dialog" data-state="open" />)
  returnToPageActions(new Event('close'))
  expect(more()).not.toHaveFocus()
})
