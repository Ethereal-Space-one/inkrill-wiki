import { DIALOG_DELETE_PAGE_CONFIRMATION } from '@/lib/registries'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { PageNode } from '@/lib/api/pages'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import { DEFAULT_PAGE_DISPLAY } from '@/lib/pageDisplay'
import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { act, render as mount, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type React from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TreeNode } from './TreeNode'
import { PinnedPageItem } from './PinnedPageItem'

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (key: string, opts?: { count?: number }) =>
      opts?.count === undefined ? key : `${key}:${opts.count}`,
  }),
}))

vi.mock('@/components/TooltipWrapper', () => ({
  TooltipWrapper: ({ children }: { children: React.ReactNode }) => children,
}))

// The actions menu pulls in a large dependency tree of its own (dropdown
// primitives, favorites, page editor state, etc.). Keep its focus target.
vi.mock('./TreeNodeActionsMenu', () => ({
  default: () => <button type="button">More</button>,
}))

const node: PageNode = {
  id: 'page-1',
  title: 'Getting Started',
  slug: 'getting-started',
  path: 'docs/getting-started',
  version: 'v1',
  parentId: 'docs',
  children: null,
  kind: 'page',
}

const otherNode: PageNode = {
  ...node,
  id: 'page-2',
  title: 'Other Page',
  path: 'docs/other-page',
}

function render(element: React.ReactNode) {
  return mount(element, { wrapper: TooltipProvider })
}

function renderNode(target: PageNode = node) {
  return render(
    <MemoryRouter>
      <TreeNode node={target} />
    </MemoryRouter>,
  )
}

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

  useDialogsStore.setState({ dialogType: null, dialogProps: null })
  useTreeStore.setState({
    activeNodeId: null,
    byId: {},
    openNodeIdSet: {},
    openNodeIds: [],
  })
  useConfigStore.setState({
    pageDisplay: DEFAULT_PAGE_DISPLAY,
    publicAccess: false,
    authDisabled: false,
  })
  useSessionStore.setState({ user: null })
})

describe('TreeNode navigation', () => {
  it('reveals the live parent titles and exact address on keyboard focus', async () => {
    const user = userEvent.setup()
    const grandparent = {
      ...node,
      id: 'docs',
      title: '团队知识',
      parentId: 'root',
    }
    const parent = { ...node, id: 'billing', title: '采购报销' }
    const target = {
      ...node,
      title: '发票申请与退款处理说明',
      parentId: parent.id,
      path: 'docs/billing/faq',
    }
    useTreeStore.setState({
      byId: { docs: grandparent, billing: parent, [node.id]: target },
    })
    renderNode(target)
    await user.tab()
    const hint = await screen.findByTestId('tree-node-details-' + target.id)
    expect(hint).toHaveTextContent(target.title)
    expect(hint).toHaveTextContent('团队知识 / 采购报销')
    expect(hint).toHaveTextContent('/docs/billing/faq')
    act(() =>
      useTreeStore.setState((s) => ({
        byId: { ...s.byId, billing: { ...parent, title: '差旅报销' } },
      })),
    )
    expect(hint).toHaveTextContent('团队知识 / 差旅报销')
    await user.keyboard('{Escape}')
    expect(screen.getByRole('link')).toHaveFocus()
    expect(hint).not.toBeInTheDocument()
  })

  it('expands a section from its keyboard button without following the link', async () => {
    const user = userEvent.setup()
    const section = { ...node, kind: 'section' as const, children: [otherNode] }
    useTreeStore.setState({ activeNodeId: otherNode.id })
    renderNode(section)
    await user.tab()
    const disclosure = screen.getByRole('button', {
      name: 'section.subpagesAriaLabel',
    })
    expect(disclosure).toHaveFocus()
    expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    await user.keyboard('{Enter}')
    expect(disclosure).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: otherNode.title })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('link', { name: node.title })).not.toHaveAttribute(
      'aria-current',
    )
    await user.keyboard(' ')
    expect(disclosure).toHaveAttribute('aria-expanded', 'false')
  })

  it('reveals the row actions for keyboard navigation and hides them after tabbing away', async () => {
    const user = userEvent.setup()
    renderNode()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    await user.tab()
    expect(screen.getByRole('link')).toHaveFocus()
    await user.tab()
    expect(screen.getByTestId('tree-view-action-button-add')).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'More' })).toHaveFocus()
    await user.tab()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('keeps a single touch menu for visible rows, including logged-in viewers', () => {
    useSessionStore.setState({
      user: {
        id: '1',
        username: 'r',
        email: '',
        role: 'viewer',
        totpEnabled: false,
      },
    })
    render(
      <MemoryRouter>
        <TreeNode node={node} touchActions />
        <TreeNode node={otherNode} touchActions inClosedBranch />
        <PinnedPageItem node={node} onUnpin={vi.fn()} />
      </MemoryRouter>,
    )
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'More' })).toBeInTheDocument()
  })

  it('lets public touch readers inspect a full title but offers no modify or unpin actions', async () => {
    useConfigStore.setState({ publicAccess: true })
    render(
      <MemoryRouter>
        <TreeNode node={node} touchActions />
        <PinnedPageItem node={node} onUnpin={vi.fn()} />
      </MemoryRouter>,
    )
    expect(screen.getAllByRole('button')).toHaveLength(1)
    await userEvent.click(screen.getByTestId('tree-view-action-button-details'))
    expect(screen.getByRole('dialog')).toHaveTextContent(node.title)
    expect(screen.getByRole('dialog')).toHaveTextContent(
      '/docs/getting-started',
    )
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })
})

describe('TreeNode delete-target highlight', () => {
  it('has no delete-target styling when no dialog is open', () => {
    renderNode()

    const row = screen.getByTestId(`tree-node-${node.id}`)
    expect(row).not.toHaveAttribute('data-delete-target')
    expect(row.className).not.toContain('tree-node--delete-target')
  })

  it('stays highlighted while the delete confirmation dialog targets this node', () => {
    useDialogsStore.setState({
      dialogType: DIALOG_DELETE_PAGE_CONFIRMATION,
      dialogProps: { pageId: node.id, redirectTo: '/' },
    })

    renderNode()

    const row = screen.getByTestId(`tree-node-${node.id}`)
    expect(row).toHaveAttribute('data-delete-target', 'true')
    expect(row.className).toContain('tree-node--delete-target')
  })

  it('does not highlight a row when the dialog targets a different node', () => {
    useDialogsStore.setState({
      dialogType: DIALOG_DELETE_PAGE_CONFIRMATION,
      dialogProps: { pageId: otherNode.id, redirectTo: '/' },
    })

    renderNode(node)

    const row = screen.getByTestId(`tree-node-${node.id}`)
    expect(row).not.toHaveAttribute('data-delete-target')
    expect(row.className).not.toContain('tree-node--delete-target')
  })

  it('does not highlight the row once the dialog is closed again', () => {
    useDialogsStore.setState({
      dialogType: DIALOG_DELETE_PAGE_CONFIRMATION,
      dialogProps: { pageId: node.id, redirectTo: '/' },
    })
    const { rerender } = renderNode()
    expect(screen.getByTestId(`tree-node-${node.id}`)).toHaveAttribute(
      'data-delete-target',
      'true',
    )

    useDialogsStore.setState({ dialogType: null, dialogProps: null })
    rerender(
      <MemoryRouter>
        <TreeNode node={node} />
      </MemoryRouter>,
    )

    expect(screen.getByTestId(`tree-node-${node.id}`)).not.toHaveAttribute(
      'data-delete-target',
    )
  })
})

describe('TreeNode subpage count', () => {
  const child = (id: string): PageNode => ({
    ...node,
    id,
    path: `docs/${id}`,
    parentId: 'section-1',
  })
  const section = (children: PageNode[] | null): PageNode => ({
    ...node,
    id: 'section-1',
    title: 'Guides',
    path: 'docs/guides',
    kind: 'section',
    children,
  })

  it.each([
    {
      name: 'a section with subpages when the setting is off',
      showSubpageCount: false,
      target: section([child('a'), child('b')]),
    },
    {
      name: 'a page when the setting is on',
      showSubpageCount: true,
      target: node,
    },
  ])('shows no count for $name', ({ showSubpageCount, target }) => {
    useConfigStore.setState({
      pageDisplay: { ...DEFAULT_PAGE_DISPLAY, showSubpageCount },
    })
    renderNode(target)

    expect(
      screen.queryByTestId(`tree-node-subpage-count-${target.id}`),
    ).not.toBeInTheDocument()
  })

  it.each([
    { name: 'two subpages', children: [child('a'), child('b')], want: 2 },
    { name: 'no children array', children: null, want: 0 },
    { name: 'an empty children array', children: [], want: 0 },
  ])(
    'shows the direct subpage count inside the link for $name',
    ({ children, want }) => {
      useConfigStore.setState({
        pageDisplay: { ...DEFAULT_PAGE_DISPLAY, showSubpageCount: true },
      })
      const target = section(children)
      renderNode(target)

      const link = screen.getByTestId(`tree-node-link-${target.id}`)
      const count = within(link).getByTestId(
        `tree-node-subpage-count-${target.id}`,
      )
      expect(within(count).getByText(String(want))).toHaveAttribute(
        'aria-hidden',
        'true',
      )
      expect(
        within(count).getByText(`section.subpageCount:${want}`),
      ).toHaveClass('sr-only')
    },
  )

  it('counts only direct children, not grandchildren', () => {
    useConfigStore.setState({
      pageDisplay: { ...DEFAULT_PAGE_DISPLAY, showSubpageCount: true },
    })
    const nested: PageNode = {
      ...child('nested'),
      kind: 'section',
      children: [child('x'), child('y'), child('z')],
    }
    const target = section([nested])
    renderNode(target)

    expect(
      within(
        screen.getByTestId(`tree-node-subpage-count-${target.id}`),
      ).getByText('1'),
    ).toBeInTheDocument()
  })

  // The tree re-renders memoised rows from fresh store objects; the count
  // must follow a local move (drag and drop) and a turned-on setting
  // without a reload.
  describe('follows store updates', () => {
    const findNode = (n: PageNode | null, id: string): PageNode | null => {
      if (!n) return null
      if (n.id === id) return n
      for (const c of n.children ?? []) {
        const hit = findNode(c, id)
        if (hit) return hit
      }
      return null
    }
    function FromStore({ id }: { id: string }) {
      const n = useTreeStore((s) => findNode(s.tree, id))
      return n ? <TreeNode node={n} /> : null
    }
    const countOf = (id: string) =>
      screen.queryByTestId(`tree-node-subpage-count-${id}`)?.firstChild
        ?.textContent ?? null

    beforeEach(() => {
      const guides = {
        ...section([
          { ...child('a'), parentId: 'guides' },
          { ...child('b'), parentId: 'guides' },
        ]),
        id: 'guides',
        parentId: 'root',
      }
      const target = { ...node, id: 'target', parentId: 'root', kind: 'page' }
      useTreeStore.setState({
        tree: {
          ...node,
          id: 'root',
          kind: 'section',
          parentId: null,
          children: [guides, target as PageNode],
        },
      })
    })

    it('updates both sections when a child moves, and counts a page that became a section', () => {
      useConfigStore.setState({
        pageDisplay: { ...DEFAULT_PAGE_DISPLAY, showSubpageCount: true },
      })
      render(
        <MemoryRouter>
          <FromStore id="guides" />
          <FromStore id="target" />
        </MemoryRouter>,
      )
      expect(countOf('guides')).toBe('2')
      expect(countOf('target')).toBeNull()

      act(() => useTreeStore.getState().moveNodeLocally('a', 'target', 0))

      expect(countOf('guides')).toBe('1')
      expect(countOf('target')).toBe('1')
    })

    it('appears and disappears when the setting changes while the tree is shown', () => {
      render(
        <MemoryRouter>
          <FromStore id="guides" />
        </MemoryRouter>,
      )
      expect(countOf('guides')).toBeNull()

      act(() =>
        useConfigStore.setState({
          pageDisplay: { ...DEFAULT_PAGE_DISPLAY, showSubpageCount: true },
        }),
      )
      expect(countOf('guides')).toBe('2')

      act(() => useConfigStore.setState({ pageDisplay: DEFAULT_PAGE_DISPLAY }))
      expect(countOf('guides')).toBeNull()
    })
  })
})
