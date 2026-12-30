import BaseDialog from '@/components/BaseDialog'
import {
  applyPageRefactor,
  movePage,
  NODE_KIND_PAGE,
  PageNode,
  PageRefactorPreview,
  previewPageRefactor,
} from '@/lib/api/pages'
import { handleFieldErrors } from '@/lib/handleFieldErrors'
import { DIALOG_MOVE_PAGE } from '@/lib/registries'
import { useConfigStore } from '@/stores/config'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { preparePageVersion } from '../viewer/preparePageVersion'
import { PageSelect } from './PageSelect'
import { PageDestination } from './PageAddress'
import { refreshAfterPageRefactor } from './pageMutationRefresh'
import { confirmPageRefactor } from './pageRefactorDialogState'

export function MovePageDialog({
  pageId,
  onCloseAutoFocus,
}: {
  pageId: string
  onCloseAutoFocus?: (event: Event) => void
}) {
  const { t } = useTranslation('page')
  const { tree, byId, getAncestors } = useTreeStore()
  const [pending, setPending] = useState<'preview' | 'saving' | null>(null)
  const loading = pending !== null
  const [, setFieldErrors] = useState<Record<string, string>>({})
  const page = useTreeStore((s) => s.getPageById(pageId))
  const enableLinkRefactor = useConfigStore((s) => s.enableLinkRefactor)
  // get opened route from react router
  const currentPath = useLocation().pathname
  const navigate = useNavigate()

  const parentId = useMemo(() => {
    const findParent = (node: PageNode): string | null => {
      for (const child of node.children || []) {
        if (child.id === pageId) return node.id
        const found = findParent(child)
        if (found) return found
      }
      return null
    }

    if (!tree) return null
    return findParent(tree)
  }, [tree, pageId])

  const [newParentId, setNewParentId] = useState<string>(parentId || '')

  if (!tree) return null
  if (!parentId) return null
  if (!page) return null

  const itemLabel =
    page.kind === NODE_KIND_PAGE ? t('common.page') : t('common.section')
  const itemLabelCapitalized =
    page.kind === NODE_KIND_PAGE
      ? t('common.pageCapitalized')
      : t('common.sectionCapitalized')

  const target = newParentId === 'root' ? tree : byId[newParentId]
  const targetPath =
    target?.path && target.path !== '/'
      ? `${target.path}/${page.slug}`
      : page.slug
  const changed =
    !!target &&
    newParentId !== parentId &&
    newParentId !== pageId &&
    !getAncestors(newParentId).includes(pageId)
  const conflict =
    changed && target.children?.some((child) => child.slug === page.slug)
  const disabled = loading || !changed || !!conflict

  const handleMove = async (): Promise<boolean> => {
    if (disabled) return false

    const { instanceId } = useDialogsStore.getState()
    const active = () => {
      const dialog = useDialogsStore.getState()
      return (
        dialog.dialogType === DIALOG_MOVE_PAGE &&
        dialog.instanceId === instanceId
      )
    }
    setPending('preview')
    try {
      const version = await preparePageVersion(pageId, page.version)
      if (version === undefined || !active()) return false

      let preview: PageRefactorPreview

      if (enableLinkRefactor) {
        preview = await previewPageRefactor(pageId, {
          kind: 'move',
          parentId: newParentId,
        })
        // A late preview must not reopen a cancelled form or silently move
        // a page with no references after the user has already left.
        if (!active()) return false
        setPending('saving')
        const rewriteLinks = await confirmPageRefactor(preview)
        if (rewriteLinks === null) {
          return false
        }

        await applyPageRefactor(pageId, {
          kind: 'move',
          version,
          parentId: newParentId,
          rewriteLinks,
        })
      } else {
        setPending('saving')
        await movePage(pageId, version, newParentId)
        preview = {
          kind: 'move',
          pageId,
          oldPath: page.path,
          newPath: targetPath,
          affectedPages: [],
          counts: { affectedPages: 0, matchedLinks: 0 },
          warnings: [],
        }
      }

      await refreshAfterPageRefactor({
        preview,
        currentPath,
        navigate,
      })

      toast.success(t('moveDialog.movedToast'))
      return true // Close the dialog
    } catch (err: unknown) {
      console.warn(err)
      handleFieldErrors(
        err,
        setFieldErrors,
        t('moveDialog.moveErrorFallback', { item: itemLabel }),
      )
      return false
    } finally {
      setPending(null)
    }
  }

  return (
    <BaseDialog
      onCloseAutoFocus={onCloseAutoFocus}
      preventDismiss={pending === 'saving'}
      contentClassName="max-h-[95dvh] grid-cols-1 overflow-y-auto"
      dialogType={DIALOG_MOVE_PAGE}
      testidPrefix="move-page-dialog"
      dialogTitle={t('moveDialog.title', { item: itemLabelCapitalized })}
      dialogDescription={t('moveDialog.description', { item: itemLabel })}
      onClose={() => true}
      onConfirm={async (type) => {
        if (type === 'confirm') {
          return await handleMove()
        }
        return false
      }}
      cancelButton={{
        label: t('common.cancel'),
        variant: 'outline',
        autoFocus: false,
      }}
      buttons={[
        {
          label: t('moveDialog.move'),
          actionType: 'confirm',
          loading,
          disabled,
          variant: 'default',
        },
      ]}
    >
      {target && (
        <PageDestination
          parentId={newParentId}
          path={target.path}
          prefix="move-page"
        />
      )}
      <fieldset disabled={loading} className="min-w-0">
        <PageSelect
          pageID={newParentId}
          excludeId={pageId}
          onChange={setNewParentId}
          autoFocus
        />
      </fieldset>
      <div
        className="space-y-1 text-sm"
        data-testid="move-page-preview"
        aria-live="polite"
      >
        <p>
          {t('refactorDialog.oldPath')}{' '}
          <span className="dialog__path break-all">/{page.path}</span>
        </p>
        {changed && (
          <>
            <p>
              {t('refactorDialog.newPath')}{' '}
              <span className="dialog__path break-all">/{targetPath}</span>
            </p>
            {conflict ? (
              <p role="alert" className="text-error">
                {t('createByPathDialog.existsAlert')}
              </p>
            ) : (
              <p className="text-muted">
                {t('moveDialog.keepAssets')}{' '}
                {!enableLinkRefactor && t('moveDialog.noRewrite')}
              </p>
            )}
          </>
        )}
      </div>
    </BaseDialog>
  )
}
