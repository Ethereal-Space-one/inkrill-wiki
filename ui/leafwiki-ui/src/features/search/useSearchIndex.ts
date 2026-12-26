import { useEffect, useEffectEvent, useState } from 'react'
import { getSearchStatus, type IndexingStatus } from '@/lib/api/search'
import { useResyncStore } from '@/stores/resync'

// A status lookup belongs to the request that started it. Poll only while
// visible and rerun the same search after the current rebuild finishes.
export function useSearchIndex(enabled: boolean, request: object | number) {
  const rebuilding = useResyncStore((s) => s.isLoading && s.phase !== 'pull')
  const [snapshot, setSnapshot] = useState<{
    request: object | number
    rebuilding: boolean
    status: IndexingStatus | null
  } | null>(null)
  const [revision, setRevision] = useState(0)
  // A local admin rebuild can finish between polls. Compare the last
  // status for this request even when the store restarts the watcher.
  const received = useEffectEvent((status: IndexingStatus | null) => {
    if (
      status &&
      !status.active &&
      !rebuilding &&
      snapshot?.request === request &&
      (snapshot.rebuilding ||
        snapshot.status?.active ||
        snapshot.status?.finished_at !== status.finished_at)
    )
      setRevision((n) => n + 1)
    setSnapshot({ request, rebuilding, status })
  })

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    const check = async () => {
      try {
        const next = await getSearchStatus()
        if (cancelled) return
        received(next)
        if (next?.active) timer = setTimeout(check, 1500)
      } catch {
        if (!cancelled) received(null)
      }
    }
    void check()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [enabled, request, rebuilding])

  const current =
    enabled &&
    snapshot &&
    snapshot.request === request &&
    snapshot.rebuilding === rebuilding
      ? snapshot
      : null
  const status = current?.status
  const unavailable =
    !!current &&
    (!status ||
      typeof status.active !== 'boolean' ||
      typeof status.failed !== 'number')
  const building = enabled && (rebuilding || !!status?.active)
  return {
    status,
    pending: enabled && !current,
    unavailable,
    revision,
    building,
    incomplete:
      building || !!status?.aborted || !!status?.failed || unavailable,
  }
}
