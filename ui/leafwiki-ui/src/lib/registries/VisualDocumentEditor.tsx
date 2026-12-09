import VisualEditor from '@/features/editor/visual/VisualEditor'
import { MarkdownImage } from '@/features/preview/MarkdownImage'
import { MarkdownPdfEmbed } from '@/features/preview/MarkdownPdfEmbed'
import MarkdownPreview from '@/features/preview/MarkdownPreview'
import { isPdfSrc } from '@/features/preview/previewHelpers'
import type { ComponentProps } from 'react'

type Props = ComponentProps<typeof VisualEditor>

const renderMarkdown: Props['renderMarkdown'] = (content, path) => (
  <MarkdownPreview content={content} path={path} enableHeadlineLinks={false} />
)

const renderImage: Props['renderImage'] = (attributes) =>
  isPdfSrc(attributes.src) ? (
    <MarkdownPdfEmbed {...attributes} />
  ) : (
    <MarkdownImage {...attributes} loading="lazy" />
  )

export default function VisualDocumentEditor(
  props: Omit<Props, 'renderMarkdown' | 'renderImage'>,
) {
  return (
    <VisualEditor
      {...props}
      renderMarkdown={renderMarkdown}
      renderImage={renderImage}
    />
  )
}
