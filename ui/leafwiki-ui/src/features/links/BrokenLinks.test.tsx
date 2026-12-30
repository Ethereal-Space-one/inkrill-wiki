import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchBrokenLinks } from '@/lib/api/links'
import { useSessionStore } from '@/stores/session'
import { useIndexRebuild } from '../tree/useIndexRebuild'
import BrokenLinks from './BrokenLinks'

vi.mock('@/lib/api/links', () => ({ fetchBrokenLinks: vi.fn() }))
vi.mock('../tree/useIndexRebuild', () => ({ useIndexRebuild: vi.fn() }))

const rebuild = vi.fn()
beforeEach(() => {
  vi.resetAllMocks()
  useSessionStore.setState({
    user: {
      id: 'admin',
      username: 'test',
      email: 'test@example.com',
      role: 'admin',
      totpEnabled: false,
    },
  })
  vi.mocked(useIndexRebuild).mockReturnValue({ busy: false, rebuild })
})
afterEach(() => useSessionStore.setState({ user: null }))

it('retries an unavailable list and distinguishes a fresh read from a completed local scan', async () => {
  vi.mocked(fetchBrokenLinks)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ links: [] })
  rebuild.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  render(
    <MemoryRouter>
      <BrokenLinks />
    </MemoryRouter>,
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Failed to load broken links.',
  )
  expect(screen.queryByText('No broken links')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('No broken links')).toBeVisible()
  expect(screen.getByTestId('broken-index-read')).toHaveTextContent(
    'Index read',
  )
  expect(screen.queryByText(/Last successful scan/)).toBeNull()
  const maintenance = screen.getByTestId('broken-maintenance')
  expect(maintenance).not.toHaveAttribute('open')
  fireEvent.click(maintenance.querySelector('summary')!)
  expect(rebuild).not.toHaveBeenCalled()
  const local = screen.getByRole('button', {
    name: 'Rescan files and rebuild index',
  })
  fireEvent.click(local)
  expect(await screen.findByRole('alert')).toHaveTextContent('Scan incomplete')
  expect(screen.queryByText('No broken links')).toBeNull()
  fireEvent.click(local)
  expect(await screen.findByText(/Last successful scan/)).toBeVisible()
  expect(await screen.findByText('No broken links')).toBeVisible()
  expect(fetchBrokenLinks).toHaveBeenCalledTimes(3)
})

it('distinguishes same-title source pages by their paths under each missing target', async () => {
  vi.mocked(fetchBrokenLinks).mockResolvedValue({
    links: [
      {
        from_page_id: 'a',
        from_title: 'Report',
        from_path: '/a/report',
        to_path: '/missing',
      },
      {
        from_page_id: 'b',
        from_title: 'Report',
        from_path: '/b/report',
        to_path: '/missing',
      },
      {
        from_page_id: 'b',
        from_title: 'Report',
        from_path: '/b/report',
        to_path: 'wikilink:Notes',
      },
    ],
  })
  render(
    <MemoryRouter>
      <BrokenLinks />
    </MemoryRouter>,
  )
  const group = (await screen.findByText('/missing')).closest('section')!
  expect(within(group).getByText('/a/report')).toBeVisible()
  expect(within(group).getByText('/b/report')).toBeVisible()
  const links = within(group).getAllByRole('link', { name: 'Report' })
  expect(links.map((link) => link.getAttribute('href'))).toEqual([
    '/a/report',
    '/b/report',
  ])
  expect(screen.getByText('Notes')).toBeVisible()
  const filter = screen.getByRole('searchbox')
  fireEvent.change(filter, { target: { value: '/A/REPORT' } })
  expect(screen.getByTestId('broken-site-summary')).toHaveTextContent(
    /Site total.*Broken links\s*3.*Missing pages\s*2.*Affected pages\s*2/,
  )
  expect(screen.getByTestId('broken-filter-summary')).toHaveTextContent(
    'Targets 1 · References 1',
  )
  expect(group).toHaveTextContent('1 / 2 references')
  expect(screen.queryByText('Notes')).toBeNull()
  expect(screen.queryByText('/b/report')).toBeNull()
  expect(screen.getByText('/a/report')).toBeVisible()
  fireEvent.keyDown(filter, { key: 'Escape', keyCode: 229 })
  expect(filter).toHaveValue('/A/REPORT')
  fireEvent.keyDown(filter, { key: 'Escape' })
  expect(filter).toHaveValue('')
  expect(screen.queryByTestId('broken-filter-summary')).toBeNull()
  expect(group).not.toHaveTextContent('1 / 2 references')
  expect(screen.getByText('Notes')).toBeVisible()
  expect(screen.getByText('Broken links').parentElement).toHaveTextContent('3')
  expect(screen.getByText('Affected pages').parentElement).toHaveTextContent(
    '2',
  )
})
