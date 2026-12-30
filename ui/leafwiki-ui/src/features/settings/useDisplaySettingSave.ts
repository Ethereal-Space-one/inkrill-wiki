import { mapApiError } from '@/lib/api/errors'
import type { PageDisplayPatch } from '@/lib/pageDisplay'
import { useConfigStore } from '@/stores/config'
import { useEffect, useState } from 'react'

type Messages = {
  saved: string
  failed: string
}

// Each field can be in flight independently. Keep the result beside its own
// control so successive saves never stack over the next checkbox.
export function useDisplaySettingSave(messages: Messages) {
  const updatePageDisplay = useConfigStore((s) => s.updatePageDisplay)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!saved) return
    const timer = window.setTimeout(() => setSaved(false), 3000)
    return () => window.clearTimeout(timer)
  }, [saved])

  const save = async (patch: PageDisplayPatch) => {
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      await updatePageDisplay(patch)
      setSaved(true)
    } catch (err) {
      setError(mapApiError(err, messages.failed).message)
    } finally {
      setSaving(false)
    }
  }

  return { saving, save, saved: saved ? messages.saved : '', error }
}
