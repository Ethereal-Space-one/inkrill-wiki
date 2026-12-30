import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { useLocation } from 'react-router'
import { useTranslation } from 'react-i18next'
import { MessagesSquare } from 'lucide-react'
import { toast } from 'sonner'
import type { EditorView } from 'prosemirror-view'
import type { useDocumentSession } from '../collaboration/useDocumentSession'
import { Button } from '@/components/ui/button'
import {
  buildAnchor,
  clearAnchor,
  clearReaderAnchor,
  showAnchor,
} from './anchor'
import { Discussion, type DiscussionState } from './Discussion'
type Connection = ReturnType<typeof useDocumentSession>
type Dirty = { current: boolean }
export function useDiscussion(
  pageId: string,
  userId: string,
  connection: Connection,
  dirtyRef: Dirty,
) {
  const { t } = useTranslation('editor')
  const { state, denied, session, host } = connection
  const enabled = !!state.snapshot && !denied
  const [open, setOpen] = useState<DiscussionState>()
  const location = useLocation()
  const handled = useRef<string | undefined>(undefined)
  const toggleRef = useRef<(() => void) | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const change = useCallback(
    (next: DiscussionState) => {
      if (dirtyRef.current) {
        toast.info(t('discussion.pending'))
        return
      }
      setOpen(next)
    },
    [dirtyRef, t],
  )
  useEffect(() => {
    if (handled.current === location.key || !enabled) return
    const target = location.state?.comment
    if (
      target?.pageId === pageId &&
      target.userId === userId &&
      typeof target.threadId === 'string'
    ) {
      handled.current = location.key
      change({
        focusId: target.threadId,
        noticeId: target.noticeId,
        visit: location.key,
      })
    }
  }, [location, pageId, userId, enabled, change])
  function begin(view: EditorView) {
    const anchor = buildAnchor(view)
    if (!anchor) {
      toast.info(t('discussion.selection'))
      return
    }
    if (dirtyRef.current) {
      toast.info(t('discussion.pending'))
      return
    }
    setOpen({ draft: anchor })
  }
  const showing = !!open
  const draft = open?.draft
  const visit = open?.visit
  useLayoutEffect(() => {
    if (!showing) return
    const view = session.current?.commandView()
    const article = host.current?.closest('article')
    if (view && draft) showAnchor(view, draft)
    return () => {
      if (view) clearAnchor(view)
      if (article) clearReaderAnchor(article)
    }
  }, [showing, host, session, draft, visit])
  return {
    begin: enabled && state.canEdit ? begin : undefined,
    trigger: enabled && (
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-8 shrink-0"
        data-testid="comment-trigger"
        aria-label={t('comments.title')}
        title={t('comments.title')}
        aria-expanded={!!open}
        ref={trigger}
        onClick={() => {
          if (!open) change({})
          else toggleRef.current?.()
        }}
      >
        <MessagesSquare className="size-4" />
      </Button>
    ),
    panel: open && (
      <Discussion
        key={open.visit}
        toggleRef={toggleRef}
        pageId={pageId}
        userId={userId}
        connection={connection}
        open={open}
        setOpen={(next) =>
          setOpen((previous) => (previous === open ? next : previous))
        }
        dirtyRef={dirtyRef}
        close={() => {
          dirtyRef.current = false
          setOpen(undefined)
          trigger.current?.focus({ preventScroll: true })
        }}
      />
    ),
  }
}
