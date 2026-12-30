import {
  readColumnsBlock,
  writeColumnsBlock,
  type ColumnsBlockValue,
} from './ColumnsBlockSource'
import {
  readMediaBlock,
  writeMediaBlock,
  type MediaBlockValue,
} from './MediaBlockSource'

export type LayoutValue =
  ColumnsBlockValue | MediaBlockValue | { kind: 'subpages' }

// Only a placeholder goes into Markdown. A list of titles from the author's
// tree could reveal inaccessible children and quickly go out of date.
const children = ':::inkrill-subpages\n<!-- children -->\n:::'

export function readLayoutBlock(source: string): LayoutValue | undefined {
  if (source === children) return { kind: 'subpages' }
  if (source.startsWith(':::inkrill-columns ')) return readColumnsBlock(source)
  if (source.startsWith(':::inkrill-')) return readMediaBlock(source)
}

export function writeLayoutBlock(value: LayoutValue) {
  if (value.kind === 'subpages') return children
  if (value.kind === 'columns') return writeColumnsBlock(value)
  return writeMediaBlock(value)
}
