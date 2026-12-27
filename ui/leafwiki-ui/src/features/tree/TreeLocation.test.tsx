import { TooltipProvider } from '@/components/ui/tooltip'
import type { PageNode } from '@/lib/api/pages'
import { useConfigStore } from '@/stores/config'
import { useSidebarPanelsStore } from '@/stores/sidebarPanels'
import { useTreeStore } from '@/stores/tree'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import TreeView from './TreeView'

const page: PageNode = {
  id: 'page',
  path: 'manual/intro',
  slug: 'intro',
  parentId: 'manual',
  title: '入门',
  version: '1',
  kind: 'page',
  children: null,
}
const section: PageNode = {
  id: 'manual',
  path: 'manual',
  slug: 'manual',
  parentId: 'root',
  title: '操作手册',
  version: '1',
  kind: 'section',
  children: [page],
}
const root: PageNode = {
  id: 'root',
  path: '',
  slug: '',
  title: '',
  version: '1',
  kind: 'section',
  children: [section],
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('reveals once without stealing focus, preserves a manual fold and scroll, then explicitly locates the document', async () => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  useConfigStore.setState({ publicAccess: true, authDisabled: false })
  useTreeStore.setState({
    tree: root,
    loading: false,
    error: null,
    activeNodeId: null,
    openNodeIdSet: {},
    openNodeIds: [],
    pinnedPages: [],
    byId: { root, manual: section, page },
    byPath: { manual: section, [page.path]: page },
  })
  useSidebarPanelsStore.setState({ openSections: ['pages'] })
  const app = (active: boolean) => (
    <MemoryRouter initialEntries={['/manual/intro']}>
      <TooltipProvider>
        <button>Elsewhere</button>
        <div data-tree-scroll data-testid="scroll">
          <TreeView active={active} />
        </div>
      </TooltipProvider>
    </MemoryRouter>
  )
  const { rerender } = render(app(false))
  const outside = screen.getByText('Elsewhere')
  outside.focus()
  const scroll = screen.getByTestId('scroll')
  const link = screen.getByTestId('tree-node-link-page')
  expect(link).toHaveAttribute('aria-current', 'page')
  expect(useTreeStore.getState().isNodeOpen('manual')).toBe(true)
  const rowRect = new DOMRect(0, 600, 200, 36)
  // The link is remounted when its folded ancestor is opened again.
  vi.spyOn(HTMLAnchorElement.prototype, 'getClientRects').mockReturnValue([
    rowRect,
  ] as unknown as DOMRectList)
  vi.spyOn(
    HTMLAnchorElement.prototype,
    'getBoundingClientRect',
  ).mockReturnValue(rowRect)
  vi.spyOn(scroll, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 220, 400),
  )
  rerender(app(true))
  await waitFor(() => expect(scroll.scrollTop).toBe(418))
  expect(outside).toHaveFocus()
  scroll.scrollTop = 20
  act(() => useTreeStore.getState().collapseAll())
  act(() => useTreeStore.setState({ tree: { ...root } }))
  rerender(app(false))
  rerender(app(true))
  await new Promise(requestAnimationFrame)
  expect(scroll.scrollTop).toBe(20)
  expect(useTreeStore.getState().isNodeOpen('manual')).toBe(false)
  act(() => useSidebarPanelsStore.setState({ openSections: [] }))
  fireEvent.click(screen.getByTestId('tree-view-action-button-locate'))
  await waitFor(() =>
    expect(screen.getByTestId('tree-node-link-page')).toHaveFocus(),
  )
  expect(useTreeStore.getState().isNodeOpen('manual')).toBe(true)
  expect(useSidebarPanelsStore.getState().openSections).toContain('pages')
  expect(scroll.scrollTop).toBeGreaterThan(20)
})
