import { useLayoutEffect } from 'react'
import { readingPositions } from './navigationStorage'
import { MIN_SEARCH_QUERY_LENGTH } from './scrollToSearchQuery'

const DEFAULT_SCROLL_CONTAINER_ID = 'scroll-container'
const SCROLL_STORAGE_PREFIX = 'scroll:visit:'

export function useScrollRestoration(
  restorationKey: string,
  isLoading: boolean,
  containerId: string = DEFAULT_SCROLL_CONTAINER_ID,
) {
  useLayoutEffect(() => {
    // if hash is present, do not restore scroll position
    const hash = window.location.hash
    if (hash) return

    // Search result navigation (?q=) scrolls to the first match instead.
    const searchQuery = (
      new URLSearchParams(window.location.search).get('q') ?? ''
    ).trim()
    if (searchQuery.length >= MIN_SEARCH_QUERY_LENGTH) return

    if (isLoading) return

    const el = document.getElementById(containerId)
    const stored = readingPositions.getItem(
      `${SCROLL_STORAGE_PREFIX}${restorationKey}`,
    )

    if (el) {
      const frame = requestAnimationFrame(() => {
        el.scrollTo({
          top: stored === null ? 0 : Number.parseInt(stored, 10) || 0,
          behavior: 'auto',
        })
      })
      return () => cancelAnimationFrame(frame)
    }
  }, [containerId, isLoading, restorationKey])

  useLayoutEffect(() => {
    // if hash is present, do not restore scroll position
    const hash = window.location.hash
    if (hash) return

    const searchQuery = (
      new URLSearchParams(window.location.search).get('q') ?? ''
    ).trim()
    if (searchQuery.length >= MIN_SEARCH_QUERY_LENGTH) return

    const el = document.getElementById(containerId)
    if (!el) return

    // Removing the previous article can clamp scrollTop to zero before
    // cleanup. Remember the last scroll while that visit is still visible.
    let top = el.scrollTop
    const remember = () => {
      top = el.scrollTop
    }
    el.addEventListener('scroll', remember, { passive: true })
    return () => {
      el.removeEventListener('scroll', remember)
      readingPositions.setItem(
        `${SCROLL_STORAGE_PREFIX}${restorationKey}`,
        String(top),
      )
    }
  }, [containerId, restorationKey])
}
