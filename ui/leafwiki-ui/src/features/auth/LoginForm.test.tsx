import '@/lib/i18n'
import { ApiLocalizedError } from '@/lib/api/errors'
import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LoginForm from './LoginForm'

const loginMock = vi.fn()
const completeTOTPLoginMock = vi.fn()

vi.mock('@/lib/api/auth', () => ({
  login: (...args: unknown[]) => loginMock(...args),
  completeTOTPLogin: (...args: unknown[]) => completeTOTPLoginMock(...args),
}))

const totpUser = {
  id: 'user-1',
  username: 'admin',
  email: 'admin@example.com',
  role: 'admin' as const,
  totpEnabled: true,
}

function renderLoginForm() {
  return render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<LoginForm />} />
        <Route path="/" element={<div>Home page</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('LoginForm restore notices', () => {
  beforeEach(() => {
    useSessionStore.setState({ user: null })
    sessionStorage.removeItem('inkrill.restoreLoginNotice')
    loginMock.mockReset()
  })

  it('keeps the completed restore notice across login remounts until sign-in', async () => {
    const key = 'inkrill.restoreLoginNotice'
    sessionStorage.setItem(key, JSON.stringify({ outcome: 'completed' }))

    const { unmount } = renderLoginForm()
    expect(screen.getByRole('status')).toHaveTextContent(
      'Sign in with an account from the restored backup',
    )
    unmount()

    const user = userEvent.setup()
    renderLoginForm()
    expect(screen.getByRole('status')).toHaveTextContent('Restore complete')
    loginMock.mockResolvedValue({ user: totpUser })
    await user.type(screen.getByTestId('login-identifier'), 'admin')
    await user.type(screen.getByTestId('login-password'), 'correct-password')
    await user.click(screen.getByTestId('login-submit'))

    expect(await screen.findByText('Home page')).toBeVisible()
    expect(sessionStorage.getItem(key)).toBeNull()
  })

  it('keeps a revoked-session failure distinct from successful restore', () => {
    sessionStorage.setItem(
      'inkrill.restoreLoginNotice',
      JSON.stringify({ outcome: 'failed', detail: 'Restore did not finish' }),
    )

    renderLoginForm()

    expect(screen.getByRole('alert')).toHaveTextContent('The restore failed')
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Restore did not finish',
    )
  })

  it('keeps an unconfirmed index distinct from a failed restore', () => {
    sessionStorage.setItem(
      'inkrill.restoreLoginNotice',
      JSON.stringify({ outcome: 'completed', indexingIncomplete: true }),
    )

    renderLoginForm()

    expect(screen.getByRole('status')).toHaveTextContent('Restore complete')
    expect(screen.getByRole('status')).toHaveTextContent(
      'Search index rebuilding could not be confirmed',
    )
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('LoginForm TOTP flow', () => {
  beforeEach(() => {
    loginMock.mockReset()
    completeTOTPLoginMock.mockReset()

    useConfigStore.setState({
      authDisabled: false,
      httpRemoteUserEnabled: false,
    })
    useSessionStore.setState({
      user: null,
      isRefreshing: false,
      accessTokenExpiresAt: null,
    })
  })

  it('blocks duplicate form submissions during login', async () => {
    loginMock.mockReturnValue(new Promise(() => {}))
    const user = userEvent.setup()
    renderLoginForm()
    await user.type(screen.getByTestId('login-identifier'), 'admin')
    await user.type(screen.getByTestId('login-password'), 'password')
    const submit = screen.getByTestId('login-submit') as HTMLButtonElement
    fireEvent.submit(submit.form!)
    fireEvent.submit(submit.form!)
    expect(submit).toBeDisabled()
    expect(loginMock).toHaveBeenCalledOnce()
  })

  it('shows the TOTP code step instead of logging in when the account requires TOTP', async () => {
    loginMock.mockResolvedValue({
      requiresTotp: true,
      loginChallengeToken: 'challenge-token',
    })

    const user = userEvent.setup()
    renderLoginForm()

    await user.type(screen.getByTestId('login-identifier'), 'admin')
    await user.type(screen.getByTestId('login-password'), 'correct-password')
    await user.click(screen.getByTestId('login-submit'))

    expect(await screen.findByTestId('login-totp-code')).toBeInTheDocument()
    expect(screen.queryByTestId('login-identifier')).not.toBeInTheDocument()
  })

  it('completes login with a valid TOTP code and redirects', async () => {
    loginMock.mockResolvedValue({
      requiresTotp: true,
      loginChallengeToken: 'challenge-token',
    })
    completeTOTPLoginMock.mockResolvedValue({
      accessTokenExpiresAt: 1234567890,
      message: 'ok',
      user: totpUser,
    })

    const user = userEvent.setup()
    renderLoginForm()

    await user.type(screen.getByTestId('login-identifier'), 'admin')
    await user.type(screen.getByTestId('login-password'), 'correct-password')
    await user.click(screen.getByTestId('login-submit'))

    await user.type(await screen.findByTestId('login-totp-code'), '123456')
    await user.click(screen.getByTestId('login-totp-submit'))

    await screen.findByText('Home page')
    expect(completeTOTPLoginMock).toHaveBeenCalledWith(
      'challenge-token',
      '123456',
    )
  })

  it('accepts a recovery code in the same field as a TOTP code', async () => {
    loginMock.mockResolvedValue({
      requiresTotp: true,
      loginChallengeToken: 'challenge-token',
    })
    completeTOTPLoginMock.mockResolvedValue({
      accessTokenExpiresAt: 1234567890,
      message: 'ok',
      user: totpUser,
    })

    const user = userEvent.setup()
    renderLoginForm()

    await user.type(screen.getByTestId('login-identifier'), 'admin')
    await user.type(screen.getByTestId('login-password'), 'correct-password')
    await user.click(screen.getByTestId('login-submit'))

    await user.click(
      await screen.findByRole('button', { name: 'Use a recovery code' }),
    )
    const field = screen.getByLabelText('Recovery code')
    expect(field).toHaveFocus()
    expect(field).toHaveAttribute('inputmode', 'text')
    await user.type(field, 'AB12-CD34')
    await user.click(screen.getByTestId('login-totp-submit'))

    await screen.findByText('Home page')
    expect(completeTOTPLoginMock).toHaveBeenCalledWith(
      'challenge-token',
      'AB12-CD34',
    )
  })

  it('returns to the original account when the challenge has expired', async () => {
    loginMock.mockResolvedValue({
      requiresTotp: true,
      loginChallengeToken: 'sample',
    })
    completeTOTPLoginMock.mockRejectedValue(
      new ApiLocalizedError({
        code: 'auth_totp_challenge_invalid',
        message: 'Expired',
        template: 'invalid or expired TOTP login challenge',
      }),
    )
    const user = userEvent.setup()
    renderLoginForm()
    await user.type(screen.getByTestId('login-identifier'), 'admin')
    await user.type(screen.getByTestId('login-password'), 'password')
    await user.click(screen.getByTestId('login-submit'))
    await user.type(await screen.findByTestId('login-totp-code'), '123456')
    await user.click(screen.getByTestId('login-totp-submit'))
    expect(await screen.findByRole('alert')).toHaveTextContent('expired')
    expect(screen.getByTestId('login-identifier')).toHaveValue('admin')
  })

  it('shows an error and clears the code field when the TOTP code is rejected', async () => {
    loginMock.mockResolvedValue({
      requiresTotp: true,
      loginChallengeToken: 'challenge-token',
    })
    completeTOTPLoginMock.mockRejectedValue(new Error('invalid code'))

    const user = userEvent.setup()
    renderLoginForm()

    await user.type(screen.getByTestId('login-identifier'), 'admin')
    await user.type(screen.getByTestId('login-password'), 'correct-password')
    await user.click(screen.getByTestId('login-submit'))

    const codeInput = await screen.findByTestId('login-totp-code')
    await user.type(codeInput, '000000')
    await user.click(screen.getByTestId('login-totp-submit'))

    expect(await screen.findByRole('alert')).toHaveTextContent('invalid code')
    expect(codeInput).toHaveFocus()
    expect(codeInput).toHaveValue('')
    // Still on the TOTP step, not redirected.
    expect(screen.queryByText('Home page')).not.toBeInTheDocument()
  })

  it('returns to the password step on "back", clearing the code but keeping the typed password', async () => {
    loginMock.mockResolvedValue({
      requiresTotp: true,
      loginChallengeToken: 'challenge-token',
    })

    const user = userEvent.setup()
    renderLoginForm()

    await user.type(screen.getByTestId('login-identifier'), 'admin')
    await user.type(screen.getByTestId('login-password'), 'correct-password')
    await user.click(screen.getByTestId('login-submit'))

    await screen.findByTestId('login-totp-code')
    await user.click(screen.getByRole('button', { name: 'Back' }))

    const passwordInput = await screen.findByTestId('login-password')
    // The password field is not cleared on "back" — resubmitting re-uses
    // the previously typed value without requiring it to be retyped.
    expect(passwordInput).toHaveValue('correct-password')
    expect(screen.queryByTestId('login-totp-code')).not.toBeInTheDocument()
  })

  it('preserves redirectTo across both login steps', async () => {
    loginMock.mockResolvedValue({
      requiresTotp: true,
      loginChallengeToken: 'challenge-token',
    })
    completeTOTPLoginMock.mockResolvedValue({
      accessTokenExpiresAt: 1234567890,
      message: 'ok',
      user: totpUser,
    })

    const user = userEvent.setup()
    render(
      <MemoryRouter
        initialEntries={[
          { pathname: '/login', state: { redirectTo: '/some/page' } },
        ]}
      >
        <Routes>
          <Route path="/login" element={<LoginForm />} />
          <Route path="/some/page" element={<div>Requested page</div>} />
        </Routes>
      </MemoryRouter>,
    )

    await user.type(screen.getByTestId('login-identifier'), 'admin')
    await user.type(screen.getByTestId('login-password'), 'correct-password')
    await user.click(screen.getByTestId('login-submit'))

    await user.type(await screen.findByTestId('login-totp-code'), '123456')
    await user.click(screen.getByTestId('login-totp-submit'))

    await screen.findByText('Requested page')
  })
})

describe('LoginForm forgot-password link', () => {
  beforeEach(() => {
    loginMock.mockReset()
    useSessionStore.setState({
      user: null,
      isRefreshing: false,
      accessTokenExpiresAt: null,
    })
  })

  it('is hidden when SMTP is not configured', () => {
    useConfigStore.setState({
      authDisabled: false,
      httpRemoteUserEnabled: false,
      smtpEnabled: false,
    })
    renderLoginForm()
    expect(
      screen.queryByTestId('login-forgot-password-link'),
    ).not.toBeInTheDocument()
  })

  it('is shown when SMTP is configured', () => {
    useConfigStore.setState({
      authDisabled: false,
      httpRemoteUserEnabled: false,
      smtpEnabled: true,
    })
    renderLoginForm()
    expect(screen.getByTestId('login-forgot-password-link')).toBeInTheDocument()
  })
})
