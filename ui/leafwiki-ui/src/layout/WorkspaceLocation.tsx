import { createNavigationVisitState } from '@/lib/navigationVisit'
import { normalizeWikiRoutePath } from '@/lib/wikiPath'
import { ChevronRight, Folder } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

export function WorkspaceLocation({
  parents,
}: {
  parents: { title: string; path: string }[]
}) {
  const { t } = useTranslation('viewer')
  const trail = parents.map((node) => node.title).join(' / ')
  return (
    <nav
      className="workspace-location"
      data-parent
      aria-label={t('breadcrumbs.navAriaLabel')}
      title={trail}
    >
      <Folder size={16} aria-hidden />
      {parents.length > 2 && <span aria-hidden>…</span>}
      {parents.slice(-2).map((node, index) => (
        <span key={node.path}>
          {index > 0 && <ChevronRight size={12} aria-hidden />}
          <Link
            to={normalizeWikiRoutePath(node.path)}
            state={createNavigationVisitState()}
            dir="auto"
            title={node.title}
          >
            {node.title}
          </Link>
        </span>
      ))}
    </nav>
  )
}
