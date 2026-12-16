import '@/lib/i18n'
import { ApiLocalizedError } from '@/lib/api/errors'
import { toast } from 'sonner'
import { useToolbarActions } from './useToolbarActions'
import { getPageByPath, type Page } from '@/lib/api/pages'
import { useEditorStore } from '@/stores/editor'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import PageEditor from './PageEditor'
import { usePageEditorStore } from './pageEditorStore'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(() => 12), dismiss: vi.fn(), success: vi.fn() },
}))
vi.mock('@/lib/api/pages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/pages')>()),
  getPageByPath: vi.fn(),
}))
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
  vi.clearAllMocks()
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

async function renderConflict() {
  const page = {
    id: 'A',
    path: 'a',
    title: 'Alpha',
    slug: 'a',
    kind: 'page',
    version: 'v1',
    content: 'Original',
  } as Page
  const conflict = new ApiLocalizedError({
    code: 'page_version_conflict',
    message: 'Conflict',
    template: 'Conflict',
    args: [],
  })
  const savePage = vi.fn().mockRejectedValue(conflict)
  usePageEditorStore.setState({
    page,
    initialPage: page,
    title: 'Alpha',
    slug: 'a',
    content: 'Draft',
    savePage,
    loadPageData: vi.fn(),
  })
  const router = createMemoryRouter(
    [{ path: '/e/*', element: <PageEditor /> }],
    { initialEntries: ['/e/a'] },
  )
  render(<RouterProvider router={router} />)
  await screen.findByText('Source editor')
  const save = async () => {
    await act(async () => {
      vi.mocked(useToolbarActions).mock.calls.at(-1)![0].savePage()
    })
  }
  return { page, savePage, save }
}

it('retires a previous toast on a new conflict for the same article', async () => {
  const { page, save, savePage } = await renderConflict()
  vi.mocked(getPageByPath)
    .mockResolvedValueOnce({ ...page, version: 'v2' })
    .mockResolvedValueOnce({ ...page, version: 'v3' })
  await save()
  const [message, options] = vi.mocked(toast.error).mock.calls[0]
  expect(message).toContain('v2')
  expect(message).toContain('Alpha')
  const action = options?.action as {
    onClick: React.MouseEventHandler<HTMLButtonElement>
  }
  expect(action).toBeDefined()
  await save()
  expect(toast.dismiss).toHaveBeenCalledWith(12)
  expect(vi.mocked(toast.error).mock.calls[1][0]).toContain('v3')
  const stale = render(<button onClick={action.onClick}>Stale</button>)
  fireEvent.click(stale.getByText('Stale'))
  expect(savePage).toHaveBeenCalledTimes(2)
})

it('offers no overwrite when the version cannot be read', async () => {
  const { save, savePage } = await renderConflict()
  vi.mocked(getPageByPath).mockRejectedValueOnce(new Error('offline'))
  await save()
  expect(toast.error).toHaveBeenCalledWith(
    expect.stringContaining('Could not verify'),
  )
  expect(savePage).toHaveBeenCalledTimes(1)
  expect(usePageEditorStore.getState().content).toBe('Draft')
})
