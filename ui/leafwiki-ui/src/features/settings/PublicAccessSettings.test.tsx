import '@/lib/i18n'
import { useConfigStore } from '@/stores/config'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PublicAccessSettings from './PublicAccessSettings'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}))

import { toast } from 'sonner'

const setPublicAccess = vi.fn()

function setConfig(
  overrides: Partial<ReturnType<typeof useConfigStore.getState>>,
) {
  useConfigStore.setState({
    authDisabled: false,
    publicAccess: false,
    publicAccessEnvManaged: false,
    setPublicAccess,
    ...overrides,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  setPublicAccess.mockResolvedValue(undefined)
})

describe('PublicAccessSettings', () => {
  it('env-managed: shows the status-only notice and no toggle control', () => {
    setConfig({ publicAccessEnvManaged: true, publicAccess: true })
    render(<PublicAccessSettings />)

    expect(screen.getByTestId('public-access-env-managed')).toBeInTheDocument()
    expect(screen.queryByTestId('public-access-enable')).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('public-access-disable'),
    ).not.toBeInTheDocument()
  })

  it('settings-managed + off: enabling goes through a confirm dialog', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    setConfig({ publicAccess: false })
    render(<PublicAccessSettings />)

    await user.click(screen.getByTestId('public-access-enable'))
    // Not applied until the dialog is confirmed.
    expect(setPublicAccess).not.toHaveBeenCalled()

    const confirm = await screen.findByTestId('public-access-confirm')
    expect(confirm).toHaveAccessibleName('Make entire site public')
    expect(confirm).toHaveClass('bg-destructive')
    expect(confirm).not.toHaveClass('bg-primary')
    await user.click(confirm)
    expect(setPublicAccess).toHaveBeenCalledWith(true)
    expect(toast.success).toHaveBeenCalled()
  })

  it('focuses Cancel first and returns focus without publishing on Enter', async () => {
    const user = userEvent.setup()
    setConfig({ publicAccess: false })
    render(<PublicAccessSettings />)

    const trigger = screen.getByRole('button', {
      name: 'Make entire site public',
    })
    trigger.focus()
    await user.keyboard('{Enter}')
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveAccessibleDescription(
      /read every page without signing in/i,
    )
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus(),
    )
    await user.keyboard('{Enter}')
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(setPublicAccess).not.toHaveBeenCalled()
  })

  it('distinguishes unauthenticated editing from read-only public access', () => {
    setConfig({ authDisabled: true, publicAccess: true })
    render(<PublicAccessSettings />)
    expect(screen.getByText(/read and edit without signing in/i)).toBeVisible()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('settings-managed + on: confirms before requiring sign-in', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    setConfig({ publicAccess: true })
    render(<PublicAccessSettings />)

    await user.click(screen.getByTestId('public-access-disable'))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus(),
    )
    expect(setPublicAccess).not.toHaveBeenCalled()
    expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(
      /existing links/i,
    )
    await user.click(screen.getByTestId('public-access-confirm'))
    expect(setPublicAccess).toHaveBeenCalledWith(false)
    expect(toast.success).toHaveBeenCalled()
  })

  it('keeps the failed change inline until cancellation and clears it on reopen', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    setPublicAccess.mockRejectedValueOnce(new Error('boom'))
    setConfig({ publicAccess: true })
    render(<PublicAccessSettings />)

    await user.click(screen.getByTestId('public-access-disable'))
    await user.click(screen.getByTestId('public-access-confirm'))
    expect(screen.getByTestId('public-access-confirm')).toBeEnabled()
    expect(screen.getByRole('alert')).toBeVisible()
    expect(toast.success).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByTestId('public-access-disable'))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(setPublicAccess).toHaveBeenCalledTimes(1)
  })
})
