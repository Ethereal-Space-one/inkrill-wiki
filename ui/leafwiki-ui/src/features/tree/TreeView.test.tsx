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
  DropdownMenuSeparator: () => <hr />,
  DropdownMenuContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuItem: ({
    children,
    onClick,
    disabled,
    'data-testid': testId,
  }: {
    children: React.ReactNode
    onClick?: () => void
    disabled?: boolean
    'data-testid'?: string
  }) => (
    <button disabled={disabled} data-testid={testId} onClick={onClick}>
      {children}
    </button>
  ),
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

const {
  statusMock,
  triggerPullMock,
  triggerResyncMock,
  getResyncStatusMock,
  toastMock,
} = vi.hoisted(() => ({
  statusMock: vi.fn(),
  triggerPullMock: vi.fn(),
  triggerResyncMock: vi.fn(),
  getResyncStatusMock: vi.fn(),
  toastMock: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

vi.mock('@/lib/api/backup', () => ({
  fetchBackupStatus: () => statusMock(),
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
    statusMock.mockReset().mockResolvedValue({ enabled: false })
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
    useConfigStore.setState({ gitBackupEnabled: false, authDisabled: false })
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
    useConfigStore.setState({ gitBackupEnabled: true })
    renderTreeView()
    expect(screen.queryByText('toolbar.retryIndex')).toBeNull()
    expect(screen.queryByText('toolbar.pullAndRescan')).toBeNull()
    expect(statusMock).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('tree-view-action-button-refresh'))

    await waitFor(() =>
      expect(useTreeStore.getState().reloadTree).toHaveBeenCalledTimes(1),
    )
    expect(triggerPullMock).not.toHaveBeenCalled()
    expect(triggerResyncMock).not.toHaveBeenCalled()
  })

  it('lets an admin recover from a failed tree load without touching the files', async () => {
    useSessionStore.setState({ user: admin })
    useConfigStore.setState({ gitBackupEnabled: true })
    useTreeStore.setState({
      error: 'Temporary failure',
      reloadTree: vi
        .fn()
        .mockImplementation(async () => useTreeStore.setState({ error: null })),
    })
    renderTreeView()
    fireEvent.click(screen.getByRole('button', { name: 'toolbar.refresh' }))
    await waitFor(() =>
      expect(
        screen.getByTestId('tree-view-action-button-refresh'),
      ).toBeEnabled(),
    )
    expect(triggerPullMock).not.toHaveBeenCalled()
    expect(triggerResyncMock).not.toHaveBeenCalled()
  })

  it('keeps a normal refresh local even for admins with Git enabled', async () => {
    useSessionStore.setState({ user: admin })
    useConfigStore.setState({ gitBackupEnabled: true })
    renderTreeView()
    fireEvent.click(screen.getByRole('button', { name: 'toolbar.refresh' }))
    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith('toolbar.refreshSuccess'),
    )
    expect(triggerPullMock).not.toHaveBeenCalled()
    expect(triggerResyncMock).not.toHaveBeenCalled()
    expect(useTreeStore.getState().reloadTree).toHaveBeenCalledWith({
      silent: true,
    })
  })

  it.each([true, false])(
    'scans only local files when Git is enabled=%s',
    async (enabled) => {
      useSessionStore.setState({ user: admin })
      useConfigStore.setState({ gitBackupEnabled: !enabled })
      statusMock.mockResolvedValue({ enabled })
      renderTreeView()
      if (enabled)
        expect(await screen.findByText('toolbar.pullAndRescan')).toBeEnabled()
      fireEvent.click(screen.getByText('toolbar.retryIndex'))
      await waitFor(() =>
        expect(toastMock.success).toHaveBeenCalledWith('toolbar.indexSuccess'),
      )
      expect(triggerPullMock).not.toHaveBeenCalled()
      expect(triggerResyncMock).toHaveBeenCalledTimes(1)
      expect(!!screen.queryByText('toolbar.pullAndRescan')).toBe(enabled)
      expect(useTreeStore.getState().reloadTree).toHaveBeenCalledTimes(1)
    },
  )

  it('offers neither scan nor pull without an authenticated admin', () => {
    useSessionStore.setState({ user: admin })
    useConfigStore.setState({ authDisabled: true, gitBackupEnabled: true })
    renderTreeView()
    expect(screen.queryByText('toolbar.retryIndex')).toBeNull()
    expect(screen.queryByText('toolbar.pullAndRescan')).toBeNull()
    expect(statusMock).not.toHaveBeenCalled()
  })

  it('keeps the scan available and hides stale pull actions when status is unavailable', async () => {
    useSessionStore.setState({ user: admin })
    useConfigStore.setState({ gitBackupEnabled: true })
    statusMock.mockRejectedValue(new Error('unavailable'))
    renderTreeView()
    expect(await screen.findByText('loadStatusErrorFallback')).toBeDisabled()
    expect(screen.queryByText('toolbar.pullAndRescan')).toBeNull()
    expect(screen.getByText('toolbar.retryIndex')).toBeEnabled()
  })

  it('advises a local rescan for a partial write, without reporting success', async () => {
    useSessionStore.setState({ user: admin })
    statusMock.mockResolvedValue({ enabled: true })
    triggerPullMock.mockRejectedValue(
      new ApiLocalizedError({
        code: 'backup_pull_incomplete',
        template: 'git pull incomplete',
        message: 'fallback',
      }),
    )
    renderTreeView()
    fireEvent.click(await screen.findByText('toolbar.pullAndRescan'))
    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith(
        expect.stringContaining('Rescan files and rebuild index'),
      ),
    )
    expect(toastMock.success).not.toHaveBeenCalled()
    expect(triggerResyncMock).not.toHaveBeenCalled()
    expect(screen.getByText('toolbar.retryIndex')).toBeEnabled()
  })

  it('locks both scan actions until an explicit Git pull finishes and then reindexes', async () => {
    useSessionStore.setState({ user: admin })
    useConfigStore.setState({ gitBackupEnabled: true })
    statusMock.mockResolvedValue({ enabled: true })
    let finish!: () => void
    triggerPullMock.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve
      }),
    )
    renderTreeView()
    const pull = await screen.findByText('toolbar.pullAndRescan')
    fireEvent.click(pull)
    expect(pull).toBeDisabled()
    expect(screen.getByText('toolbar.retryIndex')).toBeDisabled()
    expect(triggerResyncMock).not.toHaveBeenCalled()
    finish()
    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith('toolbar.indexSuccess'),
    )
    expect(triggerPullMock).toHaveBeenCalledTimes(1)
    expect(triggerResyncMock).toHaveBeenCalledTimes(1)
    expect(useTreeStore.getState().reloadTree).toHaveBeenCalledTimes(1)
  })

  it('shows the Git error without announcing a successful refresh or starting a scan', async () => {
    useSessionStore.setState({ user: admin })
    useConfigStore.setState({ gitBackupEnabled: true })
    statusMock.mockResolvedValue({ enabled: true })
    triggerPullMock.mockRejectedValue(new Error('pull conflict'))
    renderTreeView()
    fireEvent.click(await screen.findByText('toolbar.pullAndRescan'))
    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith('pull conflict'),
    )
    expect(toastMock.success).not.toHaveBeenCalled()
    expect(triggerResyncMock).not.toHaveBeenCalled()
    expect(useResyncStore.getState().isLoading).toBe(false)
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

    fireEvent.click(screen.getByText('toolbar.retryIndex'))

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

    fireEvent.click(screen.getByText('toolbar.retryIndex'))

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

    fireEvent.click(screen.getByText('toolbar.retryIndex'))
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
