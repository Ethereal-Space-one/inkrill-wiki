import copy from 'copy-to-clipboard'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

export function useCopyFeedback(
  text: string,
  successMessage: string,
  errorMessage: string,
) {
  const attempt = useRef<symbol | undefined>(undefined)
  const [lastCopy, setLastCopy] = useState<{ text: string }>()

  useEffect(() => {
    // Ignore late completions after leaving a page or editing a code block.
    return () => {
      attempt.current = undefined
    }
  }, [text])

  useEffect(() => {
    if (!lastCopy) return
    const timer = window.setTimeout(() => setLastCopy(undefined), 2000)
    return () => window.clearTimeout(timer)
  }, [lastCopy])

  const copyText = useCallback(async () => {
    const ticket = Symbol()
    attempt.current = ticket
    let ok = false
    try {
      ok = await copy(text)
    } catch {
      // Browser policies can reject the promise instead of resolving false.
    }
    if (ticket !== attempt.current) return

    if (!ok) {
      setLastCopy(undefined)
      toast.error(errorMessage)
      return
    }

    // Restart the timer even for two successful copies of the same text.
    setLastCopy({ text })
    toast.success(successMessage)
  }, [text, successMessage, errorMessage])

  return { copied: lastCopy?.text === text, copyText }
}
