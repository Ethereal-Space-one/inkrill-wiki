import { normalizeWikiRoutePath } from '@/lib/wikiPath'
import { QuickSearchExcerpt } from '../page-switcher/QuickSearchExcerpt'
import HighlightedSearchTitle from './HighlightedSearchTitle'

type Props = {
  query: string
  title: string
  highlightedTitle?: string
  parent: string
  path: string
  excerpt?: string
  titleTestId?: string
}

// Both entry points render the same document identity and match window.
// Only the index uses encoded titles with highlight markers. The tree's
// titles are literal text, including any characters like "<b>" or "&amp;".
export function SearchResultText({
  query,
  title,
  highlightedTitle,
  parent,
  path,
  excerpt,
  titleTestId,
}: Props) {
  return (
    <span className="min-w-0 flex-1">
      <span
        className="text-interface-text [&_b]:text-brand block text-sm font-medium wrap-anywhere"
        data-testid={titleTestId}
      >
        {highlightedTitle ? (
          <HighlightedSearchTitle text={highlightedTitle} />
        ) : (
          title
        )}
      </span>
      <span className="text-muted-foreground mt-0.5 block text-xs wrap-anywhere">
        {parent && parent + ' · '}
        {normalizeWikiRoutePath(path)}
      </span>
      {excerpt && (
        <span className="search-result-card__excerpt mb-0 block">
          <QuickSearchExcerpt text={excerpt} query={query} />
        </span>
      )}
    </span>
  )
}
