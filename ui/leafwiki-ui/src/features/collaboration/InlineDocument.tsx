import { ListFilter, FileCode2, Image, Paperclip } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useBlocker, useNavigate } from 'react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { fetchMe } from '@/lib/api/auth'
import { getPageByPath, type Page } from '@/lib/api/pages'
import { useSessionStore } from '@/stores/session'
import { useViewerStore } from '../viewer/viewer'
import MarkdownPreview from '../preview/MarkdownPreview'
import { useDocumentSession } from './useDocumentSession'
import { RecoveryActions, RecoveryPanel } from './RecoveryPanel'
import { InlineStatus } from './InlineStatus'
import { useTreeStore } from '@/stores/tree'
import { normalizeWikiRoutePath } from '@/lib/wikiPath'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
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
  const recovery = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const { t: editorText } = useTranslation('editor')
  const { picker, ...fileHandlers } = useInlineAssets(page.id, session)
  const [details, setDetails] = useState(false)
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
      )
        return true
      toast.info(t('waitSave'))
      return false
    }
    useViewerStore.setState({ beforePageAction })
    return () => {
      if (useViewerStore.getState().beforePageAction === beforePageAction)
        useViewerStore.setState({ beforePageAction: undefined })
    }
  }, [session, canEdit, composing, page.id, t])
  const editing = canEdit && !!snapshot && (!preview || !!state.review)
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

  const toggle = async () => {
    if (preview) {
      setPreview(false)
      return
    }
    if (composing.current) {
      toast.info(t('finishInput'))
      return
    }
    const current = session.current
    if (!current) return
    if (current.dirty() && !(await current.flush())) {
      if (session.current === current) toast.info(t('waitSave'))
      return
    }
    if (session.current === current && !current.dirty()) setPreview(true)
  }
  async function openTool(tool: 'details' | 'source') {
    const current = session.current
    if (!current || !(await current.flush()) || current !== session.current) {
      if (current === session.current) toast.info(t('waitSave'))
      return
    }
    const base = current.sourceSnapshot()
    if (!base) return toast.info(t('waitSave'))
    if (tool === 'details') setDetails(true)
    else setSource(base)
  }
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
      preview={preview && !editing}
      switchMode={() => void toggle()}
      locate={(id) => session.current?.locate(id) ?? false}
    >
      {editing && !state.review && (
        <InlineCommands session={session} picker={picker}>
          <div className="grid grid-cols-2">
            <DropdownMenuItem
              data-testid="live-command-image"
              onSelect={() => picker('image')}
            >
              <Image aria-hidden />
              {editorText('visual.command.image')}
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid="live-command-attachment"
              onSelect={() => picker('attachment')}
            >
              <Paperclip aria-hidden />
              {editorText('visual.command.attachment')}
            </DropdownMenuItem>
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            data-testid="live-command-details"
            onSelect={() => void openTool('details')}
          >
            <ListFilter aria-hidden />
            {t('details')}
          </DropdownMenuItem>
          <DropdownMenuItem
            data-testid="live-command-source"
            onSelect={() => void openTool('source')}
          >
            <FileCode2 aria-hidden />
            {t('source')}
          </DropdownMenuItem>
        </InlineCommands>
      )}
    </InlineStatus>
  )
  const conflict = !!state.review
  useEffect(() => {
    if (conflict) recovery.current?.scrollIntoView({ block: 'nearest' })
  }, [conflict])
  return (
    <>
      {bar ? createPortal(indicator, bar) : indicator}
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
              dirtyRef={toolDirtyRef}
              close={() => setSource(undefined)}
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
        data-placeholder={t('placeholder')}
        onKeyDownCapture={(e) => {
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
      {editing && tools}
    </>
  )
}
