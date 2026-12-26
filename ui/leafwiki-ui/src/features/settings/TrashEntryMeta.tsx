import { type TrashItem } from '@/lib/api/trash'
import { useDateTimeFormat } from '@/lib/useDateTimeFormat'
import { useTranslation } from 'react-i18next'

function DeletingAccount({ item }: { item: TrashItem }) {
  const { t } = useTranslation('trash')
  const {
    deletedBy: id,
    deletedByName: original,
    deletedByCurrentName: current,
    deletedByMissing: missing,
  } = item
  if (!id) return null

  // A name restored from an old record may have been reused. Always
  // keep the immutable ID accessible, even when two accounts look alike.
  const label = (
    <>
      {t('deletedBy', { user: original || current || id })}
      {missing
        ? ' · ' + t('accountMissing')
        : original && current && current !== original
          ? ' · ' + t('renamed', { user: current })
          : null}
    </>
  )
  if (!original && !current) return <span>{label}</span>
  return (
    <details className="min-w-0" data-testid="trash-actor">
      <summary className="text-foreground cursor-pointer rounded-sm hover:underline">
        {label}
        <span className="sr-only"> {t('accountId')}</span>
      </summary>
      <div className="mt-1">
        {t('accountId')} <code className="select-all">{id}</code>
      </div>
    </details>
  )
}

export function TrashEntryMeta({ item }: { item: TrashItem }) {
  const { formatDateTime } = useDateTimeFormat()
  const { t } = useTranslation('trash')
  return (
    <div className="text-muted-foreground space-y-1 text-[13px] leading-5 wrap-anywhere">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <time className="tabular-nums" dateTime={item.deletedAt}>
          {formatDateTime(item.deletedAt)}
        </time>
        <DeletingAccount item={item} />
      </div>
      <p className="text-foreground font-medium tabular-nums">
        {t('scope', { pages: item.pages, assets: item.assets })}
      </p>
    </div>
  )
}
