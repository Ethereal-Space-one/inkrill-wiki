import type { CommentOwner } from './interrupted'
import type { CommentAnchor } from './anchor'
export type { CommentAnchor } from './anchor'
export type Member = { id: string; username: string }
export type Message = {
  id: string
  author: Member
  body: string
  mentions: Member[]
  createdAt: string
}
export type Thread = {
  id: string
  anchor: CommentAnchor
  resolved: boolean
  revision: number
  messages: Message[]
}
export type Post = { body: string; mentions: string[] }
export type Notice = {
  id: string
  threadId: string
  pageId: string
  title: string
  path: string
  actor: Member
  kind: 'mention' | 'reply' | 'resolved' | 'reopened'
  createdAt: string
  read: boolean
}
export type Inbox = { userId: string; items: Notice[]; unread: number }
export type ThreadList = { userId: string; canEdit: boolean; threads: Thread[] }
export type CommentPanelProps = {
  owner?: CommentOwner
  toggleRef?: React.Ref<() => void>
  threads: Thread[]
  canEdit: boolean
  members: Member[]
  draft?: CommentAnchor
  focusId?: string
  loading: boolean
  unavailable?: boolean
  error?: string
  onClose: () => void
  onLocate: (thread: Thread) => boolean
  onCreate: (post: Post) => Promise<void>
  onReply: (thread: Thread, post: Post) => Promise<void>
  onResolve: (thread: Thread, resolved: boolean) => Promise<void>
  onRefresh: () => void
  onDirtyChange?: (dirty: boolean) => void
}
