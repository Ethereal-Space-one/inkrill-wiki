import '@/lib/i18n'
import { TooltipProvider } from '@/components/ui/tooltip'
import { getAssets, uploadAsset } from '@/lib/api/assets'
import { DIALOG_ASSET_MANAGER } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssetManagerDialog } from './AssetManagerDialog'

vi.mock('@/lib/api/assets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/assets')>()),
  getAssets: vi.fn(),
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

function setup(mode?: 'image' | 'attachment') {
  const onInsert = vi.fn(() => true)
  const props = {
    pageId: 'p1',
    mode,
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
      '[report.pdf](/assets/p1/report-1.pdf)\n',
    )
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
        'photo.png was uploaded to the original page’s attachments.',
      )
    },
  )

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
