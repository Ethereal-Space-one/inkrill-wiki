import i18next from '@/lib/i18n'
import { SearchResultItem } from '@/lib/api/search'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { buildViewUrl } from '@/lib/routePath'
import { normalizeWikiRoutePath } from '@/lib/wikiPath'
import { forwardRef, type MouseEventHandler } from 'react'
import { Link, useLocation } from 'react-router'
import { usePageEditorStore } from '../editor/pageEditorStore'
import { BookOpen, FileText, Folder, FolderOpen } from 'lucide-react'
import { useTreeStore } from '@/stores/tree'
import { SearchResultText } from './SearchResultText'

const t = (key: string, opts?: Record<string, unknown>) =>
  i18next.t(key, { ...opts, ns: 'search' })

type SearchResultCardProps = {
  item: SearchResultItem
  query: string
  isSelected?: boolean
  onClick?: MouseEventHandler<HTMLAnchorElement>
  onFocus?: () => void
}

const SearchResultCard = forwardRef<HTMLAnchorElement, SearchResultCardProps>(
  function SearchResultCard(
    { item, query, isSelected = false, onClick, onFocus },
    ref,
  ) {
    const location = useLocation()
    const currentEditorPageId = usePageEditorStore(
      (state) => state.page?.id ?? state.initialPage?.id,
    )
    const currentViewPath = normalizeWikiRoutePath(
      buildViewUrl(location.pathname),
    )
    const resultPath = normalizeWikiRoutePath(item.path)
    const resultUrl = `${resultPath}${location.search}`
    const isRouteActive = currentViewPath === resultPath
    const isEditorActive = currentEditorPageId === item.page_id
    const isCurrent = isRouteActive || isEditorActive
    const parent = useTreeStore((s) =>
      s
        .getAncestors(item.page_id)
        .filter((id) => id !== 'root')
        .map((id) => s.byId[id]?.title)
        .filter(Boolean)
        .join(' / '),
    )
    const FolderIcon = isCurrent ? FolderOpen : Folder
    const PageIcon = isCurrent ? BookOpen : FileText
    const Icon = item.kind === 'section' ? FolderIcon : PageIcon
    const kindLabel =
      item.kind === 'section'
        ? t('resultCard.kindSection')
        : t('resultCard.kindPage')

    return (
      <Link
        ref={ref}
        to={resultUrl}
        replace={false}
        onClick={onClick}
        state={createNavigationVisitState({
          searchResult: true,
          searchOriginKey: location.key,
        })}
        data-testid={`search-result-card-${item.page_id}`}
        aria-current={isRouteActive ? 'page' : undefined}
        onFocus={onFocus}
        className={`list-view__item search-result-card search-entry ${
          isSelected
            ? 'list-view__item--active search-result-card--selected'
            : ''
        } ${isCurrent ? 'search-result-card--route-active' : ''}`.trim()}
      >
        <span className="flex min-w-0 items-start gap-2">
          <Icon
            aria-hidden
            className="text-muted-foreground mt-0.5 size-4 shrink-0"
          />
          <SearchResultText
            titleTestId={`search-result-card-title-${item.page_id}`}
            query={query}
            title={item.title}
            highlightedTitle={item.title}
            parent={parent}
            path={item.path}
            excerpt={item.excerpt}
          />
          <span className="sr-only">{kindLabel}</span>
        </span>
      </Link>
    )
  },
)

export default SearchResultCard
