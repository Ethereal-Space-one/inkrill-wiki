// The HotKeyHandler is responsible for handling hotkey events globally in the application.
// It registers event listeners for keydown events and calls the actions defined in the hotkey map.

import {
  getHotkeyComboFromEvent,
  isHotkeyAllowedOnElement,
} from '@/lib/hotkeys'
import { getShortcutDefinition } from '@/lib/shortcuts/shortcutCatalog'
import { useAppMode } from '@/lib/useAppMode'
import { useDialogsStore } from '@/stores/dialogs'
import { HotKeyDefinition, useHotKeysStore } from '@/stores/hotkeys'
import { useCallback, useEffect } from 'react'

export function HotKeyHandler() {
  const appMode = useAppMode()
  const isDialogOpen = useDialogsStore((state) => state.isAnyDialogOpen())
  const registeredHotkeys = useHotKeysStore((state) => state.registeredHotkeys)

  let currentMode = appMode
  if (isDialogOpen) {
    currentMode = 'dialog'
  }

  const onKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      // Skip events already handled by CodeMirror (e.g. search panel closing),
      // but not in dialog mode: BaseDialog deliberately calls e.preventDefault()
      // in onEscapeKeyDown to prevent Radix from self-closing the dialog, while
      // still relying on HotKeyHandler to dispatch the registered cancelHotkey.
      if (e.defaultPrevented && currentMode !== 'dialog') {
        return
      }

      const comboString = getHotkeyComboFromEvent(e)
      const switchPage =
        comboString ===
        getShortcutDefinition('page.quickSwitcher.open').keyCombo
      const target = e.target instanceof HTMLElement ? e.target : null
      // Radix Select renders its options in a portal. Let the listbox
      // select or dismiss before capture can submit or cancel its dialog.
      // During focus transfer the expanded trigger may still own the key.
      if (
        currentMode === 'dialog' &&
        (comboString === 'Enter' || comboString === 'Escape') &&
        (target ?? document.activeElement)?.closest(
          '[role="listbox"][data-state="open"], button[role="combobox"][aria-expanded="true"]',
        )
      ) {
        return
      }

      // Standalone Radix confirmations and menus do not register with
      // the app dialog store. Dismiss them before the underlying page
      // or sidebar can consume Escape.
      if (
        currentMode !== 'dialog' &&
        comboString === 'Escape' &&
        document.querySelector(
          '[role="alertdialog"][data-state="open"], [role="dialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"], [role="combobox"][aria-expanded="true"]',
        )
      )
        return

      // Let the focused control cancel its own draft or restore the
      // document selection before another panel can take Escape.
      if (
        comboString === 'Escape' &&
        target?.closest('.inline-find, [data-local-escape]')
      )
        return

      const documentHelp =
        currentMode === 'view' &&
        comboString === getShortcutDefinition('shortcuts.help.open').keyCombo
      const inlineNavigation =
        currentMode === 'view' &&
        (comboString ===
          getShortcutDefinition('viewer.page.history').keyCombo ||
          comboString ===
            getShortcutDefinition('sidebar.explorer.open').keyCombo ||
          comboString ===
            getShortcutDefinition('sidebar.search.open').keyCombo) &&
        !!target?.closest(
          '.inline-document, .page-viewer__subheader[data-inline]',
        )
      const navigation = switchPage || documentHelp || inlineNavigation
      // The reading route also hosts a live editor. Its input, IME and
      // formatting shortcuts must never trigger viewer actions such as E.
      if (
        target?.closest('.cm-search, [data-testid="live-selection-tools"]') ||
        (!navigation && target?.closest('.live-editor'))
      ) {
        return
      }

      // Escape bypasses the button/textarea guard below so it always reaches
      // the registered hotkey (e.g. closing a dialog or the editor).
      if (comboString !== 'Escape') {
        // if the focus is on a button or textarea, we don't trigger hotkeys;
        // this allows normal typing and button interactions
        const activeElement = document.activeElement
        if (
          activeElement &&
          (activeElement.tagName === 'BUTTON' ||
            activeElement.tagName === 'INPUT' ||
            activeElement.tagName === 'SELECT' ||
            activeElement.tagName === 'TEXTAREA')
        ) {
          if (
            !(navigation && activeElement.tagName === 'BUTTON') &&
            !isHotkeyAllowedOnElement(activeElement, comboString)
          ) {
            return
          }
        }
      }

      const registeredKeys = registeredHotkeys[comboString] as
        HotKeyDefinition[] | undefined

      if (!registeredKeys || registeredKeys.length === 0) {
        return
      }

      const registeredKey =
        registeredKeys[
          registeredKeys.length - 1
        ] /* get the last registered hotkey */

      if (
        registeredKey &&
        registeredKey.enabled &&
        registeredKey.mode.includes(currentMode) &&
        (registeredKey.shouldHandle?.() ?? true)
      ) {
        e.stopPropagation()
        e.preventDefault()
        registeredKey.action()
      }
    },
    [registeredHotkeys, currentMode],
  )

  useEffect(() => {
    // Capture phase so we can preventDefault before the browser handles the
    // same combo (e.g. Ctrl+Alt+P opening print / private-window shortcuts).
    // See https://github.com/perber/leafwiki/issues/1314
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [onKeyDown])

  return <></>
}
