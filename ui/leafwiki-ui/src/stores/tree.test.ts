import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useSessionStore } from './session'
import { useTreeStore } from './tree'
import { fetchTree, type PageNode } from '@/lib/api/pages'

vi.mock('@/lib/api/pages', async (original) => ({
  ...(await original<typeof import('@/lib/api/pages')>()),
  fetchTree: vi.fn(),
}))

const makeNode = (id: string, title: string, path: string): PageNode => ({
  id,
  title,
  slug: path.split('/').pop() ?? path,
  path,
  version: '1',
  kind: 'page',
  children: null,
})

it.each([
  { id: 'reader-b', role: 'editor' as const },
  { id: 'reader-a', role: 'viewer' as const },
])(
  'discards an outstanding tree after switching reader or role to %o',
  async (change) => {
    const user = {
      id: 'reader-a',
      role: 'editor' as const,
      username: 'writer',
      email: '',
      totpEnabled: false,
    }
    const previous = useSessionStore.getState().user
    try {
      useSessionStore.setState({ user })
      const tree = useTreeStore.getState().tree
      vi.mocked(fetchTree).mockResolvedValueOnce(
        makeNode('private', 'Private', 'private'),
      )
      const response = useTreeStore.getState().reloadTree()
      useSessionStore.setState({ user: { ...user, ...change } })
      await response
      expect(useTreeStore.getState().tree).toBe(tree)
      expect(useTreeStore.getState().byPath.private).toBeUndefined()
      expect(useTreeStore.getState().loading).toBe(false)
    } finally {
      useSessionStore.setState({ user: previous })
    }
  },
)

it('ignores a slow tree from before a silent path refresh', async () => {
  let finish!: (tree: PageNode) => void
  vi.mocked(fetchTree)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    .mockResolvedValueOnce(makeNode('a', 'Article', 'archive/a'))
  const { reloadTree } = useTreeStore.getState()
  const pending = reloadTree()
  await reloadTree({ silent: true })
  finish(makeNode('a', 'Article', 'a'))
  await pending
  const { byId, byPath, loading } = useTreeStore.getState()
  expect(byId.a.path).toBe('archive/a')
  expect(byPath['archive/a'].id).toBe('a')
  expect(byPath.a).toBeUndefined()
  expect(loading).toBe(false)
})

describe('useTreeStore — getPagesByTitle', () => {
  beforeEach(() => {
    useTreeStore.setState({
      byId: {},
      byPath: {},
      tree: null,
      flatPages: [],
    })
  })

  const load = (nodes: PageNode[]) => {
    const byId: Record<string, PageNode> = {}
    const byPath: Record<string, PageNode> = {}
    for (const n of nodes) {
      byId[n.id] = n
      byPath[n.path] = n
    }
    useTreeStore.setState({ byId, byPath })
  }

  it('returns a matching page case-insensitively', () => {
    load([makeNode('1', 'Getting Started', 'docs/getting-started')])
    const { getPagesByTitle } = useTreeStore.getState()
    expect(getPagesByTitle('Getting Started')).toHaveLength(1)
    expect(getPagesByTitle('getting started')).toHaveLength(1)
    expect(getPagesByTitle('GETTING STARTED')).toHaveLength(1)
  })

  it('returns all pages that share a title', () => {
    load([
      makeNode('1', 'Notes', 'team/notes'),
      makeNode('2', 'Notes', 'personal/notes'),
    ])
    const { getPagesByTitle } = useTreeStore.getState()
    expect(getPagesByTitle('Notes')).toHaveLength(2)
  })

  it('returns an empty array when no page matches', () => {
    load([makeNode('1', 'Intro', 'intro')])
    const { getPagesByTitle } = useTreeStore.getState()
    expect(getPagesByTitle('Nonexistent')).toHaveLength(0)
  })

  it('returns an empty array when the tree is empty', () => {
    const { getPagesByTitle } = useTreeStore.getState()
    expect(getPagesByTitle('Anything')).toHaveLength(0)
  })
})
