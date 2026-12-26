import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { createHotkeyDefinition } from '@/lib/shortcuts/shortcutCatalog'
import { useHotKeysStore } from '@/stores/hotkeys'
import { Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

export function DeleteAssetButton({
  name,
  references,
  partial,
  onDelete,
}: {
  name: string
  references?: number
  partial?: boolean
  onDelete: () => Promise<boolean>
}) {
  const { t } = useTranslation('assets')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)

  // Escape dismisses this confirmation without closing the underlying picker.
  useEffect(() => {
    if (!open) return
    const { registerHotkey, unregisterHotkey } = useHotKeysStore.getState()
    const cancel = createHotkeyDefinition('dialog.close', () => {
      if (!pending.current) setOpen(false)
    })
    registerHotkey(cancel)
    return () => unregisterHotkey(cancel)
  }, [open])

  const confirm = async () => {
    if (!open || pending.current) return
    pending.current = true
    setBusy(true)
    try {
      if (await onDelete()) setOpen(false)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(value) => {
        if (!pending.current) setOpen(value)
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          className="asset-item__action-button asset-item__action-button--delete"
          aria-label={t('item.deleteFile')}
          title={t('item.deleteFile')}
          data-testid="asset-delete-button"
        >
          <Trash2 size={16} />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent
        data-testid="asset-delete-confirmation"
        className="max-h-[95dvh] w-[95vw] overflow-y-auto [overflow-wrap:anywhere]"
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t('item.deleteTitle', { name })}</AlertDialogTitle>
          <AlertDialogDescription>
            {references !== undefined && references > 0 && (
              <strong className="text-error block">
                {t('item.references', { count: references })}
              </strong>
            )}
            {partial && (
              <strong className="text-error block">
                {t('item.partialWarning')}
              </strong>
            )}
            {t('item.deleteImpact')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>
            {t('item.cancel')}
          </AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={confirm}
            data-testid="asset-delete-confirm"
          >
            {t('item.deleteFile')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
