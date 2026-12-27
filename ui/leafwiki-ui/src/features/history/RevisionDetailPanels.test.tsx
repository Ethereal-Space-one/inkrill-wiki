import '@/lib/i18n'
import type { RevisionComparison } from '@/lib/api/revisions'
import { render, screen, within, fireEvent } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ChangesPanel } from './RevisionDetailPanels'

vi.mock('../preview/MarkdownPreview', () => ({ default: () => null }))
vi.mock('../assets/AssetPreviewTooltip', () => ({
  AssetPreviewTooltip: () => null,
}))

// Simulate both legacy snapshots as parsed by the browser. By this point
// their distinct IDs are already indistinguishable.
const snapshot = (id: string) => ({
  revision: {
    id,
    pageId: 'page',
    type: 'content_update',
    authorId: 'user',
    createdAt: '',
    title: 'Page',
    slug: 'page',
    kind: 'page',
    path: 'page',
    contentHash: 'body',
    assetManifestHash: '',
  },
  content: 'unchanged',
  assets: [],
  frontmatter: { invoice: { id: Number(id) } },
})
const comparison: RevisionComparison = {
  base: snapshot('9007199254740992'),
  target: snapshot('9007199254740993'),
  contentChanged: false,
  assetChanges: [],
}

it('renders exact IDs and type-only changes without comparing legacy snapshot numbers', () => {
  expect(comparison.base.frontmatter).toEqual(comparison.target.frontmatter)
  render(
    <ChangesPanel
      comparison={{
        ...comparison,
        frontmatterDiff: {
          changes: [
            {
              path: '/invoice/id',
              before: { type: 'integer', value: '9007199254740992' },
              after: { type: 'integer', value: '9007199254740993' },
            },
            {
              path: '/invoice/entries/0/amount',
              before: { type: 'integer', value: '9007199254740993' },
              after: { type: 'string', value: '"9007199254740993"' },
            },
            {
              path: '/tags/0',
              before: { type: 'null', value: 'null' },
              after: { type: 'missing', value: '' },
            },
          ],
          truncated: false,
        },
      }}
    />,
  )
  expect(screen.getByText('Property changes').parentElement).toHaveTextContent(
    '3',
  )
  const [id, amount, tags] = screen
    .getAllByRole('definition')
    .map((el) => within(el))
  expect(screen.getByText('/invoice/id')).toBeVisible()
  expect(id.getByText('9007199254740992')).toBeVisible()
  expect(id.getByText('9007199254740993')).toBeVisible()
  expect(screen.getByText('/invoice/entries/0/amount')).toBeVisible()
  expect(amount.getByText('Integer')).toBeVisible()
  expect(amount.getByText('Text')).toBeVisible()
  expect(amount.getByText('"9007199254740993"')).toBeVisible()
  expect(screen.getByText('Tags/0')).toBeVisible()
  expect(tags.getByText('null')).toBeVisible()
  expect(tags.getByText('Missing')).toBeVisible()
})

it('distinguishes old servers, uncaptured revisions, incomplete previews and exact equality', () => {
  const { rerender } = render(<ChangesPanel comparison={comparison} />)
  expect(screen.getByText(/did not provide an exact comparison/)).toBeVisible()
  expect(screen.queryByText('9007199254740992')).not.toBeInTheDocument()
  rerender(
    <ChangesPanel
      comparison={{
        ...comparison,
        base: { ...comparison.base, frontmatter: undefined },
      }}
    />,
  )
  expect(screen.getByText(/did not store tags/)).toBeVisible()
  rerender(
    <ChangesPanel
      comparison={{
        ...comparison,
        frontmatterDiff: { changes: [], truncated: true },
      }}
    />,
  )
  expect(screen.getByText(/comparison is incomplete/)).toBeVisible()
  expect(screen.getByText('Property changes').parentElement).toHaveTextContent(
    '—',
  )
  rerender(
    <ChangesPanel
      comparison={{
        ...comparison,
        frontmatterDiff: { changes: [], truncated: false },
      }}
    />,
  )
  expect(screen.queryByText('Property changes')).not.toBeInTheDocument()
  expect(screen.queryByText('Tags and properties')).not.toBeInTheDocument()
})

it('starts on the first edit and returns from full text to the chosen change', () => {
  const before = 'one\ntwo\nthree\nfour'
  const after = 'one\nTWO\nthree\nFOUR'
  render(
    <ChangesPanel
      comparison={{
        ...comparison,
        base: { ...comparison.base, content: before },
        target: { ...comparison.target, content: after },
        contentChanged: true,
      }}
    />,
  )
  const previous = screen.getByRole('button', { name: 'Previous change' })
  const next = screen.getByRole('button', { name: 'Next change' })
  expect(previous).toBeDisabled()
  expect(screen.getByText('Added')).toHaveClass('sr-only', 'select-none')
  expect(screen.getByText('Removed')).toHaveClass('sr-only', 'select-none')
  expect(screen.getByText('TWO')).toBeVisible()
  expect(screen.queryByText('one')).not.toBeInTheDocument()
  expect(screen.queryByText('FOUR')).not.toBeInTheDocument()
  fireEvent.click(next)
  expect(next).toBeDisabled()
  expect(screen.getByText('FOUR')).toBeVisible()
  expect(screen.queryByText('TWO')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Full text' }))
  expect(screen.getByText('one')).toBeVisible()
  expect(screen.getByText('TWO')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Back to change' }))
  expect(screen.getByText('FOUR')).toBeVisible()
  expect(screen.queryByText('one')).not.toBeInTheDocument()
  fireEvent.click(previous)
  expect(screen.getByText('TWO')).toBeVisible()
})
