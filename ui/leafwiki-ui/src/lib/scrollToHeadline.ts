import { headlineTarget } from './headlineTarget'

type ScrollToHeadlineOptions = {
  behavior?: ScrollBehavior
  waitForStableLayout?: boolean
}

export function scrollToHeadlineHash(
  hash: string,
  {
    behavior = 'smooth',
    waitForStableLayout = true,
  }: ScrollToHeadlineOptions = {},
): () => void {
  const contentContainer = document.getElementById(
    'scroll-container',
  ) as HTMLElement | null
  if (!contentContainer) return () => {}

  const raw = hash.substring(1)
  let id = raw
  try {
    id = decodeURIComponent(raw)
  } catch {
    // A malformed fragment can still match an unencoded HTML ID.
  }

  function scroll() {
    const target = headlineTarget(id)
    if (!target) return false
    history.replaceState(history.state, '', hash)
    target.scrollIntoView({ behavior, block: 'start' })
    return true
  }

  if (!waitForStableLayout) {
    scroll()
    return () => {}
  }

  // The live editor can mount after the page data arrives. Wait for both
  // its heading and a stable layout, but never undo a newer TOC selection.
  const initialUrl = window.location.href
  let lastHeight = contentContainer.scrollHeight
  let stableFor = 0
  let elapsed = 0
  const timer = window.setInterval(() => {
    if (window.location.href !== initialUrl) {
      window.clearInterval(timer)
      return
    }
    const height = contentContainer.scrollHeight
    stableFor = height === lastHeight ? stableFor + 250 : 0
    lastHeight = height
    elapsed += 250
    const expired = elapsed >= 3000
    if (stableFor < 500 && !expired) return
    if (scroll() || expired) window.clearInterval(timer)
  }, 250)
  return () => window.clearInterval(timer)
}
