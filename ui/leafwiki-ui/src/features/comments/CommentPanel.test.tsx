import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, it, vi, expect } from 'vitest'
import { CommentPanel } from './CommentPanel'
import type { CommentPanelProps, Thread } from './types'

vi.mock('../editor/editorSession', () => ({
  sessionMatches: (id: string) => id === 'editor',
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@/lib/useDateTimeFormat', () => ({
  useDateTimeFormat: () => ({
    formatDateTime: (str: string) => str,
    formatRelativeTime: () => 'now',
  }),
}))
const anchor = {
  quote: '已选的句子',
  prefix: '',
  suffix: '',
  start: 0,
  count: 1,
  occurrence: 0,
}
const members = [
  { id: '1', username: 'writer' },
  { id: '2', username: '陈 立' },
  { id: '3', username: 'Evan' },
]
const thread: Thread = {
  id: 't1',
  anchor,
  resolved: false,
  revision: 1,
  messages: [
    {
      id: 'm1',
      author: members[0],
      mentions: [members[2]],
      createdAt: '2026-01-01T12:00:00Z',
      body: '@Evan 你好 <input> @Evan2',
    },
  ],
}
const item = (id: string) => screen.getByTestId('comment-' + id)
const click = (id: string) => fireEvent.click(item(id))
const type = (value: string) =>
  fireEvent.change(item('body'), { target: { value } })
const key = (value: string) => fireEvent.keyDown(item('body'), { key: value })
function fixture(extra: Partial<CommentPanelProps> = {}) {
  const props: CommentPanelProps = {
    threads: [thread],
    canEdit: true,
    members,
    loading: false,
    onClose: vi.fn(),
    onLocate: vi.fn(() => true),
    onCreate: vi.fn(async () => {}),
    onReply: vi.fn(async () => {}),
    onResolve: vi.fn(async () => {}),
    onRefresh: vi.fn(),
    onDirtyChange: vi.fn(),
    ...extra,
  }
  const result = render(<CommentPanel {...props} />)
  return {
    props,
    unmount: result.unmount,
    update: (changed: Partial<CommentPanelProps>) =>
      result.rerender(<CommentPanel {...props} {...changed} />),
  }
}

describe('document comments', () => {
  const owner = { userId: 'editor', pageId: 'p', generation: 'site' }
  it('recovers only the text for the same page, user and site after a session interruption', () => {
    const form = fixture({ draft: anchor, owner })
    type('私有草稿')
    form.update({ canEdit: false, owner: undefined, unavailable: true })
    expect(item('body')).toHaveValue('私有草稿')
    expect(screen.queryByTestId('comment-recovery')).toBeNull()
    form.unmount()
    for (const other of [
      { ...owner, userId: 'other' },
      { ...owner, pageId: 'other' },
      { ...owner, generation: 'restored' },
    ]) {
      const next = fixture({ owner: other })
      expect(screen.queryByTestId('comment-recovery')).toBeNull()
      next.unmount()
    }
    const recovered = fixture({ owner })
    expect(item('recovery-body')).toHaveValue('私有草稿')
    expect(item('recovery-body')).toHaveAttribute('readonly')
    expect(recovered.props.onCreate).not.toHaveBeenCalled()
    click('recovery-discard')
    click('recovery-confirm')
    recovered.unmount()
    fixture({ owner })
    expect(screen.queryByTestId('comment-recovery')).toBeNull()
  })
  it.each(['send', 'discard'])(
    'clears a temporarily saved reply on %s',
    async (action) => {
      const panel = fixture({ owner })
      click('reply')
      type('回复草稿')
      window.dispatchEvent(new Event('pagehide'))
      if (action === 'send') {
        click('send')
        await waitFor(() =>
          expect(screen.queryByTestId('comment-body')).toBeNull(),
        )
      } else {
        click('cancel')
        click('discard')
      }
      panel.unmount()
      fixture({ owner })
      expect(screen.queryByTestId('comment-recovery')).toBeNull()
    },
  )
  it('quotes the selected text and sends only explicitly selected mentions, preserving spaces and Chinese', async () => {
    const { props } = fixture({ draft: anchor })
    expect(item('draft')).toHaveTextContent(anchor.quote)
    type('请看 @陈')
    expect(screen.getAllByRole('option')).toHaveLength(1)
    key('Enter')
    expect(item('body')).toHaveValue('请看 @陈 立 ')
    type('请看 @陈 立 这段')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    click('send')
    expect(props.onCreate).toHaveBeenCalledWith({
      body: '请看 @陈 立 这段',
      mentions: ['2'],
    })
    await waitFor(() =>
      expect(props.onDirtyChange).toHaveBeenLastCalledWith(false),
    )
  })
  it.each(['@陈 立明', '@陈 立.team', '@陈 立-editor'])(
    'drops an explicit mention after extending it to %s',
    async (body) => {
      const { props } = fixture({ draft: anchor })
      type('@陈')
      key('Enter')
      expect(item('body')).toHaveValue('@陈 立 ')
      type(body)
      click('send')
      expect(props.onCreate).toHaveBeenCalledWith({ body, mentions: [] })
      await waitFor(() =>
        expect(props.onDirtyChange).toHaveBeenLastCalledWith(false),
      )
    },
  )
  it('uses the picker by keyboard, stops IME submission, and drops removed or extended mentions', async () => {
    const { props } = fixture({ draft: anchor })
    click('mention')
    key('ArrowUp')
    fireEvent.keyDown(item('body'), { key: 'Enter', isComposing: true })
    expect(item('body')).toHaveValue('@')
    key('Enter')
    expect(item('body')).toHaveValue('@Evan ')
    type('@Evan2 bob@example.com')
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
    fireEvent.keyDown(item('body'), { key: 'Enter', ctrlKey: true })
    await waitFor(() =>
      expect(props.onDirtyChange).toHaveBeenLastCalledWith(false),
    )
    expect(props.onCreate).toHaveBeenCalledWith({
      body: '@Evan2 bob@example.com',
      mentions: [],
    })
  })
  it('does not silently retarget a mention to a new identity with the same username', () => {
    const { update } = fixture({ draft: anchor })
    type('@Ev')
    click('member')
    update({ members: [{ id: '4', username: 'Evan' }] })
    expect(item('send')).toBeDisabled()
    type('重新确认')
    expect(item('send')).toBeEnabled()
  })
  it('shows only the private draft and an accurate message when a page is unavailable', () => {
    const { update } = fixture({ draft: anchor })
    type('未发送')
    update({
      draft: anchor,
      threads: [],
      unavailable: true,
      canEdit: false,
      error: '页面已回收',
    })
    expect(item('error')).toHaveTextContent('页面已回收')
    expect(screen.queryByText('comments.readOnly')).not.toBeInTheDocument()
    expect(screen.queryByText(anchor.quote)).not.toBeInTheDocument()
    expect(item('body')).toHaveValue('未发送')
    expect(item('body')).toHaveAttribute('readonly')
    expect(item('send')).toBeDisabled()
  })
  it('does not run message markup and only highlights the original member', () => {
    fixture()
    expect(item('message').querySelector('input')).toBeNull()
    expect(item('message')).toHaveTextContent('<input>')
    expect(item('message').querySelectorAll('.comment-name')).toHaveLength(1)
  })
  it('on failed submission retains draft, handles Escape in the picker and asks before discarding', async () => {
    const { props } = fixture({
      draft: anchor,
      onCreate: vi.fn(async () => {
        throw new Error('保存失败')
      }),
    })
    type('记录 @')
    key('Escape')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(props.onClose).not.toHaveBeenCalled()
    click('send')
    expect(await screen.findByTestId('comment-error')).toHaveTextContent(
      '保存失败',
    )
    expect(item('body')).toHaveValue('记录 @')
    click('close')
    expect(item('send')).toBeDisabled()
    click('keep')
    expect(item('body')).toHaveValue('记录 @')
    click('cancel')
    click('discard')
    expect(props.onClose).toHaveBeenCalledOnce()
  })
  it('blocks duplicate writes and close while pending', async () => {
    let done!: () => void
    const promise = new Promise<void>((resolve) => {
      done = resolve
    })
    const { props } = fixture({ draft: anchor, onCreate: vi.fn(() => promise) })
    type('发布')
    click('send')
    click('send')
    click('close')
    expect(props.onCreate).toHaveBeenCalledOnce()
    expect(props.onClose).not.toHaveBeenCalled()
    done()
    await waitFor(() => expect(item('body')).toBeEnabled())
  })
  it('does not allow whitespace-only or overly long replies', () => {
    fixture()
    click('reply')
    type('   ')
    expect(item('send')).toBeDisabled()
    type('字'.repeat(2000))
    expect(item('send')).toBeEnabled()
    type('字'.repeat(2001))
    expect(item('send')).toBeDisabled()
  })
  it('requires review of new replies before posting to a refreshed thread', async () => {
    const { props, update } = fixture()
    click('reply')
    type('新的提案')
    const latest = { ...thread, revision: 2 }
    update({ threads: [latest] })
    expect(item('send')).toBeDisabled()
    click('review')
    click('send')
    await waitFor(() => expect(screen.queryByTestId('comment-body')).toBeNull())
    expect(props.onReply).toHaveBeenCalledWith(latest, {
      body: '新的提案',
      mentions: [],
    })
  })
  it('retains unsent text on demotion or when a collaborator resolves or removes a thread', () => {
    const { update } = fixture()
    click('reply')
    type('请保留')
    for (const props of [
      { canEdit: false },
      { threads: [{ ...thread, resolved: true }] },
      { threads: [] },
    ]) {
      update(props)
      expect(item('body')).toHaveValue('请保留')
      expect(item('send')).toBeDisabled()
    }
  })
  it('readers can inspect resolved comments but have no write actions', () => {
    const { props } = fixture({
      focusId: 't1',
      canEdit: false,
      threads: [{ ...thread, resolved: true }],
      onLocate: vi.fn(() => false),
    })
    expect(item('resolved')).toHaveAttribute('aria-pressed', 'true')
    click('locate')
    expect(props.onLocate).toHaveBeenCalledOnce()
    expect(screen.getByRole('status')).toHaveTextContent('comments.missing')
    for (const action of ['reply', 'resolve', 'reopen', 'send'])
      expect(screen.queryByTestId('comment-' + action)).toBeNull()
  })
  it('resolves, follows the thread, and reopens it without enabling replies while resolved', async () => {
    const { props, update } = fixture()
    click('resolve')
    expect(props.onResolve).toHaveBeenCalledWith(thread, true)
    const archived = { ...thread, resolved: true, revision: 2 }
    update({ threads: [archived] })
    await screen.findByTestId('comment-reopen')
    expect(screen.queryByTestId('comment-reply')).toBeNull()
    click('reopen')
    expect(props.onResolve).toHaveBeenCalledWith(archived, false)
    await waitFor(() =>
      expect(item('open')).toHaveAttribute('aria-pressed', 'true'),
    )
  })
  it('shows a selected quotation when a new comment follows locating a previous one', () => {
    const { update } = fixture()
    click('fold')
    expect(item('panel')).toHaveAttribute('data-folded')
    update({ draft: anchor })
    expect(item('body')).toBeInTheDocument()
  })
})
