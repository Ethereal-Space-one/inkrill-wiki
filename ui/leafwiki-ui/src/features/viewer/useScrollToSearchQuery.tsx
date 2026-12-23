import {
  MIN_SEARCH_QUERY_LENGTH,
  scrollToSearchQuery,
} from '@/lib/scrollToSearchQuery'
import { useEffect, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router'

type UseScrollToSearchQueryOptions = {
  content?: string
  isLoading?: boolean
}

export function useScrollToSearchQuery({
  content,
  isLoading,
}: UseScrollToSearchQueryOptions) {
  const { hash, key, state } = useLocation()
  const [searchParams] = useSearchParams()
  const query = (searchParams.get('q') ?? '').trim()
  const selectedResult = state?.searchResult === true
  const [notLocated, setNotLocated] = useState<{
    key: string
    query: string
    content: string
  } | null>(null)

  useEffect(() => {
    // Headline hash navigation wins when both are present.
    if (
      isLoading ||
      content === undefined ||
      hash ||
      query.length < MIN_SEARCH_QUERY_LENGTH
    )
      return
    return scrollToSearchQuery(query, {
      onLocated(found) {
        if (!selectedResult) return
        if (!found) {
          document
            .getElementById('scroll-container')
            ?.scrollTo({ top: 0, behavior: 'auto' })
        }
        setNotLocated(found ? null : { key, query, content })
      },
    })
  }, [content, isLoading, hash, key, query, selectedResult])

  return (
    !isLoading &&
    !hash &&
    selectedResult &&
    notLocated?.key === key &&
    notLocated.query === query &&
    notLocated.content === content
  )
}
