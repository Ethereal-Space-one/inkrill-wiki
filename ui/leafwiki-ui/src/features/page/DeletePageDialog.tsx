import BaseDialog from '@/components/BaseDialog'
import { Checkbox } from '@/components/ui/checkbox'
import { asApiLocalizedError } from '@/lib/api/errors'
import {
  deletePage,
  type DeletePreview,
  previewDeletion,
  NODE_KIND_PAGE,
} from '@/lib/api/pages'
import { handleFieldErrors } from '@/lib/handleFieldErrors'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { useViewerStore } from '../viewer/viewer'
import { DIALOG_DELETE_PAGE_CONFIRMATION } from '@/lib/registries'
import { useConfigStore } from '@/stores/config'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import { AlertTriangle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'

export type DeletePageDialogProps = {
  onCloseAutoFocus?: (event: Event) => void
  pageId: string
  redirectTo: string
}

async function prepareDeletion(pageId: string): Promise<boolean> {
  const { page, beforePageAction } = useViewerStore.getState()
  if (!beforePageAction) return true
  // A tree action can remove the active editor's entire parent section.
  // The save guard only flushes when passed the editor's own page ID.
  const tree = useTreeStore.getState()
  if (
    page &&
    page.id !== pageId &&
    tree.byId[page.id] &&
    !tree.getAncestors(page.id).includes(pageId)
  )
    return true
  try {
    return await beforePageAction(page?.id ?? pageId)
  } catch {
    return false
  }
}

export function DeletePageDialog({
  onCloseAutoFocus,
  pageId,
  redirectTo,
}: DeletePageDialogProps) {
  const { t } = useTranslation('page')
  const authDisabled = useConfigStore((s) => s.authDisabled)
  const navigate = useNavigate()
  const reloadTree = useTreeStore((s) => s.reloadTree)
  const page = useTreeStore((s) => s.getPageById(pageId))
  const open = useDialogsStore(
    (s) => s.dialogType === DIALOG_DELETE_PAGE_CONFIRMATION,
  )

  const [loading, setLoading] = useState(false)
  const [deleteRecursive, setDeleteRecursive] = useState(false)
  const [pageModifiedWarning, setPageModifiedWarning] = useState(false)
  const [, setFieldErrors] = useState<Record<string, string>>({})

  const [preview, setPreview] = useState<
    | (DeletePreview & { id: string; version: string; signal: AbortSignal })
    | null
  >(null)
  const [previewFailed, setPreviewFailed] = useState(false)
  const [generation, refresh] = useState(0)
  const ready =
    preview?.id === pageId && !preview.signal.aborted && !!preview.token

  useEffect(() => {
    // DialogManager retains the component while the exit animation plays.
    if (!open) return
    const controller = new AbortController()
    const { signal } = controller
    setPreview(null)
    setPreviewFailed(false)
    setDeleteRecursive(false)
    async function loadPreview() {
      const saved = await prepareDeletion(pageId)
      if (signal.aborted) return
      if (!saved) {
        setPreviewFailed(true)
        return
      }
      try {
        // Pair the version acknowledged after saving with this confirmation.
        // A collaborator's edit while the dialog is open requires new consent.
        const version = useTreeStore.getState().byId[pageId]?.version
        if (version === undefined) {
          setPreviewFailed(true)
          return
        }
        const data = await previewDeletion(pageId)
        if (!signal.aborted)
          setPreview({ ...data, id: pageId, version, signal })
      } catch {
        if (!signal.aborted) setPreviewFailed(true)
      }
    }
    void loadPreview()
    return () => controller.abort()
  }, [open, pageId, generation])

  const backlinks = ready ? preview.backlinks : []

  if (!page) return null
  const hasChildren = ready
    ? preview.pages > 1
    : (page.children?.length ?? 0) > 0
  const itemLabel =
    page.kind === NODE_KIND_PAGE ? t('common.page') : t('common.section')
  const itemLabelCapitalized =
    page.kind === NODE_KIND_PAGE
      ? t('common.pageCapitalized')
      : t('common.sectionCapitalized')

  const handleDelete = async (): Promise<boolean> => {
    if (!ready || loading || (hasChildren && !deleteRecursive)) return false
    setLoading(true)
    try {
      const saved = await prepareDeletion(pageId)
      if (preview.signal.aborted) return false
      if (!saved) {
        setPreview(null)
        setDeleteRecursive(false)
        setPreviewFailed(true)
        return false
      }
      await deletePage(pageId, deleteRecursive, preview.version, preview.token)
      toast.success(
        t('deleteDialog.deletedToast', { item: itemLabelCapitalized }),
      )
      navigate(redirectTo, { state: createNavigationVisitState() })
      reloadTree().catch(console.error)
      return true
    } catch (err) {
      console.warn(err)
      const localized = asApiLocalizedError(err)
      if (localized?.code === 'page_version_conflict') {
        setPageModifiedWarning(true)
        setPreview(null)
        setDeleteRecursive(false)
        await reloadTree().catch(console.error)
        if (preview.signal.aborted) return false
        const viewerPage = useViewerStore.getState().page
        if (viewerPage?.id === pageId && viewerPage.path) {
          useViewerStore
            .getState()
            .loadPageData({ pageId })
            .catch(console.error)
        }
        refresh((n) => n + 1)
      } else {
        handleFieldErrors(
          err,
          setFieldErrors,
          t('deleteDialog.deleteErrorFallback', { item: itemLabel }),
        )
      }
      return false
    } finally {
      setLoading(false)
    }
  }

  return (
    <BaseDialog
      onCloseAutoFocus={onCloseAutoFocus}
      preventDismiss={loading}
      dialogType={DIALOG_DELETE_PAGE_CONFIRMATION}
      dialogTitle={t('deleteDialog.title', { item: itemLabelCapitalized })}
      dialogDescription={t('deleteDialog.description', {
        item: itemLabel,
        name: page.title,
      })}
      onClose={() => true}
      onConfirm={async (): Promise<boolean> => {
        return await handleDelete()
      }}
      defaultAction="cancel"
      testidPrefix="delete-page-dialog"
      cancelButton={{
        label: t('common.cancel'),
        variant: 'outline',
        disabled: loading,
        autoFocus: true,
      }}
      buttons={[
        {
          label: loading
            ? t('deleteDialog.deleting')
            : t('deleteDialog.delete'),
          actionType: 'confirm',
          autoFocus: false,
          loading,
          disabled: loading || !ready || (hasChildren && !deleteRecursive),
          variant: 'destructive',
        },
      ]}
    >
      <div className="space-y-3">
        <p className="dialog__path break-all" data-testid="delete-page-path">
          /{page.path}
        </p>
        {authDisabled && (
          <p className="text-muted-foreground text-sm">
            {t('deleteDialog.authRequired')}
          </p>
        )}
        {pageModifiedWarning && (
          <div
            className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
            data-testid="delete-page-dialog-modified-warning"
          >
            <div className="flex items-start gap-2 font-medium">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{t('deleteDialog.modifiedWarningTitle')}</span>
            </div>
            <p className="mt-1">{t('deleteDialog.modifiedWarningBody')}</p>
          </div>
        )}
        {ready &&
          (backlinks.length > 0 ? (
            <div
              className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
              data-testid="delete-page-dialog-backlinks-warning"
            >
              <div className="flex items-start gap-2 font-medium">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {t('deleteDialog.backlinksWarning', {
                    count: backlinks.length,
                  })}
                </span>
              </div>
              <p className="mt-2 text-sm">
                {t('deleteDialog.backlinksWarningBody')}
              </p>
              <ul
                className="mt-3 max-h-40 space-y-1 overflow-auto pr-1 text-sm"
                data-testid="delete-page-dialog-backlinks-list"
              >
                {backlinks.map((backlink) => (
                  <li key={backlink.from_page_id}>
                    <Link
                      className="underline"
                      to={backlink.from_path}
                      state={createNavigationVisitState()}
                    >
                      {backlink.from_title}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p
              className="text-muted-foreground text-sm"
              data-testid="delete-page-dialog-no-backlinks"
            >
              {t('deleteDialog.noBacklinks')}
            </p>
          ))}

        <div role="status" data-testid="delete-page-dialog-scope">
          {ready ? (
            t('deleteDialog.scope', {
              pages: preview.pages,
              assets: preview.assets,
            })
          ) : previewFailed ? (
            <button
              type="button"
              className="underline"
              onClick={() => refresh((n) => n + 1)}
            >
              {t('deleteDialog.retryPreview')}
            </button>
          ) : (
            t('deleteDialog.checking')
          )}
        </div>
        {hasChildren && (
          <div className="delete-page-dialog__recursive">
            <label className="delete-page-dialog__recursive-label">
              <Checkbox
                data-testid="delete-page-dialog-recursive-delete-checkbox"
                disabled={!ready || loading}
                checked={deleteRecursive}
                onCheckedChange={(val) => setDeleteRecursive(!!val)}
              />
              {t('deleteDialog.deleteSubpages')}
            </label>
          </div>
        )}
      </div>
    </BaseDialog>
  )
}
