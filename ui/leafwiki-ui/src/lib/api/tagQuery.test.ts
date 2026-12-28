import { beforeEach, expect, it, vi } from 'vitest'
import { fetchWithAuth } from './auth'
import { searchPages } from './search'
import { fetchPagesByTags, fetchTags } from './tags'

vi.mock('./auth', () => ({ fetchWithAuth: vi.fn() }))

beforeEach(() => {
  vi.mocked(fetchWithAuth).mockReset()
})

async function requests(tags: string[]) {
  await searchPages('', 0, 10, tags)
  await fetchTags('', 50, tags)
  await fetchPagesByTags(tags)
  return vi
    .mocked(fetchWithAuth)
    .mock.calls.map(([path]) => new URL(path, 'http://localhost').searchParams)
}

it('preserves literal commas alongside other selected tags', async () => {
  const tags = ['ops,review', 'literal-narrow']
  const [search, selected, pages] = await requests(tags)
  for (const parameters of [search, selected, pages]) {
    expect(parameters.get('tag_mode')).toBe('exact')
  }
  expect(search.getAll('tags')).toEqual(tags)
  expect(selected.getAll('selected')).toEqual(tags)
  expect(pages.getAll('tags')).toEqual(tags)
})

it('keeps legacy wire requests unchanged for ordinary repeated tags', async () => {
  const tags = ['ops', 'review']
  const [search, selected, pages] = await requests(tags)
  for (const parameters of [search, selected, pages]) {
    expect(parameters.has('tag_mode')).toBe(false)
  }
  expect(search.getAll('tags')).toEqual(tags)
  expect(selected.getAll('selected')).toEqual(tags)
  expect(pages.getAll('tags')).toEqual(tags)
})
