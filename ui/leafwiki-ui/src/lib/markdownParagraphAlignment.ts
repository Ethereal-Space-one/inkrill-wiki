import type { RootContent } from 'mdast'

// Only the two exact, adjacent metadata comments belong to the preceding
// paragraph or heading. Never interpolate user-supplied CSS in either view.
export function alignmentMarker(align: 'center' | 'right') {
  return `<!-- inkrill:align=${align} -->`
}

export function parseAlignmentMarker(value: string) {
  if (value === alignmentMarker('center')) return 'center'
  if (value === alignmentMarker('right')) return 'right'
  return null
}

export function markdownAlignment(block: RootContent, next?: RootContent) {
  if (
    (block.type !== 'paragraph' && block.type !== 'heading') ||
    next?.type !== 'html' ||
    !block.position ||
    !next.position ||
    next.position.start.line !== block.position.end.line + 1
  )
    return null
  return parseAlignmentMarker(next.value)
}
