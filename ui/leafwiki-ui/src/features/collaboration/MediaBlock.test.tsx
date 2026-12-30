import '@/lib/i18n'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import * as assetApi from '@/lib/api/assets'
import { resolveRevisionAssetUrl } from '@/lib/api/revisions'
import { MediaBlockPreview } from '../preview/MediaBlockPreview'
import { readStructured, structuredNode } from './StructuredBlockSource'
import {
  readMediaBlock,
  writeMediaBlock,
  mediaItem,
  type MediaBlockValue,
} from './MediaBlockSource'
import { MediaBlockDialog } from './MediaBlockDialog'

const filename = '新书 · 春 [2026] (a) 50% #?.png'
const photo = mediaItem('/assets/p/' + filename, filename, true)!
const video = mediaItem('/assets/p/片段 1.mp4', '片段 1.mp4', false)!
const slides: MediaBlockValue = {
  kind: 'carousel',
  images: [photo, { src: 'assets/p/second.jpg', label: '回顾' }],
}
const movie: MediaBlockValue = { kind: 'video', video }

it.each([slides, movie])(
  'round trips $kind with ordinary escaped Markdown links and both newline styles',
  (value) => {
    const source = writeMediaBlock(value)!
    expect(readMediaBlock(source)).toEqual(value)
    expect(source).toContain('](/assets/p/')
    for (const newline of ['\n', '\r\n']) {
      const node = structuredNode(value, newline)!
      expect(node.attrs.source).toBe(source.replaceAll('\n', newline))
      expect(readStructured(node)).toEqual(value)
    }
  },
)

it('retains filenames containing reserved Markdown and URL characters', () => {
  expect(photo.label).toBe(filename)
  expect(photo.src).toBe(
    '/assets/p/新书%20·%20春%20%5B2026%5D%20%28a%29%2050%25%20%23%3F.png',
  )
  expect(writeMediaBlock(slides)).toContain('![新书 · 春 \\[2026\\]')
})

it.each([
  'https://example.org/a.jpg',
  '//example.org/a.jpg',
  'data:image/png,123',
  '/api/other/x.jpg',
  '/asset/p/photo.png',
  '/assets/%2e%2e/photo.jpg',
  '/assets/p/%2fphoto.jpg',
  '/assets/p/%5cphoto.jpg',
  '/assets/p/extra/pic.jpg',
  '/assets/p/%ff.jpg',
  '/assets/p/foo.mp4',
  '/assets/p/bad%00.jpg',
  '/assets/p/hi.jpg?x=abc.jpg',
])('leaves unsupported image source %s in raw editing', (src) => {
  expect(
    readMediaBlock(':::inkrill-carousel\n![a](' + src + ')\n:::'),
  ).toBeUndefined()
})

it.each([
  ':::inkrill-video\n[one](/assets/p/a.mp4)\n\n[two](/assets/p/b.mp4)\n:::',
  ':::inkrill-video\n[one](/assets/p/a.jpg)\n:::',
  ':::inkrill-carousel\n![first](/assets/p/a.jpg)\n\nunknown\n:::',
  ':::inkrill-carousel\n![first](/assets/p/a.jpg)\n\n:::info\n:::',
  ':::inkrill-carousel\n![first](/assets/p/a.jpg)\n::: extra',
])('refuses lossy form editing of %s', (source) => {
  expect(readMediaBlock(source)).toBeUndefined()
})

it('uses the selected revision for each picture, video and download', () => {
  const resolve = (src: string) => resolveRevisionAssetUrl('p', 'old', src)
  const { container, rerender } = render(
    <MediaBlockPreview value={slides} resolveAssetUrl={resolve} />,
  )
  const images = container.querySelectorAll('img')
  expect(images).toHaveLength(2)
  for (const img of images)
    expect(img.src).toContain('/api/pages/p/revisions/old/assets/')
  expect(decodeURIComponent(new URL(images[0].src).pathname)).toContain(
    filename,
  )
  rerender(<MediaBlockPreview value={movie} resolveAssetUrl={resolve} />)
  const player = container.querySelector('video')!
  const link = screen.getByTestId('media-download')
  expect(player.src).toContain('/api/pages/p/revisions/old/assets/')
  expect(link.getAttribute('href')).toBe(player.src)
  fireEvent.error(player)
  expect(container.querySelector('video')).toBeNull()
  expect(screen.getByRole('alert')).toBeVisible()
  expect(link).toHaveAttribute('download', video.label)
})

function dialog(current = true, isCurrent = () => current) {
  const apply = vi.fn(() => true)
  const close = vi.fn()
  const { unmount } = render(
    <MediaBlockDialog
      pageId="p"
      kind="carousel"
      initial={slides}
      onApply={apply}
      onClose={close}
      onReturnFocus={() => {}}
      isCurrent={isCurrent}
    />,
  )
  return { apply, close, unmount }
}

it('keeps sorting and removals local until explicit confirmation', () => {
  const { apply, close } = dialog()
  fireEvent.click(screen.getAllByTestId('media-down')[0])
  expect(screen.getAllByTestId('media-item')[0]).toHaveTextContent('回顾')
  fireEvent.click(screen.getAllByTestId('media-remove')[1])
  expect(apply).not.toHaveBeenCalled()
  fireEvent.click(screen.getByTestId('structured-cancel'))
  expect(close).toHaveBeenCalledOnce()
  expect(apply).not.toHaveBeenCalled()
  expect(slides.images[0]).toEqual(photo)
})

it('never turns an expired selection into a different replacement or deletion', () => {
  const { apply } = dialog(false)
  fireEvent.click(screen.getByTestId('structured-apply'))
  expect(screen.getByRole('alert')).toBeVisible()
  fireEvent.click(screen.getByTestId('structured-delete'))
  fireEvent.click(screen.getByTestId('structured-confirm-delete'))
  expect(apply).not.toHaveBeenCalled()
})

it('does not upload video bytes through the image chooser', () => {
  const { apply } = dialog()
  const file = new File(['media'], 'test.mp4', { type: 'video/mp4' })
  fireEvent.change(document.querySelector('input[type=file]')!, {
    target: { files: [file] },
  })
  expect(screen.getByRole('alert')).toHaveTextContent('png')
  expect(apply).not.toHaveBeenCalled()
})

describe('last-minute file validation', () => {
  const added = '/assets/p/新图 1.png'
  afterEach(() => vi.restoreAllMocks())
  async function add() {
    fireEvent.click(screen.getByTestId('media-library'))
    fireEvent.click(await screen.findByTestId('media-option'))
    fireEvent.click(screen.getByTestId('structured-apply'))
  }
  it('can remove obsolete references even when other originals are missing', () => {
    const list = vi.spyOn(assetApi, 'getAssets')
    const { apply } = dialog()
    fireEvent.click(screen.getAllByTestId('media-remove')[1])
    fireEvent.click(screen.getByTestId('structured-apply'))
    expect(list).not.toHaveBeenCalled()
    expect(apply).toHaveBeenCalledOnce()
  })
  it('only revalidates the newly selected paths and allows retry after a failed request', async () => {
    const list = vi
      .spyOn(assetApi, 'getAssets')
      .mockResolvedValueOnce([added])
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([added])
    const { apply } = dialog()
    await add()
    await screen.findByRole('alert')
    expect(apply).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('structured-apply'))
    expect(await screen.findByRole('alert')).toHaveTextContent('新图 1.png')
    expect(apply).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('structured-apply'))
    await waitFor(() => expect(apply).toHaveBeenCalledOnce())
    expect(list).toHaveBeenCalledTimes(4)
  })
  it.each(['cancel', 'unmount', 'stale'])(
    'discards late success after %s',
    async (mode) => {
      let resolve!: (files: string[]) => void
      const pending = new Promise<string[]>((r) => {
        resolve = r
      })
      vi.spyOn(assetApi, 'getAssets')
        .mockResolvedValueOnce([added])
        .mockReturnValueOnce(pending)
      let current = true
      const { apply, close, unmount } = dialog(true, () => current)
      await add()
      expect(screen.getByTestId('structured-apply')).toBeDisabled()
      if (mode === 'cancel')
        fireEvent.click(screen.getByTestId('structured-cancel'))
      else if (mode === 'unmount') unmount()
      else current = false
      await act(async () => {
        resolve([added])
        await pending
      })
      expect(apply).not.toHaveBeenCalled()
      expect(close).toHaveBeenCalledTimes(mode === 'cancel' ? 1 : 0)
    },
  )
})
