import type { PageAttachment } from '@/lib/api/assets'
import {
  encodeAssetPath,
  isImageAsset,
  isVideoAsset,
} from '@/lib/assetMarkdown'
import { PANEL_SECTION_ATTACHMENTS } from '@/lib/panelSections'
import { DIALOG_IMAGE_PREVIEW, DIALOG_VIDEO_PREVIEW } from '@/lib/registries'
import { withBasePath } from '@/lib/routePath'
import type { useDialogsStore } from '@/stores/dialogs'
import type {
  PagePanelItem,
  PagePanelSection,
} from '../preview/pagePanelSection'

export function buildAttachmentsSection(
  attachments: PageAttachment[],
  openDialog: ReturnType<typeof useDialogsStore.getState>['openDialog'],
): PagePanelSection {
  return {
    id: PANEL_SECTION_ATTACHMENTS,
    titleKey: 'toc.downloads',
    items: attachments.map((file): PagePanelItem => {
      const src = withBasePath(encodeAssetPath(file.url))
      const entry = { key: file.url, label: file.name }
      if (isImageAsset(file.name)) {
        return {
          ...entry,
          kind: 'anchor',
          thumbnail: src,
          testId: `preview-${file.name}`,
          onSelect: () =>
            openDialog(DIALOG_IMAGE_PREVIEW, {
              src,
              alt: file.name,
              downloadName: file.name,
            }),
        }
      }
      if (isVideoAsset(file.name)) {
        return {
          ...entry,
          kind: 'anchor',
          testId: `preview-${file.name}`,
          onSelect: () =>
            openDialog(DIALOG_VIDEO_PREVIEW, { src, filename: file.name }),
        }
      }
      return {
        ...entry,
        kind: 'download',
        href: src,
        fileName: file.name,
        testId: `download-${file.name}`,
      }
    }),
  }
}
