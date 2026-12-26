export type DiffLine = {
  kind: 'context' | 'added' | 'removed'
  value: string
  oldLineNumber: number | null
  newLineNumber: number | null
}

export type DiffSummary = {
  addedLines: number
  removedLines: number
}

// Limit the quadratic work to 16 MiB of table storage.
const MAX_LCS_CELLS = 4_000_000

// On equal-length LCS branches a removal is emitted before an addition.
export function buildLineDiff(
  baseContent: string,
  targetContent: string,
): {
  lines: DiffLine[]
  summary: DiffSummary
  tooLarge?: true
} {
  const baseLines = baseContent.split('\n')
  const targetLines = targetContent.split('\n')
  const sharedLimit = Math.min(baseLines.length, targetLines.length)
  let prefix = 0
  let suffix = 0

  if ((baseLines.length + 1) * (targetLines.length + 1) > MAX_LCS_CELLS) {
    // Large documents often have only a small changed range. Trim both
    // unchanged ends before deciding whether to build the exact LCS table.
    while (prefix < sharedLimit && baseLines[prefix] === targetLines[prefix])
      prefix += 1
    while (
      prefix + suffix < sharedLimit &&
      baseLines[baseLines.length - 1 - suffix] ===
        targetLines[targetLines.length - 1 - suffix]
    )
      suffix += 1
  }

  const rows = baseLines.length - prefix - suffix
  const cols = targetLines.length - prefix - suffix
  if ((rows + 1) * (cols + 1) > MAX_LCS_CELLS)
    return {
      lines: [],
      summary: { addedLines: 0, removedLines: 0 },
      tooLarge: true,
    }

  const matrix = new Uint32Array((rows + 1) * (cols + 1))

  const index = (row: number, col: number) => row * (cols + 1) + col

  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let col = cols - 1; col >= 0; col -= 1) {
      if (baseLines[prefix + row] === targetLines[prefix + col]) {
        matrix[index(row, col)] = matrix[index(row + 1, col + 1)] + 1
      } else {
        matrix[index(row, col)] = Math.max(
          matrix[index(row + 1, col)],
          matrix[index(row, col + 1)],
        )
      }
    }
  }

  const lines: DiffLine[] = []
  let row = 0
  let col = 0
  for (let i = 0; i < prefix; i += 1) {
    lines.push({
      kind: 'context',
      value: baseLines[i],
      oldLineNumber: i + 1,
      newLineNumber: i + 1,
    })
  }
  let oldLineNumber = prefix + 1
  let newLineNumber = prefix + 1
  let addedLines = 0
  let removedLines = 0

  while (row < rows && col < cols) {
    if (baseLines[prefix + row] === targetLines[prefix + col]) {
      lines.push({
        kind: 'context',
        value: baseLines[prefix + row],
        oldLineNumber,
        newLineNumber,
      })
      row += 1
      col += 1
      oldLineNumber += 1
      newLineNumber += 1
      continue
    }

    if (matrix[index(row + 1, col)] >= matrix[index(row, col + 1)]) {
      lines.push({
        kind: 'removed',
        value: baseLines[prefix + row],
        oldLineNumber,
        newLineNumber: null,
      })
      row += 1
      oldLineNumber += 1
      removedLines += 1
      continue
    }

    lines.push({
      kind: 'added',
      value: targetLines[prefix + col],
      oldLineNumber: null,
      newLineNumber,
    })
    col += 1
    newLineNumber += 1
    addedLines += 1
  }

  while (row < rows) {
    lines.push({
      kind: 'removed',
      value: baseLines[prefix + row],
      oldLineNumber,
      newLineNumber: null,
    })
    row += 1
    oldLineNumber += 1
    removedLines += 1
  }

  while (col < cols) {
    lines.push({
      kind: 'added',
      value: targetLines[prefix + col],
      oldLineNumber: null,
      newLineNumber,
    })
    col += 1
    newLineNumber += 1
    addedLines += 1
  }

  for (let i = 0; i < suffix; i += 1) {
    lines.push({
      kind: 'context',
      value: baseLines[prefix + rows + i],
      oldLineNumber: oldLineNumber + i,
      newLineNumber: newLineNumber + i,
    })
  }

  return {
    lines,
    summary: { addedLines, removedLines },
  }
}

/** Adjacent insertions and removals are one change, including replacements. */
export function changedRanges(lines: DiffLine[]) {
  const ranges: Array<{ start: number; end: number }> = []
  lines.forEach(({ kind }, index) => {
    if (kind === 'context') return
    const previous = ranges.at(-1)
    if (previous?.end === index) previous.end++
    else ranges.push({ start: index, end: index + 1 })
  })
  return ranges
}
