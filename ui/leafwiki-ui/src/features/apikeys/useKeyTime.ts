import { useEffect, useState } from 'react'

// The page and the date picker can remain open across midnight. Only
// timestamps are refreshed here. Never poll the secret or owner list.
export function useKeyTime() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(id)
  }, [])
  return now
}
