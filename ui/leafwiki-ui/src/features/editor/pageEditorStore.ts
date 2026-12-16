// zustand store to manage the PageEditor state
// e.g. loading, error, page, dirty, ...

import {
  applyPageRefactor,
  getPageByPath,
  Page,
  previewPageRefactor,
  updatePage,
} from '@/lib/api/pages'
import { isPageNotFoundError, mapApiError } from '@/lib/api/errors'
import i18next from '@/lib/i18n'
import { useConfigStore } from '@/stores/config'
import { useTreeStore } from '@/stores/tree'
import { create } from 'zustand'
import { useLinkStatusStore } from '../links/linkStatusStore'
import { confirmPageRefactor } from '../page/pageRefactorDialogState'
import { useProgressbarStore } from '../progressbar/progressbarStore'
import { useViewerStore } from '../viewer/viewer'
import { validateEditorFrontmatterMetadata } from './frontmatter'
import {
  buildFrontmatterChanges,
  type EditorPropertyField,
  reconcileSavedProperties,
  toEditorPropertyFields,
} from './typedFrontmatter'

// Only a prepared, single-use conflict action may change the write version.
// In particular the draft baseline used by ordinary saves must stay untouched.
const overwrite = Symbol('confirmed write')
type SaveOptions = {
  silent?: boolean
  [overwrite]?: { version: string; isCurrent: () => boolean }
}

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
  savePage: (options?: SaveOptions) => Promise<Page | null | undefined> // save the current page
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

function fieldsForPage(page: Page): EditorPropertyField[] {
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
  savePage: async (options?: SaveOptions) => {
    const { page, title, slug, content, tags, frontmatterFields } = get()
    if (!page || !isDirtyState(get())) return
    const session = editorSession
    if (typedRefactorSession === session) return
    const approval = options?.[overwrite]
    if (approval && !approval.isCurrent()) return
    const writeVersion = approval?.version ?? page.version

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
        const canApplyRefactor = () =>
          (!approval || approval.isCurrent()) &&
          (!saveTypedProperties ||
            (session === editorSession &&
              get().page?.id === page.id &&
              get().page?.version === page.version))
        const preview = await previewPageRefactor(page.id, {
          kind: 'rename',
          title,
          slug,
        })
        if (!canApplyRefactor()) return
        const rewriteLinks = await confirmPageRefactor(preview, {
          allowSkipRewrite: true,
        })
        if (rewriteLinks === null) {
          return null
        }
        if (!canApplyRefactor()) return

        updatedPage = await applyPageRefactor(page.id, {
          kind: 'rename',
          version: writeVersion,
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
          writeVersion,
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
    })
  },
}))

// Resolve the exact remote version *before* showing the confirmation. Fetching
// on click would silently authorize overwriting any later edit as well.
export async function prepareOverwrite(
  origin: Pick<PageEditorState, 'initialPage' | 'page' | 'title' | 'slug'>,
  isLatestAttempt: () => boolean,
) {
  const { page, initialPage, title, slug } = origin
  if (!page?.path || !initialPage || !page.id || !page.version) return null
  const session = editorSession
  const isCurrent = () => {
    const state = usePageEditorStore.getState()
    return (
      isLatestAttempt() &&
      session === editorSession &&
      state.initialPage === initialPage &&
      state.page === page &&
      state.title === title &&
      state.slug === slug
    )
  }
  if (!isCurrent()) return null
  const fresh = await getPageByPath(page.path)
  if (!isCurrent()) return null
  if (
    fresh?.id !== page.id ||
    fresh.path !== page.path ||
    typeof fresh.version !== 'string' ||
    !fresh.version.trim() ||
    fresh.version === page.version
  ) {
    throw new Error(
      i18next.t('pageEditor.conflictAgainMessage', { ns: 'editor' }),
    )
  }
  const version = fresh.version
  let used = false
  return {
    version,
    title: fresh.title,
    async confirm() {
      if (used || !isCurrent()) return
      used = true
      return usePageEditorStore
        .getState()
        .savePage({ [overwrite]: { version, isCurrent } })
    },
  }
}
