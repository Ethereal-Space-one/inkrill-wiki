import {
  createPage,
  suggestSlug,
  NODE_KIND_SECTION,
  type Page,
  type PageNode,
} from '@/lib/api/pages'
import { normalizeHotkeyCombo } from '@/lib/hotkeys'
import { DIALOG_ADD_PAGE } from '@/lib/registries'
import { buildEditUrl } from '@/lib/routePath'
import { useConfigStore } from '@/stores/config'
import { toast } from 'sonner'
import { useDialogsStore } from '@/stores/dialogs'
import { useHotKeysStore } from '@/stores/hotkeys'
import { useTreeStore } from '@/stores/tree'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { AddPageDialog } from './AddPageDialog'

const navigateMock = vi.fn()
vi.mock('react-router', () => ({
  useNavigate: () => navigateMock,
}))

vi.mock('@/lib/api/pages', async () => {
  const actual =
    await vi.importActual<typeof import('@/lib/api/pages')>('@/lib/api/pages')
  return {
    ...actual,
    createPage: vi.fn(),
    suggestSlug: vi.fn(),
  }
})

describe('AddPageDialog', () => {
  const callOrder: string[] = []

  beforeEach(() => {
    vi.clearAllMocks()
    useConfigStore.setState({ enableInlineEditing: false })
    vi.mocked(suggestSlug).mockResolvedValue('my-page')
    callOrder.length = 0
    useHotKeysStore.setState({ registeredHotkeys: {} })

    navigateMock.mockImplementation(() => {
      callOrder.push('navigate')
    })

    useDialogsStore.setState({
      dialogType: DIALOG_ADD_PAGE,
      dialogProps: null,
      closeDialog: () => {
        callOrder.push('closeDialog')
        useDialogsStore.setState({ dialogType: null, dialogProps: null })
      },
    })

    useTreeStore.setState({
      reloadTree: vi.fn().mockResolvedValue(undefined),
      getPathById: () => '',
    })

    vi.mocked(createPage).mockResolvedValue({
      id: 'created',
      createdVersion: 'initial',
      path: 'my-page',
      version: 'initial',
      slug: 'my-page',
      title: 'My Page',
      content: '# My Page\n',
      kind: 'page',
    })
  })

  it('closes the dialog before navigating to the newly created page', async () => {
    const user = userEvent.setup()
    render(<AddPageDialog parentId="" />)

    await user.type(screen.getByTestId('add-page-title-input'), 'My Page')
    await user.click(screen.getByTestId('add-page-address-toggle'))
    await user.type(screen.getByTestId('add-page-slug-input'), 'my-page')

    await user.click(screen.getByTestId('add-page-dialog-button-confirm'))

    const firstCloseIndex = callOrder.indexOf('closeDialog')
    const navigateIndex = callOrder.indexOf('navigate')

    expect(firstCloseIndex).toBeGreaterThanOrEqual(0)
    expect(navigateIndex).toBeGreaterThanOrEqual(0)
    // Closing before navigating avoids a render race between the route
    // transition and the dialog's own close/exit-animation state, which
    // otherwise causes the dialog to visibly flash back open once (#flicker).
    expect(firstCloseIndex).toBeLessThan(navigateIndex)
  })

  it('follows the created ID even if a parent moved before the tree refreshed', async () => {
    useTreeStore.setState({
      getPathById: (id) => (id === 'created' ? 'new/my-page' : 'old'),
    })
    const user = userEvent.setup()
    render(<AddPageDialog parentId="parent" />)
    await user.type(screen.getByTestId('add-page-title-input'), 'My Page')
    await user.click(screen.getByTestId('add-page-address-toggle'))
    await user.type(screen.getByTestId('add-page-slug-input'), 'my-page')
    await pressEnter()
    expect(navigateMock).toHaveBeenCalledWith('/e/new/my-page')
  })

  it('does not navigate or close a new dialog if a previous request finishes late', async () => {
    const user = userEvent.setup()
    render(<AddPageDialog parentId="" />)
    await user.type(screen.getByTestId('add-page-title-input'), 'My Page')
    await user.click(screen.getByTestId('add-page-address-toggle'))
    await user.type(screen.getByTestId('add-page-slug-input'), 'my-page')
    vi.mocked(createPage).mockImplementationOnce(async () => {
      useDialogsStore
        .getState()
        .openDialog(DIALOG_ADD_PAGE, { parentId: 'next' })
      return { id: 'created', path: 'my-page' } as Page
    })
    await pressEnter()
    expect(navigateMock).not.toHaveBeenCalled()
    expect(useDialogsStore.getState().dialogProps).toEqual({ parentId: 'next' })
  })

  // The Enter key runs the dialog's 'dialog.confirm' hotkey, which the global
  // key handler in AppLayout dispatches; the test calls it the same way.
  async function pressEnter() {
    const hotkey = useHotKeysStore
      .getState()
      .registeredHotkeys[normalizeHotkeyCombo('Enter')].at(-1)!
    await act(async () => {
      await hotkey.action()
    })
  }

  function setupDestinations() {
    const parent: PageNode = {
      id: 'manual',
      title: 'Manual',
      path: 'manual',
      slug: 'manual',
      kind: 'page',
      children: null,
      version: '1',
    }
    const previous = useTreeStore.getState()
    const scroll = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = vi.fn()
    useTreeStore.setState({
      tree: {
        ...parent,
        id: 'root',
        kind: 'section',
        path: '',
        children: [parent],
      },
      byId: { manual: parent },
      getPathById: (id) => useTreeStore.getState().byId[id]?.path ?? null,
    })
    onTestFinished(() => {
      Element.prototype.scrollIntoView = scroll
      useTreeStore.setState(previous)
    })
  }

  it('does not reuse a suggested address from the previous location', async () => {
    setupDestinations()
    vi.mocked(suggestSlug).mockImplementation(async (id) =>
      id ? 'intro-1' : 'intro',
    )
    const user = userEvent.setup()
    render(<AddPageDialog parentId="" />)
    await user.type(screen.getByTestId('add-page-title-input'), 'Intro')
    await screen.findByText('/intro')
    await user.click(screen.getByTestId('add-page-change-parent'))
    await pressEnter()
    expect(createPage).not.toHaveBeenCalled()
    await user.type(screen.getByRole('combobox'), 'Manual{Enter}')
    expect(screen.getByTestId('add-page-conversion')).toBeVisible()
    await pressEnter()
    expect(createPage).toHaveBeenCalledWith(
      expect.objectContaining({ parentId: 'manual', slug: 'intro-1' }),
    )
  })

  it('keeps a manual address and never falls back silently when the parent disappears', async () => {
    setupDestinations()
    const user = userEvent.setup()
    render(<AddPageDialog parentId="manual" nodeKind={NODE_KIND_SECTION} />)
    await user.type(screen.getByTestId('add-page-title-input'), 'Instructions')
    await user.click(screen.getByTestId('add-page-address-toggle'))
    const input = screen.getByTestId('add-page-slug-input')
    await user.clear(input)
    await user.type(input, 'custom-name')
    act(() =>
      useTreeStore.setState({
        byId: {},
        tree: { ...useTreeStore.getState().tree!, children: [] },
      }),
    )
    expect(screen.getByRole('alert')).toBeVisible()
    await pressEnter()
    expect(createPage).not.toHaveBeenCalled()
    await user.click(screen.getByTestId('add-page-change-parent'))
    await user.click(screen.getByRole('option'))
    expect(screen.queryByTestId('add-page-conversion')).toBeNull()
    expect(input).toHaveValue('custom-name')
    await pressEnter()
    expect(createPage).toHaveBeenCalledWith(
      expect.objectContaining({
        parentId: '',
        slug: 'custom-name',
        kind: NODE_KIND_SECTION,
      }),
    )
  })

  it('opens the new page by ID even when Enter beats address generation', async () => {
    useConfigStore.setState({ enableInlineEditing: true })
    const user = userEvent.setup()
    render(<AddPageDialog parentId="" />)
    expect(screen.getByTestId('add-page-address-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await user.type(screen.getByTestId('add-page-title-input'), 'My Page')
    await pressEnter()
    expect(createPage).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'My Page', slug: 'my-page' }),
    )
    expect(navigateMock).toHaveBeenCalledWith('/my-page', {
      state: expect.objectContaining({
        leafwikiCreatedPageId: 'created',
        leafwikiCreatedPageVersion: 'initial',
        leafwikiVisitId: expect.any(String),
      }),
    })
  })

  it('does not create a page if its dialog closed during address generation', async () => {
    const user = userEvent.setup()
    render(<AddPageDialog parentId="" />)
    await user.type(screen.getByTestId('add-page-title-input'), 'My Page')
    vi.mocked(suggestSlug).mockImplementationOnce(async () => {
      useDialogsStore.getState().closeDialog()
      return 'my-page'
    })
    await pressEnter()
    expect(createPage).not.toHaveBeenCalled()
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('stays on the current page and resolves a later open action by ID', async () => {
    const success = vi.spyOn(toast, 'success')
    const user = userEvent.setup()
    render(<AddPageDialog parentId="" />)
    await user.type(screen.getByTestId('add-page-title-input'), 'My Page')
    await user.click(screen.getByTestId('add-page-dialog-button-no-redirect'))
    expect(navigateMock).not.toHaveBeenCalled()
    expect(callOrder).toContain('closeDialog')
    const action = success.mock.calls.at(-1)?.[1]?.action
    if (!action || typeof action !== 'object' || !('onClick' in action)) {
      throw new Error('Missing open-page action')
    }
    useTreeStore.setState({
      getPathById: (id) => (id === 'created' ? 'moved/my-page' : ''),
    })
    const { getByTestId } = render(
      <button data-testid="toast-action" onClick={action.onClick}>
        {action.label}
      </button>,
    )
    await user.click(getByTestId('toast-action'))
    expect(navigateMock).toHaveBeenCalledWith('/e/moved/my-page')
    success.mockRestore()
  })

  // #1562
  it('creates a section on Enter without opening it, like the Create button', async () => {
    const user = userEvent.setup()
    render(<AddPageDialog parentId="" nodeKind={NODE_KIND_SECTION} />)

    await user.type(screen.getByTestId('add-page-title-input'), 'My Section')
    await user.click(screen.getByTestId('add-page-address-toggle'))
    await user.type(screen.getByTestId('add-page-slug-input'), 'my-section')
    await pressEnter()

    expect(createPage).toHaveBeenCalledWith(
      expect.objectContaining({ slug: 'my-section', kind: NODE_KIND_SECTION }),
    )
    expect(callOrder).toContain('closeDialog')
    expect(navigateMock).not.toHaveBeenCalled()
  })

  it('creates a page on Enter and opens it in the editor', async () => {
    const user = userEvent.setup()
    render(<AddPageDialog parentId="" />)

    await user.type(screen.getByTestId('add-page-title-input'), 'My Page')
    await user.click(screen.getByTestId('add-page-address-toggle'))
    await user.type(screen.getByTestId('add-page-slug-input'), 'my-page')
    await pressEnter()

    expect(navigateMock).toHaveBeenCalledWith(buildEditUrl('my-page'))
  })
})
