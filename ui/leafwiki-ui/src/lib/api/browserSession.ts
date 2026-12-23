import { API_BASE_URL } from '../config'

// Only opaque coordination markers belong here. Identity, roles and expiry
// come from validated server responses, never from another tab's storage.
const key = 'inkrill:session:' + API_BASE_URL
const generationKey = key + ':generation'

function read(name: string): string | null {
  try {
    return localStorage.getItem(name)
  } catch {
    return null
  }
}

function write(name: string, value: string) {
  try {
    localStorage.setItem(name, value)
    return true
  } catch {
    return false
  }
}

function nonce() {
  return crypto.getRandomValues(new Uint32Array(4)).join('-')
}

let generation = read(generationKey)
let shared = true

export function isCurrentSession() {
  return !shared || generation === read(generationKey)
}

export function sessionGuard() {
  const started = generation
  return () => started === generation && isCurrentSession()
}

export function watchAccountChange(clear: () => void) {
  const changed = (event: StorageEvent) => {
    if (
      (event.key === generationKey || event.key === null) &&
      !isCurrentSession()
    )
      clear()
  }
  window.addEventListener('storage', changed)
  return () => window.removeEventListener('storage', changed)
}

export function accountChanged() {
  generation = nonce()
  shared = write(generationKey, generation)
}

// On plain HTTP outside localhost Web Locks may be unavailable. A short
// expiring lease coalesces contenders there. The server still has
// final say: localStorage is not an atomic mutex, and a closed tab can lose
// the race between writing and checking its marker.
async function withLease<T>(work: () => Promise<T>): Promise<T> {
  const lease = key + ':busy'
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  for (;;) {
    const remaining = Number(read(lease)?.split(':')[0]) - Date.now()
    if (remaining > 0 && remaining <= 20000) {
      await wait(80)
      continue
    }
    const mine = Date.now() + 20000 + ':' + nonce()
    if (!write(lease, mine)) return work()
    const release = () => {
      if (read(lease) === mine) write(lease, '')
    }
    window.addEventListener('pagehide', release)
    try {
      await wait(20)
      if (read(lease) !== mine) continue
      return await work()
    } finally {
      window.removeEventListener('pagehide', release)
      release()
    }
  }
}

// Login, explicit logout and refresh all replace the same browser cookies.
// Recheck the server *inside* this lock, after a different tab may have won.
export function withSessionLock<T>(work: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request(key, work) : withLease(work)
}
