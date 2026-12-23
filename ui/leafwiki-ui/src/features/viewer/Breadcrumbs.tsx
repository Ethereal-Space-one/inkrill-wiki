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
import { ChevronDown, FolderTree } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useViewerStore } from './viewer'

export default function Breadcrumbs({
  compact,
  updated,
}: {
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

  const segments = page.path.split('/').filter(Boolean)

  const buildBreadcrumbs = () => {
    const crumbs = []
    let current = tree
    let path = ''
    for (const segment of segments) {
      if (!current.children) break
      const match = current.children.find((child) => child.slug === segment)
      if (!match) break
      path += `/${match.slug}`
      crumbs.push({ title: match.title, path })
      current = match
    }

    return crumbs
  }

  const breadcrumbs = buildBreadcrumbs()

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
          {path}
          <PageMetadata page={page} onTagClick={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </div>
  )
}
