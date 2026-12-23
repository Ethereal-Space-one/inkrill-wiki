import { TooltipProvider } from '@/components/ui/tooltip'
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ToolbarButton } from './ToolbarButton'

vi.mock('@/lib/useIsMobile', () => ({ useIsMobile: () => false }))

it('only announces a pressed state for toolbar toggles', () => {
  const action = { icon: null, hotkey: '', onClick: vi.fn() }
  render(
    <TooltipProvider>
      <ToolbarButton {...action} label="Copy" />
      <ToolbarButton {...action} label="Outline" active={false} />
      <ToolbarButton {...action} label="Focus" active />
    </TooltipProvider>,
  )
  expect(screen.getByRole('button', { name: 'Copy' })).not.toHaveAttribute(
    'aria-pressed',
  )
  expect(
    screen.getByRole('button', { name: 'Outline', pressed: false }),
  ).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Focus', pressed: true }),
  ).toBeInTheDocument()
})
