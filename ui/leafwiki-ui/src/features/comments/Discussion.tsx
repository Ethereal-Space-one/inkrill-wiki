import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { useDocumentSession } from '../collaboration/useDocumentSession'
import { locateAnchor, showAnchor, showReaderAnchor } from './anchor'
import { CommentPanel } from './CommentPanel'
import {
  commentRequest,
  failureKey,
  useFeed,
  inboxChanged,
  markNotices,
} from './feed'
import type { CommentAnchor, Member, Post, Thread, ThreadList } from './types'
type Connection = ReturnType<typeof useDocumentSession>
export type DiscussionState = {
  draft?: CommentAnchor
  focusId?: string
  noticeId?: string
  visit?: string
}
type Dirty = { current: boolean }

function requestId() {
  if (crypto.randomUUID) return crypto.randomUUID()
  // HTTP on a LAN may not provide randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  return Array.from(
    bytes,
    (b, i) =>
      ([4, 6, 8, 10].includes(i) ? '-' : '') + b.toString(16).padStart(2, '0'),
  ).join('')
}

export function Discussion({
  toggleRef,
  pageId,
  userId,
  connection,
  open,
  setOpen,
  dirtyRef,
  close,
}: {
  toggleRef: React.Ref<() => void>
  pageId: string
  userId: string
  connection: Connection
  open: DiscussionState
  setOpen: (next: DiscussionState) => void
  dirtyRef: Dirty
  close: () => void
}) {
  const { t } = useTranslation('editor')
  const { session, host, state } = connection
  const path = '/api/pages/' + encodeURIComponent(pageId) + '/comments'
  const enabled = !!state.snapshot && !connection.denied
  const writable =
    enabled && !!state.canEdit && !!state.connected && !state.review
  const load = useCallback(async () => {
    const result = await commentRequest<ThreadList>(userId, path)
    const members =
      writable && result.canEdit
        ? await commentRequest<Member[]>(userId, '/api/comment-members')
        : []
    return { ...result, members }
  }, [path, userId, writable])
  const { data, error, refresh, apply } = useFeed(userId, load, 6000, enabled)
  const pending = useRef<{ signature: string; id: string } | undefined>(
    undefined,
  )
  const canEdit = !!data?.canEdit && writable
  const seen = useRef<string | undefined>(undefined)
  useEffect(() => {
    // Mark the notice only once navigation succeeded and its actual thread
    // is visible. A pending document/comment draft may have blocked the visit.
    const { noticeId, focusId } = open
    if (
      !noticeId ||
      seen.current === noticeId ||
      !data?.threads.some((x) => x.id === focusId)
    )
      return
    seen.current = noticeId
    void markNotices(userId, [noticeId])
      .then(() => window.dispatchEvent(new Event(inboxChanged)))
      .catch((e) => toast.error(t(failureKey(e))))
  }, [data, open, t, userId])
  function locate(thread: Thread) {
    const view = session.current?.commandView()
    if (view) return showAnchor(view, thread.anchor)
    const article = host.current?.closest('article')
    return (
      !state.canEdit && !!article && showReaderAnchor(article, thread.anchor)
    )
  }
  async function send(
    thread: Thread | undefined,
    post?: Post,
    resolved?: boolean,
  ) {
    if (!data || !canEdit) throw new Error(t('discussion.denied'))
    const draft = open.draft
    let version: string | undefined
    if (!thread) {
      const current = session.current
      if (!draft || !current || !(await current.flush()))
        throw new Error(t('discussion.save'))
      const base = current.sourceSnapshot()
      const view = current.commandView()
      if (
        current !== session.current ||
        !view ||
        !base ||
        base.id !== pageId ||
        !locateAnchor(view, draft)
      )
        throw new Error(t('discussion.stale'))
      version = base.version
    }
    const endpoint = thread
      ? path +
        '/' +
        encodeURIComponent(thread.id) +
        (post ? '/replies' : '/resolved')
      : path
    const fields = post
      ? {
          userId,
          ...post,
          anchor: thread ? undefined : draft,
          version,
          revision: thread?.revision,
        }
      : { userId, resolved, revision: thread?.revision }
    // Retrying the same draft after a peer edit must not send a second @.
    const signature = JSON.stringify([endpoint, userId, post, draft])
    if (post && pending.current?.signature !== signature)
      pending.current = { signature, id: requestId() }
    try {
      const next = await commentRequest<Thread>(userId, endpoint, {
        method: post ? 'POST' : 'PUT',
        body: JSON.stringify({
          ...fields,
          requestId: post ? pending.current?.id : undefined,
        }),
      })
      pending.current = undefined
      apply({
        ...data,
        threads: [next, ...data.threads.filter((x) => x.id !== next.id)],
      })
      setOpen({ focusId: next.id, visit: open.visit })
      void refresh()
    } catch (e) {
      // A disconnected response can hide a committed write. Only acknowledge
      // our exact event from the authenticated page, never a similar body.
      const id = post && pending.current?.id
      if (
        id &&
        ['discussion.stale', 'discussion.failure'].includes(failureKey(e))
      ) {
        const latest = await load().catch(() => undefined)
        const saved = latest?.threads.find((x) =>
          x.messages.some((m) => m.id === id && m.author.id === userId),
        )
        if (saved && latest?.userId === userId) {
          pending.current = undefined
          apply(latest)
          setOpen({ focusId: saved.id, visit: open.visit })
          return
        }
      }
      void refresh()
      throw new Error(t(failureKey(e)))
    }
  }
  return (
    <CommentPanel
      owner={
        state.snapshot && {
          userId,
          pageId,
          generation: state.snapshot.generation,
        }
      }
      toggleRef={toggleRef}
      threads={data?.threads ?? []}
      members={canEdit ? data.members : []}
      canEdit={canEdit}
      loading={!connection.denied && !data && !error}
      unavailable={connection.denied}
      error={
        connection.denied
          ? t(
              state.status === 'unavailable'
                ? 'discussion.missing'
                : 'discussion.denied',
            )
          : error
            ? t(error)
            : undefined
      }
      draft={open.draft}
      focusId={open.focusId}
      onRefresh={() => void refresh()}
      onClose={close}
      onDirtyChange={(next) => {
        dirtyRef.current = next
      }}
      onLocate={locate}
      onCreate={(post) => send(undefined, post)}
      onReply={(thread, post) => send(thread, post)}
      onResolve={(thread, resolved) => send(thread, undefined, resolved)}
    />
  )
}
