import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type AutoSaveStatus = 'idle' | 'saving' | 'paused'

type EditorStore = {
  modeByUser: Record<string, string>
  rememberMode: (userId: string, mode: string) => void
  previewVisible: boolean
  setPreviewVisible: (visible: boolean) => void
  togglePreview: () => void
  previewStacked: boolean
  togglePreviewLayout: () => void
  lineWrap: boolean
  toggleLineWrap: () => void
  spellcheck: boolean
  toggleSpellcheck: () => void
  autoSaveStatus: AutoSaveStatus
  setAutoSaveStatus: (status: AutoSaveStatus) => void
}

export const useEditorStore = create<EditorStore>()(
  persist(
    (set, get) => ({
      modeByUser: {},
      rememberMode: (userId, mode) =>
        set((state) => ({
          modeByUser: { ...state.modeByUser, [userId]: mode },
        })),
      previewVisible: true,
      setPreviewVisible: (visible) => set({ previewVisible: visible }),
      togglePreview: () => set({ previewVisible: !get().previewVisible }),
      previewStacked: false,
      togglePreviewLayout: () => set({ previewStacked: !get().previewStacked }),
      lineWrap: true,
      toggleLineWrap: () => set({ lineWrap: !get().lineWrap }),
      spellcheck: true,
      toggleSpellcheck: () => set({ spellcheck: !get().spellcheck }),
      autoSaveStatus: 'idle',
      setAutoSaveStatus: (status) => set({ autoSaveStatus: status }),
    }),
    {
      name: 'leafwiki-editor-settings',
      partialize: (state) => ({
        modeByUser: state.modeByUser,
        previewVisible: state.previewVisible,
        previewStacked: state.previewStacked,
        lineWrap: state.lineWrap,
        spellcheck: state.spellcheck,
      }),
    },
  ),
)
