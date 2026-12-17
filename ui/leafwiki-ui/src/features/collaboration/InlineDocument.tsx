import { returnToPageActions } from '@/features/toolbar/returnToPageActions'
import { useLayoutPortalsStore } from '@/stores/layoutPortals'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useBlocker, useNavigate } from 'react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { fetchMe } from '@/lib/api/auth'
import { getPageByPath, type Page } from '@/lib/api/pages'
import { useSessionStore } from '@/stores/session'
import { useViewerStore, type DocumentTool } from '../viewer/viewer'
import MarkdownPreview from '../preview/MarkdownPreview'
import { useDocumentSession } from './useDocumentSession'
import { RecoveryActions, RecoveryPanel } from './RecoveryPanel'
import { InlineStatus } from './InlineStatus'
import { useTreeStore } from '@/stores/tree'
import { normalizeWikiRoutePath } from '@/lib/wikiPath'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { InlineBlocks } from './InlineBlocks'
import type { BlockSourceTarget } from './InlineBlocksViews'
import { InlineFind } from './InlineFind'
import { InlineCommands } from './InlineCommands'
import { LegacyDrafts } from './LegacyDrafts'
import { useInlineAssets } from './useInlineAssets'
import type { Snapshot } from './session'
import './inlineDocument.css'

const MarkdownSource = lazy(() => import('./MarkdownSource'))
const PageDetails = lazy(() =>
  import('./PageDetails').then((m) => ({ default: m.PageDetails })),
)

type Connection = ReturnType<typeof useDocumentSession>

// Ask the session for a confirmed save before a route switch. The same
// connection owns the browser unload prompt and the local recovery record.
function useSaveBeforeLeave(
  { session, composing, dirty }: Connection,
  toolDirtyRef: { current: boolean },
) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  const blocker = useBlocker(
    () => dirty.current || composing.current || toolDirtyRef.current,
  )
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (toolDirtyRef.current) {
      toast.info(t('waitSave'))
      blocker.reset()
      return
    }
    if (composing.current) {
      toast.info(t('finishInput'))
      blocker.reset()
      return
    }
    let cancelled = false
    const current = session.current
    if (!current) {
      blocker.reset()
      return
    }
    void current.flush().then((saved) => {
      if (cancelled || session.current !== current) return
      if (composing.current) {
        blocker.reset()
        return
      }
      if ((saved && !current.dirty()) || window.confirm(t('leave')))
        blocker.proceed()
      else blocker.reset()
    })
    return () => {
      cancelled = true
    }
  }, [blocker, session, composing, toolDirtyRef, t])
}

// The viewer's pin, copy and history actions use the ordinary page version.
// Never reload the editor or replace a newer snapshot with a slow response.
function useConfirmedPage(
  { state: { snapshot, connected, canEdit } }: Connection,
  userId: string,
) {
  const role = useSessionStore((s) => s.user?.role)
  useEffect(() => {
    if (!snapshot || !connected || !role || (role !== 'viewer') === canEdit)
      return
    let cancelled = false
    void fetchMe()
      .then((user) => {
        const store = useSessionStore.getState()
        if (!cancelled && user?.id === userId && store.user?.id === userId)
          store.setUser(user)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [connected, role, userId, snapshot, canEdit])
  useEffect(() => {
    if (!snapshot) return
    const current = useViewerStore.getState().page
    if (current?.id === snapshot.id) {
      const tree = useTreeStore.getState()
      if (tree.byId[snapshot.id]?.version !== snapshot.pageVersion)
        tree.patchNodeVersion(snapshot.id, snapshot.pageVersion)
    }
    if (current?.id !== snapshot.id || current.version === snapshot.pageVersion)
      return
    const controller = new AbortController()
    useViewerStore.setState({
      page: {
        ...current,
        title: snapshot.title,
        content: snapshot.content,
        version: snapshot.pageVersion,
      },
    })
    void getPageByPath(snapshot.path, controller.signal)
      .then((page) => {
        const actual = useViewerStore.getState().page
        if (
          !controller.signal.aborted &&
          page.id === snapshot.id &&
          page.version === snapshot.pageVersion &&
          actual?.id === page.id &&
          actual.version === page.version
        )
          useViewerStore.setState({ page })
      })
      .catch(() => {
        /* The next acknowledged version will refresh the metadata. */
      })
    return () => controller.abort()
  }, [snapshot])
}

type Props = { page: Page; userId: string; bar: HTMLDivElement | null }

export default function InlineDocument({ page, userId, bar }: Props) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  const connection = useDocumentSession(
    { id: page.id, title: page.title, userId },
    true,
  )
  const { state, session, host, tools, denied, composing } = connection
  const { snapshot, canEdit, status, storageFailed } = state
  const [preview, setPreview] = useState(false)
  const subheader = useLayoutPortalsStore((s) => s.subheaderRoot)
  const [finding, setFinding] = useState(false)
  const recovery = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const { picker, ...fileHandlers } = useInlineAssets(page.id, session)
  const [details, setDetails] = useState(false)
  const blockTrigger = useRef<HTMLElement | null>(null)
  const [sourceTarget, setSourceTarget] = useState<BlockSourceTarget>()
  const [source, setSource] = useState<Snapshot>()
  const toolDirtyRef = useRef(false)
  useSaveBeforeLeave(connection, toolDirtyRef)
  useConfirmedPage(connection, userId)
  useEffect(() => {
    if (!canEdit) return
    // Page actions may originate from either the tree or the viewer.
    async function beforePageAction(id: string) {
      if (id !== page.id) return true
      const current = session.current
      if (
        current &&
        !composing.current &&
        !toolDirtyRef.current &&
        (!current.dirty() || (await current.flush())) &&
        current === session.current &&
        !current.dirty() &&
        !composing.current
      ) {
        // The acknowledgement can precede React's effect that refreshes the page.
        const latest = current.sourceSnapshot()
        if (latest) {
          const tree = useTreeStore.getState()
          if (tree.byId[id]?.version !== latest.pageVersion)
            tree.patchNodeVersion(id, latest.pageVersion)
          return true
        }
      }
      toast.info(t('waitSave'))
      return false
    }
    useViewerStore.setState({ beforePageAction })
    return () => {
      if (useViewerStore.getState().beforePageAction === beforePageAction)
        useViewerStore.setState({ beforePageAction: undefined })
    }
  }, [session, canEdit, composing, page.id, t])
  const editing = canEdit && !!snapshot
  const warning = [
    'invalid',
    'failed',
    'historyFailed',
    'denied',
    'unavailable',
    'restored',
    'offline',
  ].includes(status)
  const notice =
    state.review || state.drafts.length > 0 || warning || storageFailed

  const { session: sessionRef, composing: composingRef } = connection
  const openTool = useCallback(
    async (tool: DocumentTool, target?: BlockSourceTarget) => {
      const current = sessionRef.current
      if (!current || composingRef.current) return toast.info(t('finishInput'))
      if (tool === 'find') {
        setFinding(true)
        return
      }
      setFinding(false)
      if (tool === 'download') {
        const url = URL.createObjectURL(
          new Blob([current.text()], { type: 'text/markdown;charset=utf-8' }),
        )
        const link = document.createElement('a')
        link.href = url
        link.download = page.slug + '.md'
        link.click()
        toast.info(t('downloadStarted', { name: link.download }))
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        return
      }
      if (!(await current.flush()) || current !== sessionRef.current) {
        if (current === sessionRef.current) toast.info(t('waitSave'))
        return
      }
      const base = current.sourceSnapshot()
      if (!base) return toast.info(t('waitSave'))
      if (tool === 'preview') setPreview(true)
      else if (tool === 'details') setDetails(true)
      else {
        setSourceTarget(target)
        setSource(base)
      }
    },
    [sessionRef, t, composingRef, page.slug],
  )

  const openBlockSource = useCallback(
    (target: BlockSourceTarget) => {
      blockTrigger.current =
        document.activeElement instanceof HTMLElement &&
        document.activeElement.closest('.live-block-tools')
          ? document.activeElement
          : null
      void openTool('source', target)
    },
    [openTool],
  )
  const conflict = !!state.review
  useEffect(() => {
    if (!editing || conflict) return
    const documentTools = {
      id: page.id,
      open: openTool,
      refreshMetadata: () => {
        const current = session.current
        if (current && !current.dirty() && !composing.current) current.retry()
      },
    }
    useViewerStore.setState({ documentTools })
    return () => {
      if (useViewerStore.getState().documentTools === documentTools)
        useViewerStore.setState({ documentTools: undefined })
    }
  }, [editing, conflict, page.id, openTool, session, composing])

  function updateDetails(updated: Page) {
    setDetails(false)
    if (
      !session.current?.commandView() ||
      useViewerStore.getState().page?.id !== updated.id
    )
      return
    // A rename changes the collaboration version even when the page id and
    // body stay the same. Fetch a fresh base before accepting the next edit.
    session.current.retry()
    void useTreeStore.getState().reloadTree({ silent: true })
    if (updated.path !== page.path) {
      navigate(normalizeWikiRoutePath(updated.path), { replace: true })
      return
    }
    useViewerStore.setState({ page: updated })
  }
  const indicator = (
    <InlineStatus
      state={state}
      locate={(id) => session.current?.locate(id) ?? false}
    >
      {editing && !state.review && (
        <InlineCommands
          session={session}
          picker={picker}
          composing={!!state.composing}
        />
      )}
    </InlineStatus>
  )
  useEffect(() => {
    if (conflict) recovery.current?.scrollIntoView({ block: 'nearest' })
  }, [conflict])
  return (
    <>
      {bar ? createPortal(indicator, bar) : indicator}
      {editing &&
        !conflict &&
        finding &&
        subheader &&
        createPortal(
          <InlineFind
            revision={snapshot.version}
            session={session}
            onClose={() => setFinding(false)}
          />,
          subheader,
        )}
      {editing && !conflict && preview && (
        <Dialog open onOpenChange={setPreview}>
          <DialogContent
            onCloseAutoFocus={returnToPageActions}
            data-testid="live-preview"
            aria-describedby={undefined}
            className="max-h-[90dvh] w-[min(96vw,56rem)] max-w-none grid-rows-[auto_minmax(0,1fr)]"
          >
            <DialogHeader>
              <DialogTitle className="truncate pr-6">
                {t('pagePreview')} · {page.title}
              </DialogTitle>
            </DialogHeader>
            <article className="page-viewer__content overflow-auto">
              <MarkdownPreview
                enableHeadlineLinks={false}
                content={snapshot.content}
                path={snapshot.path}
              />
            </article>
          </DialogContent>
        </Dialog>
      )}
      {canEdit && <LegacyDrafts page={page} userId={userId} />}
      {canEdit && (
        <Suspense fallback={null}>
          {details && (
            <PageDetails
              key={page.id}
              page={page}
              dirtyRef={toolDirtyRef}
              onSaved={updateDetails}
              onClose={() => setDetails(false)}
            />
          )}
          {source && (
            <MarkdownSource
              base={source}
              target={sourceTarget}
              onCloseAutoFocus={(event) =>
                returnToPageActions(
                  event,
                  sourceTarget ? blockTrigger.current : null,
                )
              }
              dirtyRef={toolDirtyRef}
              close={() => {
                setSource(undefined)
                setSourceTarget(undefined)
              }}
              apply={(markdown) =>
                session.current?.applySource(source, markdown) ?? false
              }
            />
          )}
        </Suspense>
      )}
      {notice && (
        <div className="inline-recovery not-prose print:hidden" ref={recovery}>
          {(warning || storageFailed) && (
            <p role="alert" className="px-4 pt-3 text-sm">
              {t(status)}
              {storageFailed && ' · ' + t('noStorage')}
            </p>
          )}
          <RecoveryPanel connection={connection} />
          <div className="flex flex-wrap justify-end gap-2 p-2 empty:hidden">
            <RecoveryActions connection={connection} />
          </div>
        </div>
      )}
      {!editing && !denied && (
        <MarkdownPreview
          content={snapshot?.content ?? page.content}
          path={snapshot?.path ?? page.path}
        />
      )}
      <div
        {...fileHandlers}
        ref={host}
        hidden={!editing}
        data-testid="inline-document"
        className="inline-document"
        data-section={page.kind === 'section' || undefined}
        data-placeholder={
          page.kind === 'section' ? t('sectionPlaceholder') : t('placeholder')
        }
        onFocusCapture={() => setFinding(false)}
        onKeyDownCapture={(e) => {
          if (
            (e.ctrlKey || e.metaKey) &&
            !e.altKey &&
            !e.shiftKey &&
            e.key.toLowerCase() === 'f' &&
            !e.nativeEvent.isComposing
          ) {
            e.preventDefault()
            if (!conflict) setFinding(true)
            return
          }
          if (
            (e.ctrlKey || e.metaKey) &&
            !e.altKey &&
            !e.shiftKey &&
            e.key.toLowerCase() === 's'
          ) {
            e.preventDefault()
            if (!e.nativeEvent.isComposing) void session.current?.flush()
          }
        }}
      />
      {editing && (
        <InlineBlocks
          blocks={connection.blocks}
          path={page.path}
          openSource={openBlockSource}
        />
      )}
      {editing &&
        !conflict &&
        !finding &&
        !preview &&
        !details &&
        !source &&
        tools}
    </>
  )
}
