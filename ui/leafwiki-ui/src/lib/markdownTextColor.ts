export function normalizeTextColor(value: string): string | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())
  if (!match) return null
  const hex = match[1].toLowerCase()
  return `#${hex.length === 3 ? Array.from(hex, (digit) => digit.repeat(2)).join('') : hex}`
}
