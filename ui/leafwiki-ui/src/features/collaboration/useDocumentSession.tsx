import { useEffect, useRef, useState, type ReactNode } from 'react'
import i18next from '@/lib/i18n'
import { useUserSettingsStore } from '@/stores/userSettings'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { joinDocument, type LiveState } from './session'
import { useInlineBlocks } from './InlineBlocksViews'

function offerPasteUndo(action: () => void) {
  const id = toast(i18next.t('collaboration.pasted', { ns: 'viewer' }), {
    duration: 6000,
    action: {
      label: i18next.t('visual.command.undo', { ns: 'editor' }),
      onClick: action,
    },
  })
  return () => {
    toast.dismiss(id)
  }
}

export type LivePage = { id: string; userId: string; title: string }
export function useDocumentSession(
  { id, userId, title }: LivePage,
  inline = false,
  externalDirty?: { current: boolean },
) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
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
      () => toast.error(messages.current.rejected),
      {
        inline,
        autoSave: autoSave(),
        onBlock: inline ? onBlock : undefined,
        offerPasteUndo: inline ? offerPasteUndo : undefined,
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

  return { state, session, host, tools, blocks, dirty, composing, denied }
}
