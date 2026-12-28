import type { Page } from '@/lib/api/pages'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useSearchParams } from 'react-router'
import { expect, it } from 'vitest'
import { PageMetadata } from './PageMetadata'

function CurrentFilters() {
  const [params] = useSearchParams()
  return <output>{params.toString()}</output>
}

it('switches to a tag from document info at page one and clears stale tag modes', () => {
  const page = { tags: ['ops,review', 'ops\nreview', 'ops'] } as Page
  render(
    <MemoryRouter
      initialEntries={['/doc?owner=Alex&q=text&tags=prev&searchPage=2']}
    >
      <PageMetadata page={page} />
      <CurrentFilters />
    </MemoryRouter>,
  )
  expect(screen.getByText('ops ↵ review')).toBeVisible()
  fireEvent.click(screen.getByText('ops,review'))
  const params = () =>
    new URLSearchParams(screen.getByRole('status').textContent ?? '')
  expect(params().get('tag_mode')).toBe('exact')
  expect(params().getAll('tags')).toEqual(['ops,review'])
  expect(params().has('q')).toBe(false)
  expect(params().has('searchPage')).toBe(false)
  expect(params().get('owner')).toBe('Alex')
  fireEvent.click(screen.getByText('ops'))
  expect(params().has('tag_mode')).toBe(false)
  expect(params().getAll('tags')).toEqual(['ops'])
})
