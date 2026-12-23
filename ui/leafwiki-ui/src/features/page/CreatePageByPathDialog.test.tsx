import { ensurePage, lookupPath, type PathLookupResult } from '@/lib/api/pages'
import { DIALOG_CREATE_PAGE_BY_PATH } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CreatePageByPathDialog } from './CreatePageByPathDialog'

vi.mock('@/lib/api/pages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/pages')>()),
  lookupPath: vi.fn(),
  ensurePage: vi.fn(),
}))
function response(
  path: string,
  exists: boolean,
  canCreate: boolean,
): PathLookupResult {
  return { path, exists, canCreate, segments: [{ slug: path, exists }] }
}
const confirm = () =>
  screen.getByTestId('create-page-by-path-dialog-button-confirm')
const editPath = (value: string) =>
  fireEvent.change(screen.getByTestId('create-page-by-path-path-input'), {
    target: { value },
  })

describe('CreatePageByPathDialog', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    useDialogsStore.setState({
      dialogType: DIALOG_CREATE_PAGE_BY_PATH,
      dialogProps: null,
    })
  })

  it('rejects a late positive result for an earlier path, including while debouncing', async () => {
    let resolveFirst!: (result: PathLookupResult) => void
    vi.mocked(lookupPath)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveFirst = resolve
        }),
      )
      .mockResolvedValueOnce(response('taken', true, false))
      .mockResolvedValueOnce(response('fresh', false, true))
    render(
      <MemoryRouter>
        <CreatePageByPathDialog initialPath="old" />
      </MemoryRouter>,
    )
    expect(confirm()).toBeDisabled()
    editPath('taken')
    await screen.findByRole('alert')
    await act(async () => {
      resolveFirst(response('old', false, true))
    })
    expect(confirm()).toBeDisabled()
    expect(screen.getByRole('alert')).toBeInTheDocument()
    editPath('fresh')
    expect(confirm()).toBeDisabled()
    await waitFor(() => expect(confirm()).toBeEnabled())
    editPath('taken')
    expect(confirm()).toBeDisabled()
    fireEvent.click(confirm())
    expect(ensurePage).not.toHaveBeenCalled()
  })

  it('disables creation when a missing target is reserved', async () => {
    vi.mocked(lookupPath).mockResolvedValue(response('settings', false, false))
    render(
      <MemoryRouter>
        <CreatePageByPathDialog initialPath="settings" readOnlyPath />
      </MemoryRouter>,
    )
    await screen.findByRole('alert')
    expect(confirm()).toBeDisabled()
    expect(ensurePage).not.toHaveBeenCalled()
  })
})
