import { useDialogsStore } from '@/stores/dialogs'
import { useHotKeysStore } from '@/stores/hotkeys'
import { normalizeHotkeyCombo } from '@/lib/hotkeys'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import BaseDialog from './BaseDialog'

describe('BaseDialog', () => {
  it('honors a rejected dismissal from Escape, Cancel, and the close button', () => {
    useDialogsStore.getState().openDialog('demo', {})
    const onClose = vi.fn(() => false)
    render(
      <BaseDialog
        dialogTitle="Rename"
        dialogDescription="Test"
        dialogType="demo"
        onConfirm={async () => true}
        onClose={onClose}
        cancelButton={{ label: 'Cancel' }}
      />,
    )
    const escape = useHotKeysStore
      .getState()
      .registeredHotkeys[normalizeHotkeyCombo('Escape')].at(-1)!
    act(() => escape.action())
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(
      screen
        .getAllByRole('button')
        .find((button) => button.textContent !== 'Cancel')!,
    )
    expect(onClose).toHaveBeenCalledTimes(3)
    expect(useDialogsStore.getState().dialogType).toBe('demo')
    onClose.mockReturnValue(true)
    act(() => escape.action())
    expect(useDialogsStore.getState().dialogType).toBeNull()
  })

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
