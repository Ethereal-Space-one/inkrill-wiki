import { fetchLinkStatus } from '@/lib/api/links'
import { previewDeletion } from '@/lib/api/pages'
import { DIALOG_DELETE_PAGE_CONFIRMATION } from '@/lib/registries'
import { useConfigStore } from '@/stores/config'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { it, expect, vi } from 'vitest'
import { DeletePageDialog } from './DeletePageDialog'

vi.mock('@/lib/api/pages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/pages')>()),
  previewDeletion: vi.fn(),
}))
vi.mock('@/lib/api/links', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/links')>()),
  fetchLinkStatus: vi.fn(),
}))

it.each([false, true])(
  'shows subtree backlinks with one preview request (link refactor %s)',
  async (enableLinkRefactor) => {
    vi.clearAllMocks()
    useConfigStore.setState({ enableLinkRefactor })
    useDialogsStore.setState({
      dialogType: DIALOG_DELETE_PAGE_CONFIRMATION,
      dialogProps: null,
    })
    useTreeStore.setState({
      byId: {
        manual: {
          id: 'manual',
          title: 'Manual',
          slug: 'manual',
          path: 'manual',
          version: 'v1',
          children: null,
          kind: 'section',
        },
      },
    })
    vi.mocked(previewDeletion).mockResolvedValue({
      token: 't',
      pages: 2,
      assets: 1,
      backlinks: [
        {
          from_page_id: 'source',
          from_path: '/source',
          from_title: 'Quickstart',
          to_page_id: 'child',
          broken: false,
        },
      ],
    })
    render(
      <MemoryRouter>
        <DeletePageDialog pageId="manual" redirectTo="/" />
      </MemoryRouter>,
    )
    expect(
      await screen.findByRole('link', { name: 'Quickstart' }),
    ).toHaveAttribute('href', '/source')
    expect(previewDeletion).toHaveBeenCalledTimes(1)
    expect(fetchLinkStatus).not.toHaveBeenCalled()
  },
)
