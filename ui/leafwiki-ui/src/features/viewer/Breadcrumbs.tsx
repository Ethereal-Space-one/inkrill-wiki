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
import { ChevronDown, FolderTree, Pencil } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useViewerStore } from './viewer'

function documentPath(tree: PageNode | null, pagePath: string) {
  const crumbs: { title: string; path: string }[] = []
  let current = tree
  let path = ''
  for (const segment of pagePath.split('/').filter(Boolean)) {
    const match: PageNode | undefined = current?.children?.find(
      (child) => child.slug === segment,
    )
    if (!match) break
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
  const { t } = useTranslation('viewer')
  const tree = useTreeStore((s) => s.tree)
  const parents = documentPath(tree, page.path).slice(0, -1)
  const matches = firstTitle === page.title.trim()
  if (matches && !parents.length) return null
  return (
    <div
      className="document-identity print:hidden"
      data-testid="document-identity"
    >
      {parents.length > 0 && (
        <div className="document-identity__path">
          <FolderTree size={14} aria-hidden />
          {parents.map((crumb) => (
            <span key={crumb.path}>
              <Link to={crumb.path} state={createNavigationVisitState()}>
                {crumb.title}
              </Link>
            </span>
          ))}
        </div>
      )}
      {!matches && (
        <div
          className="document-identity__name"
          data-distinct-heading={!!firstTitle || undefined}
        >
          {firstTitle && <span>{t('document.name')}</span>}
          <strong data-testid="document-name">{page.title}</strong>
        </div>
      )}
    </div>
  )
}

export default function Breadcrumbs({
  compact,
  updated,
  onRename,
}: {
  onRename?: () => void
  compact?: boolean
  updated?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const { t } = useTranslation('viewer')
  const tree = useTreeStore((s) => s.tree)
  const page = useViewerStore((s) => s.page)

  const appMode = useAppMode()

  if (!page || !tree || !tree.children) return null

  if (appMode === 'edit') {
    return null
  }

  const breadcrumbs = documentPath(tree, page.path)

  const path = (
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
  if (!compact) return path
  const parent = breadcrumbs.at(-2)
  return (
    <div className="document-title">
      {parent && (
        <div className="document-parent">
          <Link
            to={parent.path}
            title={parent.title}
            state={createNavigationVisitState()}
            className="breadcrumbs-nav__link truncate"
          >
            {parent.title}
          </Link>
          <span aria-hidden>/</span>
        </div>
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
            <span className="truncate">{page.title}</span>
            <ChevronDown size={13} aria-hidden />
          </button>
        </DialogTrigger>
        <DialogContent className="document-info-panel">
          <DialogTitle className="pr-7">{page.title}</DialogTitle>
          <DialogDescription>{updated || t('document.info')}</DialogDescription>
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
