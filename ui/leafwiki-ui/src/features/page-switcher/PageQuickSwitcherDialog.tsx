import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { readSearchFilters, searchFilterKeys } from '@/lib/api/search'
import { MIN_SEARCH_QUERY_LENGTH } from '@/lib/scrollToSearchQuery'
import { readTagFilters, setTagFilters } from '@/lib/tagFilters'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import {
  DIALOG_PAGE_QUICK_SWITCHER,
  SIDEBAR_SEARCH_PANEL_ID,
} from '@/lib/registries'
import { normalizeWikiRoutePath } from '@/lib/wikiPath'
import { useDialogsStore } from '@/stores/dialogs'
import { useSidebarStore } from '@/stores/sidebar'
import { useTreeStore } from '@/stores/tree'
import {
  FileText,
  Folder,
  Search,
  SearchX,
  CircleAlert,
  CornerDownLeft,
  SlidersHorizontal,
  LoaderCircle,
  CircleX,
} from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { SearchIndexNotice } from '../search/SearchIndexNotice'
import { SearchResultText } from '../search/SearchResultText'
import { useViewerStore } from '../viewer/viewer'
import {
  useNavigationResults,
  type NavigationItem,
} from './useNavigationResults'

export function PageQuickSwitcherDialog() {
  const { t } = useTranslation('viewer', { keyPrefix: 'pageSwitcher' })
  const { t: search } = useTranslation('search')
  const navigate = useNavigate()
  const { search: currentSearch } = useLocation()
  const params = new URLSearchParams(currentSearch)
  const hasScope =
    readTagFilters(params).length > 0 ||
    Object.keys(readSearchFilters(params)).length > 0
  const closeDialog = useDialogsStore((state) => state.closeDialog)
  const isOpen = useDialogsStore(
    (state) => state.dialogType === DIALOG_PAGE_QUICK_SWITCHER,
  )
  const openAncestorsForPath = useTreeStore(
    (state) => state.openAncestorsForPath,
  )
  const [query, setQuery] = useState('')
  const [composition, setComposition] = useState<string | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const pointerSelection = useRef(false)
  const selected = useRef<HTMLButtonElement>(null)
  const origin = useRef<HTMLElement | null>(null)
  const destination = useRef<'results' | 'page' | null>(null)
  const listId = useId()
  const {
    groups,
    pending,
    failed,
    retry,
    total,
    index: indexState,
  } = useNavigationResults(query, isOpen)
  const results = groups.flatMap((group) => group.items)
  const index = Math.min(activeIndex, Math.max(0, results.length - 1))
  const active = results[index]
  const term = query.trim()
  const tooShort = term && Array.from(term).length < MIN_SEARCH_QUERY_LENGTH

  function updateQuery(value: string) {
    pointerSelection.current = false
    setComposition(null)
    setQuery(value)
    setActiveIndex(0)
  }

  function clearQuery() {
    updateQuery('')
    input.current?.focus()
  }

  function retrySearch() {
    input.current?.focus()
    retry()
  }

  useEffect(() => {
    if (pointerSelection.current) return
    selected.current?.scrollIntoView({ block: 'nearest' })
  }, [active?.id, index])

  function openResult(item: NavigationItem) {
    destination.current = 'page'
    const isContent = item.excerpt !== undefined
    const params = isContent
      ? '?' + new URLSearchParams({ q: term }).toString()
      : ''
    queueMicrotask(() => {
      closeDialog()
      openAncestorsForPath(item.path)
      navigate(normalizeWikiRoutePath(item.path) + params, {
        state: createNavigationVisitState({
          searchResult: isContent,
          treeNavigation: true,
        }),
      })
    })
  }

  function openFilters() {
    destination.current = 'results'
    closeDialog()
    // Quick search counts matches across the library. Only transfer an
    // explicit query, and keep the old scope reachable with Back.
    if (term) {
      const next = new URLSearchParams(params)
      next.set('q', term)
      setTagFilters(next, [])
      for (const key of searchFilterKeys) next.delete(key)
      navigate({ search: next.toString() }, { replace: !hasScope })
    }
    const sidebar = useSidebarStore.getState()
    sidebar.setSidebarMode(SIDEBAR_SEARCH_PANEL_ID)
    sidebar.setSidebarVisible(true)
  }

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) queueMicrotask(closeDialog)
      }}
    >
      <DialogContent
        data-testid="knowledge-search-dialog"
        className="knowledge-dialog top-[12dvh] grid max-h-[76dvh] w-[min(40rem,calc(100vw-1rem))] max-w-none translate-y-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-xl p-0 max-sm:top-[3dvh] max-sm:max-h-[84dvh]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          origin.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null
          destination.current = null
          clearQuery()
        }}
        onEscapeKeyDown={(event) => {
          if (
            composition !== null ||
            event.isComposing ||
            event.keyCode === 229
          )
            event.preventDefault()
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (destination.current === 'results')
            useSidebarStore.getState().requestSearchFocus()
          else if (!destination.current && origin.current?.isConnected) {
            const tools = useViewerStore.getState().documentTools
            if (!tools?.focusEditor(origin.current))
              origin.current.focus({ preventScroll: true })
          } else if (!destination.current) {
            // A resize across the drawer breakpoint may replace the opener.
            document
              .querySelector<HTMLElement>('.knowledge-search')
              ?.focus({ preventScroll: true })
          }
        }}
      >
        <DialogTitle className="sr-only">{t('dialogTitle')}</DialogTitle>
        <div className="knowledge-dialog__input flex min-w-0 items-center gap-2 border-b pr-12 pl-4">
          <Search
            className="text-muted-foreground size-5 shrink-0"
            aria-hidden
          />
          <input
            ref={input}
            type="text"
            autoComplete="off"
            spellCheck={false}
            maxLength={256}
            className="h-9 min-w-0 flex-1 bg-transparent text-base outline-none"
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchAriaLabel')}
            role="combobox"
            aria-haspopup="listbox"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={active ? listId + '-' + index : undefined}
            aria-autocomplete="list"
            value={composition ?? query}
            onCompositionStart={(e) => setComposition(e.currentTarget.value)}
            onCompositionEnd={(e) => updateQuery(e.currentTarget.value)}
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
                e.preventDefault()
                pointerSelection.current = false
                setActiveIndex(
                  Math.max(
                    0,
                    Math.min(
                      index + (e.key === 'ArrowDown' ? 1 : -1),
                      results.length - 1,
                    ),
                  ),
                )
              }
              if (e.key === 'Enter' && active) {
                e.preventDefault()
                openResult(active)
              }
            }}
          />
          {pending && (
            <LoaderCircle
              aria-hidden
              className="text-muted-foreground size-4 motion-safe:animate-spin"
            />
          )}
          {query && (
            <button
              type="button"
              title={t('clear')}
              aria-label={t('clear')}
              className="knowledge-dialog__clear shrink-0"
              onClick={clearQuery}
            >
              <CircleX size={16} aria-hidden />
            </button>
          )}
        </div>
        <div className="custom-scrollbar min-h-0 overflow-y-auto px-2 pb-2">
          <DialogDescription
            className={hasScope ? 'px-3 pt-2 text-xs' : 'sr-only'}
          >
            <span className="sr-only">{t('dialogDescription')} </span>
            {hasScope && (
              <span data-testid="knowledge-scope-hint">
                {search('scope.hint')}
              </span>
            )}
          </DialogDescription>
          {failed ? (
            <div className="search-notice" role="alert">
              <CircleAlert className="text-error" aria-hidden />
              <div>
                {t('failed')}
                <button
                  type="button"
                  className="search-action"
                  onClick={retrySearch}
                >
                  {t('retry')}
                </button>
              </div>
            </div>
          ) : (
            <SearchIndexNotice
              index={indexState}
              empty={!total}
              retry={retrySearch}
            />
          )}
          <div
            role="listbox"
            id={listId}
            aria-label={t('matchingPagesAriaLabel')}
            aria-busy={pending}
          >
            {groups.map((group) => (
              <div
                key={group.kind}
                role="group"
                aria-label={t(group.kind)}
                data-testid={'knowledge-' + group.kind}
              >
                <div
                  aria-hidden
                  className="text-muted-foreground px-3 pt-3 pb-1.5 text-xs font-medium"
                >
                  {t(group.kind)}
                </div>
                {group.items.map((item) => {
                  const position = results.indexOf(item)
                  const Icon = item.kind === 'section' ? Folder : FileText
                  const isSelected = position === index
                  const parent = item.breadcrumb.endsWith(' / ' + item.title)
                    ? item.breadcrumb.slice(0, -item.title.length - 3)
                    : ''
                  return (
                    <button
                      key={item.id}
                      type="button"
                      id={listId + '-' + position}
                      ref={isSelected ? selected : null}
                      role="option"
                      aria-selected={isSelected}
                      tabIndex={-1}
                      className="search-entry flex w-full items-start gap-3 px-3 py-2 text-left"
                      onMouseMove={() => {
                        if (!isSelected) {
                          pointerSelection.current = true
                          setActiveIndex(position)
                        }
                      }}
                      onClick={() => openResult(item)}
                    >
                      <Icon
                        aria-hidden
                        className={
                          'mt-0.5 size-4 shrink-0 ' +
                          (isSelected ? 'text-brand' : 'text-muted-foreground')
                        }
                      />
                      <SearchResultText
                        query={term}
                        title={item.title}
                        highlightedTitle={item.highlightedTitle}
                        parent={parent}
                        path={item.path}
                        excerpt={item.excerpt}
                      />
                      <CornerDownLeft
                        aria-hidden
                        className={`text-muted-foreground mt-1 size-4 shrink-0 max-sm:hidden ${isSelected ? '' : 'invisible'}`}
                      />
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
          <div role="status" className="search-empty empty:hidden">
            {!results.length &&
              !failed &&
              !indexState.incomplete &&
              (pending ? (
                t('loading')
              ) : tooShort ? (
                search('input.minLengthHint', {
                  count: MIN_SEARCH_QUERY_LENGTH,
                })
              ) : (
                <>
                  <SearchX aria-hidden size={21} />
                  {t('noMatch')}
                  {term && (
                    <button
                      type="button"
                      className="search-action"
                      onClick={clearQuery}
                    >
                      {search('results.tryAgain')}
                    </button>
                  )}
                </>
              ))}
          </div>
        </div>
        <div className="bg-surface flex items-center justify-between gap-2 border-t px-3 py-1 text-xs">
          <button
            data-testid="knowledge-filters"
            type="button"
            onClick={openFilters}
            className="search-action inline-flex items-center gap-2 text-start"
          >
            <SlidersHorizontal className="shrink-0" size={15} aria-hidden />
            {hasScope
              ? search(term ? 'scope.allResults' : 'scope.back')
              : t('advanced')}
            {total > 0 && ' (' + total + ')'}
          </button>
          <span className="text-muted-foreground max-sm:hidden">
            {t('keys')}
          </span>
        </div>
      </DialogContent>
    </Dialog>
  )
}
