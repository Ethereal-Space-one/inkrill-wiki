import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import type { Page } from '@/lib/api/pages'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { PageHistoryContent } from './PageHistoryContent'
import { usePageHistory } from './pageHistory'

type Props = {
  page: Page
  onClose: () => void
  onRestored: (page: Page) => void
}

export default function PageHistoryDrawer({
  page,
  onClose,
  onRestored,
}: Props) {
  const { t } = useTranslation('history')
  const title = useRef<HTMLHeadingElement>(null)
  usePageHistory(page.id, true, 'changes')

  return (
    <Dialog
      modal={false}
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className="top-0 right-0 left-auto z-40 flex h-dvh max-h-none w-[min(100vw,62rem)] max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 shadow-2xl sm:rounded-none md:[&_.page-history__panel--list]:max-w-[45%]"
        aria-describedby={undefined}
        data-testid="page-history-drawer"
        onInteractOutside={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          title.current?.focus()
        }}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <DialogTitle
          ref={title}
          tabIndex={-1}
          className="border-surface-border shrink-0 border-b px-4 py-4 pr-12 text-base outline-none"
        >
          {t('list.title')}
        </DialogTitle>
        <PageHistoryContent
          pageId={page.id}
          pageTitle={page.title}
          pageSlug={page.slug}
          defaultTab="changes"
          testidPrefix="page-history-drawer"
          onRestored={onRestored}
        />
      </DialogContent>
    </Dialog>
  )
}
