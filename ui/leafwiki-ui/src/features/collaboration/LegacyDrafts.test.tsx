import { act, fireEvent, render, screen } from '@testing-library/react'
import type { Page } from '@/lib/api/pages'
import { useSessionStore } from '@/stores/session'
import { findDrafts, trackDraft } from '../editor/localDraft'
import { usePageEditorStore } from '../editor/pageEditorStore'
import { LegacyDrafts } from './LegacyDrafts'

const user = {
  id: 'alice',
  role: 'editor',
  username: 'alice',
  email: '',
  totpEnabled: false,
} as const
const page: Page = {
  id: 'one',
  kind: 'page',
  title: 'Original',
  path: 'old',
  slug: 'old',
  version: 'one',
  content: 'Original body',
  tags: ['existing'],
}

function seed() {
  const tracker = trackDraft(user.id, page, () => {
    throw new Error('Draft unavailable')
  })
  usePageEditorStore.setState({
    initialPage: page,
    page,
    title: 'New title',
    slug: 'new',
    content: '**New body**',
    tags: ['local'],
    frontmatterFields: [{ key: 'priority', type: 'number', value: '42' }],
  })
  tracker.stop()
  usePageEditorStore.setState(usePageEditorStore.getInitialState())
  return findDrafts(user.id, page)[0]
}

beforeEach(() => {
  useSessionStore.getState().setUser(user)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useSessionStore.setState(useSessionStore.getInitialState())
  localStorage.clear()
})

it('only reveals drafts in the original account and document with edit permission', () => {
  const { container, rerender } = render(
    <LegacyDrafts page={page} userId={user.id} />,
  )
  expect(container).toBeEmptyDOMElement()
  seed()
  rerender(<LegacyDrafts page={{ ...page, id: 'other' }} userId={user.id} />)
  expect(container).toBeEmptyDOMElement()
  rerender(<LegacyDrafts page={page} userId={user.id} />)
  expect(screen.getByText(/Markdown/)).toBeVisible()
  act(() => useSessionStore.getState().setUser({ ...user, role: 'viewer' }))
  expect(container).toBeEmptyDOMElement()
  act(() => useSessionStore.getState().setUser({ ...user, id: 'bob' }))
  expect(container).toBeEmptyDOMElement()
  rerender(<LegacyDrafts page={page} userId="bob" />)
  expect(container).toBeEmptyDOMElement()
})

it('compares all fields and exports the body or the full draft without changing either document', async () => {
  const record = seed()
  const before = localStorage.getItem(record.key)
  const exports: Blob[] = []
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL(blob: Blob) {
        exports.push(blob)
        return 'blob:download'
      }
      static revokeObjectURL() {}
    },
  )
  const clicks = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {})
  render(<LegacyDrafts page={page} userId={user.id} />)
  fireEvent.click(screen.getByRole('button', { expanded: false }))
  const diff = screen.getByTestId('conflict-diff')
  for (const value of [
    'Original body',
    'New body',
    'New title',
    'priority (number) 42',
    'local',
  ])
    expect(diff).toHaveTextContent(value)
  fireEvent.click(screen.getByText(/Markdown/))
  fireEvent.click(screen.getByText(/JSON/))
  expect(clicks).toHaveBeenCalledTimes(2)
  function content(file: Blob) {
    return new Promise<string>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.readAsText(file)
    })
  }
  expect(await content(exports[0])).toBe('**New body**')
  expect(JSON.parse(await content(exports[1]))).toEqual(record.draft)
  expect(localStorage.getItem(record.key)).toBe(before)
  expect(usePageEditorStore.getState().page).toBeNull()
  expect(page.content).toBe('Original body')
})

it('rechecks ownership before downloading even when the storage event is still pending', () => {
  seed()
  const clicks = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {})
  const { container } = render(<LegacyDrafts page={page} userId={user.id} />)
  localStorage.setItem(
    'session-storage',
    JSON.stringify({ state: { user: { id: 'bob' } } }),
  )
  fireEvent.click(screen.getByText(/JSON/))
  expect(clicks).not.toHaveBeenCalled()
  expect(container).toBeEmptyDOMElement()
})
