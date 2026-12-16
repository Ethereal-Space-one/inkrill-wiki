import '@/lib/i18n'
import { useBrandingStore } from '@/stores/branding'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import BrandingSettings from './BrandingSettings'

it('names each removal action and lets keyboard users remove only the intended asset', async () => {
  const user = userEvent.setup()
  const deleteLogo = vi.fn(async () =>
    useBrandingStore.setState({ logoFile: '' }),
  )
  const deleteFavicon = vi.fn(async () =>
    useBrandingStore.setState({ faviconFile: '' }),
  )
  useBrandingStore.setState({
    loadBranding: vi.fn(),
    logoFile: 'logo.png',
    faviconFile: 'favicon.png',
    deleteLogo,
    deleteFavicon,
  })
  render(<BrandingSettings />)
  await user.tab()
  expect(screen.getByLabelText('Site Name')).toHaveFocus()
  await user.tab()
  const logo = screen.getByRole('button', { name: 'Delete site logo' })
  const icon = screen.getByRole('button', { name: 'Delete site icon' })
  expect(logo).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(deleteLogo).toHaveBeenCalledOnce()
  expect(deleteFavicon).not.toHaveBeenCalled()
  expect(logo).not.toBeInTheDocument()
  expect(icon).toBeInTheDocument()
  icon.focus()
  await user.keyboard(' ')
  expect(deleteFavicon).toHaveBeenCalledOnce()
  expect(icon).not.toBeInTheDocument()
})
