import type { PageNode } from '@/lib/api/pages'
import { useTreeStore } from '@/stores/tree'
import { afterEach, expect, it } from 'vitest'
import { findReference, findMissingReference } from './findReference'

afterEach(() => useTreeStore.setState({ byId: {}, byPath: {} }))

it('locates a reference by destination ID even with repeated link captions', () => {
  const root = document.createElement('article')
  root.innerHTML =
    '<a data-page-link-id="first">Plan</a><a data-page-link-id="second">Plan</a>'
  const match = findReference(root, 'chapter', 'second')
  expect(match?.startContainer).toBe(root.lastElementChild)
  expect(match?.toString()).toBe('Plan')
  expect(findReference(root, 'chapter', 'missing')).toBeNull()
})

it('resolves relative inline links by source path and skips ambiguous wiki titles', () => {
  const root = document.createElement('article')
  const page: PageNode = {
    id: 'one',
    title: 'Plan',
    path: 'docs/plan',
    slug: 'plan',
    version: 'v1',
    parentId: 'docs',
    kind: 'page',
    children: null,
  }
  useTreeStore.setState({
    byId: { one: page, two: { ...page, id: 'two', path: 'other/plan' } },
    byPath: { 'docs/plan': page },
  })
  root.innerHTML =
    '<div class="live-editor">' +
    '<span data-inline-link="[[Plan]]">ambiguous</span>' +
    '<span data-inline-link="https://other.example/docs/plan">external</span>' +
    '<span data-inline-link="../plan#heading">correct</span></div>'
  expect(findReference(root, 'docs/source', 'one')?.toString()).toBe('correct')
  expect(findReference(root, 'docs/source', 'two')).toBeNull()
})

it('skips hidden and unrelated links and ignores a target once repaired', () => {
  const root = document.createElement('article')
  root.innerHTML =
    '<div hidden><span data-broken-link="/missing">Old</span></div><span data-broken-link="wikilink:Roadmap">Plan</span><span data-broken-link="/missing">Plan</span>'
  const hit = findMissingReference(root, '/missing')
  expect(hit?.startContainer).toBe(root.lastElementChild)
  expect(findMissingReference(root, 'wikilink:Roadmap')?.toString()).toBe(
    'Plan',
  )
  root.lastElementChild?.remove()
  expect(findMissingReference(root, '/missing')).toBeNull()
})
