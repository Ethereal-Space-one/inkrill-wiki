import { cn } from '@/lib/utils'
import { TooltipWrapper } from '../../components/TooltipWrapper'
import { Button } from '../../components/ui/button'

export type ToolbarButtonProps = {
  permalink?: boolean
  testId?: string
  ref?: React.Ref<HTMLButtonElement>
  tabIndex?: number
  onFocus?: () => void
  label: string
  hotkey: string
  variant?: 'outline' | 'ghost' | 'link' | 'destructive' | 'default'
  onClick: () => void
  disabled?: boolean
  active?: boolean
  icon: React.ReactNode
  className?: string
}

export function ToolbarButton({
  testId,
  ref,
  tabIndex,
  onFocus,
  permalink,
  label,
  hotkey,
  onClick,
  disabled = false,
  active,
  icon,
  variant = 'outline',
  className,
}: ToolbarButtonProps) {
  const combinedClassName = cn(
    'h-8 w-8 shadow-xs',
    active &&
      'bg-primary/15 border-primary text-primary hover:bg-primary/20 hover:text-primary',
    className,
  )

  return (
    <TooltipWrapper
      label={hotkey ? `${label} (${hotkey})` : label}
      side="top"
      align="center"
    >
      <Button
        ref={ref}
        tabIndex={tabIndex}
        onFocus={onFocus}
        className={combinedClassName}
        variant={variant}
        size="icon"
        disabled={disabled}
        aria-label={label}
        aria-pressed={active}
        data-permalink={permalink || undefined}
        data-testid={
          testId ?? `${label.toLowerCase().replace(/ /g, '-')}-button`
        }
        onClick={onClick}
      >
        {icon}
      </Button>
    </TooltipWrapper>
  )
}
