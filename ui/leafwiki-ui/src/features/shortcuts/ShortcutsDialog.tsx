import BaseDialog from '@/components/BaseDialog'
import i18next from '@/lib/i18n'
import {
  getShortcutDisplayLabel,
  getVisibleShortcutsForModes,
} from '@/lib/shortcuts/shortcutCatalog'
import { useAppMode } from '@/lib/useAppMode'
import { DIALOG_SHORTCUTS_HELP } from '@/lib/registries'
import { useHotKeysStore } from '@/stores/hotkeys'
import { useShallow } from 'zustand/react/shallow'

const isMacOS =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/.test(navigator.platform)

export function ShortcutsDialog({
  onCloseAutoFocus,
}: {
  onCloseAutoFocus?: (event: Event) => void
}) {
  const appMode = useAppMode()
  // A reading route can be missing a page, its outline or the history feature.
  // Only advertise document actions actually registered behind this dialog.
  const shortcuts = useHotKeysStore(
    useShallow(({ registeredHotkeys }) =>
      getVisibleShortcutsForModes([appMode, 'dialog']).filter((shortcut) => {
        if (!/^(viewer|editor)\./.test(shortcut.id)) return true
        // Escape can also belong to the dialog itself.
        return registeredHotkeys[shortcut.keyCombo]
          ?.filter((entry) => entry.mode.includes(appMode))
          .at(-1)?.enabled
      }),
    ),
  )

  return (
    <BaseDialog
      onCloseAutoFocus={onCloseAutoFocus}
      dialogType={DIALOG_SHORTCUTS_HELP}
      dialogTitle={i18next.t('shortcutsHelp.title', { ns: 'viewer' })}
      dialogDescription={i18next.t('shortcutsHelp.description', {
        ns: 'viewer',
      })}
      testidPrefix="shortcuts-help-dialog"
      contentClassName="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]"
      cancelButton={{
        label: i18next.t('shortcutsHelp.closeButton', { ns: 'viewer' }),
        variant: 'outline',
        autoFocus: true,
      }}
      defaultAction="cancel"
      onClose={() => true}
      onConfirm={async () => true}
    >
      <div className="space-y-3 pt-2" data-testid="shortcuts-help-dialog">
        <p className="text-muted-foreground text-sm font-medium">
          {i18next.t('shortcutsHelp.currentMode', {
            ns: 'viewer',
            mode: i18next.t(`shortcutsHelp.modes.${appMode}`, { ns: 'viewer' }),
          })}
        </p>
        <p className="text-muted-foreground text-sm">
          {i18next.t('shortcutsHelp.dialogHint', { ns: 'viewer' })}
        </p>
        <div className="rounded-md border">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-3 p-4">
            {shortcuts.map((shortcut) => (
              <div key={shortcut.id} className="contents">
                <span className="text-sm">
                  {i18next.t(shortcut.labelKey, { ns: 'viewer' })}
                </span>
                <span className="text-muted-foreground text-right text-sm font-medium whitespace-nowrap">
                  {getShortcutDisplayLabel(shortcut.id, isMacOS)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </BaseDialog>
  )
}
