// Hook to provide toolbar actions for the page viewer

import { NODE_KIND_PAGE, type Page } from '@/lib/api/pages'
import {
  createHotkeyDefinition,
  getShortcutDisplayLabel,
} from '@/lib/shortcuts/shortcutCatalog'
import { useAppMode } from '@/lib/useAppMode'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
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
  showHistory: (fromMenu?: boolean) => void
  findInPreview: () => void
  canOpenHistory: boolean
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
  findInPreview,
  canOpenHistory,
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
    if (!pageKind || appMode !== 'view') {
      setButtons([])
      return
    }

    // Keep the same order in the full toolbar and its compact menu.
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
    if (!inline && !readOnlyMode)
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
    if (readOnlyMode)
      buttons.push({
        id: 'live-find',
        label: t('document.find'),
        className: 'reader-find-trigger',
        hotkey: '',
        icon: <TextSearch size={18} />,
        action: findInPreview,
      })
    else if (inline)
      buttons.push(
        tool('find', t('collaboration.find'), <TextSearch size={18} />),
        tool('preview', t('collaboration.pagePreview'), <Eye size={18} />),
        tool('source', t('collaboration.source'), <FileCode2 size={18} />),
        tool('details', t('collaboration.details'), <ListFilter size={18} />),
      )
    // Keep one predictable route even when the outline changes or collapses.
    if (canOpenHistory)
      buttons.push({
        id: 'page-history',
        label: t('pageToolbar.historyButton', { item: itemLabel }),
        hotkey: getShortcutDisplayLabel('viewer.page.history', isMacOS),
        icon: <History size={18} />,
        variant: 'outline',
        action: () => showHistory(true),
      })

    if (!readOnlyMode) {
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
    }
    buttons.push({
      id: 'print-page',
      label: t('pageToolbar.printButton', { item: itemLabel }),
      hotkey: getShortcutDisplayLabel('viewer.page.print', isMacOS),
      icon: <Printer size={18} />,
      action: printPage,
    })
    if (!readOnlyMode)
      buttons.push({
        id: 'delete-page',
        label: t('pageToolbar.deleteButton', { item: itemLabel }),
        hotkey: getShortcutDisplayLabel('viewer.page.delete', isMacOS),
        icon: <Trash2 size={18} />,
        variant: 'outline',
        destructive: true,
        action: deletePage,
      })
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
      () => showHistory(),
    )

    const deleteHotkey: HotKeyDefinition = createHotkeyDefinition(
      'viewer.page.delete',
      deletePage,
    )

    const shortcuts = [permalinkHotkey, printHotkey]
    if (canOpenHistory) shortcuts.push(historyHotkey)
    if (!readOnlyMode) shortcuts.push(editHotkey, copyHotkey, deleteHotkey)
    shortcuts.forEach((shortcut) => registerHotkey(shortcut))

    return () => {
      setButtons([])
      shortcuts.forEach((shortcut) => unregisterHotkey(shortcut))
    }
  }, [
    appMode,
    tools,
    inline,
    pageKind,
    readOnlyMode,
    canOpenHistory,
    findInPreview,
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
