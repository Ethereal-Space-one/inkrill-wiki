import { FormInput } from '@/components/FormInput'
import { mapApiError } from '@/lib/api/errors'
import { suggestSlug } from '@/lib/api/pages'
import i18next from '@/lib/i18n'
import { useDebounce } from '@/lib/useDebounce'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

type Props = {
  title: string
  slug: string
  parentId: string
  testid?: string
  currentId?: string
  /**
   * When provided, the slug suggestion API is skipped on the first render if
   * the title still matches this value. This preserves the existing slug (e.g.
   * "grafana-1") when opening the edit dialog for a page whose slug was
   * disambiguated by the server.
   */
  initialTitle?: string
  enableSlugSuggestion?: boolean
  onSlugChange: (slug: string) => void
  onSlugTouchedChange?: (touched: boolean) => void
  onSlugLoadingChange?: (loading: boolean) => void
  onLastSlugTitleChange?: (title: string) => void
  error?: string
  allowedHotkeys?: string
  readOnly?: boolean
}

export function SlugInputWithSuggestion({
  title,
  slug,
  currentId,
  testid,
  parentId,
  initialTitle,
  enableSlugSuggestion = true,
  onSlugChange,
  onSlugTouchedChange,
  onSlugLoadingChange,
  onLastSlugTitleChange,
  error,
  allowedHotkeys,
  readOnly,
}: Props) {
  const [slugTouched, setSlugTouched] = useState(false)
  const [focusedEmpty, setFocusedEmpty] = useState(false)
  const debouncedTitle = useDebounce(title, 300)
  // Tracks whether we have already processed the initial unchanged-title case.
  const initialHandledRef = useRef(false)
  // Edit mode: on the first title change, check whether the existing slug was
  // derived from the old title or picked by hand (e.g. "AI_LLM_for_Coding").
  const customSlugCheckRef = useRef(initialTitle !== undefined)
  const initialSlugRef = useRef(slug)

  useEffect(() => {
    if (
      !enableSlugSuggestion ||
      slugTouched ||
      title !== debouncedTitle ||
      debouncedTitle.trim() === ''
    ) {
      return
    }

    // If the title hasn't changed from its initial value on the first run,
    // preserve the existing slug instead of overwriting it with a fresh
    // suggestion. This prevents "grafana-1" from being replaced by "grafana"
    // when opening the edit dialog without modifying the title.
    if (
      !initialHandledRef.current &&
      initialTitle !== undefined &&
      debouncedTitle === initialTitle
    ) {
      initialHandledRef.current = true
      onLastSlugTitleChange?.(debouncedTitle)
      return
    }
    initialHandledRef.current = true

    let pending = true
    const finish = () => {
      if (pending) onSlugLoadingChange?.(false)
      pending = false
    }
    const generateSlug = async () => {
      try {
        onSlugLoadingChange?.(true)
        if (customSlugCheckRef.current && initialTitle !== undefined) {
          const derived = await suggestSlug(parentId, initialTitle, currentId)
          if (!pending) return
          customSlugCheckRef.current = false
          if (derived !== initialSlugRef.current) {
            setSlugTouched(true)
            onSlugTouchedChange?.(true)
            return
          }
        }
        const suggestion = await suggestSlug(
          parentId,
          debouncedTitle,
          currentId,
        )
        if (!pending) return
        onSlugChange(suggestion)
        onLastSlugTitleChange?.(debouncedTitle)
      } catch (err) {
        if (!pending) return
        const mapped = mapApiError(
          err,
          i18next.t('slugInput.generateErrorFallback', { ns: 'editor' }),
        )
        toast.error(mapped.message)
      } finally {
        finish()
      }
    }

    generateSlug()
    // Invalidate both possible responses as soon as the user types again,
    // including the debounce window before the next suggestion starts.
    return finish
  }, [
    title,
    debouncedTitle,
    slugTouched,
    parentId,
    currentId,
    initialTitle,
    onSlugLoadingChange,
    onSlugChange,
    onSlugTouchedChange,
    onLastSlugTitleChange,
    enableSlugSuggestion,
  ])

  const handleChange = (val: string) => {
    setFocusedEmpty(false)
    onSlugChange(val)
    setSlugTouched(true)
    onSlugTouchedChange?.(true)
  }

  // A suggestion can arrive between focusing a blank input and the first
  // keystroke. Show it as a hint until blur so typing starts from empty.
  const hintOnly = focusedEmpty && !slugTouched
  return (
    <FormInput
      label={i18next.t('slugInput.label', { ns: 'editor' })}
      value={hintOnly ? '' : slug}
      onFocus={() => setFocusedEmpty(!slug)}
      onBlur={() => setFocusedEmpty(false)}
      onChange={handleChange}
      placeholder={
        hintOnly && slug
          ? slug
          : i18next.t('slugInput.placeholder', { ns: 'editor' })
      }
      testid={testid}
      error={error}
      allowedHotkeys={allowedHotkeys}
      readOnly={readOnly}
    />
  )
}
