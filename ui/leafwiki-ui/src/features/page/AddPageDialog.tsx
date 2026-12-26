import { useDialogsStore } from '@/stores/dialogs'
import { openCreatedPage } from './openCreatedPage'
import { format } from 'date-fns'
import BaseDialog, { BaseDialogConfirmButton } from '@/components/BaseDialog'
import { FormInput } from '@/components/FormInput'
import { Button } from '@/components/ui/button'
import { createPage, NODE_KIND_PAGE, suggestSlug } from '@/lib/api/pages'
import { handleFieldErrors } from '@/lib/handleFieldErrors'
import i18next from '@/lib/i18n'
import { DIALOG_ADD_PAGE } from '@/lib/registries'
import { useTreeStore } from '@/stores/tree'
import { CalendarDays } from 'lucide-react'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { PageAddress } from './PageAddress'

const DIALOG_INPUT_ALLOWED_HOTKEYS = 'Enter'

type AddPageDialogProps = {
  parentId: string
  returnFocus?: HTMLButtonElement
  nodeKind?: 'page' | 'section'
}

export function AddPageDialog({
  parentId,
  returnFocus,
  nodeKind = NODE_KIND_PAGE,
}: AddPageDialogProps) {
  const { t } = useTranslation('page')
  const [title, setTitle] = useState('')
  const [slug, setSlug] = useState('')
  const [loading, setLoading] = useState(false)
  const [slugLoading, setSlugLoading] = useState(false)
  const [lastSlugTitle, setLastSlugTitle] = useState('')
  const [slugTouched, setSlugTouched] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const reloadTree = useTreeStore((s) => s.reloadTree)
  const opening = useRef(false)
  const navigate = useNavigate()
  const itemLabel =
    nodeKind === NODE_KIND_PAGE ? t('common.page') : t('common.section')
  const itemLabelCapitalized =
    nodeKind === NODE_KIND_PAGE
      ? t('common.pageCapitalized')
      : t('common.sectionCapitalized')

  const pending = !slugTouched && (slugLoading || title !== lastSlugTitle)
  const isCreateButtonDisabled =
    !title.trim() || loading || (!pending && !slug.trim())

  const handleTitleChange = (val: string) => {
    setTitle(val)
    setFieldErrors((prev) => ({ ...prev, title: '' }))
  }

  const resetForm = useCallback(() => {
    setTitle('')
    setSlug('')
    setSlugTouched(false)
    setLastSlugTitle('')
    setFieldErrors({})
    setLoading(false)
  }, [])

  const handleSlugChange = useCallback((val: string) => {
    setSlug(val)
    setFieldErrors((prev) => ({ ...prev, slug: '' }))
  }, [])

  const handleCreate = useCallback(
    async (
      redirect: boolean = true,
      nodeKind?: 'page' | 'section',
    ): Promise<boolean> => {
      if (!nodeKind) nodeKind = NODE_KIND_PAGE
      if (loading || !title.trim()) return false

      const { instanceId } = useDialogsStore.getState()
      setLoading(true)
      setFieldErrors({})
      try {
        // Enter can beat the debounced suggestion. Never submit a previous
        // title's slug or create a page after this dialog has been dismissed.
        const address = pending ? await suggestSlug(parentId, title) : slug
        const active = useDialogsStore.getState()
        if (
          active.instanceId !== instanceId ||
          active.dialogType !== DIALOG_ADD_PAGE
        )
          return false
        if (!address.trim()) {
          setFieldErrors({ slug: t('addDialog.slugNotGenerated') })
          return false
        }
        const created = await createPage({
          title,
          slug: address,
          parentId,
          kind: nodeKind,
        })
        await reloadTree()
        const message = t('addDialog.createdToast', {
          item: itemLabelCapitalized,
        })
        if (redirect) {
          opening.current = openCreatedPage(created, instanceId, navigate)
          toast.success(message)
        } else if (nodeKind === NODE_KIND_PAGE) {
          toast.success(message, {
            description: title,
            action: {
              label: t('addDialog.openPage'),
              onClick: (event) => {
                // WebKit can focus the toast itself instead of its button.
                const toastItem = event.currentTarget.closest(
                  '[data-sonner-toast]',
                )
                const active = document.activeElement
                if (
                  active instanceof HTMLElement &&
                  (active === event.currentTarget ||
                    toastItem?.contains(active))
                )
                  active.blur()
                if (!openCreatedPage(created, null, navigate)) {
                  toast.error(t('addDialog.unavailable'))
                }
              },
            },
          })
        } else {
          toast.success(message)
        }
        return true
      } catch (err: unknown) {
        console.warn(err)
        handleFieldErrors(
          err,
          setFieldErrors,
          t('addDialog.createErrorFallback', { item: itemLabel }),
        )
        return false
      } finally {
        setLoading(false)
      }
    },
    [
      loading,
      title,
      slug,
      parentId,
      pending,
      reloadTree,
      navigate,
      itemLabel,
      itemLabelCapitalized,
      t,
    ],
  )

  const handleCancel = useCallback(() => {
    resetForm()
    return true
  }, [resetForm])

  const buttons = useMemo(() => {
    const b: BaseDialogConfirmButton[] = [
      {
        label:
          nodeKind === NODE_KIND_PAGE
            ? t('addDialog.createOnly')
            : t('addDialog.create'),
        actionType: 'no-redirect',
        autoFocus: false,
        loading,
        disabled: isCreateButtonDisabled,
        variant: nodeKind === NODE_KIND_PAGE ? 'ghost' : 'default',
      },
    ]
    if (nodeKind === NODE_KIND_PAGE) {
      b.push({
        label: t('addDialog.createAndEdit', { item: itemLabelCapitalized }),
        actionType: 'confirm',
        autoFocus: false,
        loading,
        disabled: isCreateButtonDisabled,
        variant: 'default',
      })
    }
    return b
  }, [isCreateButtonDisabled, loading, nodeKind, itemLabelCapitalized, t])

  return (
    <BaseDialog
      contentClassName="max-h-[95dvh] grid-cols-1 overflow-y-auto"
      dialogTitle={
        nodeKind === 'page'
          ? t('addDialog.titlePage')
          : t('addDialog.titleSection')
      }
      dialogDescription={
        nodeKind === 'page'
          ? t('addDialog.descriptionPage')
          : t('addDialog.descriptionSection')
      }
      dialogType={DIALOG_ADD_PAGE}
      onClose={handleCancel}
      onCloseAutoFocus={(event) => {
        if (opening.current) {
          event.preventDefault()
          return
        }
        if (
          !returnFocus?.isConnected ||
          useDialogsStore.getState().isAnyDialogOpen()
        )
          return
        event.preventDefault()
        returnFocus.focus({ preventScroll: true })
      }}
      onConfirm={async (actionType: string): Promise<boolean> => {
        // Only "Create and open" ('confirm') navigates. The Enter key
        // always sends 'confirm', so a section, which has no such button,
        // must not redirect either (#1562).
        const redirect = nodeKind === NODE_KIND_PAGE && actionType === 'confirm'
        return await handleCreate(redirect, nodeKind)
      }}
      testidPrefix="add-page-dialog"
      cancelButton={{
        label: t('common.cancel'),
        variant: 'outline',
        disabled: loading,
        autoFocus: false,
      }}
      buttons={buttons}
    >
      <div className="page-dialog__fields">
        <div className="page-dialog__title-row">
          <FormInput
            autoFocus={true}
            label={t('addDialog.titleLabel', { item: itemLabelCapitalized })}
            value={title}
            readOnly={loading}
            onChange={handleTitleChange}
            testid="add-page-title-input"
            placeholder={t('addDialog.titlePlaceholder', {
              item: itemLabelCapitalized,
            })}
            error={fieldErrors.title}
            allowedHotkeys={DIALOG_INPUT_ALLOWED_HOTKEYS}
          />
          <Button
            type="button"
            disabled={loading}
            variant="ghost"
            size="icon"
            className="page-dialog__date-btn"
            title={i18next.t('addPageDialog.dateTitleTooltip', {
              ns: 'editor',
            })}
            onClick={() => handleTitleChange(format(new Date(), 'yyyy-MM-dd'))}
          >
            <CalendarDays size={15} />
          </Button>
        </div>
        <PageAddress
          prefix="add-page"
          pending={pending}
          readOnly={loading}
          enableSlugSuggestion={!loading}
          title={title}
          slug={slug}
          testid="add-page-slug-input"
          parentId={parentId}
          onSlugChange={handleSlugChange}
          onSlugTouchedChange={setSlugTouched}
          onSlugLoadingChange={setSlugLoading}
          onLastSlugTitleChange={setLastSlugTitle}
          error={fieldErrors.slug}
          allowedHotkeys={DIALOG_INPUT_ALLOWED_HOTKEYS}
        />
      </div>
    </BaseDialog>
  )
}
