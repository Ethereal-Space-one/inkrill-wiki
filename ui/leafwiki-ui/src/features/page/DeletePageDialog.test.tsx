import { fetchLinkStatus } from '@/lib/api/links'
import { deletePage, previewDeletion } from '@/lib/api/pages'
import { DIALOG_DELETE_PAGE_CONFIRMATION } from '@/lib/registries'
import { useConfigStore } from '@/stores/config'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, it, expect, vi } from 'vitest'
import { useViewerStore } from '../viewer/viewer'
import { syncSnapshotVersion } from '../collaboration/syncSnapshotVersion'
import { DeletePageDialog } from './DeletePageDialog'

vi.mock('@/lib/api/pages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/pages')>()),
  previewDeletion: vi.fn(),
  deletePage: vi.fn(),
}))
vi.mock('@/lib/api/links', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/links')>()),
  fetchLinkStatus: vi.fn(),
}))

const manual = {
  id: 'manual',
  title: 'Manual',
  slug: 'manual',
  path: 'manual',
  kind: 'section',
  version: 'v1',
  children: null,
} as const
const child = {
  id: 'child',
  title: 'Child',
  slug: 'child',
  path: 'manual/child',
  kind: 'page',
  version: 'v1',
  children: null,
  parentId: 'manual',
} as const

afterEach(() => {
  vi.resetAllMocks()
  useViewerStore.setState(useViewerStore.getInitialState())
  useTreeStore.setState(useTreeStore.getInitialState())
  useDialogsStore.setState(useDialogsStore.getInitialState())
})

function openDialog(pageId: string) {
  useDialogsStore
    .getState()
    .openDialog(DIALOG_DELETE_PAGE_CONFIRMATION, { pageId })
  useTreeStore.setState({
    byId: { manual, child },
    reloadTree: vi.fn().mockResolvedValue(undefined),
  })
  render(
    <MemoryRouter>
      <DeletePageDialog pageId={pageId} redirectTo="/" />
    </MemoryRouter>,
  )
}

it.each([false, true])(
  'shows subtree backlinks with one preview request (link refactor %s)',
  async (enableLinkRefactor) => {
    useConfigStore.setState({ enableLinkRefactor })
    vi.mocked(previewDeletion).mockResolvedValue({
      token: 't',
      pages: 2,
      assets: 1,
      backlinks: [
        {
          from_page_id: 'source',
          from_path: '/source',
          from_title: 'Quickstart',
          to_page_id: 'child',
          broken: false,
        },
      ],
    })
    openDialog('manual')
    expect(
      await screen.findByRole('link', { name: 'Quickstart' }),
    ).toHaveAttribute('href', '/source')
    expect(previewDeletion).toHaveBeenCalledTimes(1)
    expect(fetchLinkStatus).not.toHaveBeenCalled()
  },
)

function editingChild() {
  const save = vi.fn<(id: string) => Promise<boolean>>().mockResolvedValue(true)
  useViewerStore.setState({
    page: { ...child, content: 'Draft' },
    beforePageAction: save,
  })
  return save
}

const scope = () => within(screen.getByTestId('delete-page-dialog-scope'))
const confirm = () => screen.getByTestId('delete-page-dialog-button-confirm')
const recursive = () =>
  screen.getByTestId('delete-page-dialog-recursive-delete-checkbox')
const preview = { token: 'first', pages: 1, assets: 0, backlinks: [] }

it('keeps the moved row and preview together across late editor updates', async () => {
  const user = userEvent.setup()
  const save = editingChild()
  save.mockImplementation(async (id) => {
    syncSnapshotVersion({
      id,
      path: '/previous/child',
      pageVersion: 'before-move',
    })
    return true
  })
  vi.mocked(previewDeletion).mockResolvedValue(preview)
  openDialog('child')
  await waitFor(() => expect(confirm()).toBeEnabled())
  expect(useTreeStore.getState().byId.child.version).toBe('v1')
  // A remote edit can advance the tree, never the user's existing consent.
  act(() =>
    syncSnapshotVersion({
      id: 'child',
      path: '/manual/child',
      pageVersion: 'v2',
    }),
  )
  expect(useTreeStore.getState().byId.child.version).toBe('v2')
  await user.click(confirm())
  expect(deletePage).toHaveBeenCalledExactlyOnceWith(
    'child',
    false,
    'v1',
    'first',
  )
  expect(useTreeStore.getState().byId.child.version).toBe('v2')
})

it('blocks preview on failed save and retries with the acknowledged page version', async () => {
  const user = userEvent.setup()
  const save = editingChild()
  save.mockResolvedValueOnce(false).mockImplementationOnce(async (id) => {
    useTreeStore.getState().patchNodeVersion(id, 'v2')
    return true
  })
  vi.mocked(previewDeletion).mockResolvedValue(preview)
  openDialog('child')
  const retry = await scope().findByRole('button')
  expect(confirm()).toBeDisabled()
  expect(previewDeletion).not.toHaveBeenCalled()
  await user.click(retry)
  await waitFor(() => expect(confirm()).toBeEnabled())
  expect(previewDeletion).toHaveBeenCalledWith('child')
  await user.click(confirm())
  expect(deletePage).toHaveBeenCalledWith('child', false, 'v2', 'first')
})

it('guards the edited child when deleting its parent and requires fresh consent after an interrupted save', async () => {
  const user = userEvent.setup()
  const save = editingChild()
  save.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('offline'))
  vi.mocked(previewDeletion)
    .mockResolvedValueOnce({ ...preview, pages: 2 })
    .mockResolvedValueOnce({ ...preview, pages: 2, token: 'second' })
  openDialog('manual')
  await waitFor(() => expect(recursive()).toBeEnabled())
  expect(save).toHaveBeenNthCalledWith(1, 'child')
  await user.click(recursive())
  await user.click(confirm())
  const retry = await scope().findByRole('button')
  expect(save).toHaveBeenNthCalledWith(2, 'child')
  expect(deletePage).not.toHaveBeenCalled()
  expect(confirm()).toBeDisabled()
  await user.click(retry)
  await waitFor(() => expect(recursive()).toBeEnabled())
  expect(recursive()).not.toBeChecked()
  expect(confirm()).toBeDisabled()
  await user.click(recursive())
  await user.click(confirm())
  expect(deletePage).toHaveBeenCalledOnce()
  expect(deletePage).toHaveBeenCalledWith('manual', true, 'v1', 'second')
})

it('does not send a delayed delete after the dialog closes while saving', async () => {
  const user = userEvent.setup()
  const save = editingChild()
  let resolveSave!: (value: boolean) => void
  const saving = new Promise<boolean>((resolve) => {
    resolveSave = resolve
  })
  save.mockResolvedValueOnce(true).mockReturnValueOnce(saving)
  vi.mocked(previewDeletion).mockResolvedValue(preview)
  openDialog('child')
  await waitFor(() => expect(confirm()).toBeEnabled())
  await user.click(confirm())
  expect(save).toHaveBeenCalledTimes(2)
  act(() => useDialogsStore.getState().closeDialog())
  await act(async () => {
    resolveSave(true)
    await saving
  })
  expect(deletePage).not.toHaveBeenCalled()
})
