import { indentLess, insertTab, isolateHistory } from '@codemirror/commands'
import { ensureSyntaxTree } from '@codemirror/language'
import {
  countColumn,
  EditorSelection,
  type ChangeSet,
  type ChangeSpec,
  type EditorState,
  type Line,
} from '@codemirror/state'
import type { Command, KeyBinding } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'

const tabSize = 4 // CommonMark tab stops are independent of the editor's display settings.

function listItemAt(node: SyntaxNode | null): SyntaxNode | null {
  for (; node; node = node.parent) {
    if (node.name === 'ListItem') return node
    if (node.name === 'FencedCode' || node.name === 'CodeBlock') return null
  }
  return null
}

function previousItem(item: SyntaxNode): SyntaxNode | null {
  let sibling = item.prevSibling
  while (sibling && sibling.name !== 'ListItem') sibling = sibling.prevSibling
  return sibling
}

function markerInfo(state: EditorState, item: SyntaxNode) {
  const mark = item.getChild('ListMark')!
  const line = state.doc.lineAt(mark.from)
  const start = mark.from - line.from
  const prefix = line.text.slice(0, start)
  const marker = state.sliceDoc(mark.from, mark.to)
  const gap = /^[ \t]*/.exec(line.text.slice(mark.to - line.from))![0]
  const column = countColumn(prefix, tabSize)
  const end = countColumn(prefix + marker, tabSize)
  const gapWidth = countColumn(prefix + marker + gap, tabSize) - end
  return {
    mark,
    line,
    column,
    content: end + (gapWidth >= 1 && gapWidth <= 4 ? gapWidth : 1),
    textStart: mark.to + gap.length,
  }
}

function quoteDepth(item: SyntaxNode) {
  let depth = 0
  for (let ancestor = item.parent; ancestor; ancestor = ancestor.parent) {
    if (ancestor.name === 'Blockquote') depth++
  }
  return depth
}

function quoteIndent(line: Line, quotes: number) {
  let start = 0
  for (let depth = 0; depth < quotes; depth++) {
    const marker = /^[ \t]*>[ \t]?/.exec(line.text.slice(start))
    if (!marker) return null
    start += marker[0].length
  }
  const whitespace = /^[ \t]*/.exec(line.text.slice(start))![0]
  const from = line.from + start
  const to = from + whitespace.length
  const base = countColumn(line.text, tabSize, start)
  const column = countColumn(line.text, tabSize, to - line.from)
  return { from, to, base, column }
}

function indentText(base: number, column: number) {
  let result = ''
  for (
    let stop = base + tabSize - (base % tabSize);
    stop <= column;
    stop += tabSize
  ) {
    result += '\t'
    base = stop
  }
  return result + ' '.repeat(column - base)
}

function shiftItem(
  state: EditorState,
  item: SyntaxNode,
  delta: number,
  ordinal?: number,
) {
  const marker = markerInfo(state, item)
  const text = state.sliceDoc(marker.mark.from, marker.mark.to)
  const newMarker =
    ordinal !== undefined && /^\d+[.)]$/.test(text)
      ? ordinal + text.at(-1)!
      : text
  const changes: ChangeSpec[] = []
  const quotes = quoteDepth(item)

  const firstLine = marker.line.number
  const lastLine = state.doc.lineAt(item.to).number
  for (let number = firstLine; number <= lastLine; number++) {
    // Changing 10. to 1. also changes where its continuation and child lines begin.
    const shift =
      number === firstLine ? delta : delta + newMarker.length - text.length
    if (!shift) continue
    const line = state.doc.line(number)
    const indent = quoteIndent(line, quotes)
    if (!indent || !state.sliceDoc(indent.to, line.to).trim()) continue
    const column = Math.max(indent.base, indent.column + shift)
    changes.push({
      from: indent.from,
      to: indent.to,
      insert: indentText(indent.base, column),
    })
  }

  if (newMarker !== text) {
    changes.push({
      from: marker.mark.from,
      to: marker.mark.to - 1,
      insert: newMarker.slice(0, -1),
    })
  }
  return changes
}

function startNumber(state: EditorState, item: SyntaxNode) {
  const mark = item.getChild('ListMark')!
  return Number(state.sliceDoc(mark.from, mark.to - 1))
}

function renumberAfterRemoval(state: EditorState, item: SyntaxNode) {
  if (item.parent?.name !== 'OrderedList') return []
  const siblings = item.parent.getChildren('ListItem')
  const index = siblings.findIndex(({ from }) => from === item.from)
  const start = startNumber(state, siblings[0]) + index
  return siblings
    .slice(index + 1)
    .flatMap((following, offset) =>
      shiftItem(state, following, 0, start + offset),
    )
}

function shiftListItems(
  state: EditorState,
  outdent: boolean,
  keyboardDelete = false,
) {
  const tree = ensureSyntaxTree(state, state.doc.length)
  if (!tree) return null

  const items = new Map<number, SyntaxNode>()
  for (const range of state.selection.ranges) {
    const firstLine = state.doc.lineAt(range.from).number
    const lastLine = state.doc.lineAt(
      range.empty ? range.to : range.to - 1,
    ).number
    for (let number = firstLine; number <= lastLine; number++) {
      const line = state.doc.line(number)
      if (!line.text.trim() && firstLine !== lastLine) continue
      const item = listItemAt(tree.resolveInner(line.to, -1))
      if (!item || item.to <= line.from) return null
      const { mark, line: markerLine } = markerInfo(state, item)
      if (!keyboardDelete && mark.to === markerLine.to) return null
      items.set(mark.from, item)
    }
  }
  if (!items.size) return null

  // A selected parent takes its nested list and continuation paragraphs with it.
  const roots = [...items.values()]
    .filter((item) => {
      for (let parent = item.parent; parent; parent = parent.parent)
        if (
          parent.name === 'ListItem' &&
          items.has(markerInfo(state, parent).mark.from)
        )
          return false
      return true
    })
    .sort((a, b) => a.from - b.from)

  const runs: SyntaxNode[][] = []
  for (const item of roots) {
    const run = runs.at(-1)
    if (run && previousItem(item)?.from === run.at(-1)!.from) run.push(item)
    else runs.push([item])
  }

  const changes: ChangeSpec[] = []
  const moves: {
    from: number
    to: number
    destination: number
    offset: number
    mapping: ChangeSet
  }[] = []
  const destinations = new Map<number, string>()

  for (const run of runs) {
    const first = run[0]
    const listName = first.parent!.name
    const marker = markerInfo(state, first)
    const owner = outdent ? first.parent?.parent : previousItem(first)
    if (!owner) return null
    if (outdent && owner.name !== 'ListItem') continue
    const parent = markerInfo(state, owner)
    const finalBlock = owner.lastChild
    const adjacentItems =
      !outdent && finalBlock?.name === listName
        ? finalBlock.getChildren('ListItem')
        : []
    const adjacentChild = adjacentItems[0]
    const existingChild =
      adjacentChild ??
      (!outdent ? owner.getChild(listName)?.getChild('ListItem') : null)
    const tabStop = marker.column + tabSize - (marker.column % tabSize)
    const target = outdent
      ? parent.column
      : existingChild
        ? markerInfo(state, existingChild).column
        : Math.min(parent.content + 3, Math.max(parent.content, tabStop))
    const childStart =
      listName === 'OrderedList' &&
      adjacentChild &&
      listDelimiter(state, adjacentChild) === listDelimiter(state, first)
        ? startNumber(state, adjacentChild) + adjacentItems.length
        : 1
    const shifted = run.flatMap((item, offset) =>
      shiftItem(
        state,
        item,
        target - markerInfo(state, item).column,
        !outdent && listName === 'OrderedList'
          ? childStart + offset
          : undefined,
      ),
    )
    if (!outdent) {
      changes.push(...shifted)
      continue
    }

    const from = marker.line.from
    const to = state.doc.lineAt(run.at(-1)!.to).to
    const destination = state.doc.lineAt(owner.to).to
    const differentList =
      state.sliceDoc(marker.mark.to - 1, marker.mark.to) !==
      state.sliceDoc(parent.mark.to - 1, parent.mark.to)
    if (from === parent.line.from) continue
    const next = run.at(-1)!.nextSibling
    if (
      keyboardDelete &&
      first.parent?.name === 'OrderedList' &&
      !previousItem(first) &&
      next?.name === 'ListItem'
    ) {
      const previous = state.doc.line(marker.line.number - 1)
      const prefix = quoteIndent(previous, quoteDepth(first))
      // Keep a custom non-1 start from becoming text in the owner's paragraph.
      if (
        prefix &&
        state.sliceDoc(prefix.to, previous.to).trim() &&
        startNumber(state, first) !== 1
      ) {
        const blank = state.sliceDoc(previous.from, prefix.from).trimEnd()
        changes.push({ from, insert: blank + '\n' })
      }
    }
    if (keyboardDelete) changes.push(...renumberAfterRemoval(state, first))
    if (destination === to) {
      changes.push(...shifted)
      if (differentList) {
        changes.unshift({ from, insert: '\n' })
        if (to < state.doc.length) changes.push({ from: to, insert: '\n' })
      }
      continue
    }

    // The outer item can have other nested items or paragraphs after this run.
    // Move the lifted items past that content so it stays with its original parent.
    const mapping = state.changes(shifted)
    const text = mapping
      .apply(state.doc)
      .sliceString(mapping.mapPos(from, -1), mapping.mapPos(to, 1))
    const earlier = destinations.get(destination) ?? ''
    const separator = differentList ? '\n\n' : '\n'
    destinations.set(destination, earlier + separator + text)
    changes.push({ from, to: to + 1 })
    moves.push({
      from,
      to,
      destination,
      offset: earlier.length + separator.length,
      mapping,
    })
  }
  for (const [from, insert] of destinations) changes.push({ from, insert })
  return { changes, moves }
}

function changeListIndent(outdent: boolean, keyboardDelete = false): Command {
  return (view) => {
    const { state } = view
    if (state.readOnly) return false
    const result = shiftListItems(state, outdent, keyboardDelete)
    if (!result)
      return keyboardDelete ? false : (outdent ? indentLess : insertTab)(view)
    if (result.changes.length) {
      const changes = state.changes(result.changes)
      const mapPos = (position: number) => {
        const move = result.moves.find(
          ({ from, to }) => position >= from && position <= to,
        )
        if (!move) return changes.mapPos(position, 1)
        return (
          changes.mapPos(move.destination, -1) +
          move.offset +
          move.mapping.mapPos(position, 1) -
          move.mapping.mapPos(move.from, -1)
        )
      }
      view.dispatch(
        state.update({
          changes,
          annotations: isolateHistory.of('full'),
          selection: result.moves.length
            ? EditorSelection.create(
                state.selection.ranges.map((range) =>
                  EditorSelection.range(
                    mapPos(range.anchor),
                    mapPos(range.head),
                  ),
                ),
                state.selection.mainIndex,
              )
            : undefined,
          scrollIntoView: true,
          userEvent: keyboardDelete ? 'delete.backward' : 'input.indent',
        }),
      )
    }
    return true
  }
}

const outdentOnBackspace = changeListIndent(true, true)

function listDelimiter(state: EditorState, item: SyntaxNode) {
  const mark = item.getChild('ListMark')!
  return state.sliceDoc(mark.to - 1, mark.to)
}

function alternateListMarkers(state: EditorState, first: SyntaxNode) {
  const current = listDelimiter(state, first)
  const alternate =
    first.parent?.name === 'OrderedList'
      ? current === '.'
        ? ')'
        : '.'
      : current === '-'
        ? '+'
        : '-'
  const changes: ChangeSpec[] = []
  for (let item: SyntaxNode | null = first; item; item = item.nextSibling) {
    if (item.name !== 'ListItem') continue
    const mark = item.getChild('ListMark')!
    changes.push({ from: mark.to - 1, to: mark.to, insert: alternate })
  }
  return changes
}

const backspaceListItem: Command = (view) => {
  const { state } = view
  const { main, ranges } = state.selection
  if (state.readOnly || view.composing || ranges.length !== 1 || !main.empty)
    return false
  const line = state.doc.lineAt(main.head)
  const tree = ensureSyntaxTree(state, state.doc.length)
  const item = tree && listItemAt(tree.resolveInner(main.head, -1))
  if (!item?.parent) return false
  const marker = markerInfo(state, item)
  if (marker.line.number !== line.number) return false
  const firstBlock = marker.mark.nextSibling
  const taskMarker = firstBlock?.getChild('TaskMarker')
  const prefixEnd = taskMarker?.to ?? marker.mark.to
  const textStart = taskMarker
    ? taskMarker.to +
      (/^[ \t]*/.exec(state.sliceDoc(taskMarker.to, line.to))?.[0].length ?? 0)
    : marker.textStart
  if (main.head < prefixEnd || main.head > textStart) return false

  if (item.parent.parent?.name === 'ListItem') return outdentOnBackspace(view)

  // Remove the whole prefix. Blank lines keep the new paragraph independent
  // from its neighboring list items, including those whose marker isn't "1.".
  const quotes = quoteDepth(item)
  const prefix = quoteIndent(line, quotes)
  if (!prefix) return false
  const blank = state.sliceDoc(line.from, prefix.from).trimEnd()
  const hasContent = (number: number) => {
    if (number < 1 || number > state.doc.lines) return false
    const other = state.doc.line(number)
    const indent = quoteIndent(other, quotes)
    return indent && state.sliceDoc(indent.to, other.to).trim()
  }
  const changes: ChangeSpec[] = []
  const separateBefore = (number: number) => {
    if (hasContent(number - 1))
      changes.push({ from: state.doc.line(number).from, insert: blank + '\n' })
  }
  const emptyLine = textStart === line.to
  if (!emptyLine) separateBefore(line.number)
  const contentStart =
    firstBlock?.name === 'CodeBlock' && firstBlock.from === marker.textStart
      ? marker.mark.to + 1
      : textStart
  changes.push({ from: marker.mark.from, to: contentStart })

  const lastLine = state.doc.lineAt(item.to)
  const width = marker.content - marker.column
  for (let number = line.number + 1; number <= lastLine.number; number++) {
    const current = state.doc.line(number)
    const indent = quoteIndent(current, quotes)
    if (!indent || !state.sliceDoc(indent.to, current.to).trim()) continue
    changes.push({
      from: indent.from,
      to: indent.to,
      insert: indentText(
        indent.base,
        Math.max(indent.base, indent.column - width),
      ),
    })
  }

  for (let block = item.firstChild; block; block = block.nextSibling) {
    if (block.name === 'ListMark') continue
    const start = state.doc.lineAt(block.from).number
    if (start > line.number) separateBefore(start)
  }
  if (
    (!emptyLine || lastLine.number > line.number) &&
    hasContent(lastLine.number + 1)
  )
    changes.push({ from: lastLine.to, insert: '\n' + blank })

  // A blank line does not stop two lists with the same marker from merging.
  // A blank row inside an ordered list already continues its corrected sequence.
  const delimiter = listDelimiter(state, item)
  const listType = item.parent.name
  const lastBlock = item.lastChild
  const firstNestedItem =
    firstBlock?.name === listType ? firstBlock.getChild('ListItem') : null
  const lastNestedItem =
    lastBlock?.name === listType ? lastBlock.getChild('ListItem') : null
  const flipFirst =
    firstNestedItem &&
    previousItem(item) &&
    listDelimiter(state, firstNestedItem) === delimiter
  if (flipFirst) changes.push(...alternateListMarkers(state, firstNestedItem))
  const nextItem = item.nextSibling
  const joinsFollowing = lastNestedItem
    ? !(flipFirst && firstNestedItem?.from === lastNestedItem.from) &&
      listDelimiter(state, lastNestedItem) === delimiter
    : listType !== 'OrderedList' &&
      emptyLine &&
      lastLine.number === line.number &&
      previousItem(item)
  if (nextItem?.name === 'ListItem' && joinsFollowing)
    changes.push(...alternateListMarkers(state, nextItem))
  changes.push(...renumberAfterRemoval(state, item))

  const edit = state.changes(changes)
  view.dispatch({
    changes: edit,
    annotations: isolateHistory.of('full'),
    selection: { anchor: edit.mapPos(main.head, -1) },
    scrollIntoView: true,
    userEvent: 'delete.backward',
  })
  return true
}

export const listBackspaceKeyBinding: KeyBinding = {
  key: 'Backspace',
  run: backspaceListItem,
}

export const tabIndentKeyBinding: KeyBinding = {
  key: 'Tab',
  run: changeListIndent(false),
  shift: changeListIndent(true),
}
