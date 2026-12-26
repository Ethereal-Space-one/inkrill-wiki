import { copyPage, getPageById, suggestSlug, type Page } from '@/lib/api/pages'
import { DIALOG_COPY_PAGE } from '@/lib/registries'
import { useConfigStore } from '@/stores/config'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CopyPageDialog } from './CopyPageDialog'

const navigate = vi.fn()
vi.mock('react-router', () => ({ useNavigate: () => navigate }))
vi.mock('@/lib/api/pages', async (original) => ({
  ...(await original<typeof import('@/lib/api/pages')>()),
  copyPage: vi.fn(),
  getPageById: vi.fn(),
  suggestSlug: vi.fn(),
}))

const source = {
  id: 'source',
  title: '评审纪要',
  kind: 'page',
  version: 'reviewed',
  path: 'review',
  slug: 'review',
  content: '# 评审纪要\r\n\r\n记录',
} satisfies Page

describe('CopyPageDialog', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    Element.prototype.scrollIntoView = vi.fn()
    useDialogsStore.getState().openDialog(DIALOG_COPY_PAGE)
    useConfigStore.setState({ enableInlineEditing: true })
    useTreeStore.setState({
      tree: {
        id: 'root',
        kind: 'section',
        title: 'Root',
        path: '',
        slug: '',
        version: 'root',
        children: [{ ...source, children: null }],
      },
      reloadTree: vi.fn().mockResolvedValue(undefined),
    })
    vi.mocked(suggestSlug).mockResolvedValue('second')
    vi.mocked(getPageById).mockResolvedValue(source)
    vi.mocked(copyPage).mockResolvedValue({
      ...source,
      id: 'copy',
      path: 'second',
    })
  })

  it.each([false, true])(
    'only syncs the reviewed version on explicit opt-in (%s)',
    async (optIn) => {
      render(<CopyPageDialog sourcePage={source} />)
      const sync = await screen.findByTestId('copy-page-sync-heading')
      expect(sync).not.toBeChecked()
      if (optIn) fireEvent.click(sync)
      const copy = screen.getByTestId('copy-page-dialog-button-confirm')
      await waitFor(() => expect(copy).toBeEnabled())
      fireEvent.click(copy)
      await waitFor(() => expect(navigate).toHaveBeenCalledOnce())
      expect(copyPage).toHaveBeenCalledWith(
        source.id,
        'root',
        expect.any(String),
        'second',
        undefined,
        optIn ? 'reviewed' : undefined,
      )
      expect(navigate.mock.calls[0][1].state).not.toHaveProperty(
        'leafwikiCreatedPageId',
      )
    },
  )

  it.each([
    '# 自写标题',
    '  # 评审纪要',
    '正文\n# 评审纪要',
    '# 评审纪要 ',
    '## 评审纪要',
  ])('keeps the existing Markdown intact for %s', async (content) => {
    vi.mocked(getPageById).mockResolvedValue({ ...source, content })
    await act(async () => {
      render(<CopyPageDialog sourcePage={source} />)
    })
    expect(getPageById).toHaveBeenCalled()
    expect(
      screen.queryByTestId('copy-page-sync-heading'),
    ).not.toBeInTheDocument()
  })

  it('clears an earlier opt-in when the target ceases to be a plain heading', async () => {
    render(<CopyPageDialog sourcePage={source} />)
    fireEvent.click(await screen.findByTestId('copy-page-sync-heading'))
    const title = screen.getByTestId('copy-page-dialog-title-input')
    fireEvent.change(title, { target: { value: '**review**' } })
    expect(
      screen.queryByTestId('copy-page-sync-heading'),
    ).not.toBeInTheDocument()
    fireEvent.change(title, { target: { value: '评审纪要 2' } })
    expect(screen.getByTestId('copy-page-sync-heading')).not.toBeChecked()
  })
})
