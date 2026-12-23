// The layout may use the same ID as a document section (e.g. scroll-container).
// Keep ordinary lookups fast and preserve non-heading links such as footnotes.
export function headlineTarget(id: string) {
  const target = document.getElementById(id)
  if (!target || target.matches('h1,h2,h3,h4,h5,h6')) return target
  return (
    document.querySelector<HTMLElement>(
      `article :is(h1,h2,h3,h4,h5,h6)[id="${CSS.escape(id)}"]`,
    ) ?? target
  )
}
