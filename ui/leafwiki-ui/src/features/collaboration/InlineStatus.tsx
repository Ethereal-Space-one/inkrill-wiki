import {
  Check,
  CloudOff,
  CloudUpload,
  Eye,
  LoaderCircle,
  MapPin,
  PencilLine,
  TriangleAlert,
  Undo2,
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
import type { LiveState } from './session'

type Props = {
  state: LiveState
  children?: React.ReactNode
  preview: boolean
  switchMode: () => void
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

export function InlineStatus({
  state,
  preview,
  switchMode,
  locate,
  children,
}: Props) {
  const { t } = useTranslation('viewer', { keyPrefix: 'collaboration' })
  const [origin, setOrigin] = useState<number | null>(null)
  const { members, status, clientId, canEdit, dirty, connected, snapshot } =
    state
  const canLocate = (m: LiveState['members'][number]) =>
    !!canEdit &&
    !preview &&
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
      ? Check
      : status === 'offline'
        ? CloudOff
        : status === 'viewer'
          ? Eye
          : status === 'pending'
            ? CloudUpload
            : LoaderCircle
  const description = state.storageFailed ? t('noStorage') : t(status)
  return (
    <div className="inline-status not-prose print:hidden">
      <span
        role="status"
        aria-live="polite"
        data-testid="live-status"
        data-status={status}
        className={alert ? 'text-destructive' : 'text-muted-foreground'}
        title={description}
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
      </span>
      {members.length > 0 && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={t('members', { count: members.length })}
              title={t('members', { count: members.length })}
              data-testid="live-members"
              className="inline-participants"
            >
              {members.slice(0, 3).map((m) => (
                <span
                  key={m.clientId}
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
            className="max-w-[min(18rem,90vw)] min-w-52"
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
      {origin !== null && canEdit && !preview && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8"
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
          <Undo2 aria-hidden />
        </Button>
      )}
      {children}
      {canEdit && snapshot && !state.review && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          data-testid="live-mode"
          className="inline-mode"
          aria-label={preview ? t('closePreview') : t('pagePreview')}
          title={preview ? t('closePreview') : t('pagePreview')}
          onClick={switchMode}
        >
          {preview ? <PencilLine aria-hidden /> : <Eye aria-hidden />}
          <span className="hidden xl:inline">
            {preview ? t('closePreview') : t('pagePreview')}
          </span>
        </Button>
      )}
    </div>
  )
}
