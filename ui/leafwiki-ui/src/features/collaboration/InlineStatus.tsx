import {
  CloudCheck,
  CloudOff,
  CloudUpload,
  Eye,
  LoaderCircle,
  MapPin,
  TriangleAlert,
  CornerUpLeft,
  Users,
  KeyboardOff,
  X,
} from 'lucide-react'
import { useRef, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu'
import { ManualSave } from './ManualSave'
import { memberGroups } from './memberGroups'
import type { LiveState } from './session'

type Props = {
  state: LiveState
  children?: React.ReactNode
  onSave: () => void
  locate: (id: string) => boolean
}

function Avatar({ member }: { member: LiveState['members'][number] }) {
  return (
    <span
      aria-hidden
      className="inline-participant"
      style={{ '--member-color': member.color } as CSSProperties}
    >
      {Array.from(member.username.trim())[0]?.toUpperCase()}
    </span>
  )
}

export function InlineStatus({ state, locate, children, onSave }: Props) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  const trigger = useRef<HTMLButtonElement>(null)
  const [origin, setOrigin] = useState<number | null>(null)
  const { members, status, clientId, canEdit, dirty, connected, snapshot } =
    state
  const groups = memberGroups(state)
  const online = t('members', { count: groups.length })
  const roster =
    groups.length < members.length
      ? online + ' · ' + t('connections', { count: members.length })
      : online
  function windowLabel(group: LiveState['members'], index: number) {
    const own = group[0].clientId === clientId
    if (!own) return t('windowNumber', { number: index + 1 })
    const label =
      index === 0
        ? t('thisWindow')
        : group.length === 2
          ? t('otherWindow')
          : t('windowNumber', { number: index + 1 })
    return t('you') + ' · ' + label
  }
  function leaveLocation() {
    setOrigin(null)
    const focus =
      trigger.current ??
      document.querySelector<HTMLElement>('.document-title-button')
    focus?.focus({ preventScroll: true })
  }
  const canLocate = (m: LiveState['members'][number]) =>
    !!canEdit &&
    connected &&
    !dirty &&
    !state.composing &&
    !state.review &&
    m.clientId !== clientId &&
    m.canEdit &&
    m.version === snapshot?.version &&
    m.anchor !== undefined &&
    m.head !== undefined
  const alert =
    state.storageFailed ||
    [
      'denied',
      'invalid',
      'unavailable',
      'restored',
      'failed',
      'historyFailed',
      'conflict',
    ].includes(status)
  const Indicator = alert
    ? TriangleAlert
    : status === 'saved'
      ? CloudCheck
      : status === 'offline'
        ? CloudOff
        : status === 'viewer'
          ? Eye
          : status === 'pending'
            ? CloudUpload
            : LoaderCircle
  const description = state.storageFailed
    ? t('noStorage')
    : state.manualSave && status === 'pending'
      ? t('localOnly')
      : t(status)
  return (
    <div className="inline-status not-prose print:hidden">
      {origin !== null && canEdit && (
        <div className="inline-return">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="gap-1.5 px-3 text-xs"
            aria-label={t('returnToPosition')}
            title={t('returnToPosition')}
            data-testid="live-back"
            onClick={() => {
              document
                .getElementById('scroll-container')
                ?.scrollTo({ top: origin })
              leaveLocation()
            }}
          >
            <CornerUpLeft aria-hidden />
            {t('returnToPosition')}
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label={t('dismissReturn')}
            onClick={leaveLocation}
          >
            <X aria-hidden />
          </Button>
        </div>
      )}
      {members.length > 1 && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              ref={trigger}
              type="button"
              aria-label={roster}
              title={roster}
              data-testid="live-members"
              className="inline-participants"
            >
              <span className="inline-participant-count" aria-hidden>
                <Users size={16} />
                {groups.length}
              </span>
              {groups.slice(0, 3).map(([m]) => (
                <span
                  key={m.userId}
                  className="inline-member"
                  data-testid="live-member"
                  title={m.username}
                >
                  <Avatar member={m} />
                </span>
              ))}
              {groups.length > 3 && (
                <span className="inline-extra-members">
                  +{groups.length - 3}
                </span>
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            collisionPadding={8}
            className="page-action-menu inline-member-menu"
          >
            <DropdownMenuLabel className="text-muted-foreground text-xs">
              {roster}
            </DropdownMenuLabel>
            {groups.flatMap((group) =>
              group.map((m, index) => (
                <DropdownMenuItem
                  key={m.clientId}
                  data-testid="live-person"
                  disabled={!canLocate(m)}
                  onSelect={() => {
                    const previous =
                      document.getElementById('scroll-container')?.scrollTop
                    if (locate(m.clientId) && previous !== undefined)
                      setOrigin(origin ?? previous)
                  }}
                  className="inline-member-row data-disabled:opacity-100"
                  textValue={m.username}
                >
                  <Avatar member={m} />
                  <span className="min-w-0">
                    <bdi className="block truncate" title={m.username}>
                      {m.username}
                    </bdi>
                    {group.length > 1 && (
                      <span className="text-muted-foreground block text-xs font-normal">
                        {windowLabel(group, index)}
                      </span>
                    )}
                  </span>
                  <span className="inline-member-action">
                    {group.length === 1 && m.clientId === clientId && (
                      <span>{t('you')}</span>
                    )}
                    {!m.canEdit ? (
                      <>
                        <Eye aria-hidden />
                        {t('readOnly')}
                      </>
                    ) : canLocate(m) ? (
                      <>
                        <MapPin aria-hidden />
                        {t('locate')}
                      </>
                    ) : m.clientId !== clientId ? (
                      <span title={dirty ? t('saveFirst') : undefined}>
                        {t('noCursor')}
                      </span>
                    ) : null}
                  </span>
                </DropdownMenuItem>
              )),
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <span
        role="status"
        aria-live="polite"
        data-testid="live-status"
        data-status={status}
        className={alert ? 'text-destructive' : 'text-muted-foreground'}
        title={status === 'viewer' ? t('readerHelp') : description}
      >
        <Indicator
          size={15}
          aria-hidden
          className={
            status === 'saved'
              ? 'text-brand'
              : status === 'saving' || status === 'connecting'
                ? 'motion-safe:animate-spin'
                : ''
          }
        />
        <span className="truncate">
          {status === 'pending' && !alert && !state.manualSave
            ? t('unsavedShort')
            : description}
        </span>
        {!alert && (status === 'pending' || status === 'offline') && (
          <b className="inline-save-summary" aria-hidden>
            {status === 'pending' ? t('unsavedShort') : t('offlineShort')}
          </b>
        )}
        {status === 'viewer' && !alert && (
          <b className="inline-read-only" aria-hidden>
            {t('readOnly')}
          </b>
        )}
      </span>
      <ManualSave state={state} onSave={onSave} compact />
      {canEdit && (
        <button
          type="button"
          className="inline-dismiss-keyboard"
          aria-label={t('dismissKeyboard')}
          onClick={() => {
            document
              .querySelector<HTMLElement>('.document-title-button')
              ?.focus({ preventScroll: true })
          }}
        >
          <KeyboardOff size={18} aria-hidden />
        </button>
      )}
      {children}
    </div>
  )
}
