import { createNavigationVisitState } from '@/lib/navigationVisit'
import { normalizeWikiRoutePath } from '@/lib/wikiPath'
import { useTreeStore } from '@/stores/tree'
import { ChevronRight, Folder, Library } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

export function WorkspaceLocation() {
  const { t } = useTranslation('viewer')
  const id = useTreeStore((s) => s.activeNodeId)
  const byId = useTreeStore((s) => s.byId)
  const getAncestors = useTreeStore((s) => s.getAncestors)
  const parents = id
    ? getAncestors(id)
        .map((key) => byId[key])
        .filter(
          (node) =>
            node && node.id !== 'root' && node.path && node.path !== '/',
        )
    : []
  if (!parents.length)
    return (
      <div className="workspace-location">
        <Library size={16} aria-hidden />
        <span>{t('layout.library')}</span>
      </div>
    )
  const trail = parents.map((node) => node.title).join(' / ')
  return (
    <nav
      className="workspace-location"
      data-parent
      aria-label={t('breadcrumbs.navAriaLabel')}
      title={trail}
    >
      <Folder size={16} aria-hidden />
      {parents.map((node, index) => (
        <span key={node.id}>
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
