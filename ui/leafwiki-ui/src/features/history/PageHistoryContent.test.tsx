import '@/lib/i18n'
import * as revisionsApi from '@/lib/api/revisions'
import { useDialogsStore } from '@/stores/dialogs'
import { useSessionStore } from '@/stores/session'
import { useViewerStore } from '../viewer/viewer'
import { type RestoreRevisionDialogProps } from './RestoreRevisionDialog'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { PageHistoryContent } from './PageHistoryContent'
import { usePageHistoryStore } from './pageHistory'

vi.mock('@/lib/useIsMobile', () => ({ useIsMobile: () => false }))
vi.mock('../preview/MarkdownPreview', () => ({ default: () => null }))

const key = 'leafwiki-history-list-width'

function openHistory() {
  usePageHistoryStore.setState({ pageId: 'doc' })
  return render(
    <MemoryRouter>
      <PageHistoryContent pageId="doc" pageTitle="Guide" />
    </MemoryRouter>,
  )
}

function drag() {
  fireEvent.mouseDown(screen.getByTestId('page-history-list-resize-handle'), {
    clientX: 100,
  })
  fireEvent.mouseMove(document, { clientX: 115 })
  fireEvent.mouseMove(document, { clientX: 145 })
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.removeItem(key)
  usePageHistoryStore.getState().reset()
  useSessionStore.getState().setUser(null)
  useDialogsStore.getState().closeDialog()
  useViewerStore.getState().clear()
})

it('only saves a changed width on release and restores it on reopening', () => {
  const write = vi.spyOn(Storage.prototype, 'setItem')
  const { unmount } = openHistory()
  drag()
  expect(write).not.toHaveBeenCalled()
  fireEvent.mouseUp(document)
  expect(write).toHaveBeenCalledExactlyOnceWith(key, '390')
  unmount()
  openHistory()
  expect(screen.getByTestId('page-history-list')).toHaveStyle({
    width: '390px',
  })
})

it('falls back to the default and allows resizing when access is denied', () => {
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('Blocked', 'SecurityError')
  })
  openHistory()
  const list = screen.getByTestId('page-history-list')
  expect(list).toHaveStyle({ width: '345px' })
  drag()
  fireEvent.mouseUp(document)
  expect(list).toHaveStyle({ width: '390px' })
})

it('keeps resizing after a full store rejects the preference write', () => {
  localStorage.setItem(key, '300')
  const write = vi
    .spyOn(Storage.prototype, 'setItem')
    .mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError')
    })
  openHistory()
  drag()
  fireEvent.mouseUp(document)
  expect(write).toHaveBeenCalledExactlyOnceWith(key, '345')
  drag()
  fireEvent.mouseUp(document)
  expect(screen.getByTestId('page-history-list')).toHaveStyle({
    width: '390px',
  })
  expect(localStorage.getItem(key)).toBe('300')
})

it('separates same-second revisions by order, cause and author, keeping technical IDs in details', () => {
  const shared = {
    pageId: 'doc',
    authorId: 'user',
    author: { id: 'user', username: 'amy' },
    createdAt: '2026-01-08T09:50:42Z',
    title: 'Guide',
    slug: 'guide',
    kind: 'page',
    path: 'manual/guide',
    assetManifestHash: 'files',
    contentHash: 'old',
    type: 'content_update',
  }
  usePageHistoryStore.setState({
    revisions: [
      { ...shared, id: 'new-text', contentHash: 'new' },
      { ...shared, id: 'file', type: 'asset_update' },
      { ...shared, id: 'details' },
      { ...shared, id: 'initial', summary: 'page created' },
    ],
    selectedRevisionId: 'new-text',
    latestRevisionId: 'new-text',
  })
  openHistory()
  const active = screen.getByTestId('history-sidebar-revision-new-text')
  expect(active).toHaveTextContent('Text edited')
  expect(active).toHaveTextContent('amy')
  expect(active.querySelector('time')).toHaveTextContent(/\d{1,2}:\d{2}:42/)
  expect(active).not.toHaveTextContent('new-text')
  expect(
    within(screen.getByTestId('history-sidebar-revision-file')).getByText(
      'Assets updated',
    ),
  ).toBeVisible()
  expect(screen.getByText('1 version ago')).toBeVisible()
  expect(screen.getByText('Properties updated')).toBeVisible()
  expect(screen.getByText('Page created')).toBeVisible()
  const info = screen.getByText('Revision details').closest('summary')!
  expect(screen.getByText('new-text')).not.toBeVisible()
  fireEvent.click(info)
  expect(screen.getByText('new-text')).toBeVisible()
  expect(screen.getByText(/manual\/guide/)).toBeVisible()
  expect(screen.queryByTestId('page-history-restore')).not.toBeInTheDocument()
})

it('uses one tab stop for history details and supports arrow navigation and Home/End', () => {
  openHistory()
  const preview = screen.getByTestId('page-history-preview-tab')
  const changes = screen.getByTestId('page-history-changes-tab')
  const assets = screen.getByTestId('page-history-assets-tab')
  expect(preview).toHaveAttribute('tabindex', '0')
  expect(changes).toHaveAttribute('tabindex', '-1')
  fireEvent.keyDown(preview, { key: 'ArrowRight' })
  expect(changes).toHaveFocus()
  expect(changes).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('tabpanel')).toHaveAttribute(
    'aria-labelledby',
    changes.id,
  )
  fireEvent.keyDown(changes, { key: 'End' })
  expect(assets).toHaveFocus()
  fireEvent.keyDown(assets, { key: 'ArrowRight' })
  expect(preview).toHaveFocus()
  fireEvent.keyDown(preview, { key: 'ArrowLeft' })
  expect(assets).toHaveFocus()
  fireEvent.keyDown(assets, { key: 'Home' })
  expect(preview).toHaveFocus()
})

it.each(['current', 'previous'] as const)(
  'checks the selected side of a %s comparison and cancels stale account, role or revision confirmations',
  async (mode) => {
    const makeSnapshot = (id: string) => ({
      revision: {
        id,
        pageId: 'doc',
        authorId: 'amy',
        createdAt: '2026-01-08T09:50:42Z',
        title: 'Guide',
        slug: 'guide',
        kind: 'page',
        path: 'guide',
        assetManifestHash: id,
        contentHash: id,
        type: 'content_update',
      },
      assets:
        id === 'selected'
          ? [{ name: 'roadmap.txt', sizeBytes: 10, sha256: 'abc' }]
          : [],
      content: id,
    })
    const editor = {
      id: 'writer',
      role: 'editor',
      username: 'writer',
      email: 'writer@example.invalid',
      totpEnabled: false,
    } as const
    useSessionStore.getState().setUser(editor)
    const current = makeSnapshot('current')
    const selected = makeSnapshot('selected')
    const previous = makeSnapshot('previous')
    const restore = vi
      .spyOn(revisionsApi, 'restoreRevision')
      .mockRejectedValue(new Error('unreachable'))
    useViewerStore.setState({
      page: {
        id: 'doc',
        title: 'Guide',
        slug: 'guide',
        kind: 'page',
        path: 'guide',
        version: 'present',
        content: 'current',
      },
    })
    usePageHistoryStore.setState({
      revisions: [current.revision, selected.revision, previous.revision],
      selectedRevisionId: 'selected',
      latestRevisionId: 'current',
      activeTab: 'changes',
      comparisonMode: mode,
      restoreBaseline: {
        version: 'present',
        latestRevisionId: 'current',
        assetManifestHash: 'current',
      },
      comparison: {
        base: mode === 'current' ? selected : previous,
        target: mode === 'current' ? current : selected,
        contentChanged: true,
        assetChanges: [],
      },
    })
    openHistory()
    const button = () => screen.getByTestId('page-history-restore')
    const open = () => {
      fireEvent.click(button())
      const props = useDialogsStore.getState()
        .dialogProps as unknown as RestoreRevisionDialogProps
      expect(props.revision.id).toBe('selected')
      expect(props.assetCount).toBe(1)
      return props
    }
    const cancel = open()
    await act(async () => {
      cancel.onResolve(null)
      useDialogsStore.getState().closeDialog()
    })
    cancel.returnFocus?.()
    expect(button()).toHaveFocus()
    const changedAccount = open()
    act(() =>
      useSessionStore.getState().setUser({ ...editor, id: 'another-writer' }),
    )
    await act(async () => {
      changedAccount.onResolve(true)
      useDialogsStore.getState().closeDialog()
    })
    expect(restore).not.toHaveBeenCalled()
    act(() => useSessionStore.getState().setUser(editor))
    const lostPermission = open()
    act(() => useSessionStore.getState().setUser({ ...editor, role: 'viewer' }))
    expect(screen.queryByTestId('page-history-restore')).toBeNull()
    await act(async () => {
      lostPermission.onResolve(true)
      useDialogsStore.getState().closeDialog()
    })
    expect(restore).not.toHaveBeenCalled()
    act(() => useSessionStore.getState().setUser(editor))
    const stale = open()
    act(() => usePageHistoryStore.getState().selectRevision('previous'))
    await act(async () => stale.onResolve(true))
    expect(restore).not.toHaveBeenCalled()
    expect(button()).toBeDisabled()
  },
)
