import '@/lib/i18n'
import type { BaseDialogProps } from '@/components/BaseDialog'
import type { Revision } from '@/lib/api/revisions'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { RestoreRevisionDialog } from './RestoreRevisionDialog'

vi.mock('@/components/BaseDialog', () => ({
  default: ({ onClose, onConfirm }: BaseDialogProps) => (
    <>
      <button onClick={() => onClose()}>Cancel</button>
      <button onClick={() => void onConfirm('confirm')}>Confirm</button>
    </>
  ),
}))

const revision: Revision = {
  id: 'revision-a',
  pageId: 'page-a',
  type: 'content_update',
  authorId: 'author',
  createdAt: '2026-09-27T09:00:00Z',
  title: 'Page',
  slug: 'page',
  kind: 'page',
  path: 'page',
  contentHash: 'body',
  assetManifestHash: 'assets',
}

it('resolves a new confirmation while the previous dialog is still mounted', () => {
  const cancel = vi.fn()
  const confirm = vi.fn()
  const { rerender } = render(
    <RestoreRevisionDialog
      revision={revision}
      currentSlug="page"
      onResolve={cancel}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(cancel).toHaveBeenCalledExactlyOnceWith(null)

  rerender(
    <RestoreRevisionDialog
      revision={revision}
      currentSlug="page"
      onResolve={confirm}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
  expect(confirm).toHaveBeenCalledExactlyOnceWith(true)
})
