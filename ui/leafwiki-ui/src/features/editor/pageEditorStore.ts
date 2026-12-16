// zustand store to manage the PageEditor state
// e.g. loading, error, page, dirty, ...

import {
  applyPageRefactor,
  copyPage,
  suggestSlug,
  getPageByPath,
  getPageById,
  Page,
  previewPageRefactor,
  updatePage,
} from '@/lib/api/pages'
import {
  asApiLocalizedError,
  isPageNotFoundError,
  mapApiError,
} from '@/lib/api/errors'
import i18next from '@/lib/i18n'
import { useConfigStore } from '@/stores/config'
import { useTreeStore } from '@/stores/tree'
import { create } from 'zustand'
import { useLinkStatusStore } from '../links/linkStatusStore'
import { confirmPageRefactor } from '../page/pageRefactorDialogState'
import { useProgressbarStore } from '../progressbar/progressbarStore'
import { useViewerStore } from '../viewer/viewer'
import { activeEditorUser, sessionMatches } from './editorSession'
import { validateEditorFrontmatterMetadata } from './frontmatter'
import {
  buildFrontmatterChanges,
  type EditorPropertyField,
  reconcileSavedProperties,
  toEditorPropertyFields,
} from './typedFrontmatter'

export interface PageEditorState {
  title: string // current title in the editor
  slug: string // current slug in the editor
  content: string // current markdown content in the editor
  tags: string[] // convenient tag editor state
  frontmatterFields: EditorPropertyField[]
  frontmatterUnsupported: string
  frontmatterErrors: Record<string, string>
  error: string | null // error message, if any
  isLoading: boolean
  notFound: boolean
  page: Page | null // current page being edited
  initialPage: Page | null // initial page data when loaded
  setTitle: (title: string) => void // set the current title
  setSlug: (slug: string) => void // set the current slug
  setContent: (content: string) => void // set the current markdown content
  setTags: (tags: string[]) => void
  setFrontmatterFields: (fields: EditorPropertyField[]) => void
  setFrontmatterErrors: (errors: Record<string, string>) => void
  setError: (error: string | null) => void // set the error message
  setPage: (page: Page | null) => void // set the current page
  editorUser: string
  review: 'normal' | 'restored' | 'conflict'
  savePage: (options?: {
    silent?: boolean
    reviewed?: Page
  }) => Promise<Page | null | undefined> // save the current page
  saveCopy: (reviewed: Page, copyTitle: string) => Promise<Page | undefined>
  loadPageData: (path: string) => Promise<void> // load page data by path
  resetEditorState: () => void // clear the store back to its pristine (no page loaded) shape
}

function tagsChanged(current: string[], original: string[]): boolean {
  if (current.length !== original.length) return true
  const a = [...current].sort()
  const b = [...original].sort()
  return a.some((v, i) => v !== b[i])
}

function propertiesChanged(
  fields: EditorPropertyField[],
  original: Record<string, unknown>,
): boolean {
  const editable = fields.filter((f) => !f.internal && f.type === 'text')
  const origKeys = Object.keys(original)
  if (editable.length !== origKeys.length) return true
  return editable.some((f) => String(original[f.key] ?? '') !== f.value)
}

function buildEditableProperties(
  fields: EditorPropertyField[],
): Record<string, string> {
  const properties: Record<string, string> = {}

  for (const field of fields) {
    if (!field.internal && field.type === 'text' && field.key) {
      properties[field.key] = field.value
    }
  }

  return properties
}

export function fieldsForPage(page: Page): EditorPropertyField[] {
  if (page.frontmatterFields)
    return toEditorPropertyFields(page.frontmatterFields)
  return Object.entries(page.properties ?? {}).map(([key, value]) => ({
    key,
    value: String(value ?? ''),
    type: 'text',
  }))
}

export const isDirtyState = (s: PageEditorState) => {
  const { page, title, slug, content, tags, frontmatterFields } = s
  if (!page) return false
  return (
    page.title !== title ||
    page.slug !== slug ||
    page.content !== content ||
    tagsChanged(tags, page.tags ?? []) ||
    (page.frontmatterFields
      ? buildFrontmatterChanges(frontmatterFields, page.frontmatterFields)
          .length > 0
      : propertiesChanged(frontmatterFields, page.properties ?? {}))
  )
}

// Module-level mutex: prevents concurrent auto-saves from stacking.
// Manual saves (silent=false) bypass this so Ctrl+S is never blocked by an in-flight auto-save.
let isSavingMutex = false
// A second save must not race the rename and its metadata update in this visit.
let typedRefactorSession: number | undefined

let loadController: AbortController | null = null

// Bumped whenever the editor switches to another page load (or closes), so a
// save response that arrives later is not applied to the page opened since.
let editorSession = 0

// A conflict decision belongs to the exact visit and baseline that started
// the comparison. Typing does not replace the baseline, saving or reloading does.
export async function prepareConflictReview(visit: Page, signal: AbortSignal) {
  const { page, editorUser } = usePageEditorStore.getState()
  const session = editorSession
  const stale = () => new Error(i18next.t('draft.changed', { ns: 'editor' }))
  let consumed = false
  function current() {
    const state = usePageEditorStore.getState()
    if (
      consumed ||
      signal.aborted ||
      editorSession !== session ||
      !page ||
      state.page !== page ||
      state.initialPage !== visit ||
      state.review !== 'conflict' ||
      !sessionMatches(editorUser)
    )
      throw stale()
    return state
  }
  current()
  const server = await getPageById(visit.id, signal)
  current()
  if (server.id !== visit.id || !server.version?.trim()) throw stale()
  return {
    server,
    async save(copyTitle?: string) {
      const state = current()
      if (copyTitle !== undefined) return state.saveCopy(server, copyTitle)
      consumed = true
      return state.savePage({ reviewed: server })
    },
  }
}

export const usePageEditorStore = create<PageEditorState>((set, get) => ({
  error: null,
  isLoading: false,
  notFound: false,
  page: null,
  title: '',
  path: '',
  slug: '',
  content: '',
  tags: [],
  frontmatterFields: [],
  frontmatterUnsupported: '',
  frontmatterErrors: {},
  lastStoredPage: null,
  initialPage: null,
  editorUser: activeEditorUser(),
  review: 'normal',
  setTitle: (title) => set({ title }),
  setSlug: (slug) => set({ slug }),
  setContent: (content) => set({ content }),
  setTags: (tags) =>
    set((state) => {
      const nextErrors = { ...state.frontmatterErrors }
      delete nextErrors.tags
      return { tags, frontmatterErrors: nextErrors }
    }),
  setFrontmatterFields: (frontmatterFields) =>
    set((state) => {
      const nextErrors = { ...state.frontmatterErrors }
      for (const key of Object.keys(nextErrors)) {
        if (key.startsWith('properties.')) {
          delete nextErrors[key]
        }
      }

      return {
        frontmatterFields,
        frontmatterErrors: nextErrors,
      }
    }),
  setFrontmatterErrors: (frontmatterErrors) => set({ frontmatterErrors }),
  setError: (error) => set({ error }),
  setPage: (page) => set({ page }),
  savePage: async (options) => {
    const { page, title, slug, content, tags, frontmatterFields, review } =
      get()
    if (!page || !isDirtyState(get()) || !sessionMatches(get().editorUser))
      return
    if (options?.silent && review !== 'normal') return
    if (review === 'conflict' && !options?.reviewed) return
    if (options?.reviewed && page.id !== options.reviewed.id)
      throw new Error(
        i18next.t('pageEditor.conflictAgainMessage', { ns: 'editor' }),
      )
    // Never adopt a new version before the write succeeds. A later edit
    // must conflict again if the server advanced since the comparison.
    const version = options?.reviewed?.version ?? page.version
    const session = editorSession
    if (typedRefactorSession === session) return

    const frontmatterErrors = validateEditorFrontmatterMetadata(
      tags,
      frontmatterFields,
      page.frontmatterFields,
    )
    if (Object.keys(frontmatterErrors).length > 0) {
      set({ frontmatterErrors })
      throw new Error(
        i18next.t('pageEditor.metadataErrorsBeforeSave', { ns: 'editor' }),
      )
    }

    // Only block concurrent auto-saves; manual saves always proceed
    if (isSavingMutex && options?.silent) return
    isSavingMutex = true
    let renamedBaseline: Page | undefined

    try {
      if (!options?.silent) useProgressbarStore.getState().setLoading(true)
      set({ frontmatterErrors: {} })
      const titleChanged = page.title !== title
      const slugChanged = page.slug !== slug
      const enableLinkRefactor = useConfigStore.getState().enableLinkRefactor
      const editedTags = tagsChanged(tags, page.tags ?? []) ? tags : undefined
      const typedChanges = page.frontmatterFields
        ? buildFrontmatterChanges(frontmatterFields, page.frontmatterFields)
        : undefined
      const editedProperties = typedChanges
        ? typedChanges.length
          ? typedChanges
          : undefined
        : propertiesChanged(frontmatterFields, page.properties ?? {})
          ? buildEditableProperties(frontmatterFields)
          : undefined

      let updatedPage: Page | null = null

      if (slugChanged && enableLinkRefactor) {
        const saveTypedProperties = Array.isArray(editedProperties)
        if (saveTypedProperties) typedRefactorSession = session
        const canApplyTypedRefactor = () =>
          session === editorSession &&
          get().page?.id === page.id &&
          get().page?.version === page.version
        const preview = await previewPageRefactor(page.id, {
          kind: 'rename',
          title,
          slug,
        })
        if (!canApplyTypedRefactor() || !sessionMatches(get().editorUser))
          return
        const rewriteLinks = await confirmPageRefactor(preview, {
          allowSkipRewrite: true,
        })
        if (rewriteLinks === null) {
          return null
        }
        if (!canApplyTypedRefactor() || !sessionMatches(get().editorUser))
          return

        updatedPage = await applyPageRefactor(page.id, {
          kind: 'rename',
          version,
          title,
          slug,
          content,
          rewriteLinks,
        })

        if (saveTypedProperties && updatedPage) {
          // The rename is already committed. Keep its version and path even
          // if the follow-up metadata save fails, without clearing the draft.
          const renamed = {
            ...updatedPage,
            tags: updatedPage.tags ?? page.tags,
            properties: updatedPage.properties ?? page.properties,
            frontmatterFields:
              updatedPage.frontmatterFields ?? page.frontmatterFields,
          }
          renamedBaseline = renamed
          set((state) =>
            session === editorSession &&
            state.page?.id === page.id &&
            state.page.version === page.version
              ? {
                  page: renamed,
                  content:
                    state.content === content ? renamed.content : state.content,
                }
              : {},
          )
        }

        if (
          updatedPage &&
          (editedTags !== undefined || editedProperties !== undefined)
        ) {
          if (session !== editorSession || !sessionMatches(get().editorUser))
            return
          updatedPage = await updatePage(
            updatedPage.id,
            updatedPage.version,
            title,
            slug,
            saveTypedProperties ? updatedPage.content : content,
            editedTags,
            editedProperties,
          )
        }
      } else {
        updatedPage = await updatePage(
          page.id,
          version,
          title,
          slug,
          content,
          editedTags,
          editedProperties,
        )
      }

      if (updatedPage?.content == null) {
        throw new Error(
          i18next.t('pageEditor.contentNullFallback', { ns: 'editor' }),
        )
      }
      const nextPage: Page = {
        ...updatedPage,
        tags: updatedPage.tags ?? tags,
        frontmatterFields:
          updatedPage.frontmatterFields ?? page.frontmatterFields,
        properties:
          updatedPage.properties ??
          (page.frontmatterFields
            ? undefined
            : buildEditableProperties(frontmatterFields)),
      }
      const savedFields = fieldsForPage(nextPage)

      // Keep the local page snapshot canonical after save so metadata-only
      // updates do not remain dirty when the API omits empty collections.
      set((state) => {
        if (!state.page || session !== editorSession) return {}
        if (renamedBaseline && state.page !== renamedBaseline) return {}
        return {
          page: nextPage,
          review: 'normal',
          tags: state.tags === tags ? nextPage.tags : state.tags,
          frontmatterFields: nextPage.frontmatterFields
            ? reconcileSavedProperties(
                savedFields,
                frontmatterFields,
                state.frontmatterFields,
              )
            : state.frontmatterFields === frontmatterFields
              ? savedFields
              : state.frontmatterFields,
        }
      })

      // sync tree: full reload on structural changes, version-only patch otherwise
      if (titleChanged || slugChanged) {
        await useTreeStore.getState().reloadTree()
      } else if (updatedPage?.id && updatedPage?.version) {
        useTreeStore
          .getState()
          .patchNodeVersion(updatedPage.id, updatedPage.version)
      }

      const viewerPage = useViewerStore.getState().page
      if (viewerPage?.id && viewerPage.id === updatedPage?.id && updatedPage) {
        useViewerStore.setState({
          page: updatedPage,
          notFound: false,
          error: null,
        })
      }

      // reload backlinks
      const editorPageID = get().page?.id
      if (editorPageID) {
        const fetchLinkStatusForPage =
          useLinkStatusStore.getState().fetchLinkStatusForPage
        await fetchLinkStatusForPage(editorPageID)
      }

      return updatedPage
    } catch (err) {
      if (
        session === editorSession &&
        get().page === (renamedBaseline ?? page) &&
        asApiLocalizedError(err)?.code === 'page_version_conflict'
      ) {
        set({ review: 'conflict' })
      }
      if (
        renamedBaseline &&
        session === editorSession &&
        get().page === renamedBaseline
      ) {
        await useTreeStore.getState().reloadTree()
      }
      throw err
    } finally {
      if (typedRefactorSession === session) typedRefactorSession = undefined
      isSavingMutex = false
      if (!options?.silent) useProgressbarStore.getState().setLoading(false)
    }
  },
  saveCopy: async (reviewed, copyTitle) => {
    const snapshot = get()
    const { page, tags, content, frontmatterFields } = snapshot
    if (
      !page ||
      page.id !== reviewed.id ||
      !isDirtyState(snapshot) ||
      !sessionMatches(snapshot.editorUser)
    )
      return
    const errors = validateEditorFrontmatterMetadata(
      tags,
      frontmatterFields,
      page.frontmatterFields,
    )
    if (Object.keys(errors).length) {
      set({ frontmatterErrors: errors })
      throw new Error(
        i18next.t('pageEditor.metadataErrorsBeforeSave', { ns: 'editor' }),
      )
    }
    const session = editorSession
    const node = useTreeStore.getState().getPageById(page.id)
    if (!node)
      throw new Error(
        i18next.t('pageEditor.conflictAgainMessage', { ns: 'editor' }),
      )
    const parentId = node.parentId || 'root'
    const copySlug = await suggestSlug(parentId, reviewed.slug + '-draft')
    if (
      session !== editorSession ||
      get().page !== page ||
      !sessionMatches(snapshot.editorUser)
    )
      return
    const copy = await copyPage(page.id, parentId, copyTitle, copySlug, {
      version: reviewed.version,
      content,
      tags: tagsChanged(tags, page.tags ?? []) ? tags : undefined,
      frontmatterChanges: buildFrontmatterChanges(
        frontmatterFields,
        page.frontmatterFields ?? [],
      ),
    })
    // Older servers may accept the copy request but ignore the draft.
    // Only discard local text after confirming the returned body, allowing
    // the Markdown reader's newline normalization and rewritten asset URLs.
    if (
      !copy?.id ||
      copy.id === page.id ||
      !copy.path ||
      copy.path === reviewed.path ||
      copy.slug !== copySlug ||
      typeof copy.content !== 'string' ||
      copy.content.replaceAll(
        'assets/' + copy.id + '/',
        'assets/' + page.id + '/',
      ) !== content.replace(/\r\n?/g, '\n')
    ) {
      throw new Error(
        i18next.t('pageEditor.saveErrorFallback', { ns: 'editor' }),
      )
    }
    await useTreeStore.getState().reloadTree()
    // Do not discard keystrokes made in the meantime or navigate a later visit.
    const now = get()
    if (
      session !== editorSession ||
      now.page !== page ||
      now.content !== content ||
      now.title !== snapshot.title ||
      now.slug !== snapshot.slug ||
      now.tags !== tags ||
      now.frontmatterFields !== frontmatterFields
    )
      return
    set({
      page: reviewed,
      title: reviewed.title,
      slug: reviewed.slug,
      content: reviewed.content,
      tags: reviewed.tags ?? [],
      frontmatterFields: fieldsForPage(reviewed),
      frontmatterErrors: {},
      review: 'normal',
    })
    return copy
  },
  loadPageData: async (path: string) => {
    loadController?.abort()
    loadController = new AbortController()
    editorSession++
    const { signal } = loadController

    useProgressbarStore.getState().setLoading(true)
    set({
      error: null,
      isLoading: true,
      notFound: false,
      page: null,
      initialPage: null,
      editorUser: activeEditorUser(),
      review: 'normal',
      frontmatterErrors: {},
    })
    try {
      const page = await getPageByPath(path, signal)
      if (signal.aborted) return
      set({
        page,
        initialPage: { ...page },
        notFound: false,
        title: page.title,
        slug: page.slug,
        content: page.content,
        tags: page.tags ?? [],
        frontmatterFields: fieldsForPage(page),
        frontmatterUnsupported: '',
      })
    } catch (err) {
      if (signal.aborted) return

      if (isPageNotFoundError(err)) {
        set({
          error: null,
          notFound: true,
        })
        return
      }

      const mapped = mapApiError(
        err,
        i18next.t('pageEditor.unknownErrorFallback', { ns: 'editor' }),
      )
      set({
        error: mapped.message,
        notFound: false,
      })
    } finally {
      if (!signal.aborted) {
        set({ isLoading: false })
        useProgressbarStore.getState().setLoading(false)
      }
    }
  },
  // Called when PageEditor unmounts so `page` (and thus currentEditorPageId
  // reads elsewhere, e.g. TreeNodeActionsMenu's rename/delete guards) doesn't
  // keep pointing at the last-edited page indefinitely after the editor closes.
  resetEditorState: () => {
    loadController?.abort()
    editorSession++
    set({
      error: null,
      isLoading: false,
      notFound: false,
      page: null,
      title: '',
      slug: '',
      content: '',
      tags: [],
      frontmatterFields: [],
      frontmatterUnsupported: '',
      frontmatterErrors: {},
      initialPage: null,
      editorUser: activeEditorUser(),
      review: 'normal',
    })
  },
}))
