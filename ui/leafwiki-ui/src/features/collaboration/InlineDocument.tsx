import { returnToPageActions } from '@/features/toolbar/returnToPageActions'
import { useLayoutPortalsStore } from '@/stores/layoutPortals'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { focusDocumentBody } from '../editor/visual/bodyCaret'
import { useBlocker, useLocation, useNavigationType } from 'react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { sessionMatches } from '@/features/editor/editorSession'
import { fetchMe } from '@/lib/api/auth'
import type { Page } from '@/lib/api/pages'
import { useSessionStore } from '@/stores/session'
import {
  canApplyPageUpdate,
  isPagePathUpdate,
  useViewerStore,
  type DocumentTool,
} from '../viewer/viewer'
import MarkdownPreview from '../preview/MarkdownPreview'
import { useDocumentSession } from './useDocumentSession'
import { syncSnapshotVersion } from './syncSnapshotVersion'
import { RecoveryActions, RecoveryPanel } from './RecoveryPanel'
import { InlineStatus } from './InlineStatus'
import { useTreeStore } from '@/stores/tree'
import { toWikiLookupPath } from '@/lib/wikiPath'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogDescription,
  DialogTrigger,
  DialogClose,
  DialogTitle,
} from '@/components/ui/dialog'
import { BlockDialog, type BlockTarget } from './BlockDialog'
import { InlineBlocks } from './InlineBlocks'
import type { BlockSourceTarget } from './InlineBlocksViews'
import { alignPreview, readingLine } from './readingLine'
import { InlineFind } from './InlineFind'
import { useDiscussion } from '../comments/useDiscussion'
import { InterruptedSheets } from '../smartsheet/InterruptedSheets'
import { SheetDialog, type SheetTarget } from '../smartsheet/SheetDialog'
import { InlineCommands } from './InlineCommands'
import { LegacyDrafts } from './LegacyDrafts'
import { useInlineAssets } from './useInlineAssets'
import { DocumentForm, type FormRequest } from './DocumentForm'
import './inlineDocument.css'

type Connection = ReturnType<typeof useDocumentSession>

// Ask the session for a confirmed save before a route switch. The same
// connection owns the browser unload prompt and the local recovery record.
function useSaveBeforeLeave(
  { session, composing, dirty }: Connection,
  toolDirtyRef: { current: boolean },
  commentDirtyRef: { current: boolean },
  sheetOpen: boolean,
  blockOpen: boolean,
) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  const { t: editorText } = useTranslation('editor')
  const blocker = useBlocker(({ historyAction, nextLocation }) => {
    if (
      historyAction === 'REPLACE' &&
      isPagePathUpdate(
        useViewerStore.getState(),
        toWikiLookupPath(nextLocation.pathname),
        nextLocation.state?.leafwikiMovedPageId,
      )
    )
      return false
    return (
      dirty.current ||
      composing.current ||
      toolDirtyRef.current ||
      commentDirtyRef.current ||
      sheetOpen ||
      blockOpen
    )
  })
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (blockOpen) {
      toast.info(editorText('structured.pending'))
      blocker.reset()
      return
    }
    if (sheetOpen) {
      toast.info(editorText('smartSheet.pending'))
      blocker.reset()
      return
    }
    if (commentDirtyRef.current) {
      toast.info(editorText('discussion.pending'))
      blocker.reset()
      return
    }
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
  }, [
    blocker,
    session,
    composing,
    toolDirtyRef,
    commentDirtyRef,
    sheetOpen,
    blockOpen,
    editorText,
    t,
  ])
}

function useConfirmedRole(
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
}

// History entries keep their state on reload and Back/Forward. Only the
// initial creation navigation may request focus, once the live view is ready.
function useCreatedBodyFocus(pageId: string, { session, state }: Connection) {
  const { state: navigation } = useLocation()
  const action = useNavigationType()
  const pending = useRef(
    action === 'PUSH' && navigation?.leafwikiCreatedPageId === pageId,
  )
  const { snapshot, canEdit, review, drafts, dirty } = state
  useEffect(() => {
    if (!pending.current || !snapshot) return
    pending.current = false
    if (snapshot.id !== pageId || !canEdit || review || dirty || drafts.length)
      return
    // A search field or another dialog may have opened during the handshake.
    // The create dialog can still own focus during its exit animation.
    const active = document.activeElement
    if (
      active !== document.body &&
      !active?.closest('[role="dialog"][data-state="closed"]')
    )
      return
    const view = session.current?.commandView()
    if (!view) return
    const generated =
      !!snapshot.pageVersion &&
      snapshot.pageVersion === navigation?.leafwikiCreatedPageVersion &&
      snapshot.content.replace(/\r?\n$/, '') === '# ' + snapshot.title
    focusDocumentBody(view, generated)
  }, [pageId, session, snapshot, canEdit, review, drafts, dirty, navigation])
}

type Props = {
  page: Page
  userId: string
  bar: HTMLDivElement | null
  onReadingChange: (
    value: Pick<Page, 'content' | 'path'> | null | undefined,
  ) => void
}

// Only an administrator reading the untouched previous starter page gets
// this suggestion. Apply through the same checked editor as source changes.
function WelcomeUpdate({
  page,
  userId,
  connection,
}: {
  page: Page
  userId: string
  connection: Connection
}) {
  const { t } = useTranslation('viewer', { keyPrefix: 'document' })
  const admin = useSessionStore(
    (s) => s.user?.id === userId && s.user.role === 'admin',
  )
  const { session, state } = connection
  const { snapshot } = state
  const template = page.welcomeTemplate
  if (
    !template ||
    !admin ||
    !snapshot ||
    snapshot.id !== page.id ||
    snapshot.pageVersion !== page.version ||
    snapshot.content !== page.content ||
    state.dirty ||
    state.drafts.length ||
    !state.connected
  )
    return null
  function apply() {
    if (
      !sessionMatches(userId) ||
      !template ||
      !snapshot ||
      !session.current?.applySource(snapshot, template)
    )
      toast.info(t('welcomeChanged'))
  }
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="mb-3"
          data-testid="welcome-preview"
        >
          {t('welcomePreview')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[88dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('welcomePreview')}</DialogTitle>
          <DialogDescription>{t('welcomeNote')}</DialogDescription>
        </DialogHeader>
        <div className="page-viewer__content">
          <MarkdownPreview
            content={template}
            path={page.path}
            enableHeadlineLinks={false}
          />
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <DialogClose asChild>
            <Button variant="outline" data-testid="welcome-keep">
              {t('welcomeKeep')}
            </Button>
          </DialogClose>
          <DialogClose asChild>
            <Button onClick={apply} data-testid="welcome-apply">
              {t('welcomeApply')}
            </Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export default function InlineDocument({
  page,
  userId,
  bar,
  onReadingChange,
}: Props) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  const connection = useDocumentSession(
    { id: page.id, title: page.title, userId },
    true,
  )
  const { state, session, host, tools, denied, composing } = connection
  const { snapshot, canEdit, status, storageFailed } = state
  const [preview, setPreview] = useState<number>()
  const previewBody = useRef<HTMLElement>(null)
  const findRoot = useLayoutPortalsStore((s) => s.findRoot)
  const [finding, setFinding] = useState(false)
  const recovery = useRef<HTMLDivElement>(null)
  const { picker, ...fileHandlers } = useInlineAssets(page.id, session)
  const [form, setForm] = useState<FormRequest>()
  const blockTrigger = useRef<HTMLElement | null>(null)
  const toolDirtyRef = useRef(false)
  const commentDirtyRef = useRef(false)
  const [sheet, setSheet] = useState<SheetTarget>()
  const [block, setBlock] = useState<BlockTarget>()
  useSaveBeforeLeave(
    connection,
    toolDirtyRef,
    commentDirtyRef,
    !!sheet,
    !!block,
  )
  const discussion = useDiscussion(page.id, userId, connection, commentDirtyRef)
  useConfirmedRole(connection, userId)
  useCreatedBodyFocus(page.id, connection)
  useEffect(() => {
    if (!canEdit) return
    // Page actions may originate from either the tree or the viewer.
    async function beforePageAction(id: string, action?: 'history') {
      if (id !== page.id) return true
      const current = session.current
      if (
        current &&
        !composing.current &&
        !toolDirtyRef.current &&
        (current.dirty()
          ? await current.flush()
          : action !== 'history' || (await current.readyForHistory())) &&
        current === session.current &&
        !current.dirty() &&
        !toolDirtyRef.current &&
        !composing.current
      ) {
        // The acknowledgement can precede React's effect that refreshes the page.
        const latest = current.sourceSnapshot()
        if (latest) {
          syncSnapshotVersion(latest)
          return true
        }
      }
      if (current !== session.current) return false
      toast.info(
        t(current?.manualSave() && current.dirty() ? 'saveFirst' : 'waitSave'),
      )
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

  // Keep the initial article through reconnects. Hide it before paint
  // once the editor takes over or access has been denied.
  const reading = editing || denied ? null : snapshot
  useLayoutEffect(() => {
    onReadingChange(reading)
  }, [onReadingChange, reading])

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
      if (form) return toast.info(t('toolDraftPending'))
      if (!(await current.flush()) || current !== sessionRef.current) {
        if (current === sessionRef.current)
          toast.info(
            t(
              current.manualSave() && current.dirty()
                ? 'saveFirst'
                : 'waitSave',
            ),
          )
        return
      }
      const base = current.sourceSnapshot()
      if (!base) return toast.info(t('waitSave'))
      const line =
        !target && (tool === 'source' || tool === 'preview')
          ? readingLine(current.commandView(), base.content)
          : undefined
      if (tool === 'preview') setPreview(line)
      else setForm({ kind: tool, base, target, line })
    },
    [sessionRef, t, composingRef, page.slug, form],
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
      focusEditor: (origin?: HTMLElement) => {
        const view = session.current?.commandView()
        if (!view || (origin && view.dom !== origin)) return false
        // Mod+E on a freshly loaded page should skip the leading heading.
        // The switcher passes its origin and must restore the exact selection.
        if (
          !origin &&
          !view.hasFocus() &&
          view.state.selection.empty &&
          view.state.selection.from === 1
        )
          return focusDocumentBody(view)
        // Restore the mapped selection synchronously, before the next input.
        view.focus()
        return true
      },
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
    setForm(undefined)
    if (
      !session.current?.commandView() ||
      useViewerStore.getState().page?.id !== updated.id
    )
      return
    // A rename changes the collaboration version even when the page id and
    // body stay the same. Fetch a fresh base before accepting the next edit.
    session.current.retry()
    void useTreeStore.getState().reloadTree({ silent: true })
    if (canApplyPageUpdate(useViewerStore.getState().page, page, updated))
      useViewerStore.setState({ page: updated })
  }
  const indicator = (
    <InlineStatus
      state={state}
      onSave={() => void session.current?.saveNow()}
      locate={(id) => session.current?.locate(id) ?? false}
    >
      {discussion.trigger}
      {editing && !state.review && (
        <InlineCommands
          onComment={discussion.begin}
          onSheet={setSheet}
          onBlock={setBlock}
          blockOpen={!!block || !!sheet}
          session={session}
          picker={picker}
          composing={!!state.composing}
          linkPreview={!!tools}
          plainPastePending={connection.plainPastePending}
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
      {discussion.panel}
      {block && (
        <BlockDialog
          target={block}
          pageId={page.id}
          userId={userId}
          session={session}
          onClose={() => setBlock(undefined)}
        />
      )}
      {editing && !denied && (
        <InterruptedSheets
          key={snapshot.generation}
          userId={userId}
          pageId={page.id}
          generation={snapshot.generation}
        />
      )}
      {sheet && (
        <SheetDialog
          pageId={page.id}
          generation={snapshot?.generation}
          target={sheet}
          session={session}
          userId={userId}
          writable={!!editing && !conflict && !state.review && !denied}
          onClose={() => setSheet(undefined)}
        />
      )}
      {editing &&
        !conflict &&
        finding &&
        findRoot &&
        createPortal(
          <InlineFind
            revision={snapshot.version}
            session={session}
            onClose={() => setFinding(false)}
          />,
          findRoot,
        )}
      {editing && !conflict && preview && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setPreview(undefined)
          }}
        >
          <DialogContent
            onOpenAutoFocus={(event) => {
              const article = previewBody.current
              if (!article) return
              event.preventDefault()
              article.focus({ preventScroll: true })
              alignPreview(article, preview)
            }}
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
            <article
              ref={previewBody}
              tabIndex={-1}
              className="page-viewer__content inline-preview overflow-auto outline-none"
            >
              <MarkdownPreview
                enableHeadlineLinks={false}
                content={snapshot.content}
                path={snapshot.path}
              />
            </article>
          </DialogContent>
        </Dialog>
      )}
      {editing && !notice && page.welcomeTemplate && (
        <WelcomeUpdate page={page} userId={userId} connection={connection} />
      )}
      {canEdit && <LegacyDrafts page={page} userId={userId} />}
      {form && (
        <DocumentForm
          request={form}
          page={page}
          userId={userId}
          connection={connection}
          dirtyRef={toolDirtyRef}
          onClose={() => setForm(undefined)}
          onSaved={updateDetails}
          onCloseAutoFocus={(event) =>
            returnToPageActions(
              event,
              form.target ? blockTrigger.current : null,
            )
          }
        />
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
      <div
        {...fileHandlers}
        ref={host}
        hidden={!editing}
        data-testid="inline-document"
        data-link-source={snapshot?.path ?? page.path}
        className="inline-document"
        style={
          {
            '--body-hint': JSON.stringify(t('startWriting')),
          } as React.CSSProperties
        }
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
            if (!e.nativeEvent.isComposing) void session.current?.saveNow()
          }
        }}
      />
      {editing && (
        <InlineBlocks
          onBlock={setBlock}
          onSheet={setSheet}
          blocks={connection.blocks}
          path={page.path}
          openSource={openBlockSource}
        />
      )}
      {editing && !conflict && !finding && !preview && !form && tools}
      {editing && !conflict && connection.pasteDialog}
    </>
  )
}
