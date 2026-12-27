// Hook to provide toolbar actions for the page viewer

import { NODE_KIND_PAGE, type Page } from '@/lib/api/pages'
import {
  createHotkeyDefinition,
  getShortcutDisplayLabel,
} from '@/lib/shortcuts/shortcutCatalog'
import { useAppMode } from '@/lib/useAppMode'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { useConfigStore } from '@/stores/config'
import { HotKeyDefinition, useHotKeysStore } from '@/stores/hotkeys'
import {
  Copy,
  Download,
  Eye,
  FileCode2,
  ListFilter,
  Move,
  List,
  TextSearch,
  History,
  Link2,
  Pencil,
  Pin,
  PinOff,
  Printer,
  Trash2,
} from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { OrganizationAction } from '../page/usePageOrganization'
import { returnToPageActions } from '../toolbar/returnToPageActions'
import { type ToolbarButton, useToolbarStore } from '../toolbar/toolbarStore'

import { useViewerStore, type DocumentTool } from './viewer'

export interface ToolbarActionsOptions {
  pageKind?: Page['kind']
  printPage: () => void
  inline?: boolean
  editPage: () => void
  showHistory: () => void
  showPermalink: () => void
  deletePage: () => void
  copyPage: () => void
  rename?: OrganizationAction
  move?: OrganizationAction
  sort?: OrganizationAction
  isPinned: boolean
  onPinToggle: () => void
}

export function useToolbarActions({
  pageKind,
  inline,
  printPage,
  editPage,
  showHistory,
  showPermalink,
  deletePage,
  copyPage,
  rename,
  move,
  sort,
  isPinned,
  onPinToggle,
}: ToolbarActionsOptions) {
  const { t } = useTranslation('viewer')
  const tools = useViewerStore((s) =>
    s.documentTools?.id === s.page?.id ? s.documentTools : undefined,
  )
  const setButtons = useToolbarStore((state) => state.setButtons)
  const appMode = useAppMode()
  const readOnlyMode = useIsReadOnly()
  const enableRevision = useConfigStore((state) => state.enableRevision)
  const registerHotkey = useHotKeysStore((s) => s.registerHotkey)
  const unregisterHotkey = useHotKeysStore((s) => s.unregisterHotkey)
  const itemLabel =
    pageKind === NODE_KIND_PAGE
      ? t('pageToolbar.itemPage')
      : t('pageToolbar.itemSection')
  const isMacOS =
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad|iPod/.test(navigator.platform)

  useEffect(() => {
    if (!pageKind || readOnlyMode || appMode !== 'view') {
      setButtons([])
      return
    }

    // Keep the same order in the full toolbar and its compact menu.
    // Direct editing has its own history trigger alongside the outline.
    const buttons: ToolbarButton[] = []
    const tool = (
      id: DocumentTool,
      label: string,
      icon: React.ReactNode,
    ): ToolbarButton => ({
      id: 'live-' + id,
      label,
      icon,
      hotkey: id === 'find' ? (isMacOS ? 'Cmd+F' : 'Ctrl+F') : '',
      variant: 'outline',
      disabled: !tools,
      action: () => tools?.open(id),
    })
    if (!inline)
      buttons.push({
        id: 'edit-page',
        label: t('pageToolbar.editButton', { item: itemLabel }),
        hotkey: getShortcutDisplayLabel('viewer.page.edit', isMacOS),
        icon: <Pencil size={18} />,
        action: editPage,
      })
    buttons.push({
      id: 'page-permalink',
      label: t('pageToolbar.shareButton', { item: itemLabel }),
      hotkey: getShortcutDisplayLabel('viewer.page.permalink', isMacOS),
      icon: <Link2 size={18} />,
      variant: 'outline',
      action: showPermalink,
    })
    if (inline)
      buttons.push(
        tool('find', t('collaboration.find'), <TextSearch size={18} />),
        tool('preview', t('collaboration.pagePreview'), <Eye size={18} />),
        tool('source', t('collaboration.source'), <FileCode2 size={18} />),
        tool('details', t('collaboration.details'), <ListFilter size={18} />),
      )
    else if (enableRevision)
      buttons.push({
        id: 'page-history',
        label: t('pageToolbar.historyButton', { item: itemLabel }),
        hotkey: getShortcutDisplayLabel('viewer.page.history', isMacOS),
        icon: <History size={18} />,
        variant: 'outline',
        action: showHistory,
      })

    if (rename)
      buttons.push({
        id: 'rename-page',
        icon: <Pencil size={18} />,
        hotkey: '',
        label: t('treeActions.menuRename', { item: itemLabel }),
        action: () => rename(returnToPageActions),
      })
    buttons.push({
      id: 'copy-page',
      label: t('pageToolbar.copyButton', { item: itemLabel }),
      hotkey: getShortcutDisplayLabel('viewer.page.copy', isMacOS),
      icon: <Copy size={18} />,
      variant: 'outline',
      action: copyPage,
    })
    if (move)
      buttons.push({
        id: 'move-page',
        icon: <Move size={18} />,
        hotkey: '',
        label: t('treeActions.menuMove', { item: itemLabel }),
        action: () => move(returnToPageActions),
      })
    if (sort)
      buttons.push({
        id: 'sort-children',
        icon: <List size={18} />,
        hotkey: '',
        label: t('treeActions.menuSortChildren', { item: itemLabel }),
        action: () => sort(returnToPageActions),
      })
    buttons.push({
      id: 'pin-page',
      label: isPinned ? t('pinned.unpinPage') : t('pinned.pinPage'),
      hotkey: '',
      icon: isPinned ? <PinOff size={18} /> : <Pin size={18} />,
      variant: 'outline',
      action: onPinToggle,
    })

    if (inline)
      buttons.push(
        tool(
          'download',
          t('collaboration.exportMarkdown'),
          <Download size={18} />,
        ),
      )
    buttons.push(
      {
        id: 'print-page',
        label: t('pageToolbar.printButton', { item: itemLabel }),
        hotkey: getShortcutDisplayLabel('viewer.page.print', isMacOS),
        icon: <Printer size={18} />,
        action: printPage,
      },
      {
        id: 'delete-page',
        label: t('pageToolbar.deleteButton', { item: itemLabel }),
        hotkey: getShortcutDisplayLabel('viewer.page.delete', isMacOS),
        icon: <Trash2 size={18} />,
        variant: 'outline',
        destructive: true,
        action: deletePage,
      },
    )
    setButtons(buttons)

    const copyHotkey: HotKeyDefinition = createHotkeyDefinition(
      'viewer.page.copy',
      copyPage,
    )

    const permalinkHotkey: HotKeyDefinition = createHotkeyDefinition(
      'viewer.page.permalink',
      showPermalink,
    )

    const editHotkey: HotKeyDefinition = createHotkeyDefinition(
      'viewer.page.edit',
      editPage,
    )

    const printHotkey: HotKeyDefinition = createHotkeyDefinition(
      'viewer.page.print',
      printPage,
    )

    const historyHotkey: HotKeyDefinition = createHotkeyDefinition(
      'viewer.page.history',
      showHistory,
    )

    const deleteHotkey: HotKeyDefinition = createHotkeyDefinition(
      'viewer.page.delete',
      deletePage,
    )

    registerHotkey(editHotkey)
    registerHotkey(permalinkHotkey)
    registerHotkey(copyHotkey)
    registerHotkey(printHotkey)
    if (enableRevision) {
      registerHotkey(historyHotkey)
    }
    registerHotkey(deleteHotkey)

    return () => {
      // Permalink resolution and missing targets have no toolbar of their own.
      setButtons([])
      unregisterHotkey(editHotkey)
      unregisterHotkey(permalinkHotkey)
      unregisterHotkey(copyHotkey)
      unregisterHotkey(printHotkey)
      if (enableRevision) {
        unregisterHotkey(historyHotkey)
      }
      unregisterHotkey(deleteHotkey)
    }
  }, [
    appMode,
    tools,
    inline,
    pageKind,
    readOnlyMode,
    enableRevision,
    setButtons,
    deletePage,
    copyPage,
    rename,
    move,
    sort,
    editPage,
    printPage,
    showHistory,
    showPermalink,
    isPinned,
    onPinToggle,
    registerHotkey,
    unregisterHotkey,
    itemLabel,
    isMacOS,
    t,
  ])
}
