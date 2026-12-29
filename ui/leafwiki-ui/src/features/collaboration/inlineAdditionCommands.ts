import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  CalendarDays,
  ChevronRightSquare,
  Lightbulb,
  Minus,
  Smile,
  Tag,
} from 'lucide-react'
import type { EditorState } from 'prosemirror-state'
import { canInsertToken } from './inlineTokenCommands'
import { canInsertStructured } from './StructuredBlockCommands'

export const additionIcons = {
  divider: Minus,
  callout: Lightbulb,
  toggle: ChevronRightSquare,
  status: Tag,
  emoji: Smile,
  date: CalendarDays,
}
export type Addition = keyof typeof additionIcons
export const additions = Object.keys(additionIcons) as Addition[]
export const additionLabel = (kind: Addition) =>
  kind === 'callout' || kind === 'toggle' || kind === 'divider'
    ? (`structured.${kind}` as const)
    : (`tokens.${kind}` as const)

export function available(state: EditorState, kind: Addition) {
  return kind === 'divider' || kind === 'callout' || kind === 'toggle'
    ? canInsertStructured(state)
    : canInsertToken(state, kind)
}

export const alignIcons = {
  left: AlignLeft,
  center: AlignCenter,
  right: AlignRight,
}
export type Alignment = keyof typeof alignIcons
