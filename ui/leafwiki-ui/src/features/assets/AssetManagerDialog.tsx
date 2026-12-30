import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DIALOG_ASSET_MANAGER } from '@/lib/registries'
import { createHotkeyDefinition } from '@/lib/shortcuts/shortcutCatalog'
import { useDialogsStore } from '@/stores/dialogs'
import { HotKeyDefinition, useHotKeysStore } from '@/stores/hotkeys'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AssetManager,
  type AssetPickerMode,
  type AssetReferences,
} from './AssetManager'

export type AssetManagerDialogProps = {
  pageId: string
  mode?: AssetPickerMode
  references?: AssetReferences
  onInsert: (markdown: string) => boolean
  onCloseFocus?: () => void
  onFilenameChange?: (before: string, after: string) => void
  onAssetVersionChange?: () => void
  isRenamingRef: React.RefObject<boolean>
}

export function AssetManagerDialog(props: AssetManagerDialogProps) {
  const { t } = useTranslation('assets')
  const {
    pageId,
    mode,
    onInsert,
    onCloseFocus,
    onFilenameChange,
    onAssetVersionChange,
    isRenamingRef,
  } = props
  const inserting = mode && mode !== 'files'
  const closeDialog = useDialogsStore((s) => s.closeDialog)
  const open = useDialogsStore((s) => s.dialogType === DIALOG_ASSET_MANAGER)
  const registerHotkey = useHotKeysStore((s) => s.registerHotkey)
  const unregisterHotkey = useHotKeysStore((s) => s.unregisterHotkey)

  useEffect(() => {
    if (open) {
      isRenamingRef.current = false
    }

    const cancelHotkey: HotKeyDefinition = createHotkeyDefinition(
      'dialog.close',
      () => {
        if (open) {
          closeDialog()
        }
      },
    )

    registerHotkey(cancelHotkey)
    return () => {
      unregisterHotkey(cancelHotkey)
    }
  }, [open, isRenamingRef, registerHotkey, unregisterHotkey, closeDialog])

  const insert = (markdown: string) => {
    const { dialogType, dialogProps } = useDialogsStore.getState()
    // A completed upload belongs to the page and picker that started it.
    if (
      dialogType !== DIALOG_ASSET_MANAGER ||
      dialogProps?.onInsert !== onInsert ||
      dialogProps.pageId !== pageId ||
      dialogProps.mode !== mode
    )
      return false
    const inserted = onInsert(markdown)
    if (inserted) closeDialog()
    return inserted
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(onOpen) => {
        if (!onOpen) {
          closeDialog()
        }
      }}
    >
      <DialogContent
        className="asset-manager-dialog__content max-h-[95dvh] max-w-2xl overflow-y-auto max-sm:gap-2 max-sm:p-4"
        onCloseAutoFocus={(event) => {
          if (onCloseFocus && !useDialogsStore.getState().isAnyDialogOpen()) {
            event.preventDefault()
            onCloseFocus()
          }
        }}
        onEscapeKeyDown={(e: KeyboardEvent) => {
          e.preventDefault()
        }}
      >
        <DialogHeader>
          <DialogTitle className="px-6 sm:px-0 sm:pr-6">
            {t(inserting ? `dialog.${mode}Title` : 'dialog.title')}
          </DialogTitle>
          <DialogDescription className="max-sm:text-xs">
            {t(
              inserting
                ? `dialog.${mode}Description`
                : props.references
                  ? 'manager.referenceHint'
                  : 'manager.manageHint',
            )}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <AssetManager
            key={`${pageId}-${mode ?? 'manage'}`}
            pageId={pageId}
            mode={mode}
            references={props.references}
            onAssetVersionChange={onAssetVersionChange}
            onInsert={insert}
            onFilenameChange={onFilenameChange}
            isRenamingRef={isRenamingRef}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
