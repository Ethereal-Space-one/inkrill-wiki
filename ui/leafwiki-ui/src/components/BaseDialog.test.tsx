import { useDialogsStore } from '@/stores/dialogs'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import BaseDialog from './BaseDialog'

describe('BaseDialog', () => {
  it('ignores duplicate submits and does not close a later dialog of the same type', async () => {
    const { openDialog } = useDialogsStore.getState()
    openDialog('demo', { id: 1 })
    let finish!: (ok: boolean) => void
    const submit = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve
        }),
    )
    render(
      <BaseDialog
        dialogTitle="Save"
        dialogDescription="Test"
        dialogType="demo"
        onConfirm={submit}
        onClose={() => true}
        cancelButton={{ label: 'Cancel' }}
        buttons={[{ label: 'Apply', actionType: 'confirm' }]}
      />,
    )
    const button = screen.getByRole('button', { name: 'Apply' })
    fireEvent.click(button)
    fireEvent.click(button)
    act(() => openDialog('demo', { id: 2 }))
    await act(async () => finish(true))
    expect(useDialogsStore.getState().dialogProps).toEqual({ id: 2 })
    expect(submit).toHaveBeenCalledTimes(1)
  })
})
