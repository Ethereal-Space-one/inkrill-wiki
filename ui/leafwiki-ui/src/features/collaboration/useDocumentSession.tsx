import { useEffect, useRef, useState, type ReactNode } from 'react'
import i18next from '@/lib/i18n'
import { useUserSettingsStore } from '@/stores/userSettings'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { getPageById } from '@/lib/api/pages'
import { toWikiLookupPath } from '@/lib/wikiPath'
import { useTreeStore } from '@/stores/tree'
import { useViewerStore } from '../viewer/viewer'
import { joinDocument, type LiveState, type Snapshot } from './session'
import { syncSnapshotVersion } from './syncSnapshotVersion'
import { useInlineBlocks } from './InlineBlocksViews'
import type { TablePasteChoice } from './liveEditor'
import { VisualTableConfirmation } from '../editor/visual/VisualTableControls'

function offerPasteUndo(action: () => void) {
  const id = toast(i18next.t('collaboration.pasted', { ns: 'viewer' }), {
    duration: 6000,
    // Leave the undo action reachable above an overlay keyboard.
    position: window.matchMedia?.('(pointer: coarse)').matches
      ? 'top-center'
      : undefined,
    action: {
      label: i18next.t('visual.command.undo', { ns: 'editor' }),
      onClick: action,
    },
  })
  return () => {
    toast.dismiss(id)
  }
}

// The viewer's pin, copy and history actions use the ordinary page version.
// Never reload the editor or replace a newer snapshot with a slow response.
function useConfirmedPage(snapshot: Snapshot | undefined, inline: boolean) {
  useEffect(() => {
    if (!snapshot) return
    const current = useViewerStore.getState().page
    if (current?.id !== snapshot.id) return
    const tree = useTreeStore.getState()
    const node = tree.byId[snapshot.id]
    const path = toWikiLookupPath(snapshot.path)
    const moved = toWikiLookupPath(current.path) !== path
    const renamed =
      current.title !== snapshot.title || current.slug !== snapshot.slug
    syncSnapshotVersion(snapshot)
    // The dialog refreshes the background article on close. While it is
    // open, only location and title changes need to reach the viewer.
    if (
      !moved &&
      !renamed &&
      (!inline || current.version === snapshot.pageVersion)
    )
      return
    if (
      (moved || renamed) &&
      (!node ||
        toWikiLookupPath(node.path) !== path ||
        node.title !== snapshot.title)
    )
      void tree.reloadTree({ silent: true })
    const controller = new AbortController()
    useViewerStore.setState({
      page: {
        ...current,
        welcomeTemplate: undefined,
        title: snapshot.title,
        path,
        slug: snapshot.slug,
        content: snapshot.content,
        version: snapshot.pageVersion,
      },
    })
    void getPageById(snapshot.id, controller.signal)
      .then((page) => {
        const actual = useViewerStore.getState().page
        if (
          !controller.signal.aborted &&
          page.id === snapshot.id &&
          page.version === snapshot.pageVersion &&
          actual?.id === page.id &&
          actual.version === page.version &&
          toWikiLookupPath(page.path) === path &&
          toWikiLookupPath(actual.path) === path
        )
          useViewerStore.setState({ page })
      })
      .catch(() => {
        /* The next acknowledged version will refresh the metadata. */
      })
    return () => controller.abort()
  }, [snapshot, inline])
}

export type LivePage = { id: string; userId: string; title: string }
export function useDocumentSession(
  { id, userId, title }: LivePage,
  inline = false,
  externalDirty?: { current: boolean },
) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  const { t: table } = useTranslation('editor', { keyPrefix: 'visual.table' })
  const [paste, setPaste] = useState<TablePasteChoice | null>(null)
  const [plainPastePending, setPlainPastePending] = useState(false)
  const label = t('body')
  const rejected = t('rejected')
  const host = useRef<HTMLDivElement>(null)
  const session = useRef<ReturnType<typeof joinDocument> | null>(null)
  const [state, setState] = useState<LiveState>({
    title,
    status: 'connecting',
    connected: false,
    members: [],
    dirty: false,
    storageFailed: false,
    drafts: [],
  })

  useConfirmedPage(state.snapshot, inline)
  const [tools, setTools] = useState<ReactNode>(null)
  const { blocks, onBlock } = useInlineBlocks()
  const localDirty = useRef(false)
  const dirty = externalDirty ?? localDirty
  const composing = useRef(false)
  const messages = useRef({ label, rejected })
  useEffect(() => {
    messages.current = { label, rejected }
  }, [label, rejected])
  useEffect(() => {
    // Until this account's preferences arrive, keep edits local.
    const autoSave = () => {
      const preferences = useUserSettingsStore.getState()
      return (
        preferences.loadedFor === userId &&
        preferences.autoSave &&
        !preferences.autoSavePending
      )
    }
    const connection = joinDocument(
      host.current!,
      id,
      userId,
      messages.current.label,
      (s) => {
        dirty.current = s.dirty
        composing.current = !!s.composing
        setState(s)
      },
      (error) =>
        toast.error(
          error
            ? i18next.t(`visual.table.pasteError.${error}`, { ns: 'editor' })
            : messages.current.rejected,
        ),
      {
        inline,
        autoSave: autoSave(),
        onBlock: inline ? onBlock : undefined,
        offerPasteUndo: inline ? offerPasteUndo : undefined,
        onTablePaste: setPaste,
        onPlainPasteChange: setPlainPastePending,
        onSelectionTools: inline ? setTools : undefined,
      },
    )
    session.current = connection
    const unsubscribe = useUserSettingsStore.subscribe(() =>
      connection.setAutoSave(autoSave()),
    )
    return () => {
      unsubscribe()
      session.current = null
      connection.destroy()
    }
  }, [id, userId, inline, dirty, onBlock])
  const denied =
    state.status === 'denied' ||
    state.status === 'unavailable' ||
    state.status === 'restored'

  const pasteDialog = paste && (
    <VisualTableConfirmation
      testIdPrefix="live-table"
      title={table('pasteTitle')}
      description={table('pasteConvert.mergedCells')}
      confirmLabel={table('pasteTable')}
      onConfirm={paste.values}
      onPasteText={paste.plain}
      onClose={paste.cancel}
      onFocusEditor={paste.focus}
    />
  )
  return {
    state,
    session,
    host,
    tools,
    blocks,
    dirty,
    composing,
    denied,
    pasteDialog,
    plainPastePending,
  }
}
