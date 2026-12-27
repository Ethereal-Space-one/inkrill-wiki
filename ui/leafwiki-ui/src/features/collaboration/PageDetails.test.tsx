import { confirmPageRefactor } from '@/features/page/pageRefactorDialogState'
import { fetchWithAuth } from '@/lib/api/auth'
import { ApiLocalizedError } from '@/lib/api/errors'
import type { Page } from '@/lib/api/pages'
import { useConfigStore } from '@/stores/config'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PageDetails } from './PageDetails'

vi.mock('@/lib/api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/auth')>()),
  fetchWithAuth: vi.fn(),
}))
vi.mock('@/features/page/pageRefactorDialogState', () => ({
  confirmPageRefactor: vi.fn(),
}))

const fresh: Page = {
  id: 'p',
  title: 'Manual',
  slug: 'manual',
  path: 'guides/manual',
  kind: 'page',
  version: 'saved',
  content: 'Normalized\n\n[old][link]',
  tags: ['first'],
  frontmatterFields: [
    { path: ['meta', 'order'], type: 'number', value: '1', editable: true },
    { path: ['meta', 'options'], type: 'list', value: 'A\nB', editable: false },
    { path: ['meta.order'], type: 'text', value: 'literal', editable: true },
  ],
}
const confirmed = { ...fresh, version: 'updated' }
const changedPath = {
  ...fresh,
  slug: 'guide',
  path: 'guides/guide',
  version: 'renamed',
}
const fetch = vi.mocked(fetchWithAuth)
const save = () => fireEvent.click(screen.getByTestId('page-details-save'))
const field = (index: number) =>
  screen.getByTestId('page-frontmatter-field-value-' + index)
function change(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } })
}
function writes() {
  return fetch.mock.calls
    .filter(([, options]) => options?.method === 'PUT')
    .map(([, options]) => JSON.parse(String(options?.body)))
}
const initialRefactor = useConfigStore.getState().enableLinkRefactor
async function setup(snapshot = fresh, enableLinkRefactor = false) {
  useConfigStore.setState({ enableLinkRefactor })
  fetch.mockImplementation(async (url, opts) => {
    if (url.startsWith('/api/tags')) return []
    if (url.endsWith('/refactor/preview'))
      return { counts: { affectedPages: 1 } }
    if (url.endsWith('/refactor/apply')) return changedPath
    return opts?.method === 'PUT' ? confirmed : snapshot
  })
  const onSaved = vi.fn()
  const onClose = vi.fn()
  const dirtyRef = { current: false }
  render(
    <PageDetails
      page={{ ...fresh, version: 'old', title: 'Stale' }}
      dirtyRef={dirtyRef}
      onSaved={onSaved}
      onClose={onClose}
    />,
  )
  const title = await screen.findByTestId(
    'edit-page-metadata-dialog-title-input',
  )
  const slug = screen.getByTestId('edit-page-metadata-dialog-slug-input')
  expect(title).toHaveValue('Manual')
  return { onSaved, onClose, title, slug, dirtyRef }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.resetAllMocks()
  useConfigStore.setState({ enableLinkRefactor: initialRefactor })
})

describe('inline document details', () => {
  it('previews a nested address without a loaded tree, preserves manual edits and keeps custom fields separate', async () => {
    const { slug } = await setup()
    const toggle = screen.getByTestId(
      'edit-page-metadata-dialog-address-toggle',
    )
    expect(toggle).toHaveTextContent('/guides/manual')
    expect(slug).not.toBeVisible()
    fireEvent.click(toggle)
    expect(slug).toBeVisible()
    change(slug, 'manual-alias')
    fireEvent.click(toggle)
    expect(slug).not.toBeVisible()
    expect(toggle).toHaveTextContent('/guides/manual-alias')
    expect(field(0)).toHaveValue('1')
    expect(field(2)).toHaveValue('literal')
    expect(writes()).toHaveLength(0)
  })

  it('shows property guidance only when needed, separately from the document name', async () => {
    const { title, slug } = await setup({ ...fresh, frontmatterFields: [] })
    expect(screen.getByText('Tags and properties')).toBeVisible()
    expect(screen.queryByText('seo.title')).toBeNull()
    fireEvent.click(screen.getByTestId('page-frontmatter-add-field'))
    expect(screen.getByText('seo.title')).toBeVisible()
    change(screen.getByTestId('page-frontmatter-field-key-0'), 'title')
    change(field(0), 'Private note')
    expect(title).toHaveValue('Manual')
    expect(slug).toHaveValue('manual')
    expect(writes()).toHaveLength(0)
  })

  it('blocks navigation while editing and clears the guard before following a rename', async () => {
    const { slug, dirtyRef, onClose, onSaved } = await setup()
    change(slug, 'new-path')
    expect(dirtyRef.current).toBe(true)
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(true)
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(window.confirm).toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    save()
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    expect(dirtyRef.current).toBe(false)
  })

  it('keeps suggestions inside the modal and commits a pending tag when saving directly', async () => {
    const { onSaved } = await setup()
    const input = screen.getByTestId('page-frontmatter-tag-input')
    fetch.mockResolvedValueOnce([{ tag: 'suggested', count: 1 }])
    change(input, 'sugg')
    const option = await screen.findByTestId(
      'tag-suggestion-metadata-suggested',
    )
    expect(screen.getByTestId('page-details')).toContainElement(option)
    fireEvent.mouseDown(option)
    fireEvent.click(option)
    change(input, ' Pending ')
    save()
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(confirmed))
    expect(writes()[0].tags).toEqual(['first', 'suggested', 'pending'])
  })

  it('validates typed fields, distinguishes nested keys, and omits the body and untouched properties', async () => {
    const { onSaved } = await setup()
    expect(screen.getByTestId('page-details-save')).toBeDisabled()
    expect(field(1)).toHaveAttribute('readonly')
    change(field(0), 'no')
    save()
    expect(field(0)).toHaveAttribute('aria-invalid', 'true')
    expect(writes()).toEqual([])
    change(field(0), '2')
    const tag = screen.getByTestId('page-frontmatter-tag-input')
    change(tag, 'second')
    fireEvent.keyDown(tag, { key: 'Enter' })
    save()
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(confirmed))
    expect(writes()).toEqual([
      {
        version: 'saved',
        title: 'Manual',
        slug: 'manual',
        tags: ['first', 'second'],
        frontmatterChanges: [
          { op: 'set', path: ['meta', 'order'], type: 'number', value: '2' },
        ],
      },
    ])
  })

  it('saves title and path with legacy properties without submitting normalized content', async () => {
    const { slug, title, onSaved } = await setup({
      ...fresh,
      frontmatterFields: undefined,
      properties: { stage: 'new' },
    })
    change(slug, 'manual-v2')
    change(title, 'New manual')
    change(field(0), 'ready')
    save()
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    expect(writes()).toEqual([
      {
        version: 'saved',
        title: 'New manual',
        slug: 'manual-v2',
        properties: { stage: 'ready' },
      },
    ])
  })

  it('keeps unsaved edits and does not adopt the remote version after a conflict', async () => {
    const { onSaved } = await setup()
    const conflict = new ApiLocalizedError({
      code: 'page_version_conflict',
      message: 'conflict',
      template: 'conflict',
    })
    fetch.mockRejectedValueOnce(conflict)
    change(field(0), '12')
    save()
    await screen.findByRole('alert')
    expect(field(0)).toHaveValue('12')
    expect(onSaved).not.toHaveBeenCalled()
    expect(writes()).toHaveLength(1)
    expect(writes()[0].version).toBe('saved')
    expect(
      fetch.mock.calls.filter(
        ([url, opts]) => url === '/api/pages/p' && !opts?.method,
      ),
    ).toHaveLength(1)
  })

  it('leaves the page untouched when the link review is cancelled', async () => {
    const { slug, onSaved } = await setup(fresh, true)
    vi.mocked(confirmPageRefactor).mockResolvedValueOnce(null)
    change(slug, 'guide')
    save()
    await waitFor(() =>
      expect(screen.getByTestId('page-details-save')).toBeEnabled(),
    )
    expect(confirmPageRefactor).toHaveBeenCalledOnce()
    expect(onSaved).not.toHaveBeenCalled()
    expect(writes()).toEqual([])
  })

  it('uses the confirmed rename version and retries just the failed property change', async () => {
    const { slug, onSaved } = await setup(fresh, true)
    vi.mocked(confirmPageRefactor).mockResolvedValueOnce(true)
    change(slug, 'guide')
    change(field(0), '7')
    fetch
      .mockResolvedValueOnce({ counts: { affectedPages: 1 } })
      .mockResolvedValueOnce(changedPath)
      .mockRejectedValueOnce(new Error('failed'))
    save()
    await screen.findByRole('alert')
    expect(onSaved).not.toHaveBeenCalled()
    expect(field(0)).toHaveValue('7')
    fetch.mockResolvedValueOnce(changedPath)
    save()
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(changedPath))
    const renames = fetch.mock.calls.filter(([url]) =>
      url.endsWith('/refactor/apply'),
    )
    expect(renames).toHaveLength(1)
    expect(JSON.parse(String(renames[0][1]?.body))).toEqual({
      kind: 'rename',
      title: 'Manual',
      slug: 'guide',
      version: 'saved',
      rewriteLinks: true,
    })
    expect(writes()).toHaveLength(2)
    for (const write of writes()) {
      expect(write.version).toBe('renamed')
      expect(write).not.toHaveProperty('content')
    }
  })
})
