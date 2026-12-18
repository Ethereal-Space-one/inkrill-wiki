import { Moon, Sun } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { useDesignModeStore } from './designmode'
import { TooltipWrapper } from '@/components/TooltipWrapper'
import { useAppMode } from '@/lib/useAppMode'
import { useIsMobile } from '@/lib/useIsMobile'
import { useResolvedDesignMode } from '@/useApplyDesignMode'

export default function DesignToggle() {
  const { t } = useTranslation('viewer')
  const mode = useResolvedDesignMode()
  const setMode = useDesignModeStore((s) => s.setMode)
  const label =
    mode === 'dark'
      ? t('designToggle.switchToLight')
      : t('designToggle.switchToDark')
  const isMobile = useIsMobile()
  const appMode = useAppMode()

  if (isMobile && appMode === 'edit') return null

  return (
    <TooltipWrapper label={label} align="center">
      <Button
        variant="outline"
        size="icon"
        aria-label={label}
        onClick={() => setMode(mode === 'dark' ? 'light' : 'dark')}
      >
        {mode === 'dark' ? <Sun aria-hidden /> : <Moon aria-hidden />}
      </Button>
    </TooltipWrapper>
  )
}
