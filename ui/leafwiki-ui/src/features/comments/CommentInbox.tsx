import { useCallback, useState, useEffect } from 'react'
import { useNavigate } from 'react-router'
import { useTranslation } from 'react-i18next'
import { Bell, CheckCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { getPageById } from '@/lib/api/pages'
import { buildViewUrl } from '@/lib/routePath'
import { useDateTimeFormat } from '@/lib/useDateTimeFormat'
import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { sessionMatches } from '../editor/editorSession'
import {
  useFeed,
  commentRequest,
  failureKey,
  inboxPath,
  inboxChanged,
  markNotices,
} from './feed'
import type { Inbox, Notice } from './types'

export function CommentInbox() {
  const enabled = useConfigStore(
    (s) =>
      s.enableCollaboration &&
      s.enableInlineEditing &&
      !s.authDisabled &&
      !s.httpRemoteUserEnabled,
  )
  const userId = useSessionStore((s) => s.user?.id)
  return enabled && userId ? <InboxButton key={userId} userId={userId} /> : null
}

function InboxButton({ userId }: { userId: string }) {
  const { t } = useTranslation('editor')
  const { formatRelativeTime, formatDateTime } = useDateTimeFormat()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const load = useCallback(
    () => commentRequest<Inbox>(userId, inboxPath),
    [userId],
  )
  const { data, error, refresh, apply } = useFeed(userId, load, 20000)
  useEffect(() => {
    window.addEventListener(inboxChanged, refresh)
    return () => window.removeEventListener(inboxChanged, refresh)
  }, [refresh])
  const unread = data?.unread ?? 0
  const items = data?.items ?? []
  const label = t('discussion.inbox') + (unread ? ' (' + unread + ')' : '')
  async function mark(ids: string[]) {
    if (!ids.length) return
    try {
      const updated = await markNotices(userId, ids)
      apply(updated)
    } catch (e) {
      toast.error(t(failureKey(e)))
    }
  }
  async function follow(item: Notice) {
    setBusy(true)
    try {
      const page = await getPageById(item.pageId)
      if (!sessionMatches(userId) || page.id !== item.pageId) return
      void navigate(buildViewUrl(page.path), {
        state: {
          comment: {
            userId,
            pageId: page.id,
            threadId: item.threadId,
            noticeId: item.read ? undefined : item.id,
          },
        },
      })
    } catch (e) {
      toast.error(t(failureKey(e)))
      void refresh()
    } finally {
      setBusy(false)
    }
  }
  return (
    <DropdownMenu
      onOpenChange={(opened) => {
        if (opened) void refresh()
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative size-8 shrink-0"
          aria-label={label}
          title={label}
          data-testid="comment-inbox"
          disabled={busy}
        >
          <Bell className="size-4" />
          {unread > 0 && (
            <span
              aria-hidden
              className="bg-foreground text-background absolute -top-0.5 -right-0.5 min-w-4 rounded-full px-1 text-[10px] leading-4 tabular-nums"
            >
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-80 max-w-[calc(100vw-1rem)]"
        data-local-escape=""
      >
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        {unread > 0 && (
          <DropdownMenuItem
            data-testid="comment-mark-read"
            onSelect={() =>
              void mark(items.filter((i) => !i.read).map((i) => i.id))
            }
          >
            <CheckCheck className="size-4" />
            {t('discussion.read')}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        {error ? (
          <DropdownMenuItem onSelect={() => void refresh()}>
            {t(error)}
          </DropdownMenuItem>
        ) : (
          !items.length && (
            <DropdownMenuLabel className="text-muted-foreground font-normal">
              {t(data ? 'discussion.empty' : 'comments.loading')}
            </DropdownMenuLabel>
          )
        )}
        {items.map((item) => (
          <DropdownMenuItem
            key={item.id}
            data-testid="comment-notice"
            data-thread-id={item.threadId}
            data-read={item.read}
            onSelect={() => void follow(item)}
          >
            <span
              className={
                'size-1.5 shrink-0 rounded-full ' +
                (item.read ? '' : 'bg-foreground')
              }
            />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="truncate font-medium">
                {item.title || item.path}
              </span>
              <span className="text-muted-foreground flex items-center justify-between gap-2 text-xs">
                <span className="truncate">
                  {t(`discussion.${item.kind}`, { name: item.actor.username })}
                </span>
                <time
                  className="shrink-0"
                  dateTime={item.createdAt}
                  title={formatDateTime(item.createdAt)}
                >
                  {formatRelativeTime(item.createdAt)}
                </time>
              </span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
