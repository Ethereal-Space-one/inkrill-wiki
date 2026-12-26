import { Button } from '@/components/ui/button'
import { DIALOG_PAGE_QUICK_SWITCHER } from '@/lib/registries'
import {
  SIDEBAR_OPEN_HOTKEYS,
  getShortcutDisplayLabel,
} from '@/lib/shortcuts/shortcutCatalog'
import { useDialogsStore } from '@/stores/dialogs'
import { Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'

const isMacOS =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/.test(navigator.platform)
const quickSwitcherHotkeyLabel = getShortcutDisplayLabel(
  'page.quickSwitcher.open',
  isMacOS,
)

export function PageQuickSwitcherTrigger() {
  const { t } = useTranslation('viewer')
  const openDialog = useDialogsStore((state) => state.openDialog)
  return (
    <Button
      type="button"
      variant="ghost"
      aria-haspopup="dialog"
      data-testid="knowledge-search"
      data-allow-hotkeys={SIDEBAR_OPEN_HOTKEYS}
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
