import '@/lib/i18n'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  getAssets,
  uploadAsset,
  renameAsset,
  deleteAsset,
} from '@/lib/api/assets'
import { DIALOG_ASSET_MANAGER } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssetReferences } from './AssetManager'
import { AssetManagerDialog } from './AssetManagerDialog'

vi.mock('@/lib/api/assets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/assets')>()),
  getAssets: vi.fn(),
  renameAsset: vi.fn(),
  deleteAsset: vi.fn(),
  uploadAsset: vi.fn(),
}))

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
    loading: vi.fn(() => 'upload-toast'),
    dismiss: vi.fn(),
  },
}))

function setup(
  mode?: 'image' | 'attachment' | 'files',
  references?: AssetReferences,
) {
  const onInsert = vi.fn(() => true)
  const props = {
    pageId: 'p1',
    mode,
    references,
    onInsert,
    isRenamingRef: { current: false },
  }
  useDialogsStore.getState().openDialog(DIALOG_ASSET_MANAGER, props)
  render(
    <TooltipProvider>
      <AssetManagerDialog {...props} />
    </TooltipProvider>,
  )
  return { onInsert, user: userEvent.setup() }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getAssets).mockResolvedValue([
    '/assets/p1/photo.png',
    '/assets/p1/report.pdf',
  ])
})

afterEach(() => {
  cleanup()
  useDialogsStore.getState().closeDialog()
})

describe('AssetManagerDialog', () => {
  it('distinguishes failed requests from an empty list and retries in place', async () => {
    vi.mocked(getAssets).mockRejectedValueOnce(new Error('offline'))
    const { user, onInsert } = setup('attachment')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't load attachments",
    )
    await user.click(screen.getByTestId('asset-retry'))
    expect(await screen.findByText('report.pdf')).toBeVisible()
    expect(onInsert).not.toHaveBeenCalled()
  })

  it('shows the file and impact before deletion and does not change references on cancel', async () => {
    const { user, onInsert } = setup()
    const [button] = await screen.findAllByTestId('asset-delete-button')
    await user.click(button)
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('photo.png')
    expect(dialog).toHaveTextContent('Links and images')
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(deleteAsset).not.toHaveBeenCalled()
    expect(onInsert).not.toHaveBeenCalled()
    expect(screen.getByText('photo.png')).toBeVisible()
  })

  it('keeps a failed deletion open for an explicit retry', async () => {
    vi.mocked(deleteAsset).mockRejectedValueOnce(new Error('offline'))
    const { user, onInsert } = setup()
    await user.click((await screen.findAllByTestId('asset-delete-button'))[1])
    await user.click(screen.getByTestId('asset-delete-confirm'))
    expect(toast.error).toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toBeVisible()
    vi.mocked(getAssets).mockResolvedValueOnce(['/assets/p1/photo.png'])
    await user.click(screen.getByTestId('asset-delete-confirm'))
    expect(deleteAsset).toHaveBeenCalledTimes(2)
    expect(deleteAsset).toHaveBeenLastCalledWith('p1', 'report.pdf')
    expect(onInsert).not.toHaveBeenCalled()
    expect(screen.queryByText('report.pdf')).toBeNull()
  })

  it.each([
    ['LICENSE', 'New'],
    ['Guide.PDF', 'New.PDF'],
    ['cost.a.png', 'New.png'],
  ])(
    'preserves the original suffix of %s when renaming',
    async (name, expected) => {
      vi.mocked(getAssets).mockResolvedValueOnce(['/assets/p1/' + name])
      const { user } = setup()
      await user.click(await screen.findByTitle('Rename'))
      const field = screen.getByRole('textbox')
      await user.clear(field)
      expect(screen.getByTitle('Save')).toBeDisabled()
      await user.type(field, 'New')
      await user.click(screen.getByTitle('Save'))
      expect(renameAsset).toHaveBeenCalledExactlyOnceWith('p1', name, expected)
    },
  )

  it('reports a rejected insertion without closing the picker', async () => {
    const { user, onInsert } = setup('image')
    onInsert.mockReturnValueOnce(false)
    await user.click(await screen.findByTestId('asset-insert-default-button'))
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining('insertion point'),
    )
    expect(screen.getByRole('dialog')).toBeVisible()
  })

  it.each([
    ['image', 'Insert image', '![photo.png](/assets/p1/photo.png)\n'],
    [
      'attachment',
      'Insert attachment link',
      '[photo.png](/assets/p1/photo.png)\n',
    ],
  ] as const)(
    'inserts an existing %s using the picker format',
    async (mode, button, markdown) => {
      const { onInsert, user } = setup(mode)
      const choices = await screen.findAllByRole('button', { name: button })
      expect(choices).toHaveLength(mode === 'image' ? 1 : 2)

      await user.click(choices[0])

      expect(onInsert).toHaveBeenCalledWith(markdown)
      expect(useDialogsStore.getState().dialogType).toBeNull()
    },
  )

  it('inserts the canonical path returned from a picker upload', async () => {
    const { onInsert } = setup('attachment')
    await screen.findByText('report.pdf')
    vi.mocked(uploadAsset).mockImplementationOnce(
      async (_id, _file, progress) => {
        progress?.(42)
        return { file: '/assets/p1/report-1.pdf' }
      },
    )
    const file = new File(['pdf'], 'report.pdf', { type: 'application/pdf' })

    await act(async () => {
      fireEvent.drop(screen.getByTestId('asset-upload-dropzone'), {
        dataTransfer: { files: [file] },
      })
    })

    expect(uploadAsset).toHaveBeenCalledWith('p1', file, expect.any(Function))
    expect(toast.loading).toHaveBeenCalledWith('Uploading report.pdf (42%)', {
      id: 'upload-toast',
    })
    expect(toast.dismiss).toHaveBeenCalledWith('upload-toast')
    expect(onInsert).toHaveBeenCalledWith(
      '[report-1.pdf](/assets/p1/report-1.pdf)\n',
    )
  })

  it('distinguishes failed requests from an empty list and retries in place', async () => {
    vi.mocked(getAssets).mockRejectedValueOnce(new Error('offline'))
    const { user, onInsert } = setup('attachment')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't load attachments",
    )
    await user.click(screen.getByTestId('asset-retry'))
    expect(await screen.findByText('report.pdf')).toBeVisible()
    expect(onInsert).not.toHaveBeenCalled()
  })

  it('shows the file and impact before deletion and does not change references on cancel', async () => {
    const { user, onInsert } = setup()
    const [button] = await screen.findAllByTestId('asset-delete-button')
    await user.click(button)
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('photo.png')
    expect(dialog).toHaveTextContent('Links and images')
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(deleteAsset).not.toHaveBeenCalled()
    expect(onInsert).not.toHaveBeenCalled()
    expect(screen.getByText('photo.png')).toBeVisible()
  })

  it('keeps a failed deletion open for an explicit retry', async () => {
    vi.mocked(deleteAsset).mockRejectedValueOnce(new Error('offline'))
    const { user, onInsert } = setup()
    await user.click((await screen.findAllByTestId('asset-delete-button'))[1])
    await user.click(screen.getByTestId('asset-delete-confirm'))
    expect(toast.error).toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toBeVisible()
    vi.mocked(getAssets).mockResolvedValueOnce(['/assets/p1/photo.png'])
    await user.click(screen.getByTestId('asset-delete-confirm'))
    expect(deleteAsset).toHaveBeenCalledTimes(2)
    expect(deleteAsset).toHaveBeenLastCalledWith('p1', 'report.pdf')
    expect(onInsert).not.toHaveBeenCalled()
    expect(screen.queryByText('report.pdf')).toBeNull()
  })

  it.each([
    ['LICENSE', 'New'],
    ['Guide.PDF', 'New.PDF'],
    ['cost.a.png', 'New.png'],
  ])(
    'preserves the original suffix of %s when renaming',
    async (name, expected) => {
      vi.mocked(getAssets).mockResolvedValueOnce(['/assets/p1/' + name])
      const { user } = setup()
      await user.click(await screen.findByTitle('Rename'))
      const field = screen.getByRole('textbox')
      await user.clear(field)
      expect(screen.getByTitle('Save')).toBeDisabled()
      await user.type(field, 'New')
      await user.click(screen.getByTitle('Save'))
      expect(renameAsset).toHaveBeenCalledExactlyOnceWith('p1', name, expected)
    },
  )

  it('reports a rejected insertion without closing the picker', async () => {
    const { user, onInsert } = setup('image')
    onInsert.mockReturnValueOnce(false)
    await user.click(await screen.findByTestId('asset-insert-default-button'))
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining('insertion point'),
    )
    expect(screen.getByRole('dialog')).toBeVisible()
  })

  it.each(['closed', 'reopened for another page'])(
    'keeps a completed upload on the original page when its picker is %s',
    async (state) => {
      const { onInsert } = setup('image')
      await screen.findByText('photo.png')
      let resolveUpload: (result: { file: string }) => void = () => {}
      vi.mocked(uploadAsset).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveUpload = resolve
          }),
      )
      const file = new File(['png'], 'photo.png', { type: 'image/png' })

      fireEvent.drop(screen.getByTestId('asset-upload-dropzone'), {
        dataTransfer: { files: [file] },
      })
      await act(async () => {
        const dialogs = useDialogsStore.getState()
        dialogs.closeDialog()
        if (state === 'reopened for another page') {
          dialogs.openDialog(DIALOG_ASSET_MANAGER, {
            pageId: 'p2',
            mode: 'image',
            onInsert,
          })
        }
        resolveUpload({ file: '/assets/p1/photo-1.png' })
      })

      expect(uploadAsset).toHaveBeenCalledWith('p1', file, expect.any(Function))
      expect(onInsert).not.toHaveBeenCalled()
      expect(toast.info).toHaveBeenCalledWith(
        'photo-1.png was uploaded to the original page’s attachments.',
      )
    },
  )

  it('warns before deleting when not all references can be counted', async () => {
    const { user } = setup('files', {
      partial: true,
      count: () => 0,
      kind: () => undefined,
      isCurrent: () => true,
      apply: () => false,
    })
    const [button] = await screen.findAllByTestId('asset-delete-button')
    expect(screen.queryByText('Not inserted')).toBeNull()
    expect(screen.getAllByText('Usage unconfirmed')).toHaveLength(2)
    await user.click(button)
    expect(screen.getByRole('alertdialog')).toHaveTextContent(
      'Other content may still use this file.',
    )
    expect(deleteAsset).not.toHaveBeenCalled()
  })

  it('summarises a batch once and retries only the failed file', async () => {
    const { user, onInsert } = setup()
    await screen.findByText('report.pdf')
    vi.mocked(uploadAsset)
      .mockResolvedValueOnce({ file: '/assets/p1/photo-1.png' })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ file: '/assets/p1/photo-2.png' })
      .mockResolvedValueOnce({ file: '/assets/p1/another.png' })
    const first = new File(['a'], 'photo.png')
    const failed = new File(['b'], 'another.png')
    await act(async () => {
      fireEvent.drop(screen.getByTestId('asset-upload-dropzone'), {
        dataTransfer: { files: [first, failed, first] },
      })
    })
    expect(screen.getByRole('status')).toHaveTextContent('Uploaded 2 files')
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.loading).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('another.png')
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(uploadAsset).toHaveBeenCalledTimes(4)
    expect(uploadAsset).toHaveBeenLastCalledWith(
      'p1',
      failed,
      expect.any(Function),
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('Uploaded 3 files')
    expect(onInsert).not.toHaveBeenCalled()
  })

  it('keeps upload separate from insertion in the general asset manager', async () => {
    const { onInsert, user } = setup()
    await screen.findByText('report.pdf')
    const path = '/assets/p1/uploaded.png'
    vi.mocked(uploadAsset).mockResolvedValueOnce({ file: path })
    vi.mocked(getAssets).mockResolvedValueOnce([path])

    await act(async () => {
      fireEvent.drop(screen.getByTestId('asset-upload-dropzone'), {
        dataTransfer: { files: [new File(['png'], 'uploaded.png')] },
      })
    })

    expect(onInsert).not.toHaveBeenCalled()
    await user.click(await screen.findByTestId('asset-insert-default-button'))
    expect(onInsert).toHaveBeenCalledWith(
      '![uploaded.png](/assets/p1/uploaded.png)\n',
    )
  })
})
