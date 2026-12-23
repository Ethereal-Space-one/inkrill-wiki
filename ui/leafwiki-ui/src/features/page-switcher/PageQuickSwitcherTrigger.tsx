import { Button } from '@/components/ui/button'
import { DIALOG_PAGE_QUICK_SWITCHER } from '@/lib/registries'
import {
  createHotkeyDefinition,
  getShortcutDisplayLabel,
} from '@/lib/shortcuts/shortcutCatalog'
import { useAppMode } from '@/lib/useAppMode'
import { useDialogsStore } from '@/stores/dialogs'
import { useHotKeysStore } from '@/stores/hotkeys'
import { Search } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useTrackNavigationPages } from './useNavigationResults'

const isMacOS =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/.test(navigator.platform)
const quickSwitcherHotkeyLabel = getShortcutDisplayLabel(
  'page.quickSwitcher.open',
  isMacOS,
)

export function PageQuickSwitcherTrigger() {
  const { t } = useTranslation('viewer')
  useTrackNavigationPages()
  const appMode = useAppMode()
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

  if (appMode !== 'view') {
    return null
  }

  return (
    <Button
      type="button"
      variant="ghost"
      aria-haspopup="dialog"
      data-testid="knowledge-search"
      size="sm"
      onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true })
        openDialog(DIALOG_PAGE_QUICK_SWITCHER)
      }}
      aria-label={t('pageSwitcher.trigger')}
      title={t('pageSwitcher.triggerWithHotkey', {
        hotkey: quickSwitcherHotkeyLabel,
      })}
      className="knowledge-search"
    >
      <Search size={16} aria-hidden />
      <span className="knowledge-search__label">
        {t('pageSwitcher.trigger')}
      </span>
      <span className="knowledge-search__short" aria-hidden>
        {t('pageSwitcher.short')}
      </span>
      <kbd aria-hidden>{isMacOS ? '⌘ ⌥ P' : quickSwitcherHotkeyLabel}</kbd>
    </Button>
  )
}
