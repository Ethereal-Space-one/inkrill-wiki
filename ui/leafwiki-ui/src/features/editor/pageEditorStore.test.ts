import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyPageRefactor,
  getPageByPath,
  previewPageRefactor,
  updatePage,
} from '@/lib/api/pages'
import type { FrontmatterField, Page } from '@/lib/api/pages'
import { useTreeStore } from '@/stores/tree'
import { useConfigStore } from '@/stores/config'
import { useLinkStatusStore } from '../links/linkStatusStore'
import { confirmPageRefactor } from '../page/pageRefactorDialogState'
import {
  isDirtyState,
  prepareOverwrite,
  usePageEditorStore,
} from './pageEditorStore'

vi.mock('@/lib/api/pages', async () => {
  const actual =
    await vi.importActual<typeof import('@/lib/api/pages')>('@/lib/api/pages')
  return {
    ...actual,
    getPageByPath: vi.fn(),
    updatePage: vi.fn(),
    previewPageRefactor: vi.fn(),
    applyPageRefactor: vi.fn(),
  }
})

vi.mock('../page/pageRefactorDialogState', () => ({
  confirmPageRefactor: vi.fn(),
}))

const fakePage: Page = {
  id: 'page-1',
  title: 'Getting Started',
  slug: 'getting-started',
  path: 'docs/getting-started',
  kind: 'page',
  content: 'Hello world',
  version: 'v1',
  tags: ['guide'],
  properties: { owner: 'alice' },
} as Page

describe('pageEditorStore.resetEditorState', () => {
  beforeEach(() => {
    usePageEditorStore.setState(usePageEditorStore.getInitialState())
  })

  it('clears page back to null so stale currentEditorPageId reads disappear', () => {
    usePageEditorStore.setState({
      page: fakePage,
      initialPage: fakePage,
      title: fakePage.title,
      slug: fakePage.slug,
      content: fakePage.content,
      tags: fakePage.tags,
      frontmatterFields: [{ key: 'owner', value: 'alice', type: 'text' }],
      notFound: true,
      error: 'stale error',
    })

    usePageEditorStore.getState().resetEditorState()

    const state = usePageEditorStore.getState()
    expect(state.page).toBeNull()
    expect(state.initialPage).toBeNull()
    expect(state.title).toBe('')
    expect(state.slug).toBe('')
    expect(state.content).toBe('')
    expect(state.tags).toEqual([])
    expect(state.frontmatterFields).toEqual([])
    expect(state.notFound).toBe(false)
    expect(state.error).toBeNull()
  })

  it('leaves the store in a clean state when nothing was ever loaded', () => {
    usePageEditorStore.getState().resetEditorState()

    expect(usePageEditorStore.getState().page).toBeNull()
  })
})

describe('pageEditorStore.savePage', () => {
  const pageA: Page = {
    ...fakePage,
    id: 'page-a',
    title: 'A',
    slug: 'a',
    path: 'a',
    content: 'A content',
    version: 'a1',
    tags: ['a-tag'],
    properties: { owner: 'alice' },
  }
  const pageB: Page = {
    ...fakePage,
    id: 'page-b',
    title: 'B',
    slug: 'b',
    path: 'b',
    content: 'B content',
    version: 'b1',
    tags: ['b-tag'],
    properties: { owner: 'bob' },
  }

  function editPage(page: Page, content: string) {
    usePageEditorStore.setState({
      page: { ...page },
      initialPage: { ...page },
      title: page.title,
      slug: page.slug,
      content,
      tags: page.tags,
      frontmatterFields: [
        { key: 'owner', value: String(page.properties?.owner), type: 'text' },
      ],
    })
  }

  function deferUpdatePage() {
    let resolve: (page: Page) => void = () => {}
    vi.mocked(updatePage).mockReturnValueOnce(
      new Promise<Page>((r) => {
        resolve = r
      }),
    )
    return (page: Page) => resolve(page)
  }

  beforeEach(() => {
    vi.clearAllMocks()
    usePageEditorStore.setState(usePageEditorStore.getInitialState())
    useTreeStore.setState({ patchNodeVersion: vi.fn(), reloadTree: vi.fn() })
    useConfigStore.setState({ enableLinkRefactor: false })
    useLinkStatusStore.setState({ fetchLinkStatusForPage: vi.fn() })
  })

  describe('one-time overwrite approval', () => {
    const server = { ...pageA, version: 'a2' }
    async function prepare() {
      editPage(pageA, 'Draft')
      vi.mocked(getPageByPath).mockResolvedValueOnce(server)
      const approval = await prepareOverwrite(
        usePageEditorStore.getState(),
        () => true,
      )
      expect(approval?.version).toBe('a2')
      return approval!
    }

    it('uses the approved version once, while allowing continued typing in this visit', async () => {
      const approval = await prepare()
      usePageEditorStore.getState().setContent('Latest draft')
      vi.mocked(updatePage).mockResolvedValueOnce({
        ...server,
        content: 'Latest draft',
        version: 'a3',
      })
      await approval.confirm()
      await approval.confirm()
      expect(updatePage).toHaveBeenCalledTimes(1)
      expect(vi.mocked(updatePage).mock.calls[0].slice(0, 5)).toEqual([
        pageA.id,
        'a2',
        'A',
        'a',
        'Latest draft',
      ])
      expect(getPageByPath).toHaveBeenCalledTimes(1)
      expect(usePageEditorStore.getState().page?.version).toBe('a3')
    })

    it.each([pageA, pageB])(
      'cannot authorize a different visit to $id',
      async (next) => {
        const approval = await prepare()
        usePageEditorStore.getState().resetEditorState()
        editPage(next, 'Unrelated draft')
        await approval.confirm()
        expect(updatePage).not.toHaveBeenCalled()
        expect(usePageEditorStore.getState().content).toBe('Unrelated draft')
      },
    )

    it('rejects a changed local baseline even in the original visit', async () => {
      const approval = await prepare()
      usePageEditorStore.getState().setPage({ ...pageA, version: 'a4' })
      await approval.confirm()
      expect(updatePage).not.toHaveBeenCalled()
    })

    it('does not advance the baseline or silently retry after a second remote edit', async () => {
      const approval = await prepare()
      vi.mocked(updatePage).mockRejectedValueOnce(new Error('conflict'))
      await expect(approval.confirm()).rejects.toThrow('conflict')
      await approval.confirm()
      expect(updatePage).toHaveBeenCalledTimes(1)
      expect(usePageEditorStore.getState().page?.version).toBe('a1')
      expect(usePageEditorStore.getState().content).toBe('Draft')
      vi.mocked(updatePage).mockRejectedValueOnce(new Error('conflict'))
      await expect(
        usePageEditorStore.getState().savePage({ silent: true }),
      ).rejects.toThrow('conflict')
      expect(vi.mocked(updatePage).mock.calls[1][1]).toBe('a1')
    })

    it('does not offer a confirmation if the target changes during lookup', async () => {
      editPage(pageA, 'Draft')
      vi.mocked(getPageByPath).mockResolvedValueOnce(server)
      const pending = prepareOverwrite(
        usePageEditorStore.getState(),
        () => true,
      )
      editPage(pageB, 'New draft')
      expect(await pending).toBeNull()
      expect(updatePage).not.toHaveBeenCalled()
    })
  })

  it('omits untouched metadata on body saves', async () => {
    editPage(pageA, 'Edited')
    vi.mocked(updatePage).mockResolvedValueOnce({
      ...pageA,
      content: 'Edited',
      version: 'a2',
    })

    await usePageEditorStore.getState().savePage({ silent: true })

    expect(updatePage).toHaveBeenCalledWith(
      pageA.id,
      pageA.version,
      pageA.title,
      pageA.slug,
      'Edited',
      undefined,
      undefined,
    )
  })

  it('sends an explicit empty tag list when tags are cleared', async () => {
    editPage(pageA, pageA.content)
    usePageEditorStore.getState().setTags([])
    vi.mocked(updatePage).mockResolvedValueOnce({ ...pageA, tags: [] })

    await usePageEditorStore.getState().savePage({ silent: true })

    expect(updatePage).toHaveBeenCalledWith(
      pageA.id,
      pageA.version,
      pageA.title,
      pageA.slug,
      pageA.content,
      [],
      undefined,
    )
  })

  it('applies the response to the page it saved and keeps edits typed meanwhile', async () => {
    editPage(pageA, 'A edited')
    const resolveSave = deferUpdatePage()

    const before = usePageEditorStore.getState().page
    const saving = usePageEditorStore.getState().savePage({ silent: true })
    usePageEditorStore.getState().setContent('A edited further')
    resolveSave({ ...pageA, content: 'A edited', version: 'a2' })
    await saving

    const state = usePageEditorStore.getState()
    expect(state.page?.content).toBe('A edited')
    expect(state.page?.version).toBe('a2')
    expect(state.content).toBe('A edited further')
    expect(before?.version).toBe('a1')
  })

  it('leaves a page opened while the save was in flight untouched', async () => {
    editPage(pageA, 'A edited')
    const resolveSave = deferUpdatePage()

    const saving = usePageEditorStore.getState().savePage({ silent: true })
    vi.mocked(getPageByPath).mockResolvedValueOnce({ ...pageB })
    await usePageEditorStore.getState().loadPageData('b')
    resolveSave({ ...pageA, content: 'A edited', version: 'a2' })
    await saving

    const state = usePageEditorStore.getState()
    expect(state.page).toEqual(pageB)
    expect(state.tags).toEqual(['b-tag'])
    expect(state.frontmatterFields).toEqual([
      { key: 'owner', value: 'bob', type: 'text' },
    ])
    expect(isDirtyState(state)).toBe(false)
  })

  it('leaves a reopened page untouched when its earlier save completes late', async () => {
    editPage(pageA, 'A edited')
    const resolveSave = deferUpdatePage()

    const saving = usePageEditorStore.getState().savePage({ silent: true })
    vi.mocked(getPageByPath).mockResolvedValueOnce({ ...pageA })
    await usePageEditorStore.getState().loadPageData('a')
    resolveSave({ ...pageA, content: 'A edited', version: 'a2' })
    await saving

    expect(usePageEditorStore.getState().page).toEqual(pageA)
  })

  describe('typed properties', () => {
    const number: FrontmatterField = {
      path: ['project', 'depth'],
      type: 'number',
      value: '9007199254740993',
      editable: true,
    }
    const literal: FrontmatterField = {
      path: ['project.depth'],
      type: 'text',
      value: '001',
      editable: true,
    }
    const list: FrontmatterField = {
      path: ['extensions'],
      type: 'list',
      value: '- active: true',
      editable: false,
    }
    const typedPage: Page = {
      ...pageA,
      frontmatterFields: [number, literal, list],
    }

    async function load(page = typedPage) {
      vi.mocked(getPageByPath).mockResolvedValueOnce(page)
      await usePageEditorStore.getState().loadPageData(page.path)
    }

    it('loads the typed fields instead of the lossy legacy map and omits them on body-only saves', async () => {
      const existing = {
        ...typedPage,
        frontmatterFields: [
          number,
          literal,
          list,
          {
            path: ['hex'],
            type: 'number' as const,
            value: '0xFF',
            editable: false,
          },
        ],
      }
      await load(existing)
      const state = usePageEditorStore.getState()
      expect(state.frontmatterFields).toMatchObject([
        { key: 'project › depth', type: 'number', value: number.value },
        { key: 'project.depth', type: 'text', value: '001' },
        { key: 'extensions', type: 'list', editable: false },
        { key: 'hex', type: 'number', value: '0xFF', editable: false },
      ])
      expect(isDirtyState(state)).toBe(false)

      state.setContent('New document body')
      vi.mocked(updatePage).mockResolvedValueOnce({
        ...existing,
        content: 'New document body',
        version: 'a2',
      })
      await state.savePage({ silent: true })

      expect(updatePage).toHaveBeenCalledWith(
        pageA.id,
        pageA.version,
        pageA.title,
        pageA.slug,
        'New document body',
        undefined,
        undefined,
      )
      expect(isDirtyState(usePageEditorStore.getState())).toBe(false)
    })

    it('saves a typed delta for nested edits, literal-key renames and new scalars with tags', async () => {
      await load()
      const state = usePageEditorStore.getState()
      const [depth, oldLiteral, readOnly] = state.frontmatterFields
      state.setTags(['tagged'])
      state.setFrontmatterFields([
        { ...depth, value: '9007199254740995' },
        { ...oldLiteral, key: 'renamed.depth' },
        readOnly,
        { id: 'new', key: 'ready', type: 'boolean', value: 'false' },
      ])
      vi.mocked(updatePage).mockResolvedValueOnce({
        ...typedPage,
        version: 'a2',
        tags: ['tagged'],
        frontmatterFields: [
          { ...number, value: '9007199254740995' },
          { ...literal, path: ['renamed.depth'] },
          list,
          { path: ['ready'], type: 'boolean', value: 'false', editable: true },
        ],
      })

      await state.savePage({ silent: true })

      expect(updatePage).toHaveBeenCalledWith(
        pageA.id,
        pageA.version,
        pageA.title,
        pageA.slug,
        pageA.content,
        ['tagged'],
        [
          { op: 'delete', path: ['project.depth'] },
          {
            op: 'set',
            path: ['project', 'depth'],
            type: 'number',
            value: '9007199254740995',
          },
          { op: 'set', path: ['renamed.depth'], type: 'text', value: '001' },
          { op: 'set', path: ['ready'], type: 'boolean', value: 'false' },
        ],
      )
      const saved = usePageEditorStore.getState()
      expect(saved.frontmatterFields[1].id).toBe(oldLiteral.id)
      expect(saved.frontmatterFields[3]).toMatchObject({
        id: 'new',
        path: ['ready'],
      })
      expect(isDirtyState(saved)).toBe(false)
    })

    it('keeps in-flight draft edits while integrating untouched fields from the response', async () => {
      await load()
      const state = usePageEditorStore.getState()
      const [depth, oldLiteral, readOnly] = state.frontmatterFields
      state.setFrontmatterFields([
        { ...depth, value: '9' },
        oldLiteral,
        readOnly,
      ])
      const complete = deferUpdatePage()
      const saving = state.savePage({ silent: true })
      state.setFrontmatterFields([{ ...depth, value: '10' }, readOnly])
      state.setTags(['typed while saving'])
      complete({
        ...typedPage,
        version: 'a2',
        frontmatterFields: [
          { ...number, value: '9' },
          literal,
          list,
          {
            path: ['concurrent'],
            type: 'text',
            value: 'Uploaded elsewhere',
            editable: true,
          },
        ],
      })
      await saving
      const draft = usePageEditorStore.getState()
      expect(
        draft.frontmatterFields.map(({ key, value }) => [key, value]),
      ).toEqual([
        ['project › depth', '10'],
        ['extensions', '- active: true'],
        ['concurrent', 'Uploaded elsewhere'],
      ])
      expect(draft.tags).toEqual(['typed while saving'])
      expect(isDirtyState(draft)).toBe(true)

      vi.mocked(updatePage).mockResolvedValueOnce({
        ...typedPage,
        version: 'a3',
        tags: draft.tags,
        frontmatterFields: [
          { ...number, value: '10' },
          list,
          {
            path: ['concurrent'],
            type: 'text',
            value: 'Uploaded elsewhere',
            editable: true,
          },
        ],
      })
      await draft.savePage()
      expect(updatePage).toHaveBeenLastCalledWith(
        pageA.id,
        'a2',
        pageA.title,
        pageA.slug,
        pageA.content,
        draft.tags,
        [
          { op: 'delete', path: ['project.depth'] },
          {
            op: 'set',
            path: ['project', 'depth'],
            type: 'number',
            value: '10',
          },
        ],
      )
      expect(isDirtyState(usePageEditorStore.getState())).toBe(false)
    })

    it('retries typed properties at the committed rename version without renaming again', async () => {
      await load()
      useConfigStore.setState({ enableLinkRefactor: true })
      const state = usePageEditorStore.getState()
      const [depth, ...otherProperties] = state.frontmatterFields
      const originalBody = '[Self link](/a)'
      const rewrittenBody = '[Self link](/renamed)'
      const laterBody = `${rewrittenBody}\n\nStill editing`
      state.setContent(originalBody)
      state.setSlug('renamed')
      state.setFrontmatterFields([{ ...depth, value: '9' }, ...otherProperties])
      const renamed = {
        ...typedPage,
        path: 'renamed',
        slug: 'renamed',
        version: 'a2',
        content: rewrittenBody,
      }
      vi.mocked(previewPageRefactor).mockResolvedValueOnce({
        kind: 'rename',
        pageId: pageA.id,
        oldPath: pageA.path,
        newPath: renamed.path,
        affectedPages: [],
        counts: { affectedPages: 0, matchedLinks: 0 },
        warnings: [],
      })
      vi.mocked(confirmPageRefactor).mockResolvedValueOnce(true)
      vi.mocked(applyPageRefactor).mockResolvedValueOnce(renamed)
      let rejectUpdate: (reason: Error) => void = () => {}
      vi.mocked(updatePage).mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectUpdate = reject
          }),
      )

      const saving = state.savePage()
      await vi.waitFor(() => expect(updatePage).toHaveBeenCalledOnce())
      expect(usePageEditorStore.getState().page).toMatchObject({
        path: 'renamed',
        version: 'a2',
      })
      expect(usePageEditorStore.getState().content).toBe(rewrittenBody)
      expect(updatePage).toHaveBeenNthCalledWith(
        1,
        pageA.id,
        'a2',
        pageA.title,
        'renamed',
        rewrittenBody,
        undefined,
        [{ op: 'set', path: ['project', 'depth'], type: 'number', value: '9' }],
      )
      state.setContent(laterBody)
      state.setFrontmatterFields([
        { ...depth, value: '10' },
        ...otherProperties,
      ])
      await expect(state.savePage()).resolves.toBeUndefined()
      rejectUpdate(new Error('metadata request failed'))
      await expect(saving).rejects.toThrow('metadata request failed')

      const draft = usePageEditorStore.getState()
      expect(draft.page).toMatchObject({ path: 'renamed', version: 'a2' })
      expect(draft.content).toBe(laterBody)
      expect(draft.frontmatterFields[0].value).toBe('10')
      expect(isDirtyState(draft)).toBe(true)
      vi.mocked(updatePage).mockResolvedValueOnce({
        ...renamed,
        version: 'a3',
        content: laterBody,
        frontmatterFields: [{ ...number, value: '10' }, literal, list],
      })

      await draft.savePage()

      expect(previewPageRefactor).toHaveBeenCalledOnce()
      expect(applyPageRefactor).toHaveBeenCalledOnce()
      expect(updatePage).toHaveBeenCalledTimes(2)
      expect(updatePage).toHaveBeenLastCalledWith(
        pageA.id,
        'a2',
        pageA.title,
        'renamed',
        laterBody,
        undefined,
        [
          {
            op: 'set',
            path: ['project', 'depth'],
            type: 'number',
            value: '10',
          },
        ],
      )
      expect(isDirtyState(usePageEditorStore.getState())).toBe(false)
    })

    it('keeps a new page draft after validation and request failures and can retry', async () => {
      const blank = { ...pageA, frontmatterFields: [] }
      await load(blank)
      const state = usePageEditorStore.getState()
      for (const value of [
        'Infinity',
        '18446744073709551616',
        '-9223372036854775809',
        '1e-999',
      ]) {
        state.setFrontmatterFields([
          { id: 'new', key: 'answer', type: 'number', value },
        ])
        await expect(state.savePage()).rejects.toThrow()
        expect(updatePage).not.toHaveBeenCalled()
        expect(
          usePageEditorStore.getState().frontmatterErrors['properties.0.value'],
        ).toBeTruthy()
      }

      const maxUint64 = '18446744073709551615'
      state.setFrontmatterFields([
        { id: 'new', key: 'answer', type: 'number', value: maxUint64 },
      ])
      vi.mocked(updatePage).mockRejectedValueOnce(new Error('network failed'))
      await expect(state.savePage()).rejects.toThrow('network failed')
      expect(isDirtyState(usePageEditorStore.getState())).toBe(true)

      vi.mocked(updatePage).mockResolvedValueOnce({
        ...blank,
        version: 'a2',
        frontmatterFields: [
          {
            path: ['answer'],
            type: 'number',
            value: maxUint64,
            editable: true,
          },
        ],
      })
      await state.savePage()
      expect(updatePage).toHaveBeenLastCalledWith(
        pageA.id,
        pageA.version,
        pageA.title,
        pageA.slug,
        pageA.content,
        undefined,
        [{ op: 'set', path: ['answer'], type: 'number', value: maxUint64 }],
      )
      expect(isDirtyState(usePageEditorStore.getState())).toBe(false)
    })

    it('leaves ambiguous read-only entries visible without blocking a body save', async () => {
      const ambiguous: Page = {
        ...typedPage,
        frontmatterFields: [
          { ...list, value: '[1]' },
          { ...list, value: '[2]' },
        ],
      }
      await load(ambiguous)
      const state = usePageEditorStore.getState()
      state.setContent('New body')
      vi.mocked(updatePage).mockResolvedValueOnce({
        ...ambiguous,
        content: 'New body',
        version: 'a2',
      })
      await state.savePage()

      const saved = usePageEditorStore.getState()
      expect(saved.frontmatterFields.map(({ value }) => value)).toEqual([
        '[1]',
        '[2]',
      ])
      expect(new Set(saved.frontmatterFields.map(({ id }) => id)).size).toBe(2)
      saved.setFrontmatterFields([
        ...saved.frontmatterFields,
        {
          id: 'duplicate',
          key: 'extensions',
          type: 'text',
          value: 'replacement',
        },
      ])
      await expect(saved.savePage()).rejects.toThrow()
      expect(updatePage).toHaveBeenCalledTimes(1)
      expect(
        usePageEditorStore.getState().frontmatterErrors['properties.2.key'],
      ).toBeTruthy()
    })

    it('does not adopt the version of a different page now at the same path', async () => {
      await load()
      usePageEditorStore.getState().setContent('Draft')
      vi.mocked(getPageByPath).mockResolvedValueOnce({
        ...typedPage,
        id: 'replacement',
        version: 'new-version',
      })

      await expect(
        prepareOverwrite(usePageEditorStore.getState(), () => true),
      ).rejects.toThrow()
      expect(usePageEditorStore.getState().page?.version).toBe(pageA.version)
      expect(updatePage).not.toHaveBeenCalled()
    })
  })
})
