import { decodeSearchText } from './decodeSearchText'
import { Fragment } from 'react'

type HighlightedSearchMarkupProps = {
  text: string
}

const highlightTagPattern = /(<\/?b>)/

export default function HighlightedSearchTitle({
  text,
}: HighlightedSearchMarkupProps) {
  let insideHighlight = false

  return text.split(highlightTagPattern).map((part, index) => {
    if (part === '<b>') {
      insideHighlight = true
      return null
    }

    if (part === '</b>') {
      insideHighlight = false
      return null
    }

    if (part === '') {
      return null
    }

    const text = decodeSearchText(part)

    if (insideHighlight) {
      return <b key={`title-part-${index}`}>{text}</b>
    }

    return <Fragment key={`title-part-${index}`}>{text}</Fragment>
  })
}
