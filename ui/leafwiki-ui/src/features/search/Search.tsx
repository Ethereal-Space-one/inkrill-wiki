import { readTagFilters, setTagFilters, tagLabel } from '@/lib/tagFilters'
import i18next from '@/lib/i18n'
import { Trans } from 'react-i18next'
import { ListView, ListViewList, ListViewStatus } from '@/components/ListView'
import { Pagination } from '@/components/Pagination'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Input } from '@/components/ui/input'
import { asApiLocalizedError, mapApiError } from '@/lib/api/errors'
import { RetryIndexButton } from '@/features/tree/RetryIndexButton'
import { SearchFiltersPanel } from './SearchFiltersPanel'
import { SearchIndexNotice } from './SearchIndexNotice'
import { useSearchIndex } from './useSearchIndex'
import { useLayoutPortalsStore } from '@/stores/layoutPortals'
import { useSearchReturn } from './useSearchReturn'
import {
  readSearchFilters,
  searchFilterKeys,
  type SearchFilters,
  searchPages,
  type SearchResult,
} from '@/lib/api/search'
import { MIN_SEARCH_QUERY_LENGTH as MIN_QUERY_LENGTH } from '@/lib/scrollToSearchQuery'
import { formatDateTime } from '@/lib/formatDate'
import { fetchTags, TagCount } from '@/lib/api/tags'
import { useDebounce } from '@/lib/useDebounce'
import { SIDEBAR_OPEN_HOTKEYS } from '@/lib/shortcuts/shortcutCatalog'
import { useSessionStore } from '@/stores/session'
import { CircleAlert, SearchX, Tags, X } from 'lucide-react'
import {
  startTransition,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useOptimistic,
  useRef,
  useState,
} from 'react'
import { useSearchParams } from 'react-router'
import HighlightedSearchTitle from './HighlightedSearchTitle'
import SearchResultCard from './SearchResultCard'
import {
  SearchSyntaxHelpButton,
  SearchSyntaxHelpPanel,
} from './SearchSyntaxHelp'
import { useCloseSyntaxHelpOnEscape } from './useCloseSyntaxHelpOnEscape'

type SearchProps = {
  active?: boolean
}

const t = (key: string, opts?: Record<string, unknown>) =>
  i18next.t(key, { ...opts, ns: 'search' })

// Shorter queries are not sent: a single character would prefix-match
// almost every page, while two already cover common wiki words (Pi, HR,
// IP, Go, C#).

// The backend rejects longer queries (search_query_too_long); the term cap
// it also enforces can only be checked there, after parsing.
const MAX_QUERY_LENGTH = 256

const isSearchableQuery = (query: string) =>
  Array.from(query.trim()).length >= MIN_QUERY_LENGTH

function describeFilters(query: string, tags: readonly string[]) {
  if (query && tags.length)
    return t('results.filterQueryWithTags', { query, count: tags.length })
  if (query) return t('results.filterQuery', { query })
  if (tags.length === 1)
    return t('results.filterTagged', { tag: tagLabel(tags[0]) })
  return tags.length
    ? t('results.filterTaggedWith', { count: tags.length })
    : ''
}

export default function Search(props: SearchProps) {
  // Switching accounts also discards pending results, tag facets and visits.
  const owner = useSessionStore((s) => s.user?.id)
  return <SearchPanel key={owner} {...props} />
}

function SearchPanel({ active = false }: SearchProps) {
  const [searchParams, setSearchParams] = useSearchParams()
  const urlQuery = searchParams.get('q') ?? ''
  // Display the latest typed value until the router catches up. Copying
  // every URL change back in an effect can overwrite a newer keystroke.
  const [inputQuery, setInputQuery] = useOptimistic(urlQuery)
  // Keep unfinished IME text local to the field, even if composition
  // lasts longer than the search debounce. Only commit it on compositionend.
  const [composition, setComposition] = useState<string | null>(null)
  const activeTags = readTagFilters(searchParams)
  // Preserve tag boundaries, including newlines in imported YAML strings.
  const activeTagsKey = JSON.stringify(activeTags)
  const debouncedActiveTagsKey = useDebounce(activeTagsKey, 180)

  const filterKey = JSON.stringify(readSearchFilters(searchParams))
  const filters = useMemo(
    () => JSON.parse(filterKey) as SearchFilters,
    [filterKey],
  )
  const hasFilters = filterKey !== '{}'
  const scoped = hasFilters || activeTags.length > 0
  const [attempt, setAttempt] = useState(0)
  const pageNumber = Number(searchParams.get('searchPage'))
  const page =
    Number.isInteger(pageNumber) && pageNumber > 0 && pageNumber <= 1001
      ? pageNumber - 1
      : 0
  const [activeIndex, setActiveIndex] = useState(0)
  const [availableTags, setAvailableTags] = useState<TagCount[]>([])
  const [tagAttempt, setTagAttempt] = useState(0)
  const [availableTagsError, setAvailableTagsError] = useState(false)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const resultsPanelRef = useRef<HTMLDivElement>(null)
  // Like the query and the tag accordion, the help panel keeps its state
  // while the sidebar shows another panel (Search stays mounted, hidden).
  const [syntaxHelpOpen, setSyntaxHelpOpen] = useState(false)
  const syntaxHelpPanelId = useId()
  const syntaxHelpButtonRef = useRef<HTMLButtonElement | null>(null)
  const documentFocused = useLayoutPortalsStore((s) => s.documentFocused)
  useCloseSyntaxHelpOnEscape({
    enabled: syntaxHelpOpen && active && !documentFocused,
    setOpen: setSyntaxHelpOpen,
    buttonRef: syntaxHelpButtonRef,
  })
  const resultRefs = useRef<(HTMLAnchorElement | null)[]>([])
  const limit = 10
  const debouncedQuery = useDebounce(inputQuery, 300)
  const trimmedQuery = inputQuery.trim()
  const isQueryTooShort = trimmedQuery !== '' && !isSearchableQuery(inputQuery)
  const activeQueryLabel = isQueryTooShort ? '' : trimmedQuery
  const isIdleMode =
    trimmedQuery === '' && activeTags.length === 0 && !hasFilters
  const hasImmediateFilters =
    !isIdleMode && (!isQueryTooShort || activeTags.length > 0 || hasFilters)
  // Never mix a new filter or page from the URL with a previous query.
  // Even Pi → P → Pi during the debounce invalidates the first reply.
  const ready =
    active &&
    hasImmediateFilters &&
    inputQuery === urlQuery &&
    inputQuery === debouncedQuery &&
    activeTagsKey === debouncedActiveTagsKey
  const request = useMemo(() => {
    if (!ready) return null
    return {
      query: isSearchableQuery(debouncedQuery) ? debouncedQuery : '',
      tags: JSON.parse(debouncedActiveTagsKey) as string[],
      filters,
      page,
      attempt,
    }
  }, [ready, attempt, debouncedActiveTagsKey, debouncedQuery, filters, page])

  // Tag-only searches bypass the text index. The combined index status
  // still matters for document properties and sections.
  const indexState = useSearchIndex(
    active && (isIdleMode || (!!request && (!!request.query || hasFilters))),
    request ?? attempt,
  )
  const { status, pending, unavailable, revision, building, incomplete } =
    indexState
  const [reply, setReply] = useState<{
    request: NonNullable<typeof request>
    revision: number
    data?: SearchResult
    failed?: boolean
    limitMessage?: string
  } | null>(null)
  const current =
    reply?.request === request && reply.revision === revision ? reply : null
  const empty = current?.data?.count === 0
  // Don't delay positive matches, but only announce zero once this query's
  // status has arrived. An unavailable index is not a verified empty result.
  const loading = hasImmediateFilters && (!current || (empty && pending))
  const results = current?.data?.items ?? []
  const facetTags = (loading ? reply : current)?.data?.tag_facets ?? []
  const totalCount = current?.data?.count ?? 0
  const hasResults = results.length > 0
  const queryLimitMessage = current?.limitMessage
  // The server returns Go's zero time until a rebuild has finished.
  const finishedAt =
    !building &&
    !unavailable &&
    status?.finished_at &&
    !status.finished_at.startsWith('0001-')
      ? formatDateTime(status.finished_at, i18next.language)
      : ''
  const showNoResults = empty && !pending && !incomplete
  const clampedActiveIndex =
    results.length === 0 ? 0 : Math.min(activeIndex, results.length - 1)
  const activeResult = results[clampedActiveIndex]
  const visibleTags = isIdleMode ? availableTags : facetTags
  const availableTagsLabel =
    activeTags.length === 0
      ? t('tags.available', { count: visibleTags.length })
      : t('tags.selected', { count: activeTags.length })
  const activeFilterLabel = describeFilters(activeQueryLabel, activeTags)

  // React Router can commit a navigation after the next interaction. Its
  // functional search setter reads the last render, not queued changes.
  // Compose edits immediately and rebase on navigation (including Back).
  const latestParams = useRef(searchParams)
  useLayoutEffect(() => {
    latestParams.current = searchParams
  }, [searchParams])

  const changeSearch = (edit: (next: URLSearchParams) => void) => {
    const next = new URLSearchParams(latestParams.current)
    edit(next)
    if (next.toString() === latestParams.current.toString()) return
    latestParams.current = next
    setActiveIndex(0)
    setSearchParams(next, { replace: true })
  }

  const applyFilters = (values: SearchFilters, clearTags = false) => {
    // The entire filters panel remounts when the URL filters change.
    searchInputRef.current?.focus({ preventScroll: true })
    changeSearch((next) => {
      if (clearTags) setTagFilters(next, [])
      for (const key of searchFilterKeys) {
        const value = values[key]
        if (value) next.set(key, value)
        else next.delete(key)
      }
      next.delete('searchPage')
    })
  }

  const toggleActiveTag = (tag: string) => {
    changeSearch((next) => {
      const current = readTagFilters(next)
      setTagFilters(
        next,
        current.includes(tag)
          ? current.filter((value) => value !== tag)
          : [...current, tag],
      )
    })
  }

  const clearActiveTags = () => {
    searchInputRef.current?.focus({ preventScroll: true })
    changeSearch((next) => setTagFilters(next, []))
  }

  const rememberResult = useSearchReturn(
    active,
    searchInputRef,
    resultRefs,
    current ? results : undefined,
  )

  useEffect(() => {
    if (!active) {
      return
    }

    let cancelled = false

    fetchTags('', 200)
      .then((tags) => {
        if (cancelled) return
        setAvailableTags(tags)
        setAvailableTagsError(false)
      })
      .catch(() => {
        if (cancelled) return
        setAvailableTags([])
        setAvailableTagsError(true)
      })

    return () => {
      cancelled = true
    }
  }, [active, tagAttempt])

  useEffect(() => {
    resultRefs.current = resultRefs.current.slice(0, results.length)
  }, [results.length])

  useEffect(() => {
    if (!hasResults) return
    // Focus restoration already positioned the card by ID. Its index
    // may have changed while this request was in flight.
    if (resultRefs.current.some((card) => card === document.activeElement))
      return

    resultRefs.current[clampedActiveIndex]?.scrollIntoView({
      block: 'nearest',
    })
  }, [clampedActiveIndex, hasResults])

  const setResultPage = (index: number) => {
    changeSearch((next) => {
      if (index > 0) next.set('searchPage', String(index + 1))
      else next.delete('searchPage')
    })
  }
  const resetEmptyPage = useEffectEvent(() => setResultPage(0))

  useEffect(() => {
    if (!request) return
    let stale = false
    const offset = request.page * limit
    searchPages(request.query, offset, limit, request.tags, request.filters)
      .then((data) => {
        if (stale) return
        // A retry can see fewer matches. The URL change issues exactly one
        // new request and also corrects links opened from the result list.
        if (request.page > 0 && offset >= data.count) {
          resetEmptyPage()
          return
        }
        if (
          data.count > 0 &&
          (!data.items?.length || data.offset >= data.count)
        ) {
          throw new Error('Search returned an inconsistent page')
        }
        setReply({ request, revision, data })
      })
      .catch((err) => {
        if (stale) return
        const localized = asApiLocalizedError(err)
        if (localized?.code === 'search_query_too_long') {
          setReply({
            request,
            revision,
            limitMessage: mapApiError(localized, localized.message).message,
          })
          return
        }
        console.error('Search failed', localized?.code ?? 'unavailable')
        setReply({ request, revision, failed: true })
      })
    return () => {
      stale = true
    }
  }, [request, revision])

  const retry = () => {
    searchInputRef.current?.focus()
    setActiveIndex(0)
    setAttempt((n) => n + 1)
  }

  const updateQuery = (nextQuery: string) => {
    if (nextQuery === (latestParams.current.get('q') ?? '')) return
    startTransition(() => {
      setInputQuery(nextQuery)
      changeSearch((next) => {
        next.delete('searchPage')
        if (nextQuery) next.set('q', nextQuery)
        else next.delete('q')
      })
    })
  }

  const clearSearch = () => {
    searchInputRef.current?.focus({ preventScroll: true })
    setComposition(null)
    updateQuery('')
  }

  const openActiveResult = () => {
    if (!activeResult) return

    resultRefs.current[clampedActiveIndex]?.click()
  }

  // The focused field must live outside this scroll container. WebKit can
  // otherwise scroll back to the caret after moving to a result by keyboard.
  const resultsPanel = (
    <div className="search__scroll custom-scrollbar" ref={resultsPanelRef}>
      <SearchSyntaxHelpPanel id={syntaxHelpPanelId} open={syntaxHelpOpen}>
        {finishedAt && !current?.failed && (
          <p
            className="text-muted-foreground mt-1 text-xs"
            data-testid="search-index-time"
          >
            <time dateTime={status?.finished_at}>
              {t(incomplete ? 'index.lastAttempt' : 'index.lastRebuild', {
                time: finishedAt,
              })}
            </time>
          </p>
        )}
      </SearchSyntaxHelpPanel>

      <SearchFiltersPanel
        key={filterKey}
        filters={filters}
        onChange={applyFilters}
      />
      {!current?.failed && (
        <SearchIndexNotice index={indexState} empty={empty} retry={retry}>
          <RetryIndexButton />
        </SearchIndexNotice>
      )}

      {(visibleTags.length > 0 ||
        (isIdleMode && availableTagsError) ||
        activeTags.length > 0) && (
        <Accordion
          type="single"
          collapsible
          className="browse-tags__accordion"
          data-testid="search-tags-accordion"
        >
          <AccordionItem
            value="all-tags"
            className="browse-tags__accordion-item"
          >
            <AccordionTrigger
              className="browse-tags__accordion-trigger"
              data-testid="search-tags-accordion-trigger"
            >
              <span className="browse-tags__accordion-title">
                <Tags className="shrink-0" size={15} aria-hidden />
                {t('tags.accordionTitle')}
              </span>
              <span className="browse-tags__accordion-summary">
                {availableTagsLabel}
              </span>
            </AccordionTrigger>
            <AccordionContent className="browse-tags__accordion-content">
              {isIdleMode && availableTagsError ? (
                <p
                  className="browse-tags__accordion-empty"
                  data-testid="tags-available-error"
                >
                  {t('tags.error')}{' '}
                  <button
                    type="button"
                    className="search-action"
                    data-testid="search-tags-retry"
                    onClick={() => {
                      searchInputRef.current?.focus({ preventScroll: true })
                      setTagAttempt((n) => n + 1)
                    }}
                  >
                    {t('results.retry')}
                  </button>
                </p>
              ) : (
                <div
                  className="browse-tags__tag-list"
                  data-testid="search-tags-list"
                >
                  {[
                    ...visibleTags,
                    ...activeTags
                      .filter((tag) => !visibleTags.some((f) => f.tag === tag))
                      .map((tag) => ({ tag, count: 0 })),
                  ].map(({ tag, count }) => {
                    const isActive = activeTags.includes(tag)
                    return (
                      <button
                        key={tag}
                        type="button"
                        className={`browse-tags__tag-filter ${isActive ? 'browse-tags__tag-filter--active' : ''}`.trim()}
                        onClick={() => toggleActiveTag(tag)}
                        aria-pressed={isActive}
                        data-testid={`tags-filter-${tag}`}
                      >
                        <span className="browse-tags__tag-filter-label">
                          {tagLabel(tag)}
                        </span>
                        <span className="browse-tags__tag-filter-count">
                          {count}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}

      <div className="search__body">
        {/* Always rendered so screen readers announce the hint when its
            text appears; a live region inserted with its text is often
            missed. */}
        <p role="status" className="search__min-length-hint">
          {isQueryTooShort && (
            <span data-testid="search-min-length-hint">
              {t('input.minLengthHint', { count: MIN_QUERY_LENGTH })}
            </span>
          )}
          {queryLimitMessage && (
            <span data-testid="search-query-limit-hint">
              {queryLimitMessage}
            </span>
          )}
        </p>

        {/* Arrow navigation keeps focus in the field. Announce the same
            title and path as the card that Enter would open. */}
        <span
          aria-live="polite"
          aria-atomic="true"
          className={showNoResults ? 'search-empty' : 'sr-only'}
          data-testid="search-current-result"
        >
          {active && composition === null && showNoResults && (
            <>
              <SearchX aria-hidden size={21} />
              {t('results.noResults')}
            </>
          )}
          {active && composition === null && activeResult && (
            <>
              {t('results.current', {
                position: page * limit + clampedActiveIndex + 1,
                total: totalCount,
              })}
              {' · '}
              <HighlightedSearchTitle text={activeResult.title} />
              {' · '}
              {activeResult.path}
            </>
          )}
        </span>

        {current?.failed && (
          <div
            role="alert"
            data-testid="search-error"
            className="search-notice"
          >
            <CircleAlert aria-hidden className="text-error" />
            <div>
              {t('results.error')}
              <button
                type="button"
                className="search-action"
                data-testid="search-retry"
                onClick={retry}
              >
                {t('results.retry')}
              </button>
            </div>
          </div>
        )}

        {(hasResults || activeTags.length > 0) && !showNoResults && (
          <div className="browse-results__toolbar">
            <ListViewStatus className="search__result-summary">
              <span className="browse-results__summary">
                {hasResults && (
                  <span className="browse-results__summary-count">
                    <Trans
                      i18nKey="results.resultSummary"
                      count={totalCount}
                      ns="search"
                      components={{ bold: <strong /> }}
                    />
                  </span>
                )}
                {activeFilterLabel && (
                  <span className="browse-results__summary-text min-w-0 wrap-anywhere">
                    {hasResults && <span aria-hidden="true"> · </span>}
                    <strong>{activeFilterLabel}</strong>
                  </span>
                )}
              </span>
            </ListViewStatus>
            {activeTags.length > 0 && (
              <button
                type="button"
                className="browse-results__clear"
                onClick={clearActiveTags}
                aria-label={t('tags.clearFilter')}
                title={t('tags.clearFilter')}
                data-testid="search-tags-clear-button"
              >
                <X size={12} />
              </button>
            )}
          </div>
        )}

        {loading && hasImmediateFilters && (
          <ListView
            as="div"
            className="search__results-view"
            contentClassName="search__content"
          >
            <ListViewStatus className="search__result-summary">
              {t('results.loading')}
            </ListViewStatus>
          </ListView>
        )}

        {showNoResults && (
          <button
            type="button"
            className="search-action mx-auto block"
            data-testid="search-start-over"
            onClick={() => {
              if (hasFilters || activeTags.length) applyFilters({}, true)
              else clearSearch()
            }}
          >
            {hasFilters || activeTags.length
              ? t('results.clearConditions')
              : t('results.tryAgain')}
          </button>
        )}

        {!loading && hasImmediateFilters && results.length > 0 && (
          <ListView
            as="div"
            className="search__results-view"
            contentClassName="search__content"
            testId="search-results-list"
            footer={
              totalCount > limit && (
                <div className="search__pagination">
                  <Pagination
                    total={totalCount}
                    page={page}
                    limit={limit}
                    onPageChange={(newPage) => {
                      searchInputRef.current?.focus()
                      setResultPage(newPage)
                    }}
                  />
                </div>
              )
            }
          >
            <ListViewList>
              {results.map((item, index) => (
                <SearchResultCard
                  key={`${item.page_id}-${item.kind}-${index}`}
                  ref={(element) => {
                    resultRefs.current[index] = element
                  }}
                  item={item}
                  query={activeQueryLabel}
                  onClick={(event) => {
                    // Enter and clicks can still reach the previous list
                    // before the router commits a filter or page change.
                    if (
                      latestParams.current.toString() !==
                      searchParams.toString()
                    ) {
                      event.preventDefault()
                      return
                    }
                    rememberResult(event, item.page_id)
                  }}
                  isSelected={index === clampedActiveIndex}
                  onFocus={() => setActiveIndex(index)}
                />
              ))}
            </ListViewList>
          </ListView>
        )}
      </div>
    </div>
  )

  return (
    <div className="search">
      <div className="search__input-row">
        <div className="search__input-wrapper">
          <Input
            ref={searchInputRef}
            autoFocus
            type="text"
            placeholder={t(scoped ? 'scope.within' : 'input.placeholder')}
            aria-label={t(scoped ? 'scope.within' : 'input.label')}
            value={composition ?? inputQuery}
            maxLength={MAX_QUERY_LENGTH}
            data-testid="search-input"
            data-allow-hotkeys={SIDEBAR_OPEN_HOTKEYS}
            onCompositionStart={(e) => setComposition(e.currentTarget.value)}
            onCompositionEnd={(e) => {
              setComposition(null)
              updateQuery(e.currentTarget.value)
            }}
            onChange={(e) => {
              if (
                composition !== null ||
                (e.nativeEvent as InputEvent).isComposing
              )
                setComposition(e.currentTarget.value)
              else updateQuery(e.currentTarget.value)
            }}
            onKeyDown={(e) => {
              if (
                composition !== null ||
                e.nativeEvent.isComposing ||
                e.keyCode === 229
              )
                return
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                if (!hasResults) return

                e.preventDefault()
                const next =
                  e.key === 'ArrowDown'
                    ? Math.min(clampedActiveIndex + 1, results.length - 1)
                    : Math.max(clampedActiveIndex - 1, 0)
                // At either boundary the selection effect won't run again.
                // A filter expansion can still have pushed the card offscreen.
                if (next === clampedActiveIndex) {
                  resultRefs.current[next]?.scrollIntoView({ block: 'nearest' })
                }
                setActiveIndex(next)
              }

              if (e.key === 'Enter') {
                if (!hasResults) return

                e.preventDefault()
                openActiveResult()
              }
            }}
            // pr-8 keeps long queries clear of the clear button. It is a
            // utility here because the Input's own px-3 is one and would beat
            // padding set in .search__input (components layer).
            className="search__input pr-8"
          />
          {inputQuery && (
            <button
              type="button"
              tabIndex={0}
              onClick={clearSearch}
              className="search__clear-button"
              aria-label={t('input.clearButton')}
              title={t('input.clearButton')}
              data-testid="search-clear-button"
            >
              <X size={16} />
            </button>
          )}
        </div>
        <SearchSyntaxHelpButton
          ref={syntaxHelpButtonRef}
          open={syntaxHelpOpen}
          panelId={syntaxHelpPanelId}
          onToggle={() => {
            if (!syntaxHelpOpen && resultsPanelRef.current) {
              resultsPanelRef.current.scrollTop = 0
            }
            setSyntaxHelpOpen((open) => !open)
          }}
        />
      </div>
      {resultsPanel}
    </div>
  )
}
