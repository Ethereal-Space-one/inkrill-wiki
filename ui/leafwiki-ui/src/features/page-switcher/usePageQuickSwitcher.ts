import { DIALOG_PAGE_QUICK_SWITCHER } from '@/lib/registries'
import { createHotkeyDefinition } from '@/lib/shortcuts/shortcutCatalog'
import { useDialogsStore } from '@/stores/dialogs'
import { useHotKeysStore } from '@/stores/hotkeys'
import { useEffect } from 'react'
import { useTrackNavigationPages } from './useNavigationResults'

// The button can move between the drawer and header. Keep recent pages and
// keyboard registration tied to the layout, not to either button position.
export function usePageQuickSwitcher() {
  useTrackNavigationPages()
  const openDialog = useDialogsStore((state) => state.openDialog)
  const registerHotkey = useHotKeysStore((state) => state.registerHotkey)
  const unregisterHotkey = useHotKeysStore((state) => state.unregisterHotkey)
  useEffect(() => {
    const hotkey = createHotkeyDefinition('page.quickSwitcher.open', () =>
      openDialog(DIALOG_PAGE_QUICK_SWITCHER),
    )
    registerHotkey(hotkey)
    return () => unregisterHotkey(hotkey)
  }, [openDialog, registerHotkey, unregisterHotkey])
}
