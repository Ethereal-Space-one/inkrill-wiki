import { SubpageCount } from '@/components/SubpageCount'
import { Button } from '@/components/ui/button'
import { NODE_KIND_PAGE, NODE_KIND_SECTION, Page } from '@/lib/api/pages'
import i18next from '@/lib/i18n'
import { formatRelativeTime } from '@/lib/formatDate'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { DIALOG_ADD_PAGE } from '@/lib/registries'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import { FilePlus, FileText, Folder, FolderPlus } from 'lucide-react'
import { Link } from 'react-router'

const t = (key: string, opts?: Record<string, unknown>) =>
  i18next.t(key, { ...opts, ns: 'viewer' })

type EmptySectionChildrenListProps = {
  page: Page
  keepChildren?: boolean
}

export default function EmptySectionChildrenList({
  page,
  keepChildren = false,
}: EmptySectionChildrenListProps) {
  const getPageById = useTreeStore((s) => s.getPageById)
  const node = getPageById(page.id)
  const openDialog = useDialogsStore((s) => s.openDialog)
  const tree = useTreeStore((s) => s.tree)
  const isReadOnly = useIsReadOnly()

  if (!tree) {
    return null
  }

  if (!node || node.kind !== NODE_KIND_SECTION) {
    return null
  }

  // Writing an introduction must not remove the section's navigation.
  const hasIntroduction = !!page.content?.trim()
  if (
    hasIntroduction &&
    isReadOnly &&
    (!keepChildren || !node.children?.length)
  ) {
    return null
  }

  const children = node.children ?? []
  const hasChildren = children.length > 0
  const rows = children.map((child) => {
    const editor = child.metadata?.lastAuthor?.username
    const time = formatRelativeTime(child.metadata?.updatedAt)
    const update = !time
      ? ''
      : editor
        ? t('section.updatedByLabel', { editor, time })
        : t('section.updatedLabel', { time })
    return { child, update }
  })
  // Bulk imports often share both author and time. Show that once for the list.
  const commonUpdate =
    rows.length > 1 && rows.every((row) => row.update === rows[0].update)
      ? rows[0].update
      : ''

  return (
    <nav
      aria-label={t('section.subpagesAriaLabel', { title: page.title })}
      className="child-list__section not-prose rounded-none border-0 bg-transparent px-0 py-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="child-list__section-title m-0! min-w-0 wrap-anywhere">
          {hasChildren || hasIntroduction
            ? t('section.overviewTitle', { title: page.title })
            : t('section.emptyTitle')}
        </h2>
        {!isReadOnly && (
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={(event) =>
                openDialog(DIALOG_ADD_PAGE, {
                  parentId: page.id,
                  returnFocus: event.currentTarget,
                  nodeKind: NODE_KIND_PAGE,
                })
              }
              variant="outline"
              size="sm"
            >
              <FilePlus size={16} aria-hidden />
              {t('section.addPage')}
            </Button>
            <Button
              onClick={(event) =>
                openDialog(DIALOG_ADD_PAGE, {
                  parentId: page.id,
                  returnFocus: event.currentTarget,
                  nodeKind: NODE_KIND_SECTION,
                })
              }
              variant="outline"
              size="sm"
            >
              <FolderPlus size={16} aria-hidden />
              {t('section.addSection')}
            </Button>
          </div>
        )}
      </div>
      {!hasChildren ? (
        <p className="text-muted mt-2 text-sm wrap-anywhere">
          {isReadOnly
            ? t('section.emptyDescriptionReadOnly', { title: page.title })
            : t('section.emptyDescriptionEditor', { title: page.title })}
        </p>
      ) : (
        <>
          {!keepChildren && (
            <p className="text-muted mt-2 text-sm">
              {isReadOnly ? (
                t('section.overviewDescriptionReadOnly')
              ) : (
                <>
                  {t('section.overviewDescriptionBase')}{' '}
                  {t('section.overviewDescriptionEditorHint')}
                </>
              )}
            </p>
          )}
          <ul className="border-surface-border mt-3 list-none border-t p-0">
            {rows.map(({ child, update }) => {
              const isSection = child.kind === NODE_KIND_SECTION
              const Icon = isSection ? Folder : FileText
              return (
                <li
                  key={child.id}
                  className="border-surface-border/60 m-0 flex min-w-0 items-center gap-2 border-b"
                >
                  <Link
                    to={`/${child.path}`}
                    state={createNavigationVisitState()}
                    aria-description={
                      isSection ? t('section.sectionSuffix') : undefined
                    }
                    className="hover:bg-surface-alt flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-2 font-medium"
                  >
                    <Icon
                      size={16}
                      aria-hidden
                      className="text-muted-foreground shrink-0"
                    />
                    <span className="min-w-0 wrap-anywhere">{child.title}</span>{' '}
                    {isSection && (
                      <SubpageCount
                        count={child.children?.length ?? 0}
                        testId={`subpage-count-${child.id}`}
                      />
                    )}
                  </Link>
                  {!commonUpdate && update && (
                    <span
                      className="text-muted-foreground max-w-[42%] truncate text-right text-xs max-sm:sr-only"
                      title={update}
                    >
                      {update}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
          {commonUpdate && (
            <p className="text-muted-foreground mt-2 text-right text-xs wrap-anywhere">
              {commonUpdate}
            </p>
          )}
        </>
      )}
    </nav>
  )
}
