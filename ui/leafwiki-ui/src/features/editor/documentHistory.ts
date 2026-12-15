export type HistoryDirection = 'undo' | 'redo'

type HistoryCursor = {
  hasNext(): boolean
  next(): string | undefined
}

export type NativeDocumentHistory = Partial<
  Record<HistoryDirection, HistoryCursor>
>

export type DocumentHistoryBridge = {
  canRestore(direction: HistoryDirection): boolean
  restore(direction: HistoryDirection): boolean
  clearRedo(): void
}

// An inactive editor can replay its native transactions against an immutable
// state, without retaining a view or serializing every revision on mode change.
export function historyCursor<State>(
  initial: State,
  depth: (state: State) => number,
  advance: (state: State) => State | undefined,
  markdown: (state: State) => string,
): HistoryCursor | undefined {
  if (!depth(initial)) return undefined
  let state: State | undefined = initial
  return {
    hasNext: () => state !== undefined && depth(state) > 0,
    next() {
      if (state === undefined) return undefined
      state = advance(state)
      if (state === undefined) return undefined
      try {
        return markdown(state)
      } catch {
        // A transient native state (such as an IME intermediate) need not have
        // a Markdown representation. Keep replaying the surrounding history.
        return undefined
      }
    },
  }
}

export class DocumentHistory {
  private readonly stacks: Record<HistoryDirection, HistoryCursor[]> = {
    undo: [],
    redo: [],
  }

  capture(history?: NativeDocumentHistory) {
    this.add('undo', history?.undo)
    this.add('redo', history?.redo)
  }

  canRestore(direction: HistoryDirection) {
    return this.stacks[direction].some((cursor) => cursor.hasNext())
  }

  reset() {
    this.stacks.undo.length = 0
    this.clearRedo()
  }

  clearRedo() {
    this.stacks.redo.length = 0
  }

  restore(
    direction: HistoryDirection,
    current: string,
    native?: NativeDocumentHistory,
  ) {
    const stack = this.stacks[direction]
    while (stack.length) {
      const cursor = stack[stack.length - 1]
      const next = cursor.hasNext() ? cursor.next() : undefined
      if (!cursor.hasNext()) stack.pop()
      // Visual-only empty blocks and selection changes can have the same source.
      if (next === undefined || next === current) continue
      const opposite = direction === 'undo' ? 'redo' : 'undo'
      this.add(opposite, native?.[opposite])
      let previous: string | undefined = current
      this.add(opposite, {
        hasNext: () => previous !== undefined,
        next() {
          const source = previous
          previous = undefined
          return source
        },
      })
      return next
    }
  }

  private add(direction: HistoryDirection, cursor?: HistoryCursor) {
    if (!cursor?.hasNext()) return
    const stack = this.stacks[direction]
    stack.push(cursor)
    // Bound the number of retained editor states across repeated mode changes.
    if (stack.length > 100) stack.shift()
  }
}
