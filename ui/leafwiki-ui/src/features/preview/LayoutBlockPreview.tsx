import type { LayoutValue } from '../collaboration/LayoutBlockSource'
import { ColumnsBlockPreview } from './ColumnsBlockPreview'
import { MediaBlockPreview } from './MediaBlockPreview'
import { SubpagesBlockPreview } from './SubpagesBlockPreview'

export function LayoutBlockPreview({
  value,
  path,
  resolveAssetUrl,
  line,
}: {
  value: LayoutValue
  path?: string
  resolveAssetUrl?: (src: string) => string
  line?: string
}) {
  return (
    <div data-line={line} data-layout-block={value.kind}>
      {value.kind === 'subpages' ? (
        <SubpagesBlockPreview path={path} />
      ) : value.kind === 'columns' ? (
        <ColumnsBlockPreview
          value={value}
          path={path}
          resolveAssetUrl={resolveAssetUrl}
        />
      ) : (
        <MediaBlockPreview
          value={value}
          path={path}
          resolveAssetUrl={resolveAssetUrl}
        />
      )}
    </div>
  )
}
