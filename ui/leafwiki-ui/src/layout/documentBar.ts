import { createContext, useLayoutEffect, useState, type RefObject } from 'react'

// Measure the fixed-width region, never the buttons we are about to move.
// A wide desktop with a resized sidebar can have less room than a phone.
type Density = 'full' | 'compact' | 'narrow' | 'small'

export const DocumentBar = createContext<Density>('full')

// The portal mounts only while a document is open. Mark its workspace
// directly so changing a paragraph never invalidates the whole workspace.
export function attachDocumentBar(node: HTMLDivElement | null) {
  const workspace = node?.closest('.app-layout__workspace')
  if (!workspace) return
  workspace.setAttribute('data-document-bar', '')
  return () => workspace.removeAttribute('data-document-bar')
}

export function useBarDensity(header: RefObject<HTMLElement | null>) {
  const [density, setDensity] = useState<Density>('full')
  useLayoutEffect(() => {
    const element = header.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      const rem = parseFloat(
        getComputedStyle(document.documentElement).fontSize,
      )
      const width = entry.contentRect.width / rem
      setDensity(
        width >= 46
          ? 'full'
          : width >= 32
            ? 'compact'
            : width >= 23
              ? 'narrow'
              : 'small',
      )
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [header])
  return density
}
