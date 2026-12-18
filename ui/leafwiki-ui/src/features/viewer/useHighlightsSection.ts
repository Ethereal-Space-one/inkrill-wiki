import { PAGE_CONTENT_SELECTOR } from '@/lib/pageContentRoot'
import { PANEL_SECTION_HIGHLIGHTS } from '@/lib/panelSections'
import { useEffect, useMemo, useState } from 'react'
import {
  collectHighlights,
  HIGHLIGHT_SELECTOR,
} from '../preview/collectHighlights'
import type { PagePanelSection } from '../preview/pagePanelSection'

type Options = {
  content?: string
  inline?: boolean
  isLoading?: boolean
}

function contentRoot(): Element | null {
  return document.querySelector(PAGE_CONTENT_SELECTOR)
}

// A mark inside a closed collapsible (`:::collapsed` → <details>) has no
// layout box to scroll to, so every <details> between it and the content
// root is opened first.
function openEnclosingDetails(element: Element, root: Element) {
  for (
    let details = element.parentElement?.closest('details');
    details && root.contains(details);
    details = details.parentElement?.closest('details')
  ) {
    details.open = true
  }
}

function scrollToHighlight(index: number) {
  const root = contentRoot()
  if (!root) return
  // Resolved at click time: the preview may have re-rendered its marks since
  // the list was built. The marks carry no ids on purpose, generated ids
  // could collide with the page's own ids (sanitizer runs with clobberPrefix '').
  const element = collectHighlights(root)[index]?.element
  if (!element) return
  openEnclosingDetails(element, root)
  // Jump immediately so asynchronous layout changes do not cancel a smooth scroll.
  element.scrollIntoView({ behavior: 'auto', block: 'center' })
}

// Ignore typing outside highlights, remote cursors and other editor decorations.
function affectsHighlights(record: MutationRecord) {
  const { target, addedNodes, removedNodes } = record
  const parent = target instanceof Element ? target : target.parentElement
  if (parent?.closest(HIGHLIGHT_SELECTOR)) return true
  if (record.type === 'attributes')
    return !!parent?.querySelector(HIGHLIGHT_SELECTOR)
  return [...addedNodes, ...removedNodes].some(
    (node) =>
      node instanceof Element &&
      (node.matches(HIGHLIGHT_SELECTOR) ||
        node.querySelector(HIGHLIGHT_SELECTOR)),
  )
}
export function useHighlightsSection({
  content,
  inline = false,
  isLoading,
}: Options): PagePanelSection {
  const [labels, setLabels] = useState<string[]>([])

  useEffect(() => {
    const root = isLoading || (!inline && !content) ? null : contentRoot()
    if (!root) {
      setLabels([])
      return
    }
    const update = () => {
      const next = collectHighlights(root).map((h) => h.text)
      setLabels((previous) =>
        previous.length === next.length &&
        previous.every((label, index) => label === next[index])
          ? previous
          : next,
      )
    }
    update()
    if (!inline) return

    // Inline editing replaces the initial reader asynchronously. Toggling a
    // protected block may also add or remove marks without changing Markdown.
    const observer = new MutationObserver((records) => {
      if (records.some(affectsHighlights)) update()
    })
    observer.observe(root, {
      childList: true,
      characterData: true,
      attributeFilter: ['hidden'],
      subtree: true,
    })
    return () => observer.disconnect()
  }, [content, inline, isLoading])

  return useMemo(
    () => ({
      id: PANEL_SECTION_HIGHLIGHTS,
      titleKey: 'toc.highlights',
      items: labels.map((label, index) => ({
        kind: 'anchor' as const,
        key: `highlight-${index}`,
        label,
        onSelect: () => scrollToHighlight(index),
        testId: `highlight-${index}`,
      })),
    }),
    [labels],
  )
}
