import { useEffect, useRef, useState } from 'react'
import { getSearchStatus, type IndexingStatus } from '@/lib/api/search'
import { useResyncStore } from '@/stores/resync'

// Watch only while the panel is visible. Reissue the same query once the
// running index finishes, including a rebuild initiated in another session.
export function useSearchIndex(active: boolean, request: string) {
  const rebuilding = useResyncStore((s) => s.isLoading)
  const [status, setStatus] = useState<IndexingStatus | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [revision, setRevision] = useState(0)
  const previous = useRef<IndexingStatus | null>(null)
  const retry = () => setRevision((n) => n + 1)
  useEffect(() => {
    if (!active) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    const check = async () => {
      try {
        const next = await getSearchStatus()
        if (cancelled) return
        const last = previous.current
        previous.current = next
        setStatus(next)
        setUnavailable(false)
        if (next.active) timer = setTimeout(check, 1500)
        else if (last && (last.active || last.finished_at !== next.finished_at))
          retry()
      } catch {
        if (!cancelled) {
          setUnavailable(true)
          setStatus(null)
        }
      }
    }
    void check()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [active, request, rebuilding, revision])
  return {
    status,
    unavailable,
    revision,
    retry,
    building: rebuilding || !!status?.active,
  }
}
