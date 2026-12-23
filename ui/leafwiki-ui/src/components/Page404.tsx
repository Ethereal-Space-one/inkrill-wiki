import { Button } from '@/components/ui/button'
import { lookupPath } from '@/lib/api/pages'
import { DIALOG_CREATE_PAGE_BY_PATH } from '@/lib/registries'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { useDialogsStore } from '@/stores/dialogs'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

type Page404Props = {
  targetPath?: string
  allowCreate?: boolean
}

export default function Page404({
  targetPath,
  allowCreate = false,
}: Page404Props) {
  const { t } = useTranslation('common')
  const readOnlyMode = useIsReadOnly()
  const openDialog = useDialogsStore((s) => s.openDialog)
  const [lookupState, setLookupState] = useState<{
    path: string | null
    canCreate: boolean
  }>({
    path: null,
    canCreate: false,
  })

  useEffect(() => {
    if (readOnlyMode || !allowCreate || !targetPath) return

    let active = true

    const loadLookup = async () => {
      try {
        const lookup = await lookupPath(targetPath)
        if (active) {
          setLookupState({
            path: targetPath,
            canCreate: lookup.canCreate && !lookup.exists,
          })
        }
      } catch {
        if (active) {
          setLookupState({
            path: targetPath,
            canCreate: false,
          })
        }
      }
    }

    void loadLookup()

    return () => {
      active = false
    }
  }, [allowCreate, targetPath, readOnlyMode])

  const showCreate =
    Boolean(targetPath) &&
    allowCreate &&
    lookupState.path === targetPath &&
    lookupState.canCreate &&
    !readOnlyMode

  return (
    <div className="page404-shell">
      <div className="page404" data-testid="page404">
        <h1 className="page404__title">{t('page404.heading')}</h1>
        <p className="page404__text">{t('page404.body')}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link to="/" data-testid="page404-home">
              {t('page404.home')}
            </Link>
          </Button>
          {showCreate && (
            <Button
              data-testid="page404-create-page-button"
              onClick={() =>
                openDialog(DIALOG_CREATE_PAGE_BY_PATH, {
                  initialPath: targetPath,
                  readOnlyPath: true,
                  forwardToEditMode: true,
                })
              }
              variant={'outline'}
            >
              {t('page404.createButton')}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
