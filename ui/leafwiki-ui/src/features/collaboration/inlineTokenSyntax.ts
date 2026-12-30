// Keep the visible label usable in Markdown readers outside InkRill. Only
// these complete, reserved fragments are badges, never paths or prefix hits.
export const tokenColors = [
  'gray',
  'blue',
  'green',
  'orange',
  'red',
  'purple',
] as const
export type TokenColor = (typeof tokenColors)[number]
export type InlineToken =
  { kind: 'status'; color: TokenColor } | { kind: 'date'; date: string }
export type TokenKind = InlineToken['kind'] | 'emoji'

export function isTokenDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) return false
  const day = new Date(date + 'T00:00:00Z')
  return (
    Number.isFinite(day.valueOf()) && day.toISOString().slice(0, 10) === date
  )
}

export function parseInlineToken(href: string): InlineToken | undefined {
  if (!href.startsWith('#inkrill-')) return
  const color = tokenColors.find((name) => href === '#inkrill-status-' + name)
  if (color) return { kind: 'status', color }
  if (!href.startsWith('#inkrill-date-')) return
  const date = href.slice('#inkrill-date-'.length)
  if (isTokenDate(date)) return { kind: 'date', date }
}

export function tokenAttributes(
  href: string,
): Record<string, string> | undefined {
  const token = parseInlineToken(href)
  if (!token) return
  return token.kind === 'status'
    ? { 'data-inkrill-token': 'status', 'data-token-color': token.color }
    : { 'data-inkrill-token': 'date', 'data-token-date': token.date }
}
