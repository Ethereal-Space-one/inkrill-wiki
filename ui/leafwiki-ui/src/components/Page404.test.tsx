import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import Page404 from './Page404'

const lookupPath = vi.hoisted(() => vi.fn())
const readOnly = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api/pages', () => ({ lookupPath }))
vi.mock('@/lib/useIsReadOnly', () => ({ useIsReadOnly: readOnly }))

describe('Page404', () => {
  it('lets readers leave a missing page without probing creation permissions', () => {
    readOnly.mockReturnValue(true)
    render(
      <MemoryRouter basename="/wiki" initialEntries={['/wiki/missing']}>
        <Page404 allowCreate targetPath="/missing" />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: 'Back to home' })).toHaveAttribute(
      'href',
      '/wiki',
    )
    expect(lookupPath).not.toHaveBeenCalled()
    expect(
      screen.queryByTestId('page404-create-page-button'),
    ).not.toBeInTheDocument()
  })

  it('drops a previous path’s create action when entering a reserved path', async () => {
    readOnly.mockReturnValue(false)
    lookupPath
      .mockResolvedValueOnce({ exists: false, canCreate: true })
      .mockResolvedValueOnce({ exists: false, canCreate: false })
    const { rerender } = render(
      <MemoryRouter>
        <Page404 allowCreate targetPath="/missing" />
      </MemoryRouter>,
    )
    expect(
      await screen.findByTestId('page404-create-page-button'),
    ).toBeVisible()
    rerender(
      <MemoryRouter>
        <Page404 allowCreate targetPath="/missing/index" />
      </MemoryRouter>,
    )
    expect(
      screen.queryByTestId('page404-create-page-button'),
    ).not.toBeInTheDocument()
  })
})
