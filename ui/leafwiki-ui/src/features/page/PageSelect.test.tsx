import type { PageNode } from '@/lib/api/pages'
import { useTreeStore } from '@/stores/tree'
import { fireEvent, render, screen } from '@testing-library/react'
import { it, expect, vi, onTestFinished } from 'vitest'
import { PageSelect } from './PageSelect'

function branch(
  id: string,
  title: string,
  children: PageNode[] = [],
): PageNode {
  return {
    id,
    slug: id,
    title,
    path: id,
    kind: 'section',
    version: '1',
    children,
  }
}

it('distinguishes same-name destinations and never confirms an empty match', () => {
  Element.prototype.scrollIntoView = vi.fn()
  const previous = useTreeStore.getState().tree
  useTreeStore.setState({
    tree: branch('root', 'Root', [
      branch('north', '北区', [branch('north/stock', '库存')]),
      branch('south', '南区', [branch('south/stock', '库存')]),
    ]),
  })
  onTestFinished(() => {
    useTreeStore.setState({ tree: previous })
  })
  const change = vi.fn()
  const submit = vi.fn()
  render(
    <form onKeyDown={submit}>
      <PageSelect pageID="root" onChange={change} />
    </form>,
  )
  const field = screen.getByRole('combobox')
  fireEvent.change(field, { target: { value: '库存' } })
  const matches = screen.getAllByRole('option')
  expect(matches).toHaveLength(2)
  expect(matches[0]).toHaveTextContent('北区 / 库存')
  expect(matches[1]).toHaveTextContent('/south/stock')
  fireEvent.change(field, { target: { value: '南区/库存' } })
  expect(screen.getAllByRole('option')).toHaveLength(1)
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(change).toHaveBeenCalledWith('south/stock')
  fireEvent.change(field, { target: { value: '不存在' } })
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(change).toHaveBeenCalledOnce()
  expect(submit).not.toHaveBeenCalled()
})
