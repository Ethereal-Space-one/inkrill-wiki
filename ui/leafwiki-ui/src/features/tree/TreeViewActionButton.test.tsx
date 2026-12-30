import { TooltipProvider } from '@/components/ui/tooltip'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { it, expect, vi } from 'vitest'
import { TreeViewActionButton } from './TreeViewActionButton'

vi.mock('@/lib/useIsMobile', () => ({ useIsMobile: () => false }))

it('keeps a tree menu trigger mounted and hides its hint while the menu is open', async () => {
  const view = (expanded: boolean) => (
    <TooltipProvider delayDuration={0}>
      <TreeViewActionButton
        aria-expanded={expanded}
        aria-haspopup="menu"
        tooltip="Organize"
        actionName="tree-overflow"
        icon={null}
      />
    </TooltipProvider>
  )
  const { rerender } = render(view(false))
  const button = screen.getByRole('button', { name: 'Organize' })
  fireEvent.focus(button)
  expect(await screen.findByRole('tooltip')).toHaveTextContent('Organize')
  rerender(view(true))
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  expect(screen.getByRole('button')).toBe(button)
  fireEvent.blur(button)
  fireEvent.focus(button)
  expect(screen.queryByRole('tooltip')).toBeNull()
})
