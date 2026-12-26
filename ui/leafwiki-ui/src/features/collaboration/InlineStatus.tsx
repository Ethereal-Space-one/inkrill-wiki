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
import { useState } from 'react'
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
      style={{ backgroundColor: member.color }}
    >
      {Array.from(member.username.trim())[0]?.toUpperCase()}
    </span>
  )
}

export function InlineStatus({ state, locate, children, onSave }: Props) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  const [origin, setOrigin] = useState<number | null>(null)
  const { members, status, clientId, canEdit, dirty, connected, snapshot } =
    state
  const canLocate = (m: LiveState['members'][number]) =>
    !!canEdit &&
    connected &&
    !dirty &&
    m.clientId !== clientId &&
    m.canEdit &&
    m.version === snapshot?.version &&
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
        <span className="truncate">{description}</span>
        {status === 'viewer' && !alert && (
          <b className="inline-read-only" aria-hidden>
            {t('readOnly')}
          </b>
        )}
      </span>
      <ManualSave state={state} onSave={onSave} compact />
      {members.length > 1 && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={t('members', { count: members.length })}
              title={t('members', { count: members.length })}
              data-testid="live-members"
              className="inline-participants"
            >
              <span className="inline-participant-count" aria-hidden>
                <Users size={16} />
                {members.length}
              </span>
              {members.slice(0, 3).map((m) => (
                <span
                  key={m.clientId}
                  className="inline-member"
                  data-testid="live-member"
                  title={m.username}
                >
                  <Avatar member={m} />
                </span>
              ))}
              {members.length > 3 && (
                <span className="ml-1 text-xs">+{members.length - 3}</span>
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            collisionPadding={8}
            className="page-action-menu max-h-[min(65dvh,24rem,var(--radix-dropdown-menu-content-available-height))] max-w-[min(18rem,90vw)] min-w-52 overflow-y-auto"
          >
            <DropdownMenuLabel className="text-muted-foreground text-xs">
              {t('members', { count: members.length })}
            </DropdownMenuLabel>
            {members.map((m) => (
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
                className="flex gap-2 data-disabled:opacity-100"
              >
                <Avatar member={m} />
                <span className="truncate">{m.username}</span>
                <span className="text-muted-foreground ml-auto flex shrink-0 items-center gap-1 text-xs">
                  {m.clientId === clientId ? t('you') : null}
                  {!m.canEdit ? (
                    t('readOnly')
                  ) : canLocate(m) ? (
                    <>
                      <MapPin size={13} aria-hidden />
                      {t('locate')}
                    </>
                  ) : null}
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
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
              setOrigin(null)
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
            onClick={() => setOrigin(null)}
          >
            <X aria-hidden />
          </Button>
        </div>
      )}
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
