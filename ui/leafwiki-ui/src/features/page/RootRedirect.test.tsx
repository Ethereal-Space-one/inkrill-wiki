import { useTreeStore } from '@/stores/tree'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import RootRedirect from './RootRedirect'

const initial = useTreeStore.getState()
const root = {
  id: 'root',
  path: '',
  title: '',
  version: 'v1',
  slug: '',
  kind: 'section' as const,
  children: null,
}
function start() {
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<RootRedirect />} />
        <Route path="/first" element={<p>First page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}
afterEach(() => {
  useTreeStore.setState(initial)
})
describe('library landing', () => {
  it('does not present a loading tree as an empty library', () => {
    useTreeStore.setState({ tree: null, loading: true, error: null })
    start()
    expect(screen.getByRole('status')).toBeVisible()
    expect(screen.queryByRole('button')).toBeNull()
  })
  it('does not offer creation when a tree request fails', () => {
    const reloadTree = vi.fn()
    useTreeStore.setState({
      tree: null,
      loading: false,
      error: 'offline',
      reloadTree,
    })
    start()
    fireEvent.click(screen.getByRole('button'))
    expect(reloadTree).toHaveBeenCalledOnce()
  })
  it('keeps search criteria on landing without forwarding unrelated parameters', async () => {
    useTreeStore.setState({
      tree: { ...root, children: [{ ...root, id: 'a', path: 'first' }] },
      loading: false,
      error: null,
    })
    function Destination() {
      return <p>{useLocation().search}</p>
    }
    const search =
      '?tags=ops%2Creview&tags=b&tag_mode=exact&q=test&searchPage=2&owner=Alex'
    render(
      <MemoryRouter initialEntries={['/' + search + '&unrelated=x']}>
        <Routes>
          <Route path="/" element={<RootRedirect />} />
          <Route path="/first" element={<Destination />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText(search)).toBeVisible()
  })
  it('opens the first page of a populated library', async () => {
    useTreeStore.setState({
      tree: { ...root, children: [{ ...root, id: 'a', path: 'first' }] },
      loading: false,
      error: null,
    })
    start()
    expect(await screen.findByText('First page')).toBeVisible()
  })
})
