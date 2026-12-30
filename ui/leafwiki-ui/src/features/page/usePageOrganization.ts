import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { asApiLocalizedError, mapApiError } from '@/lib/api/errors'
import {
  applyPageRefactor,
  getPageByPath,
  previewPageRefactor,
  updatePage,
  NODE_KIND_PAGE,
  type Page,
  type PageNode,
} from '@/lib/api/pages'
import {
  DIALOG_EDIT_PAGE_METADATA,
  DIALOG_MOVE_PAGE,
  DIALOG_SORT_PAGES,
} from '@/lib/registries'
import i18next from '@/lib/i18n'
import { useConfigStore } from '@/stores/config'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import { usePageEditorStore } from '../editor/pageEditorStore'
import { refreshPageMetadata } from '../viewer/preparePageVersion'
import { canApplyPageUpdate, useViewerStore } from '../viewer/viewer'
import { confirmPageRefactor } from './pageRefactorDialogState'

export type OrganizationAction = (
  onCloseAutoFocus?: (event: Event) => void,
) => void

// Both entry points operate on the node captured when the dialog opens.
// Revalidate the path after flushing edits, before writing any metadata.
export function usePageOrganization(node?: PageNode) {
  const { t } = useTranslation('viewer')
  const openDialog = useDialogsStore((s) => s.openDialog)
  const reloadTree = useTreeStore((s) => s.reloadTree)
  const enableLinkRefactor = useConfigStore((s) => s.enableLinkRefactor)
  const rename = useCallback<OrganizationAction>(
    (onCloseAutoFocus) => {
      if (!node) return
      const { id: nodeId, kind: nodeKind } = node
      const itemLabel =
        nodeKind === NODE_KIND_PAGE
          ? i18next.t('common.page', { ns: 'page' })
          : i18next.t('common.section', { ns: 'page' })
      const itemLabelCapitalized =
        nodeKind === NODE_KIND_PAGE
          ? i18next.t('common.pageCapitalized', { ns: 'page' })
          : i18next.t('common.sectionCapitalized', { ns: 'page' })

      openDialog(DIALOG_EDIT_PAGE_METADATA, {
        onCloseAutoFocus,
        parentId: node.parentId ?? '',
        currentId: node.id,
        itemKind: node.kind,
        title: node.title,
        slug: node.slug,
        onChange: async (title: string, slug: string) => {
          if (usePageEditorStore.getState().page?.id === nodeId) {
            toast.warning(
              t('treeActions.renameEditingWarning', { item: itemLabel }),
            )
            return
          }

          try {
            const prepare = useViewerStore.getState().beforePageAction
            if (prepare && !(await prepare(nodeId))) return
            const page = await getPageByPath(node.path)
            if (page.id !== nodeId) {
              await reloadTree()
              toast.error(t('treeActions.conflictRetryMessage'))
              return
            }
            const titleChanged = page.title !== title
            const slugChanged = page.slug !== slug

            if (!titleChanged && !slugChanged) {
              return
            }

            let updatedPage: Page | null

            // Rename metadata only. Echoing the normalized viewer content
            // can rewrite the original Markdown's whitespace and line endings.
            if (slugChanged && enableLinkRefactor) {
              const preview = await previewPageRefactor(page.id, {
                kind: 'rename',
                title,
                slug,
              })
              const rewriteLinks = await confirmPageRefactor(preview)

              if (rewriteLinks === null) {
                return
              }

              updatedPage = await applyPageRefactor(page.id, {
                kind: 'rename',
                version: page.version,
                title,
                slug,
                rewriteLinks,
              })
            } else {
              updatedPage = await updatePage(
                page.id,
                page.version,
                title,
                slug,
                undefined,
              )
            }

            await reloadTree()

            const viewerPage = useViewerStore.getState().page
            if (
              updatedPage &&
              canApplyPageUpdate(viewerPage, page, updatedPage)
            ) {
              refreshPageMetadata(nodeId)
              useViewerStore.setState({
                page: {
                  ...viewerPage,
                  ...updatedPage,
                  tags: updatedPage.tags ?? page.tags ?? [],
                  properties: updatedPage.properties ?? page.properties ?? {},
                },
                notFound: false,
                error: null,
              })
            }

            toast.success(
              t('treeActions.renamedToast', { item: itemLabelCapitalized }),
            )
          } catch (err) {
            const localized = asApiLocalizedError(err)
            if (localized?.code === 'page_version_conflict') {
              await reloadTree()
              toast.error(t('treeActions.conflictRetryMessage'))
              return
            }

            const mapped = mapApiError(
              err,
              t('treeActions.renameErrorFallback'),
            )
            toast.error(mapped.message)
          }
        },
      })
    },
    [node, enableLinkRefactor, openDialog, reloadTree, t],
  )
  const move = useCallback<OrganizationAction>(
    (onCloseAutoFocus) => {
      if (node)
        openDialog(DIALOG_MOVE_PAGE, { pageId: node.id, onCloseAutoFocus })
    },
    [node, openDialog],
  )
  const sort = useCallback<OrganizationAction>(
    (onCloseAutoFocus) => {
      if (node?.children?.length)
        openDialog(DIALOG_SORT_PAGES, { parent: node, onCloseAutoFocus })
    },
    [node, openDialog],
  )
  return {
    rename: node ? rename : undefined,
    move: node ? move : undefined,
    sort: node?.children?.length ? sort : undefined,
  }
}
