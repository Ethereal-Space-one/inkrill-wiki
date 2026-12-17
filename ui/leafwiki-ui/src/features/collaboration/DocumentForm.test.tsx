import {
  fireEvent,
  render,
  screen,
  cleanup,
  waitFor,
} from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWithAuth } from '@/lib/api/auth'
import type { Page } from '@/lib/api/pages'
import { DocumentForm } from './DocumentForm'
import type { Snapshot } from './session'

vi.mock('@/lib/api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/auth')>()),
  fetchWithAuth: vi.fn(),
}))

// Keep the form and dialog real. Only substitute CodeMirror's DOM view.
vi.mock('@/features/editor/MarkdownCodeEditor', () => ({
  default: ({
    initialValue,
    onChange,
    editorViewRef,
  }: {
    initialValue: string
    onChange: (text: string) => void
    editorViewRef: { current: unknown }
  }) => (
    <textarea
      data-testid="source-input"
      defaultValue={initialValue}
      ref={(input) => {
        if (input)
          editorViewRef.current = {
            state: { doc: { toString: () => input.value } },
          }
      }}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}))

const page: Page = {
  id: 'doc',
  title: 'Manual',
  slug: 'custom',
  path: 'custom',
  kind: 'page',
  content: 'hello',
  version: 'v1',
  tags: ['first'],
  properties: { stage: 'review' },
}
const base: Snapshot = {
  id: page.id,
  title: page.title,
  slug: page.slug,
  path: page.path,
  content: 'hello',
  generation: 'site',
  version: 'rev1',
  pageVersion: 'v1',
}
type Props = ComponentProps<typeof DocumentForm>

function setup(kind: 'details' | 'source') {
  const dirtyRef = { current: false }
  const onClose = vi.fn()
  const applySource = vi.fn<(snapshot: Snapshot, content: string) => boolean>(
    () => true,
  )
  const props = {
    page,
    dirtyRef,
    onClose,
    request: { kind, base },
    onSaved: vi.fn(),
    onCloseAutoFocus: vi.fn(),
  }
  function form(canEdit: boolean, snapshot?: Snapshot, userId = 'local') {
    const session = {
      current: {
        sourceSnapshot: () => canEdit && snapshot,
        commandView: () => canEdit && {},
        applySource,
      } as unknown as Props['connection']['session']['current'],
    }
    return (
      <DocumentForm
        {...props}
        userId={userId}
        connection={{
          session,
          state: {
            canEdit,
            snapshot,
            connected: !!snapshot,
            status: !snapshot ? 'offline' : canEdit ? 'saved' : 'viewer',
            members: [],
            dirty: false,
            storageFailed: false,
            drafts: [],
            title: page.title,
          },
        }}
      />
    )
  }
  const { rerender } = render(form(true, base))
  return {
    ...props,
    applySource,
    update: (...args: Parameters<typeof form>) => rerender(form(...args)),
  }
}

const readDraft = () => screen.getByTestId('live-tool-draft-text')
const resume = () => screen.queryByTestId('live-tool-draft-resume')
function change(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } })
}
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe('document form drafts across role changes', () => {
  it('retains source during the snapshot gap and requires explicit resume and submission', async () => {
    const { update, onClose, dirtyRef, applySource } = setup('source')
    change(
      await screen.findByTestId('source-input', {}, { timeout: 4000 }),
      'pending',
    )
    update(false)
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.queryByTestId('live-source')).toBeNull()
    expect(screen.queryByTestId('live-tool-draft-text')).toBeNull()
    update(false, base)
    expect(readDraft()).toHaveValue('pending')
    expect(readDraft()).toHaveAttribute('readonly')
    expect(resume()).toBeNull()
    expect(dirtyRef.current).toBe(true)
    const latest = { ...base }
    update(true, latest)
    expect(screen.queryByTestId('live-source')).toBeNull()
    fireEvent.click(resume()!)
    expect(await screen.findByTestId('source-input')).toHaveValue('pending')
    expect(dirtyRef.current).toBe(true)
    expect(applySource).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('live-source-apply'))
    expect(applySource.mock.calls[0][0]).toBe(latest)
    expect(applySource.mock.calls[0][1]).toBe('pending')
  })

  it('captures an unpublished composition at teardown and drops it after a site restore', async () => {
    const { update, onClose } = setup('source')
    const input = await screen.findByTestId<HTMLTextAreaElement>('source-input')
    // CodeMirror updates its view before its composition-end callback.
    input.value = '尚未提交'
    update(false)
    update(false, base)
    expect(readDraft()).toHaveValue('尚未提交')
    update(true, { ...base, generation: 'new-site' })
    expect(screen.queryByTestId('live-tool-draft-text')).toBeNull()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('keeps stale edits copyable but never exposes them to another account', async () => {
    const { update, onClose } = setup('source')
    change(await screen.findByTestId('source-input'), 'my draft')
    update(false, base)
    for (const change of [
      { version: 'rev2' },
      { pageVersion: 'v2' },
      { content: 'updated' },
    ]) {
      update(true, { ...base, ...change })
      expect(readDraft()).toHaveValue('my draft')
      expect(resume()).toBeNull()
    }
    update(true, base, 'another')
    expect(screen.queryByTestId('live-tool-draft-text')).toBeNull()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('keeps metadata and a pending tag without refetching or saving until requested', async () => {
    const fetch = vi.mocked(fetchWithAuth)
    fetch.mockImplementation(async (url) =>
      url.startsWith('/api/tags') ? [] : page,
    )
    const writes = () =>
      fetch.mock.calls.filter(([, opts]) => opts?.method === 'PUT')
    const { update, onSaved, dirtyRef } = setup('details')
    const title = 'edit-page-metadata-dialog-title-input'
    const field = 'page-frontmatter-field-value-0'
    change(
      await screen.findByTestId(title, {}, { timeout: 4000 }),
      'Draft title',
    )
    change(screen.getByTestId(field), 'ready')
    change(screen.getByTestId('page-frontmatter-tag-input'), 'pending')
    update(false)
    update(false, base)
    expect(resume()).toBeNull()
    expect(readDraft()).toHaveAttribute('readonly')
    expect((readDraft() as HTMLTextAreaElement).value).toContain('Draft title')
    expect(screen.queryByTestId('page-details-save')).toBeNull()
    update(true, { ...base })
    expect(screen.queryByTestId('page-details')).toBeNull()
    fireEvent.click(resume()!)
    expect(await screen.findByTestId(title)).toHaveValue('Draft title')
    expect(screen.getByTestId(field)).toHaveValue('ready')
    expect(dirtyRef.current).toBe(true)
    expect(writes()).toHaveLength(0)
    expect(
      fetch.mock.calls.filter(([url]) => url === '/api/pages/doc'),
    ).toHaveLength(1)
    fireEvent.click(screen.getByTestId('page-details-save'))
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
    expect(JSON.parse(String(writes()[0][1]?.body))).toEqual({
      version: 'v1',
      title: 'Draft title',
      slug: 'custom',
      tags: ['first', 'pending'],
      properties: { stage: 'ready' },
    })
  })
})
