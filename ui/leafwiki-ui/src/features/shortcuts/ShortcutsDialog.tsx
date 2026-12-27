import BaseDialog from '@/components/BaseDialog'
import { useViewerStore } from '@/features/viewer/viewer'
import i18next from '@/lib/i18n'
import {
  getShortcutDisplayLabel,
  getVisibleShortcutsForModes,
} from '@/lib/shortcuts/shortcutCatalog'
import { useAppMode } from '@/lib/useAppMode'
import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { useConfigStore } from '@/stores/config'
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
  // Inline documents share the reading route. Use the current editor's
  // readiness, not just the site setting, before offering writing shortcuts.
  const inlineEnabled = useConfigStore((s) => s.enableInlineEditing)
  const ready = useViewerStore(
    (s) => !!s.documentTools && s.documentTools.id === s.page?.id,
  )
  const readOnly = useIsReadOnly()
  const inline = appMode === 'view' && inlineEnabled && ready && !readOnly

  // A reading route can be missing a page, its outline or the history feature.
  // Only advertise document actions actually registered behind this dialog.
  const shortcuts = useHotKeysStore(
    useShallow(({ registeredHotkeys }) =>
      getVisibleShortcutsForModes([appMode, 'dialog']).filter((shortcut) => {
        if (!/^(viewer|editor)\./.test(shortcut.id)) return true
        if (
          readOnly &&
          (shortcut.id.startsWith('editor.') ||
            [
              'viewer.page.edit',
              'viewer.page.copy',
              'viewer.page.delete',
            ].includes(shortcut.id))
        )
          return false
        if (shortcut.id === 'viewer.page.edit' && inlineEnabled && !inline)
          return false
        // Escape can also belong to the dialog itself.
        return registeredHotkeys[shortcut.keyCombo]
          ?.filter((entry) => entry.mode.includes(appMode))
          .at(-1)?.enabled
      }),
    ),
  )

  const mode = inline ? 'inline' : appMode
  const viewingPage = useViewerStore((s) => !!s.page)
  const help = inline
    ? 'shortcutsHelp.inlineHint'
    : appMode === 'view' && viewingPage && readOnly
      ? 'collaboration.readerHelp'
      : 'shortcutsHelp.dialogHint'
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
            mode: i18next.t(`shortcutsHelp.modes.${mode}`, { ns: 'viewer' }),
          })}
        </p>
        <p className="text-muted-foreground text-sm">
          {i18next.t(help, { ns: 'viewer' })}
        </p>
        <div className="rounded-md border">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-3 p-4">
            {inline && (
              <>
                <span className="text-sm">
                  {i18next.t('shortcutsHelp.saveBody', { ns: 'viewer' })}
                </span>
                <span className="text-muted-foreground text-right text-sm font-medium whitespace-nowrap">
                  {getShortcutDisplayLabel('editor.page.save', isMacOS)}
                </span>
              </>
            )}
            {shortcuts.map((shortcut) => (
              <div key={shortcut.id} className="contents">
                <span className="text-sm">
                  {i18next.t(
                    inline && shortcut.id === 'viewer.page.edit'
                      ? 'shortcutsHelp.focusBody'
                      : shortcut.labelKey,
                    { ns: 'viewer' },
                  )}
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
