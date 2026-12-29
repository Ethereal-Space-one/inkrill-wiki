import { format } from 'date-fns'
import { NODE_KIND_PAGE, type Page } from '@/lib/api/pages'
import BaseDialog from '@/components/BaseDialog'
import { FormInput } from '@/components/FormInput'
import { Button } from '@/components/ui/button'
import i18next from '@/lib/i18n'
import { DIALOG_EDIT_PAGE_METADATA } from '@/lib/registries'
import { useConfigStore } from '@/stores/config'
import { useTreeStore } from '@/stores/tree'
import { CalendarDays } from 'lucide-react'
import { useCallback, useState } from 'react'
import { PageAddress } from './PageAddress'

const DIALOG_INPUT_ALLOWED_HOTKEYS = 'Enter'

type EditPageMetadataDialogProps = {
  parentId: string
  onCloseAutoFocus?: (event: Event) => void
  currentId?: string
  itemKind?: Page['kind']
  title: string
  slug: string
  onChange: (title: string, slug: string) => void
}

export function EditPageMetadataDialog({
  parentId,
  onCloseAutoFocus,
  currentId,
  itemKind = NODE_KIND_PAGE,
  title: propTitle,
  slug: propSlug,
  onChange,
}: EditPageMetadataDialogProps) {
  const enableLinkRefactor = useConfigStore((s) => s.enableLinkRefactor)
  const parentPath = useTreeStore((s) => s.getPathById(parentId) || '')
  const itemLabel =
    itemKind === NODE_KIND_PAGE
      ? i18next.t('common.page', { ns: 'page' })
      : i18next.t('common.section', { ns: 'page' })
  const itemLabelCapitalized =
    itemKind === NODE_KIND_PAGE
      ? i18next.t('common.pageCapitalized', { ns: 'page' })
      : i18next.t('common.sectionCapitalized', { ns: 'page' })

  const [title, setTitle] = useState(propTitle)
  const [slug, setSlug] = useState(propSlug)
  const [slugTouched, setSlugTouched] = useState(false)
  const [slugLoading, setSlugLoading] = useState(false)
  // In edit mode (currentId set) the slug is already known — initialise to the
  // current title so the save button is enabled immediately.
  const initialLastSlugTitle = currentId ? propTitle : ''
  const [lastSlugTitle, setLastSlugTitle] = useState(initialLastSlugTitle)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})

  const dirty = title !== propTitle || slug !== propSlug
  const isSaveDisabled =
    !dirty ||
    !title.trim() ||
    !slug.trim() ||
    (!slugTouched && (slugLoading || title !== lastSlugTitle))

  const handleTitleChange = (val: string) => {
    setTitle(val)
    setFieldErrors((prev) => ({ ...prev, title: '' }))
  }

  const handleSlugChange = useCallback((val: string) => {
    setSlug(val)
    setFieldErrors((prev) => ({ ...prev, slug: '' }))
  }, [])

  const resetForm = () => {
    setTitle(propTitle)
    setSlug(propSlug)
    setSlugTouched(false)
    setLastSlugTitle(initialLastSlugTitle)
    setFieldErrors({})
  }

  return (
    <BaseDialog
      onCloseAutoFocus={onCloseAutoFocus}
      contentClassName="max-h-[95dvh] grid-cols-1 overflow-y-auto"
      dialogType={DIALOG_EDIT_PAGE_METADATA}
      dialogTitle={i18next.t('editPageMetadataDialog.dialogTitle', {
        ns: 'editor',
        item: itemLabel,
      })}
      dialogDescription={i18next.t('editPageMetadataDialog.dialogDescription', {
        ns: 'editor',
        item: itemLabel,
      })}
      onClose={() => {
        if (
          dirty &&
          !window.confirm(
            i18next.t('editPageMetadataDialog.discardChanges', {
              ns: 'editor',
            }),
          )
        )
          return false
        resetForm()
        return true
      }}
      onConfirm={async (type) => {
        if (type === 'confirm') {
          onChange(title, slug)
          return true
        }
        return false
      }}
      cancelButton={{
        label: i18next.t('editPageMetadataDialog.cancelButton', {
          ns: 'editor',
        }),
        variant: 'outline',
        autoFocus: false,
      }}
      buttons={[
        {
          label: i18next.t('editPageMetadataDialog.saveButton', {
            ns: 'editor',
          }),
          actionType: 'confirm',
          disabled: isSaveDisabled,
          variant: 'default',
          autoFocus: true,
        },
      ]}
      testidPrefix="edit-page-metadata-dialog"
    >
      <div className="page-dialog__fields">
        <div className="page-dialog__title-row">
          <FormInput
            autoFocus
            label={i18next.t('editPageMetadataDialog.titleLabel', {
              item: itemLabelCapitalized,
              ns: 'editor',
            })}
            value={title}
            onChange={handleTitleChange}
            placeholder={i18next.t('editPageMetadataDialog.titlePlaceholder', {
              ns: 'editor',
              item: itemLabelCapitalized,
            })}
            error={fieldErrors.title}
            testid="edit-page-metadata-dialog-title-input"
            allowedHotkeys={DIALOG_INPUT_ALLOWED_HOTKEYS}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="page-dialog__date-btn"
            title={i18next.t('editPageMetadataDialog.dateTitleTooltip', {
              ns: 'editor',
            })}
            onClick={() => handleTitleChange(format(new Date(), 'yyyy-MM-dd'))}
          >
            <CalendarDays size={15} />
          </Button>
        </div>

        <PageAddress
          prefix="edit-page-metadata-dialog"
          pending={!slugTouched && (slugLoading || title !== lastSlugTitle)}
          title={title}
          slug={slug}
          currentId={currentId}
          parentId={parentId}
          initialTitle={propTitle}
          enableSlugSuggestion={true}
          onSlugChange={handleSlugChange}
          onSlugTouchedChange={setSlugTouched}
          onSlugLoadingChange={setSlugLoading}
          onLastSlugTitleChange={setLastSlugTitle}
          error={fieldErrors.slug}
          testid="edit-page-metadata-dialog-slug-input"
          allowedHotkeys={DIALOG_INPUT_ALLOWED_HOTKEYS}
        />
      </div>

      {/* Reserve the original path as soon as editing starts. Waiting for
          the suggestion would move the Edit path button under the pointer. */}
      {currentId && dirty && (
        <span className="dialog__path break-all">
          {i18next.t('refactorDialog.oldPath', { ns: 'page' })}{' '}
          {parentPath && `${parentPath}/`}
          {propSlug}
        </span>
      )}
      {currentId && dirty && !enableLinkRefactor && (
        <p className="text-muted text-sm">
          {i18next.t('moveDialog.keepAssets', { ns: 'page' })}{' '}
          {i18next.t('moveDialog.noRewrite', { ns: 'page' })}
        </p>
      )}
    </BaseDialog>
  )
}
