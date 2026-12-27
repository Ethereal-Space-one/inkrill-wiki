import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { sessionGuard, watchAccountChange } from '@/lib/api/browserSession'
import { sessionMatches } from '@/features/editor/editorSession'
import type { Page } from '@/lib/api/pages'
import type { BlockSourceTarget } from './InlineBlocksViews'
import type { DetailsInput } from './PageDetails'
import type { Snapshot } from './session'
import type { useDocumentSession } from './useDocumentSession'

const MarkdownSource = lazy(() => import('./MarkdownSource'))
const PageDetails = lazy(() =>
  import('./PageDetails').then((m) => ({ default: m.PageDetails })),
)

export type FormRequest = {
  kind: 'source' | 'details'
  base: Snapshot
  target?: BlockSourceTarget
  line?: number
}

type Input = string | DetailsInput

type Props = {
  request: FormRequest
  page: Page
  userId: string
  connection: Pick<ReturnType<typeof useDocumentSession>, 'session' | 'state'>
  dirtyRef: { current: boolean }
  onSaved: (updated: Page) => void
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
}

function unchanged(base: Snapshot, latest: Snapshot, input: Input) {
  return (
    latest.id === base.id &&
    latest.generation === base.generation &&
    latest.version === base.version &&
    latest.pageVersion === base.pageVersion &&
    latest.content === base.content &&
    (typeof input === 'string' ||
      (input.page.id === latest.id &&
        input.page.version === latest.pageVersion))
  )
}

function draftText(input: Input) {
  if (typeof input === 'string') return input
  const { title, slug, tags, fields } = input
  return JSON.stringify(
    {
      title,
      slug,
      tags,
      fields: fields
        .filter((f) => !f.internal)
        .map(({ key, value, type }) => ({ key, value, type })),
    },
    null,
    2,
  )
}

// The owner and page key on InlineDocument limit the draft's lifetime.
// Preserve only unsubmitted edits when the old editor is torn down.
export function DocumentForm({
  request,
  page,
  userId,
  connection: { state, session },
  dirtyRef,
  onSaved,
  onClose,
  onCloseAutoFocus,
}: Props) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  const [ownerId] = useState(userId)
  const [isCurrentSession] = useState(sessionGuard)
  const pending = useRef<Input | undefined>(undefined)
  const capture = useCallback((input: Input | undefined) => {
    pending.current = input
  }, [])
  const [paused, setPaused] = useState<Input>()
  const [resumed, setResumed] = useState<{ base: Snapshot; input: Input }>()
  const { snapshot, canEdit } = state
  const base = resumed?.base ?? request.base
  const owner =
    ownerId === userId &&
    isCurrentSession() &&
    sessionMatches(ownerId) &&
    page.id === base.id &&
    !['denied', 'restored', 'invalid', 'unavailable'].includes(state.status) &&
    (!snapshot ||
      (snapshot.id === base.id && snapshot.generation === base.generation))
  // Role rechecks drop the snapshot before the new permissions arrive.
  // Keep the form in memory but do not display it during that interval.
  const active = canEdit && !!snapshot

  useEffect(() => watchAccountChange(onClose), [onClose])
  useLayoutEffect(() => {
    if (!owner) return onClose()
    if (active || paused !== undefined) return
    if (pending.current === undefined) return onClose()
    setPaused(pending.current)
  }, [active, owner, paused, onClose])

  useEffect(() => {
    if (paused === undefined) return
    dirtyRef.current = true
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      dirtyRef.current = false
      window.removeEventListener('beforeunload', warn)
    }
  }, [paused, dirtyRef])

  if (!owner || !snapshot) return null
  if (paused !== undefined) {
    const match = unchanged(base, snapshot, paused)
    const resume = () => {
      const latest = session.current?.sourceSnapshot()
      if (
        !canEdit ||
        !isCurrentSession() ||
        !sessionMatches(userId) ||
        !latest ||
        !unchanged(base, latest, paused)
      )
        return toast.info(t('waitSave'))
      // applySource uses object identity. Bind to the new confirmed snapshot
      // only after comparing it with the original, never to an arbitrary head.
      setResumed({ base: latest, input: paused })
      setPaused(undefined)
    }
    return (
      <div
        className="inline-recovery not-prose space-y-2 p-3 text-sm print:hidden"
        data-testid="live-tool-draft"
      >
        <p role="alert">
          {t(request.kind)} · {t('toolDraft')} {!match && t('toolDraftChanged')}
        </p>
        <textarea
          className="w-full rounded border p-2 font-mono text-xs"
          data-testid="live-tool-draft-text"
          rows={4}
          aria-label={t('draft')}
          readOnly
          value={draftText(paused)}
          onFocus={(event) => event.currentTarget.select()}
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-testid="live-tool-draft-discard"
            onClick={() => {
              if (window.confirm(t('discardConfirm'))) onClose()
            }}
          >
            {t('discard')}
          </Button>
          {canEdit && match && (
            <Button
              type="button"
              size="sm"
              disabled={!state.connected || state.dirty || !!state.review}
              data-testid="live-tool-draft-resume"
              onClick={resume}
            >
              {t('resume')}
            </Button>
          )}
        </div>
      </div>
    )
  }
  if (!canEdit) return null
  return (
    <Suspense fallback={null}>
      {request.kind === 'details' ? (
        <PageDetails
          page={page}
          dirtyRef={dirtyRef}
          onSaved={onSaved}
          onClose={onClose}
          initial={
            typeof resumed?.input === 'object' ? resumed.input : undefined
          }
          onDraft={capture}
          canWrite={() =>
            isCurrentSession() && !!session.current?.commandView()
          }
        />
      ) : (
        <MarkdownSource
          base={base}
          target={resumed ? undefined : request.target}
          line={resumed ? undefined : request.line}
          initial={
            typeof resumed?.input === 'string' ? resumed.input : undefined
          }
          onDraft={capture}
          onCloseAutoFocus={onCloseAutoFocus}
          dirtyRef={dirtyRef}
          close={onClose}
          apply={(markdown) =>
            isCurrentSession() &&
            sessionMatches(userId) &&
            (session.current?.applySource(base, markdown) ?? false)
          }
        />
      )}
    </Suspense>
  )
}
