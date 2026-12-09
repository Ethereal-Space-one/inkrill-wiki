type FenceState = {
  marker: '`' | '~'
  length: number
  indentShift: number
}

type ListContext = {
  effectiveIndent: number
  rawIndent: number
  contentIndent: number
}

type ParsedListLine = {
  containerPrefix: string
  indent: string
  listMarker: string
  spacing: string
}

type ParsedLinePrefix = {
  containerPrefix: string
  quoteDepth: number
  indent: number
}

const fencePattern =
  /^(?<containerPrefix>(?: {0,3}>[ \t]?)*)(?<indent> *)(?<marker>`{3,}|~{3,})(?<rest>.*)$/
const listPattern =
  /^(?<containerPrefix>(?: {0,3}>[ \t]?)*)(?<indent> *)(?<listMarker>(?:[-+*])|(?:\d{1,9}[.)]))(?<spacing>[ \t]+)/
const linePrefixPattern = /^(?<containerPrefix>(?: {0,3}>[ \t]?)*)(?<indent> *)/

function quoteDepth(prefix: string) {
  return prefix.match(/>/g)?.length ?? 0
}

function closeQuotes(listContexts: Map<number, ListContext[]>, depth: number) {
  for (const level of listContexts.keys()) {
    if (level > depth) listContexts.delete(level)
  }
}

function parseListLine(line: string): ParsedListLine | null {
  const match = listPattern.exec(line)
  if (!match?.groups) {
    return null
  }

  return {
    containerPrefix: match.groups.containerPrefix ?? '',
    indent: match.groups.indent ?? '',
    listMarker: match.groups.listMarker ?? '',
    spacing: match.groups.spacing ?? ' ',
  }
}

function parseLinePrefix(line: string): ParsedLinePrefix {
  const match = linePrefixPattern.exec(line)
  const containerPrefix = match?.groups?.containerPrefix ?? ''

  return {
    containerPrefix,
    quoteDepth: quoteDepth(containerPrefix),
    indent: (match?.groups?.indent ?? '').length,
  }
}

function listContentIndent({ indent, listMarker, spacing }: ParsedListLine) {
  const markerEnd = indent.length + listMarker.length
  let contentStart = markerEnd
  for (const character of spacing) {
    contentStart += character === '\t' ? 4 - (contentStart % 4) : 1
  }
  // More than four padding columns introduce indented code inside the item.
  const padding = contentStart - markerEnd
  return markerEnd + (padding > 4 ? 1 : padding)
}

function addIndent(line: string, containerPrefix: string, shift: number) {
  if (!shift) return line
  return (
    containerPrefix + ' '.repeat(shift) + line.slice(containerPrefix.length)
  )
}

function getNextFenceState(
  line: string,
  currentFence: FenceState | null,
): FenceState | null {
  const match = fencePattern.exec(line)
  if (!match?.groups) {
    return currentFence
  }

  const markerRun = match.groups.marker
  const marker = markerRun[0] as FenceState['marker']

  if (!currentFence) {
    return {
      marker,
      length: markerRun.length,
      indentShift: 0,
    }
  }

  if (
    marker !== currentFence.marker ||
    markerRun.length < currentFence.length ||
    match.groups.rest.trim() !== ''
  ) {
    return currentFence
  }

  return null
}

function normalizeContinuation(
  line: string,
  listContexts: Map<number, ListContext[]>,
): string {
  const parsedPrefix = parseLinePrefix(line)
  if (line.slice(parsedPrefix.containerPrefix.length).trim() === '') {
    closeQuotes(listContexts, parsedPrefix.quoteDepth)
    return line
  }
  let shift = 0

  for (const [containerKey, stack] of listContexts) {
    if (containerKey !== parsedPrefix.quoteDepth) {
      listContexts.delete(containerKey)
      continue
    }

    const nextStack = stack.filter(
      (context) => parsedPrefix.indent > context.rawIndent,
    )

    if (nextStack.length === 0) {
      listContexts.delete(containerKey)
      continue
    }

    listContexts.set(containerKey, nextStack)
    // The marker's content column distinguishes a child paragraph from a
    // less-indented continuation belonging to its parent.
    for (let index = nextStack.length - 1; index >= 0; index--) {
      const item = nextStack[index]
      if (parsedPrefix.indent < item.contentIndent) continue
      shift = item.effectiveIndent - item.rawIndent
      break
    }
  }

  return addIndent(line, parsedPrefix.containerPrefix, shift)
}

function normalizeListItemIndentation(
  line: string,
  listContexts: Map<number, ListContext[]>,
): string {
  const parsed = parseListLine(line)
  if (!parsed) {
    return normalizeContinuation(line, listContexts)
  }

  const rawIndent = parsed.indent.length
  const depth = quoteDepth(parsed.containerPrefix)
  closeQuotes(listContexts, depth)
  const contextStack = [...(listContexts.get(depth) ?? [])]

  while (
    contextStack.length > 0 &&
    rawIndent < contextStack[contextStack.length - 1].rawIndent
  ) {
    contextStack.pop()
  }

  // A marker-shaped line in indented code does not start a list.
  if (contextStack.length === 0 && rawIndent >= 4)
    return normalizeContinuation(line, listContexts)

  let effectiveIndent = rawIndent

  if (contextStack.length > 0) {
    const previousContext = contextStack[contextStack.length - 1]

    if (rawIndent === previousContext.rawIndent) {
      effectiveIndent = previousContext.effectiveIndent
    } else if (rawIndent > previousContext.rawIndent) {
      const indentStep = rawIndent - previousContext.rawIndent
      const minimumStep =
        previousContext.contentIndent - previousContext.rawIndent
      if (indentStep >= minimumStep + 4)
        return normalizeContinuation(line, listContexts)
      // Some exports use two spaces beneath wider markers like "1. ".
      // Leave already-valid indentation alone.
      const nestedStep =
        indentStep === 2 && indentStep < minimumStep
          ? Math.max(4, minimumStep)
          : indentStep
      effectiveIndent = previousContext.effectiveIndent + nestedStep
    }
  }

  const context = {
    rawIndent,
    effectiveIndent,
    contentIndent: listContentIndent(parsed),
  }
  if (rawIndent === contextStack.at(-1)?.rawIndent) contextStack.pop()
  contextStack.push(context)
  listContexts.set(depth, contextStack)

  return addIndent(line, parsed.containerPrefix, effectiveIndent - rawIndent)
}

export function normalizeMarkdownListIndentation(content: string) {
  const lines = content.split('\n')
  let fenceState: FenceState | null = null
  const listContexts = new Map<number, ListContext[]>()

  return lines
    .map((line) => {
      const ending = line.endsWith('\r') ? '\r' : ''
      const text = ending ? line.slice(0, -1) : line
      const activeFence = fenceState
      fenceState = getNextFenceState(text, fenceState)

      if (activeFence) {
        return (
          addIndent(
            text,
            parseLinePrefix(text).containerPrefix,
            activeFence.indentShift,
          ) + ending
        )
      }

      const normalized = normalizeListItemIndentation(text, listContexts)
      if (fenceState) fenceState.indentShift = normalized.length - text.length
      return normalized + ending
    })
    .join('\n')
}
