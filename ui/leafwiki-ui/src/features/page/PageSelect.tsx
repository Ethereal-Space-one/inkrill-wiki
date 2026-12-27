import { Input } from '@/components/ui/input'
import { NODE_KIND_SECTION, PageNode } from '@/lib/api/pages'
import { cn } from '@/lib/utils'
import { useTreeStore } from '@/stores/tree'
import { FileText, Folder } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

const LISTBOX_ID = 'page-select-results'

type FlatPage = {
  id: string
  title: string
  path: string
  breadcrumb: string
  depth: number
  kind: 'page' | 'section'
}

function flattenTree(
  node: PageNode,
  excludeId?: string,
  depth = 1,
  parent = '',
): FlatPage[] {
  if (node.id === excludeId) return []
  const breadcrumb = parent ? parent + ' / ' + node.title : node.title
  const result: FlatPage[] = [
    {
      id: node.id,
      title: node.title,
      path: node.path,
      breadcrumb,
      depth,
      kind: node.kind,
    },
  ]
  for (const child of node.children || []) {
    result.push(...flattenTree(child, excludeId, depth + 1, breadcrumb))
  }
  return result
}

export function PageSelect({
  pageID,
  onChange,
  autoFocus = false,
  excludeId,
}: {
  pageID: string
  onChange: (id: string) => void
  autoFocus?: boolean
  excludeId?: string
}) {
  const { t } = useTranslation('page')
  const { tree } = useTreeStore()
  const [search, setSearch] = useState('')
  const [highlightedId, setHighlightedId] = useState<string | null>(null)
  const resultRefs = useRef<(HTMLButtonElement | null)[]>([])

  const flatPages = useMemo<FlatPage[]>(() => {
    if (!tree) return []
    const pages: FlatPage[] = [
      {
        id: 'root',
        path: '',
        breadcrumb: t('select.topLevel'),
        title: t('select.topLevel'),
        depth: 0,
        kind: NODE_KIND_SECTION,
      },
    ]
    for (const child of tree.children || []) {
      pages.push(...flattenTree(child, excludeId))
    }
    return pages
  }, [tree, t, excludeId])

  const duplicateTitles = useMemo(() => {
    const seen = new Set<string>()
    const duplicates = new Set<string>()
    for (const page of flatPages) {
      if (seen.has(page.title)) duplicates.add(page.title)
      seen.add(page.title)
    }
    return duplicates
  }, [flatPages])

  const filtered = useMemo(() => {
    const trimmedSearch = search.trim().toLowerCase()
    return trimmedSearch
      ? flatPages.filter(
          (p) =>
            p.title.toLowerCase().includes(trimmedSearch) ||
            (trimmedSearch.includes('/') &&
              p.breadcrumb
                .toLowerCase()
                .replaceAll(' / ', '/')
                .includes(trimmedSearch.replace(/\s*\/\s*/g, '/'))) ||
            `/${p.path}`.toLowerCase().includes(trimmedSearch),
        )
      : flatPages
  }, [flatPages, search])

  const clampedActiveIndex = Math.max(
    0,
    filtered.findIndex(
      (p) => p.id === (highlightedId ?? (search.trim() ? null : pageID)),
    ),
  )
  const optionId = (id: string) => `${LISTBOX_ID}-${id}`

  useEffect(() => {
    resultRefs.current = resultRefs.current.slice(0, filtered.length)
  }, [filtered])

  useEffect(() => {
    resultRefs.current[clampedActiveIndex]?.scrollIntoView({ block: 'nearest' })
  }, [clampedActiveIndex, filtered])

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Input
        placeholder={t('select.searchPlaceholder')}
        value={search}
        autoFocus={autoFocus}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={filtered.length > 0}
        aria-controls={filtered.length > 0 ? LISTBOX_ID : undefined}
        aria-activedescendant={
          filtered.length > 0
            ? optionId(filtered[clampedActiveIndex].id)
            : undefined
        }
        aria-autocomplete="list"
        aria-label={t('select.searchAriaLabel')}
        onChange={(e) => {
          setSearch(e.target.value)
          setHighlightedId(null)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const next =
              filtered[clampedActiveIndex + (e.key === 'ArrowDown' ? 1 : -1)]
            if (next) setHighlightedId(next.id)
          }
          if (e.key === 'Enter') {
            const active = filtered[clampedActiveIndex]
            e.preventDefault()
            e.stopPropagation()
            if (active) onChange(active.id)
          }
        }}
      />
      <div className="custom-scrollbar max-h-[min(14rem,32dvh)] overflow-y-auto rounded-md border">
        {filtered.length === 0 && (
          <p className="text-muted-foreground px-3 py-2 text-sm">
            {t('select.noPagesFound')}
          </p>
        )}
        <ul
          id={LISTBOX_ID}
          role="listbox"
          aria-label={t('select.pagesAriaLabel')}
        >
          {filtered.map((page, index) => {
            const active = index === clampedActiveIndex
            const duplicate = duplicateTitles.has(page.title)
            const Icon = page.kind === NODE_KIND_SECTION ? Folder : FileText
            return (
              <li key={page.id}>
                <button
                  id={optionId(page.id)}
                  ref={(el) => {
                    resultRefs.current[index] = el
                  }}
                  type="button"
                  role="option"
                  aria-selected={page.id === pageID}
                  tabIndex={-1}
                  className={cn(
                    'flex w-full items-center gap-2 py-2 pr-3 text-left text-sm',
                    page.id === pageID && 'bg-brand/10 text-brand font-medium',
                    active ? 'bg-accent' : 'hover:bg-accent/60',
                  )}
                  style={{
                    paddingLeft: `${search.trim() ? 12 : Math.min(page.depth, 5) * 14 + 12}px`,
                  }}
                  onMouseMove={() => setHighlightedId(page.id)}
                  onClick={() => onChange(page.id)}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span>{page.title}</span>
                    {(duplicate || search.trim()) && page.depth > 1 && (
                      <span className="text-muted-foreground block text-xs">
                        {page.breadcrumb}
                      </span>
                    )}
                    {duplicate && page.path && (
                      <span className="text-muted block text-xs">
                        /{page.path}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
