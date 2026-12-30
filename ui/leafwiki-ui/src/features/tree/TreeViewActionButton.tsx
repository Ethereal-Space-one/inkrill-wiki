import { TooltipWrapper } from '@/components/TooltipWrapper'
import { ComponentPropsWithoutRef, forwardRef, useState } from 'react'

type TreeViewActionButtonProps = {
  actionName: string
  icon: React.ReactNode
  tooltip: string
} & ComponentPropsWithoutRef<'button'>

export const TreeViewActionButton = forwardRef<
  HTMLButtonElement,
  TreeViewActionButtonProps
>(function TreeViewActionButton(
  { onClick, icon, actionName, tooltip, type = 'button', ...props },
  ref,
) {
  // Hover can schedule a tooltip just before the menu receives focus. Keep
  // that delayed layer out of the Escape stack while the menu is expanded.
  const [hintOpen, setHintOpen] = useState(false)
  const expanded =
    props['aria-expanded'] === true || props['aria-expanded'] === 'true'
  return (
    <div className="group mr-2 flex" data-tree-action={actionName}>
      <TooltipWrapper
        label={tooltip}
        side="top"
        align="start"
        open={hintOpen && !expanded}
        onOpenChange={setHintOpen}
      >
        <button
          {...props}
          ref={ref}
          type={type}
          onClick={(e) => {
            onClick?.(e)
            e.stopPropagation()
          }}
          className="btn-treeview"
          aria-label={tooltip}
          data-testid={`tree-view-action-button-${actionName}`}
        >
          {icon}
        </button>
      </TooltipWrapper>
    </div>
  )
})
