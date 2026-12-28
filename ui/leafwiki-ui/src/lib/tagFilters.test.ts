import { expect, it } from 'vitest'
import { readTagFilters } from './tagFilters'

it('deduplicates mixed-case values in saved tag searches like the API', () => {
  expect(
    readTagFilters(new URLSearchParams('tags=OPS,Review&tags=ops&tags=REVIEW')),
  ).toEqual(['ops', 'review'])
  expect(
    readTagFilters(
      new URLSearchParams(
        'tag_mode=exact&tags=OPS%2CReview&tags=ops%2Creview&tags=OPS',
      ),
    ),
  ).toEqual(['ops,review', 'ops'])
})

it('keeps the same Unicode tag boundaries as Go', () => {
  const query = new URLSearchParams({ tag_mode: 'exact' })
  for (const tag of [
    'İ',
    'i',
    'i\u0307',
    'ΟΣ',
    'ος',
    '\u0085',
    '\uFEFFops',
    'OPS\nReview',
  ]) {
    query.append('tags', tag)
  }
  expect(readTagFilters(query)).toEqual([
    'i',
    'i\u0307',
    'οσ',
    'ος',
    '\uFEFFops',
    'ops\nreview',
  ])
})
