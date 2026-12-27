import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CaseSensitive, ChevronDown, ChevronUp, Replace, X } from 'lucide-react'
import type { Node } from 'prosemirror-model'
import { closeHistory } from 'prosemirror-history'
import { toast } from 'sonner'
import { revealTableHit } from '@/lib/scrollToSearchQuery'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { dispatchInline, type CommandSession } from './inlineCommandActions'
import { matches, replaceMatches, type Hit } from './inlineFindMatches'

type Results = { doc: Node; hits: Hit[]; index: number }
type Props = {
  session: { current: CommandSession | null }
  revision: string
  onClose: () => void
}

export function InlineFind({ session, revision, onClose }: Props) {
  const { t } = useTranslation('editor', { keyPrefix: 'codeMirror' })
  const { t: live } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  const [query, setQuery] = useState('')
  const [value, setValue] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [result, setResult] = useState<Results>()
  const input = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const cursor = useRef(0)
  const hits = result?.hits ?? []
  const index = result?.index ?? 0
  const current = hits[index]

  // Find takes focus from the editor, so the editor's keyboard dock is no
  // longer responsible for keeping the hit and input above the keyboard.
  useLayoutEffect(() => {
    const column = panel.current?.closest<HTMLElement>(
      '.app-layout__main-column',
    )
    const viewport = window.visualViewport
    if (!column || !viewport) return

    const original = column.style.paddingBlock
    const fit = () => {
      const bounds = column.getBoundingClientRect()
      const start = Math.max(0, viewport.offsetTop - bounds.top)
      const end = Math.max(
        0,
        bounds.bottom - viewport.offsetTop - viewport.height,
      )
      column.style.paddingBlock =
        viewport.scale > 1.01 || (!start && !end)
          ? original
          : `${start}px ${end}px`
    }
    fit()
    const resize =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
    resize?.observe(column, { box: 'border-box' })
    viewport.addEventListener('resize', fit)
    viewport.addEventListener('scroll', fit)
    return () => {
      viewport.removeEventListener('resize', fit)
      viewport.removeEventListener('scroll', fit)
      resize?.disconnect()
      column.style.paddingBlock = original
    }
  }, [])

  useLayoutEffect(() => {
    const view = session.current?.commandView()
    if (!view) return
    const { from, to } = view.state.selection
    const selected = view.state.doc.textBetween(from, to, '\n')
    if (selected && !selected.includes('\n') && selected.length <= 256) {
      // Open on this occurrence, even when an earlier paragraph has identical text.
      cursor.current = from
      setQuery(selected)
    }
    input.current?.focus()
    input.current?.select()
  }, [session])

  useLayoutEffect(() => {
    const doc = session.current?.commandView()?.state.doc
    if (!doc) return
    const hits = matches(doc, query, matchCase)
    const index = hits.findIndex((h) => h.from >= cursor.current)
    setResult({ doc, hits, index: index < 0 ? 0 : index })
  }, [session, query, matchCase, revision])

  useLayoutEffect(() => {
    const view = session.current?.commandView()
    if (!current || !view || result?.doc !== view.state.doc) return
    const a = view.domAtPos(current.from),
      b = view.domAtPos(current.to)
    const range = new Range()
    range.setStart(a.node, a.offset)
    range.setEnd(b.node, b.offset)
    const area = document.getElementById('scroll-container')
    const reveal = () => {
      if (view.isDestroyed || view.state.doc !== result.doc) return
      const rect = range.getBoundingClientRect()
      revealTableHit(range, rect)
      if (!area) return
      const bounds = area.getBoundingClientRect()
      const top =
        Math.max(
          bounds.top,
          panel.current?.getBoundingClientRect().bottom ?? 0,
        ) + 12
      if (rect.top < top || rect.bottom > bounds.bottom - 12)
        area.scrollBy({ top: rect.top - (top + bounds.bottom) / 2 })
    }
    reveal()
    // The keyboard can appear after typing. Follow layout changes, never
    // ordinary scrolling through the matches.
    const resize =
      area && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(reveal)
        : null
    if (area) resize?.observe(area)
    const highlight =
      typeof Highlight === 'undefined' || !CSS.highlights
        ? null
        : new Highlight(range)
    if (highlight) CSS.highlights.set('inline-search', highlight)
    return () => {
      resize?.disconnect()
      if (highlight && CSS.highlights.get('inline-search') === highlight)
        CSS.highlights.delete('inline-search')
    }
  }, [current, result, session, expanded])

  function move(step: number) {
    if (!result || !hits.length) return
    const next = (index + step + hits.length) % hits.length
    cursor.current = hits[next].from
    setResult({ ...result, index: next })
  }
  function replace(all: boolean) {
    const view = session.current?.commandView()
    if (!view || !current || !result) return
    if (
      all &&
      hits.length > 1 &&
      !window.confirm(live('confirmReplace', { count: hits.length }))
    )
      return
    if (view.state.doc !== result.doc) {
      toast.info(live('updatedSearch'))
      return
    }
    const tr = replaceMatches(
      view.state,
      result.doc,
      all ? hits : [current],
      value,
    )
    if (!tr || !dispatchInline(view, tr)) return
    view.dispatch(closeHistory(view.state.tr))
    const doc = view.state.doc
    const remaining = matches(doc, query, matchCase)
    cursor.current = all ? 0 : current.from + value.length
    const next = remaining.findIndex((x) => x.from >= cursor.current)
    setResult({ doc, hits: remaining, index: Math.max(0, next) })
    // Disabling the last focused button otherwise sends Escape to the page.
    if (!remaining.length) {
      input.current?.focus()
      input.current?.select()
    }
  }
  function close() {
    onClose()
    session.current?.commandView()?.focus()
  }
  return (
    <div
      ref={panel}
      className="inline-find"
      data-testid="live-find"
      role="search"
      aria-label={live('find')}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (
          (e.metaKey || e.ctrlKey) &&
          !e.altKey &&
          !e.shiftKey &&
          e.key.toLowerCase() === 'f'
        ) {
          e.preventDefault()
          input.current?.focus()
          input.current?.select()
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          close()
        }
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault()
          if (e.target === input.current) move(e.shiftKey ? -1 : 1)
          else replace(false)
        }
      }}
    >
      <div className="flex items-center gap-1">
        <Button
          size="icon"
          variant="ghost"
          title={t('replace')}
          aria-label={t('replace')}
          aria-expanded={expanded}
          data-testid="live-find-expand"
          onClick={() => setExpanded(!expanded)}
        >
          <Replace />
        </Button>
        <Input
          ref={input}
          data-testid="live-find-query"
          className="min-w-0 flex-1"
          aria-label={t('Find')}
          placeholder={t('Find')}
          value={query}
          onChange={(e) => {
            cursor.current = 0
            setQuery(e.target.value)
          }}
        />
        <span
          aria-live="polite"
          className="text-muted-foreground text-xs tabular-nums"
        >
          {current ? index + 1 : 0}/{hits.length}
        </span>
        <Button
          aria-pressed={matchCase}
          variant="ghost"
          size="icon"
          title={t('match case')}
          aria-label={t('match case')}
          onClick={() => setMatchCase(!matchCase)}
        >
          <CaseSensitive />
        </Button>
        <Button
          disabled={!current}
          variant="ghost"
          size="icon"
          title={t('previous')}
          aria-label={t('previous')}
          onClick={() => move(-1)}
        >
          <ChevronUp />
        </Button>
        <Button
          disabled={!current}
          variant="ghost"
          size="icon"
          title={t('next')}
          aria-label={t('next')}
          onClick={() => move(1)}
        >
          <ChevronDown />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          title={t('close')}
          aria-label={t('close')}
          onClick={close}
        >
          <X />
        </Button>
      </div>
      {expanded && (
        <div className="mt-1 flex gap-1">
          <Input
            className="min-w-0 flex-1"
            data-testid="live-replacement"
            aria-label={t('Replace')}
            placeholder={t('Replace')}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <Button
            size="sm"
            variant="secondary"
            data-testid="live-replace"
            disabled={!current}
            onClick={() => replace(false)}
          >
            {t('replace')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            data-testid="live-replace-all"
            disabled={!current}
            onClick={() => replace(true)}
          >
            {t('replace all')}
          </Button>
        </div>
      )}
    </div>
  )
}
