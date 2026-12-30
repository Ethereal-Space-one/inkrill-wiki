import { useTranslation } from 'react-i18next'
import type { ColumnsBlockValue } from '../collaboration/ColumnsBlockSource'
import MarkdownPreview from './MarkdownPreview'
import './ColumnsBlockPreview.css'

export function ColumnsBlockPreview({
  value,
  path,
  resolveAssetUrl,
}: {
  value: ColumnsBlockValue
  path?: string
  resolveAssetUrl?: (src: string) => string
}) {
  const { t } = useTranslation('editor')
  return (
    <div
      className="inkrill-columns"
      role="list"
      aria-label={t('columnsBlock.label')}
      data-testid="columns-preview"
    >
      <div
        className="inkrill-columns__grid"
        role="presentation"
        data-columns={value.columns}
      >
        {value.cards.map((card, index) => (
          <div
            key={index}
            className="inkrill-columns__card"
            role="listitem"
            data-testid="columns-card"
          >
            <MarkdownPreview
              content={card}
              path={path}
              resolveAssetUrl={resolveAssetUrl}
              enableHeadlineLinks={false}
            />
          </div>
        ))}
      </div>
    </div>
  )
}
