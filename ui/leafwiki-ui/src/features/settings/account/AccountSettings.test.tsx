import '@/lib/i18n'
import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import AccountSettings from './AccountSettings'

const user = {
  id: 'account',
  username: 'Lin',
  email: 'lin@example.com',
  role: 'viewer' as const,
  totpEnabled: false,
}

beforeEach(() => {
  useConfigStore.setState({ totpAvailable: true })
  useSessionStore.setState({ user })
})

afterEach(() => {
  cleanup()
  useConfigStore.setState(useConfigStore.getInitialState())
  useSessionStore.setState({ user: null })
})

it('closes sensitive forms and drops the old input when the account changes', () => {
  render(<AccountSettings />)
  const password = () => screen.getByTestId('change-own-password-old')
  expect(password()).not.toBeVisible()
  expect(screen.getByTestId('totp-setup-password')).not.toBeVisible()
  fireEvent.click(screen.getByTestId('account-password-toggle'))
  expect(password()).toBeVisible()
  fireEvent.change(password(), { target: { value: 'sample' } })
  expect(password()).toHaveValue('sample')
  act(() =>
    useSessionStore.setState({
      user: { ...user, id: 'new', username: 'Ming', role: 'editor' },
    }),
  )
  expect(screen.getByText('Ming')).toBeVisible()
  expect(screen.getByText('Editor')).toBeVisible()
  expect(password()).not.toBeVisible()
  expect(password()).toHaveValue('')
})

it('keeps existing two-step verification manageable even when new setup is disabled', () => {
  useConfigStore.setState({ totpAvailable: false })
  useSessionStore.setState({ user: { ...user, totpEnabled: true } })
  render(<AccountSettings />)
  expect(screen.getByTestId('totp-status')).toBeVisible()
  fireEvent.click(screen.getByTestId('account-totp-toggle'))
  expect(screen.getByTestId('totp-disable-password')).toBeVisible()
})

it('keeps only preferences and identity controls under external login', () => {
  useConfigStore.setState({ httpRemoteUserEnabled: true })
  render(<AccountSettings />)
  expect(screen.getByText(user.username)).toBeVisible()
  expect(screen.getByTestId('preferences-language-select')).toBeVisible()
  expect(screen.queryByTestId('account-password-toggle')).toBeNull()
  expect(screen.queryByTestId('account-totp-toggle')).toBeNull()
})

it('reveals only the opened security panel without moving focus onto a password input', () => {
  render(<AccountSettings />)
  const summary = screen.getByTestId('account-totp-toggle')
  const section = summary.closest('details')!
  const scroll = vi.fn()
  section.scrollIntoView = scroll
  summary.focus()
  fireEvent.click(summary)
  fireEvent(section, new Event('toggle'))
  expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
  expect(summary).toHaveFocus()
  fireEvent.click(summary)
  scroll.mockClear()
  fireEvent(section, new Event('toggle'))
  expect(scroll).not.toHaveBeenCalled()
})
