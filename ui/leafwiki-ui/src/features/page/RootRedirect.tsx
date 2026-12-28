import { searchFilterKeys } from '@/lib/api/search'
import { Button } from '@/components/ui/button'
import { NODE_KIND_PAGE } from '@/lib/api/pages'
import { DIALOG_ADD_PAGE } from '@/lib/registries'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import { FilePlus, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Navigate, useLocation } from 'react-router'

export default function RootRedirect() {
  const location = useLocation()
  const { t } = useTranslation('viewer')
  const tree = useTreeStore((s) => s.tree)
  const error = useTreeStore((s) => s.error)
  const loading = useTreeStore((s) => s.loading)
  const reloadTree = useTreeStore((s) => s.reloadTree)
  const openDialog = useDialogsStore((s) => s.openDialog)
  const readOnly = useIsReadOnly()

  if (loading || (!tree && !error)) {
    return (
      <p role="status" className="text-muted-foreground p-6">
        {t('treeActions.loading')}
      </p>
    )
  }

  const first = tree?.children?.[0]
  if (first && !error) {
    // A link to the library can carry a saved search. Forward only search
    // parameters, including repeated tags, when resolving its first page.
    const keys = new Set<string>([
      'q',
      'tags',
      'tag_mode',
      'searchPage',
      ...searchFilterKeys,
    ])
    const search = new URLSearchParams()
    for (const [key, value] of new URLSearchParams(location.search)) {
      if (keys.has(key)) search.append(key, value)
    }
    return (
      <Navigate
        to={{ pathname: `/${first.path}`, search: search.toString() }}
        replace
        state={location.state}
      />
    )
  }

  return (
    <section
      className="mx-auto flex max-w-md flex-col items-center gap-4 px-6 py-16 text-center"
      data-testid="library-start"
    >
      <h1 className="text-xl font-semibold">
        {error ? t('library.loadError') : t('library.empty')}
      </h1>
      {error || readOnly ? (
        <>
          {!error && (
            <p className="text-muted-foreground text-sm">
              {t('library.reader')}
            </p>
          )}
          <Button variant="outline" onClick={() => void reloadTree()}>
            <RefreshCw aria-hidden="true" />
            {t('toolbar.refresh')}
          </Button>
        </>
      ) : (
        <Button
          onClick={(event) =>
            openDialog(DIALOG_ADD_PAGE, {
              parentId: '',
              returnFocus: event.currentTarget,
              nodeKind: NODE_KIND_PAGE,
            })
          }
        >
          <FilePlus aria-hidden="true" />
          {t('library.create')}
        </Button>
      )}
    </section>
  )
}
