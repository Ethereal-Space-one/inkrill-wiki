import {
  TableProperties,
  Sigma,
  Network,
  Workflow,
  ChartNoAxesCombined,
  MessagesSquare,
  AlignCenter,
  AlignLeft,
  AlignRight,
  CalendarDays,
  Columns2,
  ListTree,
  GalleryHorizontal,
  Film,
  ChevronRightSquare,
  Lightbulb,
  Minus,
  Smile,
  Tag,
} from 'lucide-react'
import type { EditorState } from 'prosemirror-state'
import { isDiagramKind } from './DiagramSource'
import { canInsertEquation } from './EquationSource'
import { canInsertToken } from './inlineTokenCommands'
import { canInsertStructured } from './StructuredBlockCommands'

export const additionIcons = {
  divider: Minus,
  columns: Columns2,
  subpages: ListTree,
  smartsheet: TableProperties,
  callout: Lightbulb,
  toggle: ChevronRightSquare,
  status: Tag,
  emoji: Smile,
  date: CalendarDays,
  carousel: GalleryHorizontal,
  video: Film,
  equation: Sigma,
  mindmap: Network,
  mermaid: ChartNoAxesCombined,
  flowchart: Workflow,
  plantuml: MessagesSquare,
}
export type Addition = keyof typeof additionIcons
export const additions = Object.keys(additionIcons) as Addition[]
export function isAddition(action: string): action is Addition {
  return Object.hasOwn(additionIcons, action)
}

export function additionLabel(kind: Addition) {
  if (kind === 'date' || kind === 'status' || kind === 'emoji')
    return `tokens.${kind}` as const
  if (kind === 'callout' || kind === 'toggle' || kind === 'divider')
    return `structured.${kind}` as const
  if (kind === 'smartsheet') return 'smartSheet.label'
  if (kind === 'equation') return 'equation.label'
  if (isDiagramKind(kind)) return `diagrams.${kind}` as const
  return `layoutBlocks.${kind}` as const
}

export function available(state: EditorState, kind: Addition) {
  if (kind === 'equation') return canInsertEquation(state)
  return kind === 'emoji' || kind === 'status' || kind === 'date'
    ? canInsertToken(state, kind)
    : canInsertStructured(state)
}

export const alignIcons = {
  left: AlignLeft,
  center: AlignCenter,
  right: AlignRight,
}
export type Alignment = keyof typeof alignIcons
