import { useDialogsStore } from '@/stores/dialogs'
import { openCreatedPage } from './openCreatedPage'
import BaseDialog from '@/components/BaseDialog'
import { FormInput } from '@/components/FormInput'
import { ensurePage, lookupPath, PathLookupResult } from '@/lib/api/pages'
import { handleFieldErrors } from '@/lib/handleFieldErrors'
import { DIALOG_CREATE_PAGE_BY_PATH } from '@/lib/registries'
import { useDebounce } from '@/lib/useDebounce'
import { useTreeStore } from '@/stores/tree'
import { Check, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'

const DIALOG_INPUT_ALLOWED_HOTKEYS = 'Enter'

type CreatePageByPathDialogProps = {
  initialPath?: string
  initialTitle?: string
  readOnlyPath?: boolean
  forwardToEditMode?: boolean
}

export function CreatePageByPathDialog({
  initialPath,
  initialTitle,
  readOnlyPath,
  forwardToEditMode,
}: CreatePageByPathDialogProps) {
  const { t } = useTranslation('page')
  // Dialog state from zustand store
  const navigate = useNavigate()
  const opening = useRef(false)

  // read the last segment from the initial path as title
  const defaultTitle =
    initialTitle || initialPath?.split('/').pop() || 'unknown'

  const [title, setTitle] = useState(defaultTitle)
  const [path, setPath] = useState(initialPath || '')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [check, setCheck] = useState<{
    path: string
    result: PathLookupResult | null
  } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(false)
  const reloadTree = useTreeStore((s) => s.reloadTree)
  const debouncedPath = useDebounce(path, 300)

  // Never use a previous destination's validation while the input is
  // debouncing, or let a late network response replace a newer preview.
  useEffect(() => {
    if (!path.trim() || path !== debouncedPath) return
    let current = true
    void lookupPath(path).then(
      (result) => {
        if (current) setCheck({ path, result })
      },
      () => {
        if (current) setCheck({ path, result: null })
      },
    )
    return () => {
      current = false
    }
  }, [path, debouncedPath, attempt])
  const lookup = check?.path === path ? check.result : undefined
  const isCreateButtonDisabled =
    !title.trim() ||
    !path.trim() ||
    loading ||
    !lookup?.canCreate ||
    lookup.exists

  const handleCreate = async (): Promise<boolean> => {
    if (isCreateButtonDisabled) return false
    const { instanceId } = useDialogsStore.getState()
    setLoading(true)
    setFieldErrors({})

    try {
      const created = await ensurePage(path, title)
      await reloadTree()
      if (forwardToEditMode)
        opening.current = openCreatedPage(created, instanceId, navigate)
      toast.success(t('createByPathDialog.createdToast'))
      return true // Close the dialog
    } catch (err: unknown) {
      console.warn(err)
      handleFieldErrors(
        err,
        setFieldErrors,
        t('createByPathDialog.createErrorFallback'),
      )
      return false // Keep the dialog open
    } finally {
      setLoading(false)
    }
  }

  const handleTitleChange = (val: string) => {
    setTitle(val)
  }

  return (
    <BaseDialog
      dialogTitle={t('createByPathDialog.title')}
      dialogDescription={t('createByPathDialog.description')}
      dialogType={DIALOG_CREATE_PAGE_BY_PATH}
      testidPrefix="create-page-by-path-dialog"
      onClose={() => true}
      onCloseAutoFocus={(event) => {
        if (opening.current) event.preventDefault()
      }}
      onConfirm={async (): Promise<boolean> => {
        return await handleCreate()
      }}
      cancelButton={{
        label: t('common.cancel'),
        variant: 'outline',
        disabled: loading,
        autoFocus: false,
      }}
      buttons={[
        {
          label: loading
            ? t('createByPathDialog.creating')
            : !forwardToEditMode
              ? t('createByPathDialog.create')
              : t('createByPathDialog.createAndEdit'),
          actionType: 'confirm',
          autoFocus: true,
          loading,
          disabled: isCreateButtonDisabled,
          variant: 'default',
        },
      ]}
    >
      <div>
        {path.trim() && lookup === undefined && (
          <p role="status" className="text-muted text-sm">
            {t('createByPathDialog.checking')}
          </p>
        )}
        {lookup === null && (
          <button
            type="button"
            className="text-error text-sm underline"
            data-testid="path-lookup-retry"
            onClick={() => {
              setCheck(null)
              setAttempt((n) => n + 1)
            }}
          >
            {t('createByPathDialog.retry')}
          </button>
        )}
        {lookup && !lookup.exists && !lookup.canCreate && (
          <p role="alert" className="create-page-by-path-dialog__alert">
            {t('createByPathDialog.invalidPath')}
          </p>
        )}
        {lookup?.exists && (
          <div role="alert" className="create-page-by-path-dialog__alert">
            {t('createByPathDialog.existsAlert')}
          </div>
        )}
        {lookup?.canCreate && !lookup.exists && lookup.segments.length > 0 && (
          <>
            <strong className="create-page-by-path-dialog__lookup-title">
              {t('createByPathDialog.lookupResultTitle')}
            </strong>
            <ul className="custom-scrollbar create-page-by-path-dialog__lookup-list">
              {lookup.segments.map((segment, index) => (
                <li
                  key={index}
                  className="create-page-by-path-dialog__lookup-item"
                >
                  {segment.exists ? (
                    <Check
                      className="create-page-by-path-dialog__lookup-item-icon--ok"
                      size={12}
                    />
                  ) : (
                    <X
                      className="create-page-by-path-dialog__lookup-item-icon--missing"
                      size={12}
                    />
                  )}{' '}
                  <span className="create-page-by-path-dialog__lookup-item-slug break-all">
                    {segment.slug}
                  </span>{' '}
                  {segment.exists
                    ? t('createByPathDialog.segmentExists')
                    : t('createByPathDialog.segmentWillBeCreated')}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <div className="page-dialog__fields">
        <FormInput
          autoFocus={true}
          testid="create-page-by-path-title-input"
          readOnly={loading}
          label={t('createByPathDialog.titleLabel')}
          value={title}
          onChange={(val) => {
            handleTitleChange(val)
            setFieldErrors((prev) => ({ ...prev, title: '' }))
          }}
          placeholder={t('createByPathDialog.titlePlaceholder')}
          error={fieldErrors.title}
          allowedHotkeys={DIALOG_INPUT_ALLOWED_HOTKEYS}
        />
        <FormInput
          testid="create-page-by-path-path-input"
          label={t('createByPathDialog.pathLabel')}
          value={path}
          readOnly={readOnlyPath || loading}
          onChange={(val) => {
            setCheck(null)
            setPath(val)
            setFieldErrors((prev) => ({ ...prev, path: '' }))
          }}
          placeholder={t('createByPathDialog.pathPlaceholder')}
          error={fieldErrors.path}
          allowedHotkeys={DIALOG_INPUT_ALLOWED_HOTKEYS}
        />
      </div>
    </BaseDialog>
  )
}
