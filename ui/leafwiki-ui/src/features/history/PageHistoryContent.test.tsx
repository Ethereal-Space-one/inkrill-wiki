import '@/lib/i18n'
import {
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
