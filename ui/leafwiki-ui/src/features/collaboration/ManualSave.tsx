import { Button } from '@/components/ui/button'
import { Save } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { LiveState } from './session'

type Props = {
  state: LiveState
  onSave: () => void
  compact?: boolean
}

export function ManualSave({ state, onSave, compact }: Props) {
  const { t } = useTranslation('page')
  if (!state.manualSave || !state.canEdit) return null
  const label = t('sortDialog.save')
  return (
    <Button
      type="button"
      size={compact ? 'icon' : 'sm'}
      variant={state.dirty ? 'default' : 'outline'}
      className={compact ? 'size-8 shrink-0' : undefined}
      aria-label={label}
      title={label + ' (Ctrl / ⌘ + S)'}
      aria-keyshortcuts="Control+s Meta+s"
      disabled={state.status !== 'pending' || state.composing}
      data-testid="live-save"
      onClick={onSave}
    >
      <Save size={16} aria-hidden />
      {!compact && label}
    </Button>
  )
}
