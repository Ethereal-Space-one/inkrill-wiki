import '@/lib/i18n'
import { fetchWithAuth } from '@/lib/api/auth'
import { ApiLocalizedError } from '@/lib/api/errors'
import { useTreeStore } from '@/stores/tree'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TrashSettings from './TrashSettings'

vi.mock('@/lib/api/auth', async (original) => ({
  ...(await original<typeof import('@/lib/api/auth')>()),
  fetchWithAuth: vi.fn(),
}))

const entry = {
  id: 'del1',
  pageId: 'rev1',
  title: 'Roadmap',
  slug: 'roadmap',
  parentId: 'old',
  path: 'archive/roadmap',
  deletedBy: 'sam',
  deletedAt: '2026-03-18T12:00:00Z',
  pages: 3,
  assets: 4,
}

const request = vi.mocked(fetchWithAuth)
const reload = vi.fn().mockResolvedValue(undefined)
function renderTrash() {
  render(
    <MemoryRouter>
      <TrashSettings />
    </MemoryRouter>,
  )
  return userEvent.setup({ delay: null, pointerEventsCheck: 0 })
}

beforeEach(() => {
  request
    .mockReset()
    .mockResolvedValueOnce({ items: [entry], retentionDays: 0 })
  reload.mockClear()
  const node = {
    version: 'v',
    children: null,
    slug: 'doc',
    title: 'Docs',
    path: 'doc',
  }
  useTreeStore.setState({
    reloadTree: reload,
    error: null,
    loading: false,
    byId: {
      root: { ...node, id: 'root', kind: 'section', path: '' },
      docs: { ...node, id: 'docs', kind: 'section' },
      other: { ...node, id: 'other', kind: 'page', path: 'other' },
    },
  })
})

describe('Trash settings', () => {
  it.each([
    ['Roadmap', ''],
    ['sam', 'sam'],
  ])(
    'clears %s only when the restore removes its last match',
    async (query, remaining) => {
      request
        .mockReset()
        .mockResolvedValueOnce({
          items: [
            entry,
            {
              ...entry,
              id: 'del2',
              title: 'Receipts',
              slug: 'receipts',
              path: 'receipts',
            },
          ],
          retentionDays: 0,
        })
        .mockResolvedValueOnce({ id: 'rev1', path: 'archive/roadmap' })
      const user = renderTrash()
      const search = screen.getByTestId('trash-search')
      await user.type(search, query)
      const restore = await screen.findByTestId('trash-restore-del1')
      await user.click(restore)
      await user.keyboard('{Escape}')
      expect(search).toHaveValue(query)
      expect(request).toHaveBeenCalledOnce()
      await user.click(restore)
      await user.click(screen.getByTestId('trash-confirm-restore'))
      const recovered = await screen.findByTestId('trash-open-restored')
      await waitFor(() => expect(recovered).toHaveFocus())
      expect(recovered).toHaveAttribute('href', '/archive/roadmap')
      expect(search).toHaveValue(remaining)
      expect(screen.getByTestId('trash-item-del2')).toHaveTextContent(
        'Receipts',
      )
      expect(screen.queryByTestId('trash-empty')).toBeNull()
      await user.type(search, 'unrelated')
      expect(screen.getByTestId('trash-empty')).toBeVisible()
      expect(screen.queryByTestId('trash-open-restored')).toBeNull()
    },
  )

  it('shows the name at deletion, the current account and an expandable stable ID', async () => {
    request.mockReset().mockResolvedValueOnce({
      items: [
        {
          ...entry,
          deletedBy: 'account-001',
          deletedByName: 'Before',
          deletedByCurrentName: 'After',
        },
        {
          ...entry,
          id: 'del2',
          deletedBy: 'account-002',
          deletedByCurrentName: 'OldFormat',
        },
      ],
      retentionDays: 0,
    })
    const user = renderTrash()
    const search = screen.getByTestId('trash-search')
    const record = await screen.findByTestId('trash-item-del1')
    expect(record).toHaveTextContent('Deleted by Before · Now After')
    expect(screen.getByTestId('trash-item-del2')).toHaveTextContent(
      'Deleted by OldFormat',
    )
    await user.click(screen.getByText(/Deleted by Before/))
    expect(screen.getByText('account-001')).toBeVisible()
    for (const query of ['before', 'AFTER', 'Account-001']) {
      await user.clear(search)
      await user.type(search, query)
      expect(screen.getByTestId('trash-item-del1')).toBeVisible()
      expect(screen.queryByTestId('trash-item-del2')).toBeNull()
    }
    await user.clear(search)
    await user.type(search, 'oldformat')
    expect(screen.queryByTestId('trash-item-del1')).toBeNull()
    expect(screen.getByTestId('trash-item-del2')).toBeVisible()
  })

  it('keeps the original name or ID searchable after an account is removed', async () => {
    request.mockReset().mockResolvedValueOnce({
      items: [
        {
          ...entry,
          deletedBy: 'gone-1',
          deletedByName: 'Nina',
          deletedByMissing: true,
        },
        { ...entry, id: 'del2', deletedBy: 'gone-2', deletedByMissing: true },
      ],
      retentionDays: 0,
    })
    const user = renderTrash()
    expect(await screen.findByTestId('trash-item-del1')).toHaveTextContent(
      'Nina · Account no longer exists',
    )
    expect(screen.getByTestId('trash-item-del2')).toHaveTextContent(
      'gone-2 · Account no longer exists',
    )
    await user.type(screen.getByTestId('trash-search'), 'nina')
    expect(screen.getByTestId('trash-item-del1')).toBeVisible()
    expect(screen.queryByTestId('trash-item-del2')).toBeNull()
  })

  it('shows retention, scope and filters by title, old path or deleting user', async () => {
    const user = renderTrash()
    expect(await screen.findByTestId('trash-item-del1')).toHaveTextContent('3')
    expect(screen.getByText(/until an administrator/)).toBeVisible()
    expect(request).toHaveBeenCalledWith('/api/trash', expect.anything())
    const search = screen.getByTestId('trash-search')
    await user.type(search, 'gone')
    expect(screen.queryByTestId('trash-item-del1')).not.toBeInTheDocument()
    for (const text of ['ROAD', 'Archive', '/archive/roadmap', 'sam']) {
      await user.clear(search)
      await user.type(search, text)
      expect(screen.getByTestId('trash-item-del1')).toHaveTextContent('Roadmap')
    }
  })

  it('clears an empty search and returns focus to the search field', async () => {
    const user = renderTrash()
    const input = screen.getByTestId('trash-search')
    await user.type(input, 'no such path')
    expect(await screen.findByTestId('trash-empty')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(input).toHaveFocus()
    expect(input).toHaveValue('')
    await user.type(input, '路线')
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true })
    expect(input).toHaveValue('路线')
    fireEvent.keyDown(input, { key: 'Escape', keyCode: 229 })
    expect(input).toHaveValue('路线')
    await user.keyboard('{Escape}')
    expect(input).toHaveValue('')
    expect(screen.getByTestId('trash-item-del1')).toBeVisible()
  })

  it.each(['restore', 'purge'])(
    'checks deletion identity and scope before %s and returns focus on Escape',
    async (action) => {
      const user = renderTrash()
      const trigger = await screen.findByTestId(`trash-${action}-del1`)
      await user.click(trigger)
      const dialog = screen.getByRole('alertdialog')
      expect(dialog).toHaveTextContent('Roadmap')
      expect(dialog).toHaveTextContent('/archive/roadmap')
      expect(dialog).toHaveTextContent('Deleted by sam')
      expect(dialog.querySelector('time')).toHaveAttribute(
        'datetime',
        entry.deletedAt,
      )
      expect(dialog).toHaveTextContent('3 pages or sections · 4 attachments')
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
      await user.keyboard('{Escape}')
      await waitFor(() => expect(trigger).toHaveFocus())
      expect(request).toHaveBeenCalledOnce()
    },
  )

  it('restores at the original location by default, reloads the tree and links to the resulting path', async () => {
    const user = renderTrash()
    request.mockResolvedValueOnce({ id: 'rev1', path: 'moved/roadmap' })
    await user.click(await screen.findByTestId('trash-restore-del1'))
    reload.mockClear()
    await user.click(screen.getByTestId('trash-confirm-restore'))
    expect(request).toHaveBeenLastCalledWith('/api/trash/del1/restore', {
      method: 'POST',
      body: '{}',
    })
    expect(reload).toHaveBeenCalledOnce()
    expect(await screen.findByTestId('trash-open-restored')).toHaveAttribute(
      'href',
      '/moved/roadmap',
    )
    expect(screen.queryByTestId('trash-item-del1')).not.toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByTestId('trash-open-restored')).toHaveFocus(),
    )
  })

  it.each(['trash_conflict', 'trash_missing_parent', 'trash_invalid_target'])(
    'keeps the dialog open on %s and retries with a section and slug',
    async (code) => {
      request
        .mockRejectedValueOnce(
          new ApiLocalizedError({ code, message: code, template: code }),
        )
        .mockResolvedValueOnce({ id: 'rev1', path: 'doc/new' })
      const user = renderTrash()
      await user.click(await screen.findByTestId('trash-restore-del1'))
      await user.click(screen.getByTestId('trash-confirm-restore'))
      expect(await screen.findByRole('alert')).not.toHaveTextContent(code)
      const parent = screen.getByTestId(
        'trash-restore-parent',
      ) as HTMLSelectElement
      expect(Array.from(parent.options).map((o) => o.value)).toEqual([
        '',
        'root',
        'docs',
      ])
      await user.selectOptions(parent, 'docs')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.getByTestId('trash-restore-destination')).toHaveTextContent(
        '/doc/roadmap',
      )
      const slug = screen.getByTestId('trash-restore-slug')
      await user.clear(slug)
      expect(screen.getByTestId('trash-confirm-restore')).toBeDisabled()
      await user.type(slug, 'new')
      expect(screen.getByTestId('trash-restore-destination')).toHaveTextContent(
        '/doc/new',
      )
      await user.click(screen.getByTestId('trash-confirm-restore'))
      expect(request).toHaveBeenLastCalledWith('/api/trash/del1/restore', {
        method: 'POST',
        body: JSON.stringify({ parentId: 'docs', slug: 'new' }),
      })
      expect(await screen.findByTestId('trash-open-restored')).toHaveAttribute(
        'href',
        '/doc/new',
      )
    },
  )

  it.each(['', 'root'])(
    'hides cached targets after a failed refresh and allows a safe destination %s',
    async (id) => {
      useTreeStore.setState({ error: 'offline' })
      request.mockResolvedValueOnce({ id: 'rev1', path: 'roadmap' })
      const user = renderTrash()
      await user.click(await screen.findByTestId('trash-restore-del1'))
      const parent = screen.getByTestId(
        'trash-restore-parent',
      ) as HTMLSelectElement
      expect(Array.from(parent.options, (o) => o.value)).toEqual(['', 'root'])
      expect(screen.queryByTestId('trash-restore-destination')).toBeNull()
      if (id) {
        await user.selectOptions(parent, id)
        expect(
          screen.getByTestId('trash-restore-destination'),
        ).toHaveTextContent('/roadmap')
      }
      await user.click(screen.getByTestId('trash-confirm-restore'))
      expect(request).toHaveBeenLastCalledWith('/api/trash/del1/restore', {
        method: 'POST',
        body: JSON.stringify(id ? { parentId: id } : {}),
      })
    },
  )

  it('blocks an unavailable selected section until a retry verifies the destination', async () => {
    const user = renderTrash()
    await user.click(await screen.findByTestId('trash-restore-del1'))
    const parent = screen.getByTestId('trash-restore-parent')
    const submit = screen.getByTestId('trash-confirm-restore')
    await user.selectOptions(parent, 'docs')
    expect(screen.getByTestId('trash-restore-destination')).toHaveTextContent(
      '/doc/roadmap',
    )
    act(() => useTreeStore.setState({ error: 'offline' }))
    expect(screen.queryByTestId('trash-restore-destination')).toBeNull()
    expect(parent).not.toHaveTextContent('/doc')
    expect(parent).toHaveValue('docs')
    expect(submit).toBeDisabled()
    await user.click(submit)
    expect(request).toHaveBeenCalledOnce()
    reload.mockImplementationOnce(async () => {
      const { byId } = useTreeStore.getState()
      useTreeStore.setState({
        error: null,
        byId: { ...byId, docs: { ...byId.docs, path: 'new-docs' } },
      })
    })
    await user.click(
      screen.getByRole('button', { name: /Could not load sections/ }),
    )
    expect(screen.getByTestId('trash-restore-destination')).toHaveTextContent(
      '/new-docs/roadmap',
    )
    expect(submit).toBeEnabled()
    act(() => useTreeStore.setState({ byId: {} }))
    expect(submit).toBeDisabled()
    await user.selectOptions(parent, 'root')
    expect(submit).toBeEnabled()
  })

  it('distinguishes an explicit move to the root from an omitted parent', async () => {
    request.mockResolvedValueOnce({ id: 'rev1', path: 'roadmap' })
    const user = renderTrash()
    await user.click(await screen.findByTestId('trash-restore-del1'))
    await user.selectOptions(screen.getByTestId('trash-restore-parent'), 'root')
    expect(screen.getByTestId('trash-restore-destination')).toHaveTextContent(
      '/roadmap',
    )
    await user.click(screen.getByTestId('trash-confirm-restore'))
    expect(request).toHaveBeenLastCalledWith('/api/trash/del1/restore', {
      method: 'POST',
      body: JSON.stringify({ parentId: 'root' }),
    })
  })

  it('requires a second, explicit purge confirmation and keeps the row on failure', async () => {
    request
      .mockRejectedValueOnce(new Error('failed'))
      .mockResolvedValueOnce(null)
    const user = renderTrash()
    await user.click(await screen.findByTestId('trash-purge-del1'))
    expect(screen.getByRole('alertdialog')).toHaveTextContent(
      'cannot be undone',
    )
    await user.click(screen.getByText('Cancel'))
    expect(request).toHaveBeenCalledOnce()
    await user.click(screen.getByTestId('trash-purge-del1'))
    await user.click(screen.getByTestId('trash-confirm-purge'))
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(screen.getByTestId('trash-item-del1')).toBeInTheDocument()
    await user.click(screen.getByTestId('trash-confirm-purge'))
    expect(request).toHaveBeenLastCalledWith('/api/trash/del1', {
      method: 'DELETE',
      body: JSON.stringify({ confirmId: 'del1' }),
    })
    await waitFor(() =>
      expect(screen.queryByTestId('trash-item-del1')).not.toBeInTheDocument(),
    )
  })

  it('distinguishes load failure from empty trash and supports retry', async () => {
    request
      .mockReset()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ items: [], retentionDays: 30 })
    const user = renderTrash()
    expect(await screen.findByRole('alert')).toBeVisible()
    await user.click(screen.getByTestId('trash-refresh'))
    expect(await screen.findByText(/30 days/)).toBeVisible()
    expect(screen.getByTestId('trash-empty')).toBeVisible()
  })
})
