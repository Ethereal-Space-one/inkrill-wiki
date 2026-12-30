import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PAGE_CONTENT_SELECTOR } from '@/lib/pageContentRoot'
import { searchQueryHits, scrollToPageRange } from '@/lib/scrollToSearchQuery'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

// Readers receive rendered HTML, never an editable session. Index only the
// visible article and rebuild when a collaborator replaces its preview.
export function ReaderFind({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('editor', { keyPrefix: 'codeMirror' })
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<(() => Range)[]>([])
  const [position, setPosition] = useState(0)
  const index = Math.min(position, Math.max(0, hits.length - 1))
  const hit = hits.at(index)
  useLayoutEffect(() => input.current?.focus(), [])
  useLayoutEffect(() => {
    const root = document.querySelector<HTMLElement>(PAGE_CONTENT_SELECTOR)
    if (!root || !query.trim()) {
      setHits([])
      return
    }
    const refresh = () =>
      setHits(Array.from(searchQueryHits(root, query.trim())))
    refresh()
    const changes = new MutationObserver(refresh)
    changes.observe(root, {
      childList: true,
      characterData: true,
      subtree: true,
    })
    return () => changes.disconnect()
  }, [query])

  useLayoutEffect(() => {
    if (hit) return scrollToPageRange(hit, { waitForStableLayout: false })
  }, [hit])

  function move(delta: number) {
    if (hits.length) setPosition((index + delta + hits.length) % hits.length)
  }
  function close() {
    onClose()
    const trigger = document.querySelector<HTMLButtonElement>(
      '.reader-find-trigger, [data-page-actions]',
    )
    trigger?.focus({ preventScroll: true })
  }

  return (
    <div
      role="search"
      data-testid="live-find"
      className="bg-background mx-auto my-1.5 flex w-[min(30rem,calc(100%_-_1rem))] items-center gap-1 rounded-lg border p-1.5 shadow-sm print:hidden"
      aria-label={t('Find')}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key === 'Escape') {
          event.preventDefault()
          close()
        } else if (event.key === 'Enter' && event.target === input.current) {
          event.preventDefault()
          move(event.shiftKey ? -1 : 1)
        }
      }}
    >
      <Input
        className="min-w-0 flex-1"
        ref={input}
        data-testid="live-find-query"
        aria-label={t('Find')}
        placeholder={t('Find')}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setPosition(0)
        }}
      />
      <span
        aria-live="polite"
        className="text-muted-foreground text-xs tabular-nums"
      >
        {hit ? index + 1 : 0}/{hits.length}
      </span>
      <Button
        size="icon"
        variant="ghost"
        disabled={!hit}
        aria-label={t('previous')}
        title={t('previous')}
        onClick={() => move(-1)}
      >
        <ChevronUp />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        disabled={!hit}
        aria-label={t('next')}
        title={t('next')}
        onClick={() => move(1)}
      >
        <ChevronDown />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        aria-label={t('close')}
        title={t('close')}
        onClick={close}
      >
        <X />
      </Button>
    </div>
  )
}
