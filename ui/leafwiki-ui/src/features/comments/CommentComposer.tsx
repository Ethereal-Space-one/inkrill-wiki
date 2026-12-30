import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { AtSign, Send } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Member, Post, Message } from './types'

type Props = {
  members: Member[]
  reply: boolean
  locked: boolean
  pending: boolean
  onSend: (post: Post) => void
  onCancel: () => void
  onDirty: (body: string) => void
}

type Search = { start: number; end: number; query: string; index: number }

// Only explicit choices produce notifications. In particular, text that
// happens to look like an address should not select an account.
const withinWord = (ch: string | undefined) => !!ch && /[a-zA-Z0-9_@]/.test(ch)

// Match the same account-name boundary as the server, even when a
// Chinese or hyphenated name was extended after choosing it.
const continuesName = (suffix: string) =>
  /^[.-]?[\p{L}\p{M}\p{N}_@]/u.test(suffix)

function containsName(body: string, { username }: Member) {
  const token = '@' + username
  let i = body.indexOf(token)
  while (i !== -1) {
    if (
      !withinWord(body[i - 1]) &&
      !continuesName(body.slice(i + token.length))
    )
      return true
    i = body.indexOf(token, i + 1)
  }
  return false
}

export function CommentBody({
  message: { body, mentions },
}: {
  message: Message
}) {
  if (!mentions?.length) return <p dir="auto">{body}</p>
  const names = mentions
    .map((m) => '@' + m.username)
    .sort((a, b) => b.length - a.length)
  const parts = []
  let from = 0
  for (
    let at = body.indexOf('@');
    at !== -1;
    at = body.indexOf('@', Math.max(from, at + 1))
  ) {
    if (withinWord(body[at - 1])) continue
    const hit = names.find(
      (n) =>
        body.startsWith(n, at) && !continuesName(body.slice(at + n.length)),
    )
    if (!hit) continue
    parts.push(
      body.slice(from, at),
      <span className="comment-name" key={at}>
        {hit}
      </span>,
    )
    from = at + hit.length
  }
  return (
    <p dir="auto">
      {parts}
      {body.slice(from)}
    </p>
  )
}

function searchAt(
  text: string,
  end: number,
  selected: Member[],
): Search | undefined {
  const start = text.lastIndexOf('@', end - 1)
  if (start < 0 || start >= end || withinWord(text[start - 1])) return
  const query = text.slice(start + 1, end)
  if (
    /[\r\n@]/.test(query) ||
    /\s$/.test(query) ||
    selected.some((m) => query.startsWith(m.username + ' '))
  )
    return
  return { start, end, query, index: 0 }
}

export function CommentComposer({
  members,
  reply,
  locked,
  pending,
  onSend,
  onCancel,
  onDirty,
}: Props) {
  const { t } = useTranslation('editor')
  const [body, setBody] = useState('')
  const [selected, setSelected] = useState<Member[]>([])
  const [search, setSearch] = useState<Search>()
  const input = useRef<HTMLTextAreaElement>(null)
  const list = useId()
  const filtered =
    search && !locked && !pending
      ? members
          .filter((m) =>
            m.username.toLowerCase().includes(search.query.toLowerCase()),
          )
          .slice(0, 12)
      : []
  const active =
    search && filtered.length ? Math.min(search.index, filtered.length - 1) : 0
  const placeholder = t(reply ? 'comments.replyBody' : 'comments.body')
  const over = body.length > 2000
  const stale = selected.some(
    (account) =>
      !members.some(
        (m) => m.id === account.id && m.username === account.username,
      ),
  )
  const warning = over
    ? t('comments.limit')
    : selected.length > 50
      ? t('comments.tooMany')
      : stale
        ? t('comments.stale')
        : undefined
  const allowed = !locked && !pending && !warning && !!body.trim()
  function change(next: string, caret: number, choice?: Member) {
    const remaining = selected.filter(
      (m) => m.id !== choice?.id && containsName(next, m),
    )
    if (choice) remaining.push(choice)
    setSelected(remaining)
    setBody(next)
    setSearch(choice ? undefined : searchAt(next, caret, remaining))
    onDirty(next)
  }
  function insert(start: number, end: number, token: string, choice?: Member) {
    const next = body.slice(0, start) + token + body.slice(end)
    const caret = start + token.length
    change(next, caret, choice)
    queueMicrotask(() => {
      input.current?.focus()
      input.current?.setSelectionRange(caret, caret)
    })
  }
  function choose(account: Member) {
    if (!search || pending || locked) return
    insert(search.start, search.end, '@' + account.username + ' ', account)
  }
  function send() {
    if (!allowed) return
    setSearch(undefined)
    onSend({ body: body.trim(), mentions: selected.map((m) => m.id) })
  }
  return (
    <form
      className="comment-composer"
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      <Textarea
        autoFocus
        rows={3}
        ref={input}
        aria-label={placeholder}
        placeholder={placeholder}
        data-testid="comment-body"
        disabled={pending}
        readOnly={locked}
        aria-invalid={!!warning}
        aria-autocomplete="list"
        aria-controls={search ? list : undefined}
        aria-activedescendant={
          filtered[active] ? list + '-' + active : undefined
        }
        value={body}
        onChange={(e) =>
          change(e.currentTarget.value, e.currentTarget.selectionStart)
        }
        onClick={(e) =>
          setSearch(searchAt(body, e.currentTarget.selectionStart, selected))
        }
        onBlur={(e) => {
          if (!e.currentTarget.form?.contains(e.relatedTarget))
            setSearch(undefined)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Escape' && search) {
            e.preventDefault()
            e.stopPropagation()
            setSearch(undefined)
            return
          }
          if (
            search &&
            filtered.length &&
            ['ArrowDown', 'ArrowUp'].includes(e.key)
          ) {
            e.preventDefault()
            const next =
              (active + (e.key === 'ArrowDown' ? 1 : -1) + filtered.length) %
              filtered.length
            setSearch({ ...search, index: next })
            document
              .getElementById(list + '-' + next)
              ?.scrollIntoView?.({ block: 'nearest' })
            return
          }
          if (e.key === 'Enter' && !e.shiftKey) {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault()
              send()
              return
            }
            if (search && filtered[active]) {
              e.preventDefault()
              choose(filtered[active])
              return
            }
          }
          if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Tab'].includes(e.key))
            setSearch(undefined)
        }}
      />
      {search && !locked && !pending && (
        <div
          id={list}
          role="listbox"
          aria-label={t('comments.members')}
          className="comment-candidates custom-scrollbar"
        >
          {filtered.map((account, index) => (
            <button
              type="button"
              tabIndex={-1}
              role="option"
              aria-selected={index === active}
              key={account.id}
              data-testid="comment-member"
              data-member-id={account.id}
              id={list + '-' + index}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(account)}
            >
              <AtSign aria-hidden />
              {account.username}
            </button>
          ))}
          {!filtered.length && <p>{t('comments.none')}</p>}
        </div>
      )}
      {warning && (
        <p role="alert" className="text-destructive text-xs">
          {warning}
        </p>
      )}
      {!!selected.length && (
        <p className="comment-mentions">
          {selected.map((a) => '@' + a.username).join('  ')}
        </p>
      )}
      <div className="comment-actions">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={locked || pending}
          data-testid="comment-mention"
          title={t('comments.mention')}
          aria-label={t('comments.mention')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const field = input.current
            if (!field) return
            if (search) {
              field.focus()
              return
            }
            const start = field.selectionStart
            insert(
              start,
              field.selectionEnd,
              withinWord(body[start - 1]) ? ' @' : '@',
            )
          }}
        >
          <AtSign aria-hidden />
        </Button>
        <Button
          className="ms-auto"
          type="button"
          variant="ghost"
          size="sm"
          disabled={pending}
          data-testid="comment-cancel"
          onClick={onCancel}
        >
          {t('comments.cancel')}
        </Button>
        <Button
          type="submit"
          size="sm"
          disabled={!allowed}
          data-testid="comment-send"
        >
          <Send aria-hidden />
          {t(pending ? 'comments.working' : 'comments.send')}
        </Button>
      </div>
    </form>
  )
}
