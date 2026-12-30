import type { PageNode } from '@/lib/api/pages'
import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { useTreeStore } from '@/stores/tree'
import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useViewerStore } from '../viewer/viewer'
import { SubpagesBlockPreview } from './SubpagesBlockPreview'

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({ t: (key: string) => key }),
}))

const child = (slug: string, parent = 'docs'): PageNode => ({
  id: slug,
  title: '标题 ' + slug,
  slug,
  path: parent + '/' + slug,
  version: 'v1',
  kind: 'page',
  children: null,
  parentId: 'section',
})

function publish(children: PageNode[], path = 'docs', id = 'section') {
  const page: PageNode = {
    ...child('docs'),
    id,
    kind: 'section',
    parentId: 'root',
    path,
    children,
  }
  useTreeStore.setState({
    error: null,
    tree: { ...page, id: 'root', path: '', children: [page] },
    byId: { [id]: page },
    byPath: { [path]: page },
  })
}

const user = {
  id: 'editor',
  username: 'A',
  email: '',
  role: 'editor' as const,
  totpEnabled: false,
}
const reload = vi.fn(async () => {})
const originalReload = useTreeStore.getState().reloadTree

beforeEach(() => {
  useSessionStore.setState({ user })
  useConfigStore.setState({ publicAccess: false, authDisabled: false })
  useTreeStore.setState({ reloadTree: reload, loading: false })
  publish([child('hidden')])
})

afterEach(() => {
  cleanup()
  useViewerStore.setState({ page: null })
  useTreeStore.setState({
    reloadTree: originalReload,
    tree: null,
    byId: {},
    byPath: {},
    error: null,
  })
  useSessionStore.setState({ user: null })
  useConfigStore.setState({ publicAccess: false, authDisabled: false })
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function show(path?: string) {
  return render(
    <MemoryRouter basename="/wiki" initialEntries={['/wiki/docs']}>
      <SubpagesBlockPreview path={path} />
    </MemoryRouter>,
  )
}

it('uses only direct children from the current visible tree, in tree order and with the router base', () => {
  show('/docs/?view=list#hash')
  expect(screen.queryByRole('link')).toBeNull()
  act(() =>
    publish([
      child('z'),
      { ...child('b'), kind: 'section', children: [child('deep')] },
      child('a'),
    ]),
  )
  const links = screen.getAllByRole('link')
  expect(links.map((link) => link.textContent)).toEqual([
    '标题 z',
    '标题 b',
    '标题 a',
  ])
  expect(links[1]).toHaveAttribute('href', '/wiki/docs/b')
  expect(links[1]).toHaveAttribute('aria-description', 'subpagesBlock.section')
  act(() =>
    publish([
      child('renamed'),
      child('moved', 'before'),
      { ...child('old'), parentId: 'other' },
    ]),
  )
  expect(screen.getByRole('link')).toHaveAttribute('href', '/wiki/docs/renamed')
  act(() => publish([]))
  expect(screen.getByRole('status')).toHaveTextContent('subpagesBlock.empty')
})

it('never uses another section which reuses the same path after a move', () => {
  useViewerStore.setState({
    page: {
      ...child('docs'),
      id: 'section',
      kind: 'section',
      path: 'docs',
      content: '',
    },
  })
  show('docs')
  act(() => publish([child('moved', 'archive/docs')], 'archive/docs'))
  expect(screen.getByRole('link')).toHaveAttribute(
    'href',
    '/wiki/archive/docs/moved',
  )
  act(() => publish([child('not-ours')], 'docs', 'new-owner'))
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent(
    'subpagesBlock.unavailable',
  )
})

it('waits for a newly authorized snapshot after an account change or failed request', () => {
  show('docs')
  act(() => publish([child('internal')]))
  expect(screen.getByRole('link')).toHaveTextContent('internal')
  act(() => useSessionStore.setState({ user: { ...user, role: 'viewer' } }))
  expect(screen.queryByRole('link')).toBeNull()
  act(() => publish([child('visible')]))
  expect(screen.getByRole('link')).toHaveTextContent('visible')
  act(() => useTreeStore.setState({ error: 'denied' }))
  expect(screen.queryByRole('link')).toBeNull()
  act(() => useTreeStore.setState({ error: null }))
  expect(screen.queryByRole('link')).toBeNull()
  act(() => publish([child('retry')]))
  expect(screen.getByRole('link')).toHaveTextContent('retry')
  act(() => useSessionStore.setState({ user: null }))
  expect(screen.queryByRole('link')).toBeNull()
})

it.each([undefined, '', '/', '///'])(
  'does not expose the tree for a missing page path %s',
  (path) => {
    show(path)
    expect(screen.queryByRole('link')).toBeNull()
    expect(reload).not.toHaveBeenCalled()
  },
)

it('avoids requests in a private wiki without a session and supports public readers', () => {
  useSessionStore.setState({ user: null })
  show('docs')
  expect(screen.queryByRole('link')).toBeNull()
  expect(reload).not.toHaveBeenCalled()
  act(() => useConfigStore.setState({ publicAccess: true }))
  expect(reload).toHaveBeenCalledTimes(1)
  act(() => publish([child('public')]))
  expect(screen.getByRole('link')).toHaveTextContent('public')
  act(() => useConfigStore.setState({ publicAccess: false }))
  expect(screen.queryByRole('link')).toBeNull()
})

it('shares the same visible-tab refresh for repeated lists and releases it on unmount', async () => {
  vi.useFakeTimers()
  const one = show('docs')
  const two = show('docs')
  expect(reload).toHaveBeenCalledTimes(1)
  act(() => publish([child('both')]))
  expect(screen.getAllByRole('link')).toHaveLength(2)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000)
  })
  expect(reload).toHaveBeenCalledTimes(2)
  one.unmount()
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  expect(reload).toHaveBeenCalledTimes(3)
  two.unmount()
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(30000)
  })
  expect(reload).toHaveBeenCalledTimes(3)
})

it('never refetches a verified tree when the Markdown renderer remounts a block', () => {
  const original = show('docs')
  act(() => publish([child('listed')]))
  original.unmount()
  const replacement = show('docs')
  expect(screen.getByRole('link')).toHaveTextContent('listed')
  expect(reload).toHaveBeenCalledTimes(1)
  replacement.unmount()
  useSessionStore.setState({ user: { ...user, id: 'new-user' } })
  show('docs')
  expect(reload).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('link')).toBeNull()
  act(() => publish([child('updated')]))
  expect(screen.getByRole('link')).toHaveTextContent('updated')
})

it('waits until the browser tab is visible before requesting another snapshot', async () => {
  vi.useFakeTimers()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  show('docs')
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000)
  })
  expect(reload).not.toHaveBeenCalled()
  hidden.mockReturnValue(false)
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
  })
  expect(reload).toHaveBeenCalledTimes(1)
})

it('starts a new request when the previous account still has a visible loading indicator', () => {
  useTreeStore.setState({ loading: true })
  try {
    show('docs')
    expect(reload).toHaveBeenCalledTimes(1)
    act(() =>
      useSessionStore.setState({ user: { ...user, id: 'second-reader' } }),
    )
    expect(reload).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('link')).toBeNull()
    act(() => publish([child('own')]))
    expect(screen.getByRole('link')).toHaveTextContent('own')
  } finally {
    useTreeStore.setState({ loading: false })
  }
})
