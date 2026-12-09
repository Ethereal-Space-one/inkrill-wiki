import '@/lib/i18n'
import type { Page } from '@/lib/api/pages'
import { useEditorStore } from '@/stores/editor'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import PageEditor from './PageEditor'
import { usePageEditorStore } from './pageEditorStore'

vi.mock('./useAutoSave', () => ({ useAutoSave: vi.fn() }))
vi.mock('./useToolbarActions', () => ({ useToolbarActions: vi.fn() }))
vi.mock('./useNavigationGuard', () => ({ default: vi.fn() }))
vi.mock('./PageFrontmatterPanel', () => ({ PageFrontmatterPanel: () => null }))
vi.mock('./editorModes', () => {
  const markdown = { id: 'markdown', label: 'mode.markdown' }
  const visual = { id: 'visual', label: 'mode.visual' }
  return {
    markdownEditorMode: markdown.id,
    sourceEditorMode: markdown,
    useEditorModes: () => [visual, markdown],
  }
})
vi.mock('./EditorModeSurface', () => ({
  EditorModeSurface: ({
    mode,
    onOpenSource,
  }: {
    mode: { id: string }
    onOpenSource(from: number, to: number): void
  }) =>
    mode.id === 'visual' ? (
      <button onClick={() => onOpenSource(3, 12)}>Open block source</button>
    ) : (
      <span>Source editor</span>
    ),
}))

afterEach(() => {
  cleanup()
  useEditorStore.setState(useEditorStore.getInitialState())
  usePageEditorStore.setState(usePageEditorStore.getInitialState())
})

it('opens block source for the current document without changing the saved mode', async () => {
  useEditorStore.getState().rememberMode('local', 'visual')
  usePageEditorStore.setState({
    loadPageData: async (path) => {
      const page = {
        id: path,
        title: path,
        slug: path,
        path,
        kind: 'page',
      } as Page
      usePageEditorStore.setState({ page, initialPage: page })
    },
  })
  const router = createMemoryRouter(
    [{ path: '/e/*', element: <PageEditor /> }],
    { initialEntries: ['/e/first'] },
  )
  render(<RouterProvider router={router} />)
  fireEvent.click(
    await screen.findByRole('button', { name: 'Open block source' }),
  )

  expect(screen.getByText('Source editor')).toBeVisible()
  expect(useEditorStore.getState().modeByUser.local).toBe('visual')

  await act(() => router.navigate('/e/second'))
  expect(
    screen.getByRole('button', { name: 'Open block source' }),
  ).toBeVisible()

  fireEvent.keyDown(screen.getByRole('tab', { name: 'Markdown' }), {
    key: 'Enter',
  })
  expect(screen.getByText('Source editor')).toBeVisible()
  expect(useEditorStore.getState().modeByUser.local).toBe('markdown')
})
