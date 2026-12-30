import '@/lib/i18n'
import { DialogManager } from '@/components/DialogManager'
import { DIALOG_USER_FORM } from '@/lib/registries'
import { useConfigStore } from '@/stores/config'
import { useDialogsStore } from '@/stores/dialogs'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UserFormDialog } from './UserFormDialog'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}))

vi.mock('@/lib/api/users', () => ({
  getUsers: vi.fn().mockResolvedValue([]),
  createUser: vi.fn(),
  updateUser: vi.fn(),
  inviteUser: vi.fn(),
  resendInvite: vi.fn(),
  deleteUser: vi.fn(),
}))

import * as userAPI from '@/lib/api/users'
import { toast } from 'sonner'

describe('UserFormDialog instance isolation', () => {
  const editor = {
    id: 'u1',
    username: 'lin',
    email: 'lin@example.com',
    role: 'editor',
    mustSetPassword: false,
    totpEnabled: false,
  } as const
  const viewer = {
    ...editor,
    id: 'u2',
    username: 'reader',
    email: 'reader@example.com',
    role: 'viewer',
  } as const

  function open(user: userAPI.User) {
    useDialogsStore.getState().openDialog(DIALOG_USER_FORM, { user })
  }
  function reopen(user: userAPI.User) {
    act(() => useDialogsStore.getState().closeDialog())
    act(() => open(user))
  }

  beforeEach(async () => {
    vi.clearAllMocks()
    vi.mocked(userAPI.updateUser).mockImplementation(
      async ({ id, username, email, role }) => ({
        id,
        username,
        email,
        role,
        totpEnabled: false,
        mustSetPassword: false,
      }),
    )
    open(editor)
    render(<DialogManager />)
    await screen.findByDisplayValue(editor.username)
  })

  it.each([viewer, editor])(
    'discards the previous draft when reopening $username during the exit animation',
    async (target) => {
      fireEvent.change(screen.getByDisplayValue(editor.username), {
        target: { value: 'unsaved' },
      })
      reopen(target)
      expect(screen.getByPlaceholderText('username')).toHaveValue(
        target.username,
      )
      expect(screen.getByPlaceholderText('email')).toHaveValue(target.email)
      expect(screen.getByRole('combobox')).toHaveTextContent(
        new RegExp(target.role, 'i'),
      )
      expect(screen.getByRole('combobox')).toHaveAccessibleDescription(
        target.role === 'editor' ? /create and edit/i : /cannot edit/i,
      )
      fireEvent.click(screen.getByTestId('user-form-dialog-button-confirm'))
      await waitFor(() =>
        expect(useDialogsStore.getState().dialogType).toBeNull(),
      )
      expect(userAPI.updateUser).toHaveBeenCalledWith({
        id: target.id,
        username: target.username,
        email: target.email,
        role: target.role,
        password: undefined,
      })
    },
  )

  it('locks only the submitted account until its save finishes', async () => {
    let finish!: () => void
    vi.mocked(userAPI.updateUser).mockReturnValueOnce(
      new Promise<userAPI.User>((resolve) => {
        finish = () => resolve(editor)
      }),
    )
    fireEvent.click(screen.getByTestId('user-form-dialog-button-confirm'))
    expect(userAPI.updateUser).toHaveBeenCalledTimes(1)
    expect(screen.getByPlaceholderText('username')).toHaveAttribute('readonly')
    expect(screen.getByPlaceholderText('email')).toHaveAttribute('readonly')
    expect(screen.getByRole('combobox')).toBeDisabled()
    reopen(viewer)
    await act(async () => {
      finish()
    })
    expect(screen.getByPlaceholderText('username')).toHaveValue(viewer.username)
    expect(screen.getByTestId('user-form-dialog-button-confirm')).toBeEnabled()
    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe('UserFormDialog invite mode', () => {
  beforeEach(() => {
    useDialogsStore.setState({
      dialogType: DIALOG_USER_FORM,
      dialogProps: null,
    })
    vi.clearAllMocks()
  })

  it('hides the mode toggle and password field is required when SMTP is disabled', () => {
    useConfigStore.setState({ smtpEnabled: false })
    render(<UserFormDialog />)

    expect(screen.queryByText('Send invite email')).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('password')).toBeInTheDocument()
  })

  it.each([{ loginUrl: '/sso' }, { httpRemoteUserEnabled: true }])(
    'rejects an invitation shortcut when sign-in is external %j',
    (managed) => {
      const initial = useConfigStore.getState()
      useConfigStore.setState({ smtpEnabled: true, ...managed })
      try {
        render(<UserFormDialog invite />)
        expect(screen.queryByText('Send invite email')).not.toBeInTheDocument()
        expect(screen.getByPlaceholderText('password')).toBeInTheDocument()
      } finally {
        useConfigStore.setState(initial)
      }
    },
  )

  it('shows the mode toggle when SMTP is enabled and hides the password field in invite mode', async () => {
    useConfigStore.setState({ smtpEnabled: true })
    const user = userEvent.setup()
    render(<UserFormDialog />)

    expect(screen.getByPlaceholderText('password')).toBeInTheDocument()

    const setPassword = screen.getByRole('radio', { name: 'Set password now' })
    expect(setPassword).toBeChecked()
    setPassword.focus()
    await user.keyboard('{ArrowRight}')
    expect(
      screen.getByRole('radio', { name: 'Send invite email' }),
    ).toBeChecked()

    expect(screen.queryByPlaceholderText('password')).not.toBeInTheDocument()
  })

  it('invites a viewer by default', async () => {
    useConfigStore.setState({ smtpEnabled: true })
    const onCreated = vi.fn()
    ;(userAPI.inviteUser as ReturnType<typeof vi.fn>).mockResolvedValue({
      user: {
        id: 'u2',
        username: 'bob',
        email: 'bob@example.com',
        role: 'viewer',
        totpEnabled: false,
        mustSetPassword: true,
      },
      emailSent: true,
    })

    const user = userEvent.setup()
    render(<UserFormDialog onCreated={onCreated} />)

    await user.click(screen.getByText('Send invite email'))
    await user.type(screen.getByPlaceholderText('username'), 'bob')
    await user.type(screen.getByPlaceholderText('email'), 'bob@example.com')
    await user.click(screen.getByTestId('user-form-dialog-button-confirm'))

    await waitFor(() =>
      expect(userAPI.inviteUser).toHaveBeenCalledWith({
        username: 'bob',
        email: 'bob@example.com',
        role: 'viewer',
      }),
    )
    expect(userAPI.createUser).not.toHaveBeenCalled()
    expect(onCreated).toHaveBeenCalledWith('u2')
    expect(toast.success).toHaveBeenCalled()
  })

  it('warns instead of showing success when the invite email failed to send', async () => {
    useConfigStore.setState({ smtpEnabled: true })
    ;(userAPI.inviteUser as ReturnType<typeof vi.fn>).mockResolvedValue({
      user: {
        id: 'u2',
        username: 'bob',
        email: 'bob@example.com',
        role: 'viewer',
        totpEnabled: false,
        mustSetPassword: true,
      },
      emailSent: false,
    })

    const user = userEvent.setup()
    render(<UserFormDialog />)

    await user.click(screen.getByText('Send invite email'))
    await user.type(screen.getByPlaceholderText('username'), 'bob')
    await user.type(screen.getByPlaceholderText('email'), 'bob@example.com')
    await user.click(screen.getByTestId('user-form-dialog-button-confirm'))

    await waitFor(() => expect(userAPI.inviteUser).toHaveBeenCalled())
    expect(toast.warning).toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('creates a viewer by default when setting a password', async () => {
    useConfigStore.setState({ smtpEnabled: true })
    const onCreated = vi.fn()
    vi.mocked(userAPI.createUser).mockResolvedValue({
      id: 'new-viewer',
      username: 'carol',
      email: 'carol@example.com',
      role: 'viewer',
      totpEnabled: false,
      mustSetPassword: false,
    })

    const user = userEvent.setup()
    render(<UserFormDialog onCreated={onCreated} />)

    await user.type(screen.getByPlaceholderText('username'), 'carol')
    await user.type(screen.getByPlaceholderText('email'), 'carol@example.com')
    await user.type(screen.getByPlaceholderText('password'), 'a-password')
    await user.click(screen.getByTestId('user-form-dialog-button-confirm'))

    await waitFor(() =>
      expect(userAPI.createUser).toHaveBeenCalledWith(
        expect.objectContaining({ role: 'viewer' }),
      ),
    )
    expect(userAPI.inviteUser).not.toHaveBeenCalled()
    expect(onCreated).toHaveBeenCalledWith('new-viewer')
  })

  it.each(['viewer', 'editor', 'admin'] as const)(
    'keeps the existing %s role when editing the email address',
    async (role) => {
      const current = {
        id: 'u3',
        username: 'chris',
        email: 'chris@example.com',
        role,
        totpEnabled: false,
        mustSetPassword: false,
      }
      const user = userEvent.setup({ delay: null })
      render(<UserFormDialog user={current} />)
      expect(screen.getByRole('combobox', { name: 'Role' })).toHaveTextContent(
        new RegExp(role, 'i'),
      )
      const email = screen.getByPlaceholderText('email')
      await user.clear(email)
      await user.type(email, 'new@example.com')
      await user.click(screen.getByTestId('user-form-dialog-button-confirm'))
      await waitFor(() =>
        expect(userAPI.updateUser).toHaveBeenCalledWith(
          expect.objectContaining({
            id: current.id,
            role,
            email: 'new@example.com',
          }),
        ),
      )
    },
  )
})
