import { Button } from '@/components/ui/button'
import { useDateTimeFormat } from '@/lib/useDateTimeFormat'
import {
  Check,
  ChevronDown,
  LocateFixed,
  MessageSquare,
  RefreshCw,
  Reply,
  RotateCcw,
  X,
} from 'lucide-react'
import {
  useImperativeHandle,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { CommentComposer, CommentBody } from './CommentComposer'
import type { CommentPanelProps, Post, Thread } from './types'
import { useInterruptedComment } from './interrupted'
import { InterruptedComments } from './InterruptedComments'
import './CommentPanel.css'

type ReplyTarget = Pick<Thread, 'id' | 'revision'>

export function CommentPanel({
  toggleRef,
  owner,
  threads,
  canEdit,
  members,
  draft,
  focusId,
  loading,
  unavailable = false,
  error,
  onClose,
  onLocate,
  onCreate,
  onReply,
  onResolve,
  onRefresh,
  onDirtyChange,
}: CommentPanelProps) {
  const { t } = useTranslation('editor')
  const { formatDateTime, formatRelativeTime } = useDateTimeFormat()
  const [resolved, setResolved] = useState(false)
  const [selected, setSelected] = useState<string>()
  const [miss, setMiss] = useState<string>()
  const [reply, setReply] = useState<ReplyTarget>()
  const { trackBody, recovery } = useInterruptedComment(owner)
  const [dirty, setDirty] = useState(false)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState('')
  const [discard, setDiscard] = useState<'close' | 'reply'>()
  const [collapsed, setFolded] = useState(false)
  const busy = useRef(false)
  const host = useRef<HTMLElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const current = threads.find((x) => x.id === reply?.id)
  const changed = current && current.revision !== reply?.revision
  const locked = !canEdit || !!(reply && (!current || current.resolved))
  const composing = !!draft || !!reply
  const folded = collapsed && !composing
  const visible = threads.filter((x) => x.resolved === resolved)
  const focus = threads.find((x) => x.id === focusId)
  const rows = useRef(new Map<string, HTMLElement>())
  const count = threads.reduce((n, x) => n + (x.resolved ? 0 : 1), 0)

  // A mobile keyboard may shrink only the visual viewport. Keep the composer
  // in view without shifting the document or its selected range.
  useLayoutEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const fit = () => {
      host.current?.style.setProperty(
        '--comment-height',
        viewport.height + 'px',
      )
      host.current?.style.setProperty(
        '--comment-inset',
        Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) +
          'px',
      )
    }
    fit()
    viewport.addEventListener('resize', fit)
    viewport.addEventListener('scroll', fit)
    return () => {
      viewport.removeEventListener('resize', fit)
      viewport.removeEventListener('scroll', fit)
    }
  }, [])

  useLayoutEffect(() => {
    if (!composing && !folded) title.current?.focus({ preventScroll: true })
  }, [composing, folded])
  useLayoutEffect(() => {
    if (draft) {
      setFolded(false)
      setReply(undefined)
    }
  }, [draft])
  useLayoutEffect(() => {
    if (!focus?.id || composing) return
    setSelected(focus.id)
    setResolved(focus.resolved)
    setFolded(false)
  }, [focus?.id, focus?.resolved, composing])
  useLayoutEffect(() => {
    if (!selected || folded) return
    rows.current.get(selected)?.scrollIntoView?.({ block: 'nearest' })
  }, [selected, resolved, folded, reply])
  useEffect(() => {
    if (!dirty) return
    const block = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', block)
    return () => window.removeEventListener('beforeunload', block)
  }, [dirty])

  function track(text: string) {
    trackBody(text)
    const next = !!text.trim()
    setDirty(next)
    onDirtyChange?.(next)
    setFailure('')
  }
  function exit(action: 'close' | 'reply', confirmed = false) {
    if (busy.current) return
    if (dirty && !confirmed) {
      setDiscard(action)
      return
    }
    track('')
    setDiscard(undefined)
    if (action === 'close' || draft) onClose()
    else setReply(undefined)
  }
  useImperativeHandle(toggleRef, () => () => {
    if (folded) setFolded(false)
    else exit('close')
  })
  function keep() {
    setDiscard(undefined)
    queueMicrotask(() => host.current?.querySelector('textarea')?.focus())
  }
  async function write(operation: () => Promise<void>) {
    if (busy.current || !canEdit) return
    busy.current = true
    onDirtyChange?.(true)
    setPending(true)
    setFailure('')
    try {
      await operation()
      track('')
    } catch (reason) {
      onDirtyChange?.(dirty)
      setFailure(
        reason instanceof Error && reason.message
          ? reason.message
          : t('comments.error'),
      )
    } finally {
      setPending(false)
      busy.current = false
    }
  }
  function send(post: Post) {
    if (locked || changed) return
    if (draft) void write(() => onCreate(post))
    else if (current)
      void write(async () => {
        await onReply(current, post)
        setReply(undefined)
      })
  }
  function locate(thread: Thread) {
    setSelected(thread.id)
    if (!onLocate(thread)) {
      setMiss(thread.id)
      return
    }
    setMiss(undefined)
    if (window.innerWidth <= 1024 && !composing) setFolded(true)
  }
  const toggleState = (thread: Thread) =>
    void write(async () => {
      await onResolve(thread, !thread.resolved)
      setSelected(thread.id)
      setResolved(!thread.resolved)
    })
  const onCancel = () => exit(draft ? 'close' : 'reply')
  const status = unavailable ? error : failure || error
  return createPortal(
    <aside
      ref={host}
      role="dialog"
      aria-label={t('comments.title')}
      data-testid="comment-panel"
      className="comment-panel"
      data-folded={folded || undefined}
      data-compose={composing || undefined}
      onKeyDown={(e) => {
        if (
          e.key !== 'Escape' ||
          e.defaultPrevented ||
          e.nativeEvent.isComposing ||
          e.keyCode === 229
        )
          return
        e.preventDefault()
        e.stopPropagation()
        if (discard) keep()
        else exit(reply ? 'reply' : 'close')
      }}
    >
      <header>
        <h2 ref={title} tabIndex={-1}>
          <MessageSquare aria-hidden />
          {t(draft ? 'comments.new' : 'comments.title')}
        </h2>
        {!folded && !draft && !unavailable && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('comments.refresh')}
            title={t('comments.refresh')}
            disabled={loading || pending}
            data-testid="comment-refresh"
            onClick={() => {
              setMiss(undefined)
              setFailure('')
              onRefresh()
            }}
          >
            <RefreshCw
              className={loading ? 'motion-safe:animate-spin' : ''}
              aria-hidden
            />
          </Button>
        )}
        {!composing && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t(folded ? 'comments.expand' : 'comments.minimize')}
            title={t(folded ? 'comments.expand' : 'comments.minimize')}
            data-testid="comment-fold"
            onClick={() => setFolded(!folded)}
          >
            <ChevronDown aria-hidden className={folded ? 'rotate-180' : ''} />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('comments.close')}
          title={t('comments.close')}
          data-testid="comment-close"
          disabled={pending}
          onClick={() => exit('close')}
        >
          <X aria-hidden />
        </Button>
      </header>
      {!folded && (
        <>
          {!composing && !unavailable && !loading && !error && recovery && (
            <InterruptedComments {...recovery} />
          )}
          {!draft && !unavailable && (
            <div
              className="comment-filters"
              role="group"
              aria-label={t('comments.status')}
            >
              {([false, true] as const).map((done) => (
                <button
                  type="button"
                  key={String(done)}
                  aria-pressed={resolved === done}
                  data-testid={done ? 'comment-resolved' : 'comment-open'}
                  disabled={composing || pending}
                  onClick={() => {
                    setResolved(done)
                    setSelected(undefined)
                    setMiss(undefined)
                    setFailure('')
                  }}
                >
                  {t(done ? 'comments.resolved' : 'comments.open')}{' '}
                  <span>{done ? threads.length - count : count}</span>
                </button>
              ))}
            </div>
          )}
          {!canEdit && !loading && !status && (
            <p className="comment-hint">{t('comments.readOnly')}</p>
          )}
          {unavailable ? null : draft ? (
            <div
              aria-label={t('comments.note')}
              className="comment-draft"
              data-testid="comment-draft"
            >
              <blockquote>{draft.quote}</blockquote>
            </div>
          ) : (
            <div className="comment-threads custom-scrollbar">
              {!visible.length && !status && (
                <p className="comment-empty" role="status">
                  {t(
                    loading
                      ? 'comments.loading'
                      : resolved
                        ? 'comments.doneEmpty'
                        : 'comments.empty',
                  )}
                </p>
              )}
              {visible.map((thread) => (
                <article
                  key={thread.id}
                  ref={(el) => {
                    if (el) rows.current.set(thread.id, el)
                    else rows.current.delete(thread.id)
                  }}
                  data-testid="comment-thread"
                  data-thread-id={thread.id}
                  aria-current={thread.id === selected || undefined}
                >
                  <button
                    type="button"
                    className="comment-quote"
                    data-testid="comment-locate"
                    title={t('comments.locate')}
                    aria-label={
                      t('comments.locate') + ' · ' + thread.anchor.quote
                    }
                    onClick={() => locate(thread)}
                  >
                    <span>{thread.anchor.quote}</span>
                    <LocateFixed aria-hidden />
                  </button>
                  {miss === thread.id && (
                    <p role="status" className="comment-hint">
                      {t('comments.missing')}
                    </p>
                  )}
                  {thread.messages.map((message) => (
                    <div
                      key={message.id}
                      className="comment-message"
                      data-testid="comment-message"
                      data-message-id={message.id}
                    >
                      <div className="comment-meta">
                        <span aria-hidden>
                          {Array.from(
                            message.author.username,
                          )[0]?.toUpperCase()}
                        </span>
                        <strong dir="auto">{message.author.username}</strong>
                        <time
                          dateTime={message.createdAt}
                          title={formatDateTime(message.createdAt)}
                        >
                          {formatRelativeTime(message.createdAt)}
                        </time>
                      </div>
                      <CommentBody message={message} />
                    </div>
                  ))}
                  {canEdit && (
                    <div className="comment-actions">
                      {!thread.resolved && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-testid="comment-reply"
                          disabled={composing || pending}
                          onClick={() => {
                            if (onLocate(thread)) setMiss(undefined)
                            else setMiss(thread.id)
                            setSelected(thread.id)
                            setReply({
                              id: thread.id,
                              revision: thread.revision,
                            })
                            setFailure('')
                          }}
                        >
                          <Reply aria-hidden />
                          {t('comments.reply')}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        data-testid={
                          thread.resolved ? 'comment-reopen' : 'comment-resolve'
                        }
                        disabled={composing || pending}
                        onClick={() => toggleState(thread)}
                      >
                        {thread.resolved ? (
                          <RotateCcw aria-hidden />
                        ) : (
                          <Check aria-hidden />
                        )}
                        {t(
                          thread.resolved
                            ? 'comments.reopen'
                            : 'comments.resolve',
                        )}
                      </Button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
          {status && (
            <p
              role="alert"
              data-testid="comment-error"
              className="comment-hint text-destructive"
            >
              {status}
            </p>
          )}
          {composing && (
            <>
              {(reply || (draft && unavailable)) && (
                <p className="comment-hint">
                  {locked
                    ? t('comments.unavailable')
                    : t('comments.responding', {
                        name: current?.messages[0]?.author.username,
                      })}
                </p>
              )}
              {reply && current && changed && !locked && !pending && (
                <p className="comment-hint" role="status">
                  {t('comments.changed')}{' '}
                  <button
                    className="underline"
                    type="button"
                    data-testid="comment-review"
                    onClick={() =>
                      setReply({ id: current.id, revision: current.revision })
                    }
                  >
                    {t('comments.confirmUpdate')}
                  </button>
                </p>
              )}
              <CommentComposer
                key={draft ? 'new' : reply?.id}
                members={members}
                reply={!!reply}
                locked={locked || !!changed || !!discard}
                pending={pending}
                onCancel={onCancel}
                onDirty={track}
                onSend={send}
              />
            </>
          )}
          {discard && (
            <div
              role="alertdialog"
              aria-label={t('comments.discardConfirm')}
              className="comment-confirm"
            >
              <p>{t('comments.discardConfirm')}</p>
              <div className="comment-actions">
                <Button
                  type="button"
                  autoFocus
                  size="sm"
                  variant="outline"
                  data-testid="comment-keep"
                  onClick={keep}
                >
                  {t('comments.keep')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  data-testid="comment-discard"
                  onClick={() => exit(discard, true)}
                >
                  {t('comments.discard')}
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </aside>,
    document.body,
  )
}
