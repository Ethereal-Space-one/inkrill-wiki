import { ApiLocalizedError } from '@/lib/api/errors'
import type { PageNode } from '@/lib/api/pages'
import { useConfigStore } from '@/stores/config'
import { useResyncStore } from '@/stores/resync'
import { useSessionStore } from '@/stores/session'
import { useTreeStore } from '@/stores/tree'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type React from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RetryIndexButton } from './RetryIndexButton'
import TreeView from './TreeView'

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (key: string, counts?: { indexed: number; failed: number }) =>
      key === 'toolbar.indexPartial'
        ? `${key} ${counts?.indexed}/${counts?.failed}`
        : key,
  }),
}))

vi.mock('@/components/TooltipWrapper', () => ({
  TooltipWrapper: ({ children }: { children: React.ReactNode }) => children,
}))

vi.mock('@/components/ui/accordion', () => ({
  Accordion: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}))

vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuItem: ({
    children,
    onClick,
  }: {
    children: React.ReactNode
    onClick?: () => void
  }) => <button onClick={onClick}>{children}</button>,
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}))

vi.mock('@/features/sidebar/SidebarAccordionSection', () => ({
  SidebarAccordionSection: ({
    children,
    actions,
  }: {
    children: React.ReactNode
    actions?: React.ReactNode
  }) => (
    <div>
      <div>{actions}</div>
      <div>{children}</div>
    </div>
  ),
}))

vi.mock('@/features/favorites/FavoritesSection', () => ({
  FavoritesSection: () => <div />,
}))

vi.mock('./PinnedSection', () => ({
  PinnedSection: () => <div />,
}))

vi.mock('./TreeDnd', () => ({
  TreeDndProvider: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}))

vi.mock('./TreeNode', () => ({
  TreeNode: () => <div />,
}))

const { triggerPullMock, triggerResyncMock, getResyncStatusMock, toastMock } =
  vi.hoisted(() => ({
    triggerPullMock: vi.fn(),
    triggerResyncMock: vi.fn(),
    getResyncStatusMock: vi.fn(),
    toastMock: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  }))

vi.mock('@/lib/api/backup', () => ({
  triggerPull: () => triggerPullMock(),
}))

vi.mock('@/lib/api/resync', () => ({
  triggerResync: () => triggerResyncMock(),
  getResyncStatus: () => getResyncStatusMock(),
}))

vi.mock('@/lib/sleep', () => ({
  sleep: () => Promise.resolve(),
}))

vi.mock('sonner', () => ({ toast: toastMock }))

const admin = {
  id: '1',
  username: 'admin',
  email: 'admin@example.com',
  role: 'admin',
  totpEnabled: false,
} as const

const rootNode: PageNode = {
  id: 'root',
  title: 'root',
  slug: '',
  path: '',
  version: '1',
  children: [],
  kind: 'section',
}

function renderTreeView() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <TreeView />
    </MemoryRouter>,
  )
}

describe('TreeView explorer refresh button', () => {
  beforeEach(() => {
    triggerPullMock.mockReset().mockResolvedValue(undefined)
    triggerResyncMock.mockReset().mockResolvedValue(undefined)
    getResyncStatusMock
      .mockReset()
      .mockResolvedValue({ running: false, phase: null, done: true })
    toastMock.success.mockReset()
    toastMock.error.mockReset()
    toastMock.info.mockReset()

    useTreeStore.setState({
      tree: rootNode,
      loading: false,
      error: null,
      pinnedPages: [],
      reloadTree: vi.fn().mockResolvedValue(undefined),
    })
    useConfigStore.setState({ gitBackupEnabled: false, authDisabled: true })
    useSessionStore.setState({ user: null })
    useResyncStore.setState({ isLoading: false, phase: null })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('does a plain tree reload without pull/resync for non-admins', async () => {
    useSessionStore.setState({
      user: {
        id: '1',
        username: 'editor',
        email: 'editor@example.com',
        role: 'editor',
        totpEnabled: false,
      },
    })
    renderTreeView()

    fireEvent.click(screen.getByTestId('tree-view-action-button-refresh'))

    await waitFor(() =>
      expect(useTreeStore.getState().reloadTree).toHaveBeenCalledTimes(1),
    )
    expect(triggerPullMock).not.toHaveBeenCalled()
    expect(triggerResyncMock).not.toHaveBeenCalled()
  })

  it('pulls, resyncs and reloads for admins when git backup is enabled', async () => {
    useSessionStore.setState({
      user: admin,
    })
    useConfigStore.setState({ gitBackupEnabled: true })
    renderTreeView()

    fireEvent.click(screen.getByTestId('tree-view-action-button-refresh'))

    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith('toolbar.refreshSuccess'),
    )
    expect(triggerPullMock).toHaveBeenCalledTimes(1)
    expect(triggerResyncMock).toHaveBeenCalledTimes(1)
    expect(useTreeStore.getState().reloadTree).toHaveBeenCalledTimes(1)
  })

  it('skips the pull step for admins when git backup is disabled, but still resyncs', async () => {
    useSessionStore.setState({
      user: admin,
    })
    useConfigStore.setState({ gitBackupEnabled: false })
    renderTreeView()

    fireEvent.click(screen.getByTestId('tree-view-action-button-refresh'))

    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith('toolbar.refreshSuccess'),
    )
    expect(triggerPullMock).not.toHaveBeenCalled()
    expect(triggerResyncMock).toHaveBeenCalledTimes(1)
  })

  it('shows an error toast but still resyncs when the pull fails', async () => {
    useSessionStore.setState({
      user: admin,
    })
    useConfigStore.setState({ gitBackupEnabled: true })
    triggerPullMock.mockRejectedValue(new Error('pull conflict'))
    renderTreeView()

    fireEvent.click(screen.getByTestId('tree-view-action-button-refresh'))

    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith('pull conflict'),
    )
    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith('toolbar.refreshSuccess'),
    )
    expect(triggerResyncMock).toHaveBeenCalledTimes(1)
  })

  it('shows an info toast when a resync is already running', async () => {
    useSessionStore.setState({
      user: admin,
    })
    useConfigStore.setState({ gitBackupEnabled: false })
    triggerResyncMock.mockRejectedValue(
      new ApiLocalizedError({
        code: 'resync_already_running',
        message: 'Sync already in progress',
        template: '',
      }),
    )
    renderTreeView()

    fireEvent.click(screen.getByTestId('tree-view-action-button-refresh'))

    await waitFor(() =>
      expect(toastMock.info).toHaveBeenCalledWith(
        'toolbar.refreshAlreadyRunning',
      ),
    )
    expect(toastMock.success).not.toHaveBeenCalled()
  })

  it('shows an error toast instead of success when the final tree reload fails', async () => {
    // reloadTree() never rejects — it records failures in useTreeStore's
    // error state instead (see the FIXME in stores/tree.ts) — so this must
    // be detected by reading that state back, not by awaiting a throw.
    useTreeStore.setState({
      reloadTree: vi.fn().mockImplementation(async () => {
        useTreeStore.setState({ error: 'network error' })
      }),
    })
    useSessionStore.setState({
      user: admin,
    })
    useConfigStore.setState({ gitBackupEnabled: false })
    renderTreeView()

    fireEvent.click(screen.getByTestId('tree-view-action-button-refresh'))

    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith('toolbar.refreshError'),
    )
    expect(toastMock.success).not.toHaveBeenCalled()
  })

  it('reports per-document failures, reloads the partial tree and never shows raw storage errors', async () => {
    useSessionStore.setState({ user: admin })
    useConfigStore.setState({ authDisabled: false })
    getResyncStatusMock.mockResolvedValue({
      done: true,
      running: false,
      phase: 'search',
      indexed: 99,
      failed: 1,
      error: '/private/document.md: bad metadata',
    })
    renderTreeView()

    fireEvent.click(screen.getByTestId('tree-view-action-button-refresh'))
    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith('toolbar.indexPartial 99/1'),
    )
    expect(toastMock.success).not.toHaveBeenCalled()
    expect(useTreeStore.getState().reloadTree).toHaveBeenCalledTimes(1)
    expect(useResyncStore.getState().isLoading).toBe(false)
  })

  it('limits index retries to authenticated admins', () => {
    useConfigStore.setState({ authDisabled: false })
    const { rerender } = render(<RetryIndexButton />)
    expect(screen.queryByTestId('retry-search-index')).toBeNull()
    useSessionStore.setState({ user: { ...admin, role: 'editor' } })
    rerender(<RetryIndexButton />)
    expect(screen.queryByTestId('retry-search-index')).toBeNull()
    useConfigStore.setState({ authDisabled: true })
    useSessionStore.setState({ user: admin })
    rerender(<RetryIndexButton />)
    expect(screen.queryByTestId('retry-search-index')).toBeNull()
  })

  it('retries only the local scan, cannot be double-triggered, and reports completion', async () => {
    useSessionStore.setState({ user: admin })
    useConfigStore.setState({ authDisabled: false, gitBackupEnabled: true })
    render(<RetryIndexButton />)
    const retry = screen.getByTestId('retry-search-index')
    fireEvent.click(retry)
    fireEvent.click(retry)
    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith('toolbar.indexSuccess'),
    )
    expect(triggerPullMock).not.toHaveBeenCalled()
    expect(triggerResyncMock).toHaveBeenCalledTimes(1)
    expect(useTreeStore.getState().reloadTree).toHaveBeenCalledTimes(1)
  })

  it('finishes a failed retry without disclosing raw errors', async () => {
    useSessionStore.setState({ user: admin })
    useConfigStore.setState({ authDisabled: false })
    getResyncStatusMock.mockResolvedValue({
      done: true,
      running: false,
      phase: 'tree',
      error: '/private/document.md: permission denied',
    })
    render(<RetryIndexButton />)
    fireEvent.click(screen.getByTestId('retry-search-index'))
    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith('toolbar.refreshError'),
    )
    expect(toastMock.success).not.toHaveBeenCalled()
    expect(useTreeStore.getState().reloadTree).not.toHaveBeenCalled()
    expect(useResyncStore.getState().isLoading).toBe(false)
  })
})
