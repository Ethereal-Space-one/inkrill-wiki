import { useDialogsStore } from '@/stores/dialogs'
import { openCreatedPage } from './openCreatedPage'
import BaseDialog from '@/components/BaseDialog'
import { FormInput } from '@/components/FormInput'
import { Checkbox } from '@/components/ui/checkbox'
import {
  copyPage,
  getPageById,
  NODE_KIND_PAGE,
  PageNode,
} from '@/lib/api/pages'
import { handleFieldErrors } from '@/lib/handleFieldErrors'
import { DIALOG_COPY_PAGE } from '@/lib/registries'
import { useViewerStore } from '../viewer/viewer'
import { useTreeStore } from '@/stores/tree'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { PageSelect } from './PageSelect'
import { PageAddress } from './PageAddress'

const DIALOG_INPUT_ALLOWED_HOTKEYS = 'Enter'

// The server checks the same conservative rule and the reviewed version.
// Do not offer to rewrite hand-authored Markdown, even on an explicit copy.
function plainHeading(title: string) {
  return title === title.trim() && /^[\p{L}\p{N}\p{M} .()（）·-]+$/u.test(title)
}

type CopyPageSource = Pick<PageNode, 'id' | 'title' | 'kind'>

export function CopyPageDialog({
  sourcePage,
  onCloseAutoFocus,
}: {
  sourcePage: CopyPageSource
  onCloseAutoFocus?: (event: Event) => void
}) {
  const { t } = useTranslation('page')
  const [targetParentID, setTargetParentID] = useState<string>('root')
  const [title, setTitle] = useState<string>('')
  const [loading, setLoading] = useState<boolean>(false)
  const [slug, setSlug] = useState<string>('')
  const [slugLoading, setSlugLoading] = useState<boolean>(false)
  const [slugTouched, setSlugTouched] = useState<boolean>(false)
  const [lastSlugTitle, setLastSlugTitle] = useState<string>('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [heading, setHeading] = useState<{
    id: string
    version: string
  } | null>(null)
  const [syncHeading, setSyncHeading] = useState(false)
  const canSync =
    heading?.id === sourcePage.id &&
    plainHeading(title) &&
    title !== sourcePage.title

  useEffect(() => {
    setHeading(null)
    setSyncHeading(false)
    if (sourcePage.kind !== NODE_KIND_PAGE || !plainHeading(sourcePage.title))
      return
    const controller = new AbortController()
    const { signal } = controller
    void getPageById(sourcePage.id, signal).then(
      (page) => {
        if (
          !signal.aborted &&
          page.id === sourcePage.id &&
          page.kind === NODE_KIND_PAGE &&
          page.version &&
          page.title === sourcePage.title &&
          page.content.split(/\r?\n/, 1)[0] === '# ' + page.title
        )
          setHeading({ id: page.id, version: page.version })
      },
      () => {
        /* A failed optional preview must never block a plain copy. */
      },
    )
    return () => controller.abort()
  }, [sourcePage.id, sourcePage.kind, sourcePage.title])

  const navigate = useNavigate()
  const itemLabel =
    sourcePage.kind === NODE_KIND_PAGE ? t('common.page') : t('common.section')
  const itemLabelCapitalized =
    sourcePage.kind === NODE_KIND_PAGE
      ? t('common.pageCapitalized')
      : t('common.sectionCapitalized')

  const { tree, reloadTree, byId } = useTreeStore()
  const target = targetParentID === 'root' ? tree : byId[targetParentID]
  const conflict = target?.children?.some((child) => child.slug === slug)

  const handleTitleChange = (val: string) => {
    setTitle(val)
    if (!plainHeading(val) || val === sourcePage.title) setSyncHeading(false)
    setFieldErrors((prev) => ({ ...prev, title: '' }))
  }

  const handleSlugChange = useCallback((val: string) => {
    setSlug(val)
    setFieldErrors((prev) => ({ ...prev, slug: '' }))
  }, [])

  const resetForm = () => {
    setTitle('')
    setSlug('')
    setTargetParentID('root')
    setLoading(false)
    setSlugLoading(false)
    setSlugTouched(false)
    setLastSlugTitle('')
    setFieldErrors({})
  }

  const isCopyButtonDisabled =
    !target ||
    !!conflict ||
    !title.trim() ||
    !slug.trim() ||
    loading ||
    (!slugTouched && (slugLoading || title !== lastSlugTitle))

  const parentId = useMemo(() => {
    const findParent = (node: PageNode): string | null => {
      for (const child of node.children || []) {
        if (child.id === sourcePage.id) return node.id
        const found = findParent(child)
        if (found) return found
      }
      return null
    }

    if (!tree) return null
    return findParent(tree)
  }, [tree, sourcePage.id])

  useEffect(() => {
    if (parentId) {
      setTargetParentID(parentId)
    }
  }, [parentId])

  const handleCancel = () => {
    resetForm()
    return true
  }

  const handleCopy = async (): Promise<boolean> => {
    if (!target || conflict || loading || !title.trim()) return false

    if (!slug.trim()) {
      toast.error(t('copyDialog.slugNotGenerated'))
      return false
    }

    if (!slugTouched && (slugLoading || title !== lastSlugTitle)) {
      toast.warning(t('copyDialog.slugStillGenerating'))
      return false
    }

    const { instanceId } = useDialogsStore.getState()
    setLoading(true)
    setFieldErrors({})
    try {
      const prepare = useViewerStore.getState().beforePageAction
      if (prepare && !(await prepare(sourcePage.id))) return false
      const active = useDialogsStore.getState()
      if (
        active.instanceId !== instanceId ||
        active.dialogType !== DIALOG_COPY_PAGE
      )
        return false
      const created = await copyPage(
        sourcePage.id,
        targetParentID,
        title,
        slug,
        undefined,
        syncHeading && canSync ? heading.version : undefined,
      )
      toast.success(t('copyDialog.copiedToast', { item: itemLabelCapitalized }))
      await reloadTree()
      openCreatedPage(created, instanceId, navigate, false)
      resetForm()
      return true
    } catch (err: unknown) {
      console.warn(err)
      handleFieldErrors(
        err,
        setFieldErrors,
        t('copyDialog.copyErrorFallback', { item: itemLabel }),
      )
      return false
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (sourcePage && sourcePage.title) {
      setTitle(t('copyDialog.copyOfTitle', { title: sourcePage.title }))
    }
  }, [sourcePage, t])

  if (!sourcePage) return null

  if (!tree) return null

  return (
    <BaseDialog
      contentClassName="max-h-[95dvh] grid-cols-1 overflow-y-auto"
      onCloseAutoFocus={onCloseAutoFocus}
      dialogTitle={t('copyDialog.title', { item: itemLabelCapitalized })}
      dialogDescription={t('copyDialog.description', { item: itemLabel })}
      dialogType={DIALOG_COPY_PAGE}
      onClose={handleCancel}
      onConfirm={handleCopy}
      testidPrefix="copy-page-dialog"
      cancelButton={{
        label: t('common.cancel'),
        variant: 'outline',
        disabled: loading,
        autoFocus: false,
      }}
      buttons={[
        {
          label: loading
            ? t('copyDialog.copying')
            : t('copyDialog.copyAndEdit', { item: itemLabelCapitalized }),
          actionType: 'confirm',
          autoFocus: true,
          loading,
          disabled: isCopyButtonDisabled,
          variant: 'default',
        },
      ]}
    >
      <FormInput
        testid="copy-page-dialog-title-input"
        autoFocus={true}
        readOnly={loading}
        label={t('copyDialog.titleLabel', { item: itemLabelCapitalized })}
        value={title}
        onChange={(val) => {
          handleTitleChange(val)
        }}
        placeholder={t('copyDialog.titlePlaceholder', {
          item: itemLabelCapitalized,
        })}
        error={fieldErrors.title}
        allowedHotkeys={DIALOG_INPUT_ALLOWED_HOTKEYS}
      />
      {canSync && (
        <label className="flex items-start gap-2 text-sm break-words">
          <Checkbox
            className="mt-1 shrink-0"
            data-testid="copy-page-sync-heading"
            checked={syncHeading}
            disabled={loading}
            onCheckedChange={(value) => setSyncHeading(value === true)}
          />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {t('copyDialog.syncHeading')}
            <span className="text-muted block text-xs">
              {sourcePage.title} → {title}
            </span>
          </span>
        </label>
      )}
      <PageAddress
        prefix="copy-page"
        pending={!slugTouched && (slugLoading || title !== lastSlugTitle)}
        readOnly={loading}
        testid="copy-page-dialog-slug-input"
        title={title}
        slug={slug}
        parentId={targetParentID}
        onSlugChange={handleSlugChange}
        onSlugTouchedChange={setSlugTouched}
        onSlugLoadingChange={setSlugLoading}
        onLastSlugTitleChange={setLastSlugTitle}
        error={
          conflict ? t('createByPathDialog.existsAlert') : fieldErrors.slug
        }
        allowedHotkeys={DIALOG_INPUT_ALLOWED_HOTKEYS}
      />
      <PageSelect pageID={targetParentID} onChange={setTargetParentID} />
    </BaseDialog>
  )
}
