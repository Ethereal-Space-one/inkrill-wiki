import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { asApiLocalizedError } from '@/lib/api/errors'
import { NODE_KIND_SECTION } from '@/lib/api/pages'
import { purgeTrash, restoreTrash, type TrashItem } from '@/lib/api/trash'
import { useTreeStore } from '@/stores/tree'
import { Loader2, Trash2, Undo2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { TrashEntryMeta } from './TrashEntryMeta'

export type TrashAction = 'restore' | 'purge'

type Props = {
  action: TrashAction
  item: TrashItem
  onCancel: () => void
  onReturnFocus: () => void
  onSuccess: (path?: string) => void
}

export default function TrashActionDialog({
  action,
  item,
  onCancel,
  onReturnFocus,
  onSuccess,
}: Props) {
  const { t } = useTranslation('trash')
  const restoring = action === 'restore'
  const [parentId, setParentId] = useState('')
  const [slug, setSlug] = useState(item.slug)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const byId = useTreeStore((s) => s.byId)
  const reloadTree = useTreeStore((s) => s.reloadTree)
  const loadingTree = useTreeStore((s) => s.loading)
  const treeError = useTreeStore((s) => s.error)

  // Opening settings directly does not mount TreeView. Fetch fresh targets
  // here so a removed or moved parent isn't silently replaced by the root.
  useEffect(() => {
    if (restoring) void reloadTree()
  }, [reloadTree, restoring])

  const treeReady = !loadingTree && treeError === null
  const sections = useMemo(
    () =>
      restoring && treeReady
        ? Object.values(byId)
            .filter(
              (node) => node.id !== 'root' && node.kind === NODE_KIND_SECTION,
            )
            .sort((a, b) => a.path.localeCompare(b.path))
        : [],
    [byId, restoring, treeReady],
  )
  const parent = parentId || item.parentId || 'root'
  const parentPath =
    parent === 'root'
      ? ''
      : treeReady && byId[parent]?.kind === NODE_KIND_SECTION
        ? byId[parent].path
        : undefined
  // An omitted parent asks the server to resolve the original location.
  // Never silently fall back to it when a chosen destination disappears.
  const unavailableParent = !!parentId && parentPath === undefined
  const disabled =
    busy || (restoring && (loadingTree || unavailableParent || !slug.trim()))
  const submit = async () => {
    if (disabled) return
    setBusy(true)
    setError('')
    try {
      if (restoring) {
        const restored = await restoreTrash(item.id, {
          parentId: parentId || undefined,
          slug: slug.trim() === item.slug ? undefined : slug.trim(),
        })
        await reloadTree({ silent: true })
        onSuccess(restored.path)
      } else {
        await purgeTrash(item.id)
        onSuccess()
      }
    } catch (err) {
      const code = asApiLocalizedError(err)?.code
      setError(code?.startsWith('trash_') ? code : 'trash_failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onCancel()
      }}
    >
      <AlertDialogContent
        className="max-h-[90dvh] w-[calc(100%-1.5rem)] grid-cols-[minmax(0,1fr)] overflow-auto rounded-2xl p-4 wrap-anywhere sm:p-6"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onReturnFocus()
        }}
      >
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle className="flex items-start gap-2">
            {restoring ? (
              <Undo2 aria-hidden className="mt-1 size-5 shrink-0" />
            ) : (
              <Trash2 aria-hidden className="text-error mt-1 size-5 shrink-0" />
            )}
            {t(restoring ? 'restoreTitle' : 'purgeTitle', { name: item.title })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {restoring ? t('restoreHint') : t('purgeHint')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="bg-surface-alt space-y-1 rounded-xl p-3 text-sm">
          <p className="font-medium">/{item.path}</p>
          <TrashEntryMeta item={item} />
        </div>

        {restoring && (
          <div>
            <label htmlFor="trash-parent" className="settings__field-label">
              {t('parent')}
            </label>
            <select
              id="trash-parent"
              data-testid="trash-restore-parent"
              value={parentId}
              disabled={busy || loadingTree}
              onChange={(event) => {
                setParentId(event.target.value)
                setError('')
              }}
              className="border-input bg-background mb-4 h-9 w-full rounded-md border px-2 text-sm"
            >
              <option value="">{t('original')}</option>
              <option value="root">{t('root')}</option>
              {unavailableParent && (
                <option value={parentId} disabled>
                  {t('unavailableParent')}
                </option>
              )}
              {sections.map((node) => (
                <option key={node.id} value={node.id}>
                  {node.title} (/{node.path})
                </option>
              ))}
            </select>
            {treeError !== null && (
              <Button
                variant="link"
                disabled={busy || loadingTree}
                onClick={() => void reloadTree()}
              >
                {t('retryTree')}
              </Button>
            )}
            <label htmlFor="trash-slug" className="settings__field-label">
              {t('slug')}
            </label>
            <Input
              id="trash-slug"
              data-testid="trash-restore-slug"
              value={slug}
              disabled={busy}
              spellCheck={false}
              onChange={(event) => {
                setSlug(event.target.value)
                setError('')
              }}
            />
            {parentPath !== undefined && slug.trim() && (
              <p
                role="status"
                className="dialog__path mt-2 break-all"
                data-testid="trash-restore-destination"
              >
                {t('refactorDialog.newPath', { ns: 'page' })} /
                {parentPath && `${parentPath}/`}
                {slug.trim()}
              </p>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="text-error text-sm">
            {t(`error.${error}`, { defaultValue: t('error.trash_failed') })}
          </p>
        )}
        <AlertDialogFooter className="max-sm:gap-2 max-sm:[&>button]:min-h-11">
          <AlertDialogCancel disabled={busy}>
            {t('common.cancel', { ns: 'page' })}
          </AlertDialogCancel>
          <Button
            data-testid={`trash-confirm-${action}`}
            variant={restoring ? 'default' : 'destructive'}
            disabled={disabled}
            onClick={() => void submit()}
          >
            {busy && (
              <Loader2 aria-hidden className="motion-safe:animate-spin" />
            )}
            {t(action)}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
