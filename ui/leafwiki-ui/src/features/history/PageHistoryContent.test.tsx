import '@/lib/i18n'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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
