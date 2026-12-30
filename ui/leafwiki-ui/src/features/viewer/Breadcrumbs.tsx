import type { Page, PageNode } from '@/lib/api/pages'
import { useAppMode } from '@/lib/useAppMode'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { useTreeStore } from '@/stores/tree'
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { type ReactNode, useState } from 'react'
import { PageMetadata } from './PageMetadata'
import { ChevronDown, FolderTree, Maximize2, Pencil } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { WorkspaceLocation } from '@/layout/WorkspaceLocation'
import { useViewerStore } from './viewer'

function documentPath(tree: PageNode | null, pagePath: string) {
  const crumbs: { title: string; path: string }[] = []
  let current = tree
  let path = ''
  for (const segment of pagePath.split('/').filter(Boolean)) {
    const match: PageNode | undefined = current?.children?.find(
      (child) => child.slug === segment,
    )
    if (!match) return []
    path += `/${match.slug}`
    crumbs.push({ title: match.title, path })
    current = match
  }
  return crumbs
}

// The page name is metadata, never part of the editable Markdown, search
// matches or the heading index. Keep the compact bar available on scroll.
export function DocumentIdentity({
  page,
  firstTitle,
}: {
  page: Page
  firstTitle?: string
}) {
  // A leading Markdown heading already gives the article its title.
  // The name and complete path stay available in the document bar.
  if (firstTitle) return null
  return (
    <div
      className="document-identity print:hidden"
      data-testid="document-identity"
    >
      <div className="document-identity__name">
        <strong data-testid="document-name">{page.title}</strong>
      </div>
    </div>
  )
}

export default function Breadcrumbs({
  updated,
  firstTitle,
  onRename,
  favorite,
  onFocusDocument,
}: {
  favorite?: ReactNode
  onFocusDocument?: () => void
  onRename?: () => void
  updated?: ReactNode
  firstTitle?: string
}) {
  const [open, setOpen] = useState(false)
  const { t } = useTranslation('viewer')
  const tree = useTreeStore((s) => s.tree)
  const page = useViewerStore((s) => s.page)

  const appMode = useAppMode()

  // Page and navigation load independently. Keep the title and folded
  // actions available even if the path cannot be resolved.
  if (!page || appMode === 'edit') {
    return null
  }

  const breadcrumbs = documentPath(tree, page.path)

  const path = breadcrumbs.length > 0 && (
    <nav className="breadcrumbs-nav" aria-label={t('breadcrumbs.navAriaLabel')}>
      <span className="breadcrumbs-nav__icon" aria-hidden="true">
        <FolderTree size={14} strokeWidth={1.8} />
      </span>
      <ol className="breadcrumbs-nav__list">
        {breadcrumbs.map((crumb, index) => (
          <li key={crumb.path} className="breadcrumbs-nav__item">
            <span className="breadcrumbs-nav__separator">/</span>
            {index === breadcrumbs.length - 1 ? (
              <span className="breadcrumbs-nav__current">{crumb.title}</span>
            ) : (
              <Link
                onClick={() => setOpen(false)}
                to={crumb.path}
                state={createNavigationVisitState()}
                className="breadcrumbs-nav__link"
              >
                {crumb.title}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
  return (
    <div className="document-title">
      {breadcrumbs.length > 1 && (
        <WorkspaceLocation parents={breadcrumbs.slice(0, -1)} />
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <button
            className="document-title-button"
            type="button"
            aria-label={t('document.info') + ' · ' + page.title}
            title={page.title}
            data-testid="document-info"
          >
            <span
              className="breadcrumbs-nav__current truncate"
              data-testid={
                firstTitle && firstTitle !== page.title.trim()
                  ? 'document-name'
                  : undefined
              }
            >
              {page.title}
            </span>
            <ChevronDown size={13} aria-hidden />
          </button>
        </DialogTrigger>
        <DialogContent className="document-info-panel">
          <div className="flex items-center gap-2 pr-7">
            <DialogTitle className="min-w-0">{page.title}</DialogTitle>
            {favorite}
          </div>
          <DialogDescription>{updated || t('document.info')}</DialogDescription>
          {onRename && firstTitle && (
            <p
              className="text-muted-foreground text-sm"
              data-testid="document-name-hint"
            >
              {t('document.nameHint')}
            </p>
          )}
          {onFocusDocument && (
            <button
              type="button"
              data-testid="document-focus"
              className="text-brand hover:bg-surface-alt inline-flex min-h-10 w-fit items-center gap-2 rounded-md px-2 text-sm"
              onClick={() => {
                setOpen(false)
                onFocusDocument()
              }}
            >
              <Maximize2 size={15} aria-hidden />
              {t('document.focus')}
            </button>
          )}
          {onRename && (
            <button
              type="button"
              className="text-brand hover:bg-surface-alt inline-flex min-h-9 w-fit items-center gap-2 rounded-md px-2 text-sm"
              data-testid="document-rename"
              onClick={() => {
                setOpen(false)
                onRename()
              }}
            >
              <Pencil size={15} aria-hidden />
              {t('treeActions.menuRename', {
                item: t(
                  page.kind === 'page'
                    ? 'pageToolbar.itemPage'
                    : 'pageToolbar.itemSection',
                ),
              })}
            </button>
          )}
          {path}
          <PageMetadata page={page} onTagClick={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </div>
  )
}
