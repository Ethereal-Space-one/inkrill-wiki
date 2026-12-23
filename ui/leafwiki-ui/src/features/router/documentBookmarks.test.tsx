import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLeafWikiRouter } from './router'

vi.mock('./RouterAuthWrapper', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('./RouterReadOnlyWrapper', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('./lazy-routes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lazy-routes')>()),
  PageViewer: () => <div>viewer</div>,
  PageEditor: () => <div>editor</div>,
  PageHistoryPage: () => <div>history</div>,
}))

type Role = 'admin' | 'editor' | 'viewer' | 'guest' | 'disabled'
const documentPath = '/wiki/team/notes'
const section = '?from=bookmark#reading'

function openBookmark(
  role: Role,
  prefix: 'e' | 'history',
  { revision = true, inline = false } = {},
) {
  const disabled = role === 'disabled'
  const guest = role === 'guest'
  useConfigStore.setState({
    authDisabled: disabled,
    publicAccess: guest,
    enableInlineEditing: inline,
  })
  useSessionStore.setState({
    user:
      disabled || guest
        ? null
        : {
            id: 'test',
            username: 'test',
            email: '',
            role,
            totpEnabled: false,
          },
  })
  const routes = createLeafWikiRouter(guest, disabled, revision, '', false)
  const router = createMemoryRouter(routes.routes, {
    basename: '/wiki',
    initialEntries: [`/wiki/${prefix}${documentPath}${section}`],
  })
  routes.dispose()
  render(<RouterProvider router={router} />)
  return router
}

afterEach(() => {
  useConfigStore.setState(useConfigStore.getInitialState())
  useSessionStore.setState(useSessionStore.getInitialState())
})

describe('document bookmarks under a deployment prefix', () => {
  it.each([
    ['viewer', 'e', {}],
    ['guest', 'e', {}],
    ['guest', 'history', {}],
    ['admin', 'history', { revision: false }],
    ['editor', 'e', { inline: true }],
  ] as const)(
    'returns %s on /%s to the same section',
    async (role, prefix, flags) => {
      const router = openBookmark(role, prefix, flags)
      expect(await screen.findByText('viewer')).toBeInTheDocument()
      expect(router.state.historyAction).toBe('REPLACE')
      expect(router.state.location).toMatchObject({
        pathname: '/wiki' + documentPath,
        search: '?from=bookmark',
        hash: '#reading',
      })
    },
  )

  it.each(['editor', 'admin', 'disabled'] as const)(
    'keeps the standalone editor for %s',
    async (role) => {
      openBookmark(role, 'e')
      expect(await screen.findByText('editor')).toBeInTheDocument()
    },
  )

  it('keeps revision browsing available for signed-in viewers', async () => {
    openBookmark('viewer', 'history')
    expect(await screen.findByText('history')).toBeInTheDocument()
  })
})
