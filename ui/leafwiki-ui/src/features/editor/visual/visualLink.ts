import type { EditorState } from 'prosemirror-state'
import { visualSchema } from './model'
import { isVisualActionAvailable } from './visualCommands'
import { sharedInlineMarks } from './visualInlineInput'
import { safeVisualUrl } from './visualInput'

const { marks } = visualSchema

export function selectedLinkHref({ doc, selection }: EditorState) {
  const { from, to } = selection
  return marks.link.isInSet(sharedInlineMarks(doc, from, to))?.attrs.href
}

export function visualLink(state: EditorState, text: string, href: string) {
  if (
    !isVisualActionAvailable(state, 'link') ||
    !text.trim() ||
    !safeVisualUrl(href, ['http:', 'https:', 'mailto:'])
  )
    return null
  const { from, to } = state.selection
  const commonMarks = sharedInlineMarks(state.doc, from, to)
  const previousLink = marks.link.isInSet(commonMarks)
  const mark =
    previousLink?.attrs.href === href.trim()
      ? previousLink
      : marks.link.create({
          href: href.trim(),
          title: previousLink?.attrs.title,
        })
  const tr = state.tr
  if (from !== to && state.doc.textBetween(from, to, '\n') === text) {
    tr.removeMark(from, to, marks.link).addMark(from, to, mark)
  } else {
    const styles = commonMarks.filter((style) => style.type !== marks.link)
    tr.replaceSelectionWith(visualSchema.text(text, [...styles, mark]), false)
  }
  return tr.scrollIntoView()
}
