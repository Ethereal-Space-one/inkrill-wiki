// Hook to provide toolbar actions for the page viewer

import {
  createHotkeyDefinition,
  getShortcutDisplayLabel,
} from '@/lib/shortcuts/shortcutCatalog'
import { useAppMode } from '@/lib/useAppMode'
import { isHotkeyAllowedOnElement } from '@/lib/hotkeys'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { HotKeyDefinition, useHotKeysStore } from '@/stores/hotkeys'
import { Save, X, Cloud } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useUserSettingsStore } from '@/stores/userSettings'
import { useIsMobile } from '@/lib/useIsMobile'
import { type ToolbarButton, useToolbarStore } from '../toolbar/toolbarStore'
import { usePageEditorStore } from './pageEditorStore'
import { isDirtyState } from './pageEditorStore'
import type { DocumentEditorHandle } from './documentEditor'

export interface ToolbarActionsOptions {
  savePage: () => void
  closePage: () => void
  formatBold: () => void
  formatItalic: () => void
  formatInlineCode: () => void
  openLinkDialog: () => void
  insertHeading: (level: 1 | 2 | 3) => void
  getEditor?: () => DocumentEditorHandle | null
}

// Hook to set up toolbar actions based on app mode and read-only status
export function useToolbarActions({
  savePage,
  closePage,
  formatBold,
  formatItalic,
  formatInlineCode,
  openLinkDialog,
  insertHeading,
  getEditor,
}: ToolbarActionsOptions) {
  const { t } = useTranslation('editor')
  const setButtons = useToolbarStore((state) => state.setButtons)
  const appMode = useAppMode()
  const readOnlyMode = useIsReadOnly()
  const hasPage = usePageEditorStore(
    (state) => !!state.initialPage && !state.error && !state.notFound,
  )
  const canEdit = appMode === 'edit' && !readOnlyMode && hasPage
  const isMobile = useIsMobile()
  const registerHotkey = useHotKeysStore((s) => s.registerHotkey)
  const unregisterHotkey = useHotKeysStore((s) => s.unregisterHotkey)

  const dirty = usePageEditorStore(isDirtyState)
  const autoSave = useUserSettingsStore((s) => s.autoSave)
  const toggleAutoSave = useUserSettingsStore((s) => s.toggleAutoSave)
  const isMacOS =
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad|iPod/.test(navigator.platform)

  // useEffect to set toolbar buttons
  useEffect(() => {
    if (!canEdit) {
      setButtons([])
      return
    }

    const buttons: ToolbarButton[] = [
      {
        id: 'close-editor',
        label: t('toolbar.closeEditorButton'),
        hotkey: getShortcutDisplayLabel('editor.page.close', isMacOS),
        icon: <X size={18} />,
        action: closePage,
        variant: 'destructive',
        className: 'toolbar-button__close-editor',
      },
      {
        id: 'save-page',
        label: t('toolbar.savePageButton'),
        hotkey: getShortcutDisplayLabel('editor.page.save', isMacOS),
        icon: <Save size={18} />,
        variant: 'default',
        disabled: !dirty,
        className: 'toolbar-button__save-page',
        action: savePage,
      },
    ]

    if (!isMobile) {
      buttons.push({
        id: 'toggle-auto-save',
        label: t('toolbar.autoSave'),
        hotkey: '',
        icon: <Cloud size={18} />,
        variant: 'outline',
        active: autoSave,
        className: 'toolbar-button__toggle-auto-save',
        action: toggleAutoSave,
      })
    }

    setButtons(buttons)
    return () => setButtons([])
  }, [
    canEdit,
    isMobile,
    setButtons,
    dirty,
    savePage,
    closePage,
    autoSave,
    toggleAutoSave,
    isMacOS,
    t,
  ])

  // Register hotkeys
  useEffect(() => {
    if (!canEdit) {
      return
    }

    const editorCloseShouldHandle = () => {
      const editor = getEditor?.()
      if (!editor) return false

      const activeElement = document.activeElement
      if (activeElement instanceof Element) {
        if (isHotkeyAllowedOnElement(activeElement, 'Escape')) {
          return true
        }
      }

      return editor.isFocused()
    }

    const saveHotKey: HotKeyDefinition = createHotkeyDefinition(
      'editor.page.save',
      savePage,
    )

    const closeHotkey: HotKeyDefinition = createHotkeyDefinition(
      'editor.page.close',
      () => {
        if (!getEditor?.()?.dismissEscape()) closePage()
      },
      { shouldHandle: editorCloseShouldHandle },
    )

    const boldHotkey: HotKeyDefinition = createHotkeyDefinition(
      'editor.format.bold',
      formatBold,
    )

    const italicHotkey: HotKeyDefinition = createHotkeyDefinition(
      'editor.format.italic',
      formatItalic,
    )

    const heading1Hotkey: HotKeyDefinition = createHotkeyDefinition(
      'editor.heading.one',
      () => insertHeading(1),
    )

    const heading2Hotkey: HotKeyDefinition = createHotkeyDefinition(
      'editor.heading.two',
      () => insertHeading(2),
    )

    const heading3Hotkey: HotKeyDefinition = createHotkeyDefinition(
      'editor.heading.three',
      () => insertHeading(3),
    )

    const inlineCodeHotkey: HotKeyDefinition = createHotkeyDefinition(
      'editor.format.inlineCode',
      formatInlineCode,
    )

    const linkHotkey: HotKeyDefinition = createHotkeyDefinition(
      'editor.link.insert',
      openLinkDialog,
    )

    registerHotkey(saveHotKey)
    registerHotkey(closeHotkey)
    registerHotkey(boldHotkey)
    registerHotkey(italicHotkey)
    registerHotkey(heading1Hotkey)
    registerHotkey(heading2Hotkey)
    registerHotkey(heading3Hotkey)
    registerHotkey(inlineCodeHotkey)
    registerHotkey(linkHotkey)

    return () => {
      unregisterHotkey(saveHotKey)
      unregisterHotkey(closeHotkey)
      unregisterHotkey(boldHotkey)
      unregisterHotkey(italicHotkey)
      unregisterHotkey(heading1Hotkey)
      unregisterHotkey(heading2Hotkey)
      unregisterHotkey(heading3Hotkey)
      unregisterHotkey(inlineCodeHotkey)
      unregisterHotkey(linkHotkey)
    }
  }, [
    canEdit,
    savePage,
    closePage,
    formatBold,
    formatItalic,
    formatInlineCode,
    openLinkDialog,
    insertHeading,
    getEditor,
    registerHotkey,
    unregisterHotkey,
    dirty,
    isMacOS,
  ])
}
