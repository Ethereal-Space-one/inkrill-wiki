import { returnToPageActions } from '@/features/toolbar/returnToPageActions'
import { FormInput } from '@/components/FormInput'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  activeEditorUser,
  sessionMatches,
} from '@/features/editor/editorSession'
import { validateEditorFrontmatterMetadata } from '@/features/editor/frontmatter'
import { PageFrontmatterPanel } from '@/features/editor/PageFrontmatterPanel'
import { fieldsForPage } from '@/features/editor/pageEditorStore'
import {
  buildFrontmatterChanges,
  type EditorPropertyField,
} from '@/features/editor/typedFrontmatter'
import { confirmPageRefactor } from '@/features/page/pageRefactorDialogState'
import { PageAddress } from '@/features/page/PageAddress'
import {
  isApiValidationErrorResponse,
  mapApiError,
  translateApiMessage,
} from '@/lib/api/errors'
import {
  applyPageRefactor,
  getPageById,
  type Page,
  previewPageRefactor,
  updatePage,
} from '@/lib/api/pages'
import { getParentWikiRoutePath, toWikiLookupPath } from '@/lib/wikiPath'
import { useConfigStore } from '@/stores/config'
import { useTreeStore } from '@/stores/tree'
import { CalendarDays } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

export type DetailsInput = {
  page: Page
  title: string
  slug: string
  tags: string[]
  fields: EditorPropertyField[]
  renamed: boolean
}

type Props = {
  initial?: DetailsInput
  onDraft?: (input: DetailsInput | undefined) => void
  canWrite?: () => boolean
  page: Page
  dirtyRef?: { current: boolean }
  onSaved: (updated: Page) => void
  onClose: () => void
}

function propertyChanges(page: Page, fields: EditorPropertyField[]) {
  if (page.frontmatterFields) {
    const changes = buildFrontmatterChanges(fields, page.frontmatterFields)
    return changes.length ? changes : undefined
  }
  const original = page.properties ?? {}
  const entries = fields
    .filter((f) => !f.internal && f.type === 'text')
    .map((f) => [f.key, f.value])
  if (
    entries.length !== Object.keys(original).length ||
    entries.some(([key, value]) => original[key] !== value)
  ) {
    return Object.fromEntries(entries) as Record<string, string>
  }
}

export function PageDetails({
  page: { id, kind },
  initial,
  onDraft,
  canWrite,
  dirtyRef,
  onSaved,
  onClose,
}: Props) {
  const { t } = useTranslation('editor')
  const { t: live, i18n } = useTranslation('viewer', {
    keyPrefix: 'collaboration',
  })
  const [user] = useState(activeEditorUser)
  const [page, setPage] = useState<Page | undefined>(initial?.page)
  const [title, setTitle] = useState(initial?.title ?? '')
  const [slug, setSlug] = useState(initial?.slug ?? '')
  const [slugTouched, setSlugTouched] = useState(!!initial)
  const [lastSlugTitle, setLastSlugTitle] = useState('')
  const [slugLoading, setSlugLoading] = useState(false)
  const [tags, setTags] = useState<string[]>(initial?.tags ?? [])
  const [pendingTag, setPendingTag] = useState('')
  const [fields, setFields] = useState<EditorPropertyField[]>(
    initial?.fields ?? [],
  )
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [renamed, setRenamed] = useState(initial?.renamed ?? false)
  const parentPath = page
    ? toWikiLookupPath(getParentWikiRoutePath(page.path))
    : ''
  const parentId = useTreeStore((s) => s.getPageByPath(parentPath)?.id ?? '')
  const mounted = useRef(false)
  const form = useRef<HTMLFieldSetElement>(null)
  useLayoutEffect(() => {
    if (saving || !Object.keys(errors).length) return
    // A long metadata form can put the failing field several screens away.
    const bad = form.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]:not([readonly])',
    )
    if (!bad) return
    bad.focus({ preventScroll: true })
    bad.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [errors, saving])

  // A completed inline save may have advanced the page since it was opened.
  // Freeze this snapshot for the entire edit, including any link preview.
  useEffect(() => {
    mounted.current = true
    // A resumed form already carries its verified baseline. Fetching another
    // here could overwrite the draft or rebase onto a concurrent change.
    if (initial)
      return () => {
        mounted.current = false
      }
    const controller = new AbortController()
    const unavailable = i18n.t('collaboration.unavailable', { ns: 'viewer' })
    getPageById(id, controller.signal)
      .then((fresh) => {
        if (controller.signal.aborted) return
        if (!sessionMatches(user))
          return setMessage(i18n.t('collaboration.denied', { ns: 'viewer' }))
        if (fresh.id !== id || !fresh.version || fresh.kind !== kind)
          return setMessage(unavailable)
        setPage(fresh)
        setTitle(fresh.title)
        setSlug(fresh.slug)
        setLastSlugTitle(fresh.title)
        setTags(fresh.tags ?? [])
        setFields(fieldsForPage(fresh))
      })
      .catch((err) => {
        if (!controller.signal.aborted)
          setMessage(mapApiError(err, unavailable).message)
      })
    return () => {
      mounted.current = false
      controller.abort()
    }
  }, [id, kind, user, i18n, initial])

  // Clicking Save or pressing Mod+S may precede the tag picker's blur commit.
  const nextTags =
    pendingTag && !tags.some((tag) => tag.toLocaleLowerCase() === pendingTag)
      ? [...tags, pendingTag]
      : tags
  const changedTags =
    page &&
    (nextTags.length !== (page.tags?.length ?? 0) ||
      nextTags.some((tag, i) => tag !== page.tags?.[i]))
      ? nextTags
      : undefined
  const changes = page && propertyChanges(page, fields)
  const dirty = Boolean(
    page &&
    (page.title !== title || page.slug !== slug || changedTags || changes),
  )
  useLayoutEffect(() => {
    onDraft?.(
      dirty && page
        ? { page, title, slug, tags: nextTags, fields, renamed }
        : undefined,
    )
  })
  useEffect(() => {
    if (!dirty) return
    if (dirtyRef) dirtyRef.current = true
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      if (dirtyRef) dirtyRef.current = false
    }
  }, [dirty, dirtyRef])
  const disabled =
    saving ||
    !dirty ||
    !title.trim() ||
    !slug.trim() ||
    (!slugTouched && (slugLoading || title !== lastSlugTitle))

  function finish(updated?: Page) {
    if (dirtyRef) dirtyRef.current = false
    if (updated) onSaved(updated)
    else onClose()
  }

  function close() {
    if (saving) return
    if (
      dirty &&
      !window.confirm(t('unsavedChangesDialog.description', { ns: 'common' }))
    )
      return
    finish(renamed ? page : undefined)
  }

  function current() {
    if (!mounted.current) return false
    if (sessionMatches(user) && (canWrite?.() ?? true)) return true
    setMessage(live('denied'))
    return false
  }

  async function save() {
    if (disabled || !page || !current()) return
    const invalid = validateEditorFrontmatterMetadata(
      nextTags,
      fields,
      page.frontmatterFields,
    )
    setErrors(invalid)
    if (Object.keys(invalid).length)
      return setMessage(t('pageEditor.metadataErrorsBeforeSave'))
    setSaving(true)
    setMessage('')
    try {
      let baseline = page
      if (slug !== page.slug && useConfigStore.getState().enableLinkRefactor) {
        const rename = { kind: 'rename', title, slug } as const
        const preview = await previewPageRefactor(id, rename)
        if (!current()) return
        const rewriteLinks = await confirmPageRefactor(preview, {
          allowSkipRewrite: true,
        })
        if (rewriteLinks === null || !current()) return
        if (rewriteLinks) {
          const updated = await applyPageRefactor(id, {
            ...rename,
            version: page.version,
            rewriteLinks,
          })
          if (!current()) return
          if (!updated?.version || updated.id !== id)
            return setMessage(t('pageEditor.saveErrorFallback'))
          if (!changedTags && !changes) return finish(updated)
          // Link rewriting is already committed. Retry only the metadata
          // against the new version, and follow the new path even on cancel.
          baseline = updated
          setPage(updated)
          setRenamed(true)
        }
      }
      // Never echo the viewer's normalized body. The server reads the exact
      // Markdown bytes and applies only fields changed in this dialog.
      const updated = await updatePage(
        id,
        baseline.version,
        title,
        slug,
        undefined,
        changedTags,
        changes,
      )
      if (!current()) return
      if (!updated?.version || updated.id !== id)
        return setMessage(t('pageEditor.saveErrorFallback'))
      finish(updated)
    } catch (error) {
      if (!current()) return
      if (isApiValidationErrorResponse(error)) {
        setErrors(
          Object.fromEntries(
            error.fields.map((f) => [f.field, translateApiMessage(f.message)]),
          ),
        )
      }
      const mapped = mapApiError(error, t('pageEditor.saveErrorFallback'))
      setMessage(
        mapped.code === 'page_version_conflict'
          ? t('pageEditor.conflictAgainMessage')
          : mapped.message,
      )
    } finally {
      if (mounted.current) setSaving(false)
    }
  }

  const item = t(kind === 'section' ? 'common.section' : 'common.page', {
    ns: 'page',
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        onCloseAutoFocus={returnToPageActions}
        className="max-h-[92dvh] max-w-2xl grid-rows-[auto_minmax(0,1fr)_auto] gap-3 px-4 sm:px-6"
        data-testid="page-details"
        data-tag-suggestions-host=""
      >
        <DialogHeader>
          <DialogTitle>{live('details')}</DialogTitle>
          <DialogDescription className="sr-only">
            {t('editPageMetadataDialog.dialogDescription', { item })}
          </DialogDescription>
        </DialogHeader>
        <div className="min-w-0 overflow-y-auto p-1">
          {page ? (
            <fieldset
              ref={form}
              disabled={saving}
              className="min-w-0 space-y-3"
              onKeyDown={(event) => {
                if (
                  (event.ctrlKey || event.metaKey) &&
                  event.key.toLowerCase() === 's' &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault()
                  event.stopPropagation()
                  void save()
                }
              }}
            >
              <div className="page-dialog__title-row">
                <FormInput
                  autoFocus
                  label={t('editPageMetadataDialog.titleLabel', {
                    item: t(
                      kind === 'section'
                        ? 'common.sectionCapitalized'
                        : 'common.pageCapitalized',
                      { ns: 'page' },
                    ),
                  })}
                  value={title}
                  onChange={setTitle}
                  error={errors.title}
                  testid="edit-page-metadata-dialog-title-input"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="page-dialog__date-btn"
                  title={t('editPageMetadataDialog.dateTitleTooltip')}
                  onClick={() =>
                    setTitle(new Date().toISOString().slice(0, 10))
                  }
                >
                  <CalendarDays size={15} />
                </Button>
              </div>
              <PageAddress
                prefix="edit-page-metadata-dialog"
                pending={
                  !slugTouched && (slugLoading || title !== lastSlugTitle)
                }
                fallbackPath={parentPath}
                title={title}
                slug={slug}
                currentId={id}
                parentId={parentId}
                initialTitle={page.title}
                enableSlugSuggestion={!initial}
                onSlugChange={setSlug}
                onSlugTouchedChange={setSlugTouched}
                onSlugLoadingChange={setSlugLoading}
                onLastSlugTitleChange={setLastSlugTitle}
                error={errors.slug}
                testid="edit-page-metadata-dialog-slug-input"
              />
              <PageFrontmatterPanel
                defaultExpanded
                onPendingTagChange={setPendingTag}
                tags={tags}
                fields={fields}
                errors={errors}
                typed={page.frontmatterFields !== undefined}
                hasUnsupportedFields={false}
                onTagsChange={setTags}
                onFieldsChange={setFields}
              />
            </fieldset>
          ) : (
            !message && <p role="status">{t('tagInput.loading')}</p>
          )}
        </div>
        <div className="space-y-2">
          {message && (
            <p role="alert" className="text-destructive text-sm">
              {renamed && live('renamedOnly') + ' '}
              {message}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={saving}>
              {t('editPageMetadataDialog.cancelButton')}
            </Button>
            <Button
              data-testid="page-details-save"
              onClick={save}
              disabled={disabled}
            >
              {saving ? live('saving') : t('sortDialog.save', { ns: 'page' })}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}
