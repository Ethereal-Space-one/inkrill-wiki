import '@/lib/i18n'
import { DIALOG_CHANGE_USER_PASSWORD } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'
import { useSessionStore } from '@/stores/session'
import { useUserStore } from '@/stores/users'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ChangeOwnPasswordPanel } from '../settings/account/ChangeOwnPasswordPanel'
import { ChangePasswordDialog } from './ChangePasswordDialog'

const target = {
  id: 'other',
  username: 'reader',
  email: 'reader@example.com',
  role: 'viewer',
  totpEnabled: false,
  mustSetPassword: false,
} as const

function openForm(own: boolean) {
  const save = vi.fn(() => new Promise<never>(() => {}))
  useUserStore.setState({
    users: [target],
    changeOwnPassword: save,
    updateUser: save,
  })
  if (own) {
    useSessionStore.setState({
      user: { ...target, id: 'self', username: 'admin', role: 'admin' },
    })
    render(<ChangeOwnPasswordPanel />)
    fireEvent.change(screen.getByTestId('change-own-password-old'), {
      target: { value: 'old-password' },
    })
  } else {
    useDialogsStore.getState().openDialog(DIALOG_CHANGE_USER_PASSWORD)
    render(
      <ChangePasswordDialog userId={target.id} username={target.username} />,
    )
  }

  return {
    save,
    button: screen.getByTestId(
      own
        ? 'change-own-password-save'
        : 'change-user-password-dialog-button-confirm',
    ),
    password: (value: string) =>
      fireEvent.change(screen.getByPlaceholderText('New Password'), {
        target: { value },
      }),
    confirm: (value: string) =>
      fireEvent.change(screen.getByPlaceholderText('Confirm Password'), {
        target: { value },
      }),
  }
}

describe.each([
  { form: 'account settings', own: true },
  { form: 'administrator reset', own: false },
])('password confirmation in $form', ({ own }) => {
  it('rechecks both directions and submits the corrected password only once', () => {
    const { password, confirm, button, save } = openForm(own)
    const mismatch = 'Passwords do not match'
    password('new-password-x')
    expect(screen.queryByText(mismatch)).not.toBeInTheDocument()
    expect(button).toBeDisabled()
    confirm('new-password')
    expect(screen.getByText(mismatch)).toBeInTheDocument()
    expect(button).toBeDisabled()

    password('new-password')
    expect(screen.queryByText(mismatch)).not.toBeInTheDocument()
    expect(button).toBeEnabled()

    password('another-password')
    expect(screen.getByText(mismatch)).toBeInTheDocument()
    expect(button).toBeDisabled()
    confirm('another-password')
    expect(screen.queryByText(mismatch)).not.toBeInTheDocument()
    expect(button).toBeEnabled()
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(button)
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(save).toHaveBeenCalledOnce()
    expect(screen.getByPlaceholderText('New Password')).toHaveAttribute(
      'readonly',
    )
    expect(screen.getByPlaceholderText('Confirm Password')).toHaveAttribute(
      'readonly',
    )
    if (own)
      expect(screen.getByTestId('change-own-password-old')).toHaveAttribute(
        'readonly',
      )
    if (own)
      expect(save).toHaveBeenCalledWith('old-password', 'another-password')
    else
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: target.id,
          password: 'another-password',
        }),
      )
  })

  it('requires both fields and still enforces the minimum length when they match', () => {
    const { password, confirm, button } = openForm(own)
    expect(button).toBeDisabled()
    confirm('1234567')
    expect(button).toBeDisabled()
    password('1234567')
    expect(
      screen.getByText('Password must be at least 8 characters long'),
    ).toBeInTheDocument()
    expect(button).toBeDisabled()
    confirm('12345678')
    password('12345678')
    expect(button).toBeEnabled()
    confirm('')
    expect(button).toBeDisabled()
    password('')
    expect(button).toBeDisabled()
  })
})
