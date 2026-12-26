import { render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { QuickSearchExcerpt } from './QuickSearchExcerpt'

it('shows the first Chinese hit with context and no split surrogate', () => {
  const query = '本周的评审时间有调整'
  const text = '🧭'.repeat(200) + '前<b>' + query + '</b>后' + '尾'.repeat(200)
  const { container } = render(<QuickSearchExcerpt text={text} query={query} />)
  expect(container.querySelector('b')).toHaveTextContent(query)
  expect(container.textContent).toContain('前' + query + '后')
  expect(Array.from(container.textContent!)).toHaveLength(28)
  expect(container.textContent).not.toContain('\ufffd')
})

it('preserves complete long queries, even across separate server highlights', () => {
  const query = 'scheduled review and planning meeting details'
  const text =
    'before '.repeat(20) +
    query
      .split(' ')
      .map((word) => '<b>' + word + '</b>')
      .join(' ')
  const { container } = render(
    <QuickSearchExcerpt text={text} query={query.toUpperCase()} />,
  )
  expect(container.querySelector('b')?.textContent).toBe(query)
  expect(container.textContent).toBe('…' + query)
})

it('does not render markup from a result or double-decode escaped entities', () => {
  const text = '&lt;b&gt;&lt;img&gt; &amp;amp; <b>review</b> &lt;/b&gt;'
  const { container } = render(
    <QuickSearchExcerpt text={text} query="review*" />,
  )
  expect(container.textContent).toBe('<b><img> &amp; review </b>')
  expect(container.querySelectorAll('b')).toHaveLength(1)
  expect(container.querySelector('img')).toBeNull()
})

it('keeps a single match visible when adjacent hits form a paragraph-long mark', () => {
  const { container } = render(
    <QuickSearchExcerpt
      text={'<b>' + '评审'.repeat(500) + '</b>'}
      query="评审"
    />,
  )
  expect(container.querySelector('b')?.textContent).toBe('评审')
  expect(container.textContent).toHaveLength(27)
})

it('keeps the marks of separate terms when they already fit', () => {
  const { container } = render(
    <QuickSearchExcerpt
      text="<b>late</b> vs <b>early</b>"
      query="late OR early"
    />,
  )
  expect(container.querySelectorAll('b')).toHaveLength(2)
})

it('shows an unmarked excerpt without inventing a body hit', () => {
  const { container } = render(
    <QuickSearchExcerpt text="just &amp; text" query="unrelated" />,
  )
  expect(container.textContent).toBe('just & text')
  expect(container.querySelector('b')).toBeNull()
})
