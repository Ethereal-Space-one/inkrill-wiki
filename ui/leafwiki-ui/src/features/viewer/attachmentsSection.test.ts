import { DIALOG_IMAGE_PREVIEW, DIALOG_VIDEO_PREVIEW } from '@/lib/registries'
import { describe, expect, it, vi } from 'vitest'
import { buildAttachmentsSection } from './attachmentsSection'

describe('buildAttachmentsSection', () => {
  it('maps a document attachment to a download item', () => {
    const section = buildAttachmentsSection(
      [{ name: 'notes.pdf', url: '/assets/p1/notes.pdf' }],
      vi.fn(),
    )

    expect(section).toEqual({
      id: 'attachments',
      titleKey: 'toc.downloads',
      items: [
        {
          kind: 'download',
          key: '/assets/p1/notes.pdf',
          label: 'notes.pdf',
          href: '/assets/p1/notes.pdf',
          fileName: 'notes.pdf',
          testId: 'download-notes.pdf',
        },
      ],
    })
  })

  it('opens images and videos in the reader and leaves Office files downloadable', () => {
    const openDialog = vi.fn()
    const { items } = buildAttachmentsSection(
      [
        { name: 'photo #1.png', url: '/assets/p1/photo #1.png' },
        { name: 'walkthrough.MP4', url: '/assets/p1/walkthrough.MP4' },
        ...['docx', 'xlsx', 'pptx'].map((ext) => ({
          name: `file.${ext}`,
          url: `/assets/p1/file.${ext}`,
        })),
      ],
      openDialog,
    )
    const [image, video, ...office] = items
    if (image.kind !== 'anchor' || video.kind !== 'anchor') {
      throw new Error('Media attachments must have preview actions')
    }
    image.onSelect?.()
    video.onSelect?.()
    expect(openDialog).toHaveBeenNthCalledWith(1, DIALOG_IMAGE_PREVIEW, {
      src: '/assets/p1/photo%20%231.png',
      alt: 'photo #1.png',
      downloadName: 'photo #1.png',
    })
    expect(openDialog).toHaveBeenNthCalledWith(2, DIALOG_VIDEO_PREVIEW, {
      src: '/assets/p1/walkthrough.MP4',
      filename: 'walkthrough.MP4',
    })
    expect(office.map((item) => item.kind)).toEqual([
      'download',
      'download',
      'download',
    ])
  })

  it('returns an empty section without attachments', () => {
    expect(buildAttachmentsSection([], vi.fn()).items).toEqual([])
  })
})
