import '@/lib/i18n'
import { useBrandingStore } from '@/stores/branding'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import BrandingSettings from './BrandingSettings'
import { SiteNameDraft } from './SiteNameDraft'

const settings = (visible: boolean, admin = 'admin') => (
  <SiteNameDraft key={admin}>{visible && <BrandingSettings />}</SiteNameDraft>
)

it('retains drafts between settings sections, and clears on discard or admin change', async () => {
  const user = userEvent.setup()
  useBrandingStore.setState({ siteName: 'Published', loadBranding: vi.fn() })
  const { rerender } = render(settings(true))
  await user.type(screen.getByLabelText('Site Name'), ' draft')
  rerender(settings(false))
  rerender(settings(true))
  expect(screen.getByLabelText('Site Name')).toHaveValue('Published draft')
  expect(screen.getByTestId('branding-active-name')).toHaveTextContent(
    'Published',
  )
  await user.click(screen.getByRole('button', { name: 'Discard changes' }))
  expect(screen.getByLabelText('Site Name')).toHaveValue('Published')
  expect(screen.queryByTestId('branding-active-name')).toBeNull()
  await user.type(screen.getByLabelText('Site Name'), ' private')
  rerender(settings(true, 'other'))
  expect(screen.getByLabelText('Site Name')).toHaveValue('Published')
  expect(useBrandingStore.getState().siteName).toBe('Published')
})

it('does not drop an edit made on return when the previous save completes late', async () => {
  const user = userEvent.setup()
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  const loadBranding = vi.fn()
  const updateBranding = vi.fn(async () => {
    useBrandingStore.setState({ isLoading: true })
    await pending
    useBrandingStore.setState({ siteName: 'Site A', isLoading: false })
  })
  useBrandingStore.setState({ siteName: 'Site', loadBranding, updateBranding })
  const { rerender } = render(settings(true))
  await user.type(screen.getByLabelText('Site Name'), ' A')
  await user.click(screen.getByRole('button', { name: 'Save Settings' }))
  rerender(settings(false))
  rerender(settings(true))
  expect(loadBranding).toHaveBeenCalledOnce()
  await user.type(screen.getByLabelText('Site Name'), ' B')
  finish()
  await waitFor(() =>
    expect(screen.getByTestId('branding-active-name')).toHaveTextContent(
      'Site A',
    ),
  )
  expect(screen.getByLabelText('Site Name')).toHaveValue('Site A B')
  updateBranding.mockRejectedValueOnce(new Error('Failed to save'))
  await user.click(screen.getByRole('button', { name: 'Save Settings' }))
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.getByLabelText('Site Name')).toHaveValue('Site A B')
  expect(useBrandingStore.getState().siteName).toBe('Site A')
})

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
  await user.type(screen.getByLabelText('Site Name'), ' Draft')
  expect(screen.getByLabelText('Site name preview')).toHaveTextContent('Draft')
  expect(useBrandingStore.getState().siteName).not.toContain('Draft')
  await user.tab()
  expect(screen.getByRole('button', { name: 'Save Settings' })).toHaveFocus()
  await user.tab()
  expect(screen.getByRole('button', { name: 'Discard changes' })).toHaveFocus()
  await user.tab()
  const logo = screen.getByRole('button', { name: 'Delete site logo' })
  const icon = screen.getByRole('button', { name: 'Delete site icon' })
  expect(logo).toHaveFocus()
  await user.keyboard('{Enter}')
  const dialog = screen.getByRole('alertdialog')
  expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(deleteLogo).not.toHaveBeenCalled()
  await waitFor(() => expect(logo).toHaveFocus())
  await user.keyboard('{Enter}')
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Delete site logo',
    }),
  )
  expect(deleteLogo).toHaveBeenCalledOnce()
  expect(deleteFavicon).not.toHaveBeenCalled()
  expect(logo).not.toBeInTheDocument()
  expect(icon).toBeInTheDocument()
  icon.focus()
  await user.keyboard(' ')
  expect(deleteFavicon).not.toHaveBeenCalled()
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Delete site icon',
    }),
  )
  expect(deleteFavicon).toHaveBeenCalledOnce()
  expect(icon).not.toBeInTheDocument()
})
