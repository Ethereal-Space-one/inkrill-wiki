import { useBrandingStore } from '@/stores/branding'
import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useSiteLogo } from './useSiteLogo'

vi.mock(import('@/lib/config'), async (original) => ({
  ...(await original()),
  BASE_PATH: '/wiki',
}))

afterEach(() => {
  useBrandingStore.setState(useBrandingStore.getInitialState())
})

function Header() {
  const { logo, branded } = useSiteLogo()
  return <img key={logo.src} {...logo} data-branded={branded} />
}

it('falls back when the logo fails and retries a replacement at the same path', () => {
  useBrandingStore.setState({ siteName: 'Demo', faviconFile: 'favicon.ico' })
  const { container } = render(<Header />)
  const mark = () => container.querySelector('img')!
  expect(mark()).toHaveAttribute('src', '/wiki/favicon.svg')
  act(() => useBrandingStore.setState({ logoFile: 'logo.png', logoVersion: 1 }))
  expect(mark()).toHaveAttribute('src', '/wiki/branding/logo.png?v=1')
  expect(mark()).toHaveAttribute('data-branded', 'false')
  fireEvent.error(mark())
  expect(mark()).toHaveAttribute('src', '/wiki/favicon.svg')
  expect(mark()).toHaveAttribute('alt', '')
  fireEvent.load(mark())
  expect(mark()).toHaveAttribute('data-branded', 'false')
  act(() => useBrandingStore.setState({ logoVersion: 2 }))
  expect(mark()).toHaveAttribute('src', '/wiki/branding/logo.png?v=2')
  fireEvent.load(mark())
  expect(mark()).toHaveAttribute('data-branded', 'true')
  expect(mark()).toHaveAttribute('alt', 'Demo')
  act(() => useBrandingStore.setState({ logoFile: '' }))
  expect(mark()).toHaveAttribute('src', '/wiki/favicon.svg')
  expect(useBrandingStore.getState().faviconFile).toBe('favicon.ico')
})
