import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react'
import { Children, isValidElement, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  getSemanticShoutoutTitle,
  type SemanticAlertKind,
} from './previewHelpers'
import './MarkdownShoutout.css'

const icons = {
  info: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  error: CircleAlert,
}

// The editor writes an optional title as its own bold paragraph. Retain
// the original Markdown children, including inline links and line numbers.
function isTitle(block: ReactNode) {
  if (!isValidElement<{ children?: ReactNode }>(block) || block.type !== 'p')
    return false
  const parts = Children.toArray(block.props.children)
  return (
    parts.length === 1 && isValidElement(parts[0]) && parts[0].type === 'strong'
  )
}

export function MarkdownShoutout({
  kind,
  blocks,
}: {
  kind: string
  blocks: ReactNode[]
}) {
  const { t } = useTranslation('editor')
  const fallback = getSemanticShoutoutTitle(kind)
  if (!fallback)
    return <div className="markdown-shoutout__content">{blocks}</div>
  const tone = kind as SemanticAlertKind
  const Icon = icons[tone]
  const label = t(`structured.${tone}`, { defaultValue: fallback })
  const custom = blocks.length > 1 && isTitle(blocks[0])
  return (
    <>
      <div className="markdown-shoutout__title">
        <Icon
          className="size-4 shrink-0"
          role="img"
          aria-label={label}
          aria-hidden={!custom}
        />
        {custom ? blocks[0] : label}
      </div>
      <div className="markdown-shoutout__content">
        {custom ? blocks.slice(1) : blocks}
      </div>
    </>
  )
}
