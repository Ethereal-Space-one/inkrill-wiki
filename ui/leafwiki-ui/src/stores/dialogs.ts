// Dialogs store
// is used to manage the state of dialogs in the application

import { create } from 'zustand'

type DialogsStore = {
  instanceId: number
  dialogType: string | null
  dialogProps: Record<string, unknown> | null
  openDialog: (
    dialogType: string,
    dialogProps?: Record<string, unknown>,
  ) => void
  isAnyDialogOpen: () => boolean
  closeDialog: () => void
}

export const useDialogsStore = create<DialogsStore>((set, get) => ({
  instanceId: 0,
  dialogType: null,
  dialogProps: null,
  openDialog: (dialogType: string, dialogProps?: Record<string, unknown>) => {
    set((state) => ({
      instanceId: state.instanceId + 1,
      dialogType,
      dialogProps,
    }))
  },
  isAnyDialogOpen: () => {
    return get().dialogType !== null
  },
  closeDialog: () => {
    set({ dialogType: null, dialogProps: null })
  },
}))
