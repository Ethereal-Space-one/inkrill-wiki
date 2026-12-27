import * as api from '@/lib/api/branding'
import { afterEach, expect, it, vi } from 'vitest'
import { useBrandingStore } from './branding'

vi.mock('@/lib/api/branding')
vi.mock(import('@/lib/config'), async (original) => ({
  ...(await original()),
  BASE_PATH: '/wiki',
}))

const icon = () => document.head.querySelector('link[rel="icon"]')

afterEach(() => {
  icon()?.remove()
  useBrandingStore.setState(useBrandingStore.getInitialState())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('falls back on a broken tab icon without clearing the logo or undoing a newer upload', async () => {
  const probes: HTMLImageElement[] = []
  vi.stubGlobal(
    'Image',
    class {
      constructor() {
        const img = document.createElement('img')
        probes.push(img)
        return img
      }
    },
  )
  const branding = {
    siteName: 'Demo',
    logoFile: 'logo.png',
    faviconFile: 'icon.png',
    brandingConstraints: {
      logoExts: [],
      maxLogoSize: 0,
      faviconExts: [],
      maxFaviconSize: 0,
    },
  }
  vi.mocked(api.getBranding).mockResolvedValue(branding)
  vi.mocked(api.uploadBrandingFavicon).mockResolvedValue({
    path: 'icon.png',
    branding,
  })
  vi.mocked(api.deleteBrandingFavicon).mockResolvedValue({
    ...branding,
    faviconFile: '',
  })
  const store = useBrandingStore.getState()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1)
  await store.loadBranding()
  expect(icon()).toHaveAttribute('href', '/wiki/branding/icon.png?v=1')
  clock.mockReturnValue(2)
  await store.uploadFavicon(new File(['new'], 'icon.png'))
  probes[0].dispatchEvent(new Event('error'))
  expect(icon()).toHaveAttribute('href', '/wiki/branding/icon.png?v=2')
  probes[1].dispatchEvent(new Event('error'))
  expect(icon()).toHaveAttribute('href', '/wiki/favicon.svg')
  expect(useBrandingStore.getState().faviconFile).toBe('icon.png')
  clock.mockReturnValue(3)
  await store.deleteFavicon()
  expect(icon()).toHaveAttribute('href', '/wiki/favicon.svg?v=3')
  expect(useBrandingStore.getState().logoFile).toBe('logo.png')
  expect(probes).toHaveLength(2)
})
