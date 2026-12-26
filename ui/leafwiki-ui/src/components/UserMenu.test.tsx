import { DialogManager } from '@/components/DialogManager'
import { HotKeyHandler } from '@/components/HotKeyHandler'
import UserMenu from '@/components/UserMenu'
import RequireAuth from '@/features/auth/RequireAuth'
import * as authAPI from '@/lib/api/auth'
import { useConfigStore } from '@/stores/config'
import { useDialogsStore } from '@/stores/dialogs'
import { useSessionStore } from '@/stores/session'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('UserMenu', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.stubGlobal('__APP_VERSION__', 'test-version')

    useDialogsStore.setState({
      dialogType: null,
      dialogProps: null,
    })
    useConfigStore.setState({
      authDisabled: false,
      httpRemoteUserEnabled: false,
      loginUrl: '',
      logoutUrl: '',
    })
    useSessionStore.setState({
      user: {
        id: 'user-1',
        username: 'alice',
        email: 'alice@example.com',
        role: 'editor',
        totpEnabled: false,
      },
    })
  })

  it('navigates to /settings when the Settings item is clicked', async () => {
    const user = userEvent.setup({ delay: null })

    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<UserMenu />} />
          <Route
            path="/settings"
            element={<div data-testid="settings-page-sentinel">SETTINGS</div>}
          />
        </Routes>
      </MemoryRouter>,
    )

    const avatar = screen.getByTestId('user-menu-avatar')
    await user.click(avatar.closest('button') as HTMLButtonElement)
    await user.click(screen.getByTestId('user-menu-settings'))

    await waitFor(() => {
      expect(screen.getByTestId('settings-page-sentinel')).toBeInTheDocument()
    })
  })

  it('labels the account menu and returns focus when dismissed', async () => {
    const user = userEvent.setup({ delay: null })
    render(
      <MemoryRouter>
        <UserMenu />
      </MemoryRouter>,
    )
    const trigger = screen.getByRole('button', {
      name: 'Account menu for alice',
    })
    await user.click(trigger)
    expect(screen.getByTestId('user-menu-settings')).toBeVisible()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('opens the shortcuts dialog from the user menu', async () => {
    const user = userEvent.setup({ delay: null })

    render(
      <MemoryRouter>
        <UserMenu />
        <DialogManager />
      </MemoryRouter>,
    )

    const avatar = screen.getByTestId('user-menu-avatar')
    const trigger = avatar.closest('button')

    expect(trigger).toBeTruthy()
    await user.click(trigger as HTMLButtonElement)

    const menuItem = await screen.findByText('Keyboard Shortcuts')
    await user.click(menuItem)

    await waitFor(() => {
      expect(screen.getByTestId('shortcuts-help-dialog')).toBeInTheDocument()
    })
    expect(screen.getByText('Available keyboard shortcuts')).toBeInTheDocument()
    expect(screen.getByText('Search knowledge base')).toBeInTheDocument()
    expect(screen.getByText('Ctrl+/')).toBeInTheDocument()
  })

  it('opens the shortcuts dialog via the keyboard shortcut', async () => {
    render(
      <MemoryRouter>
        <UserMenu />
        <HotKeyHandler />
        <DialogManager />
      </MemoryRouter>,
    )

    fireEvent.keyDown(window, { key: '/', code: 'Slash', ctrlKey: true })

    await waitFor(() => {
      expect(screen.getByTestId('shortcuts-help-dialog')).toBeInTheDocument()
    })
  })

  it('opens the shortcuts dialog via keyboard shortcut in no-auth mode', async () => {
    useConfigStore.setState({ authDisabled: true })
    useSessionStore.setState({ user: null })

    render(
      <MemoryRouter>
        <UserMenu />
        <HotKeyHandler />
        <DialogManager />
      </MemoryRouter>,
    )

    fireEvent.keyDown(window, { key: '/', code: 'Slash', ctrlKey: true })

    await waitFor(() => {
      expect(screen.getByTestId('shortcuts-help-dialog')).toBeInTheDocument()
    })
  })

  describe('viewer role', () => {
    beforeEach(() => {
      useSessionStore.setState({
        user: {
          id: 'user-2',
          username: 'bob',
          email: 'bob@example.com',
          role: 'viewer',
          totpEnabled: false,
        },
      })
    })

    it('shows keyboard help to readers', async () => {
      const user = userEvent.setup({ delay: null })

      render(
        <MemoryRouter>
          <UserMenu />
        </MemoryRouter>,
      )

      const avatar = screen.getByTestId('user-menu-avatar')
      const trigger = avatar.closest('button')
      await user.click(trigger as HTMLButtonElement)

      expect(screen.getByText('Keyboard Shortcuts')).toBeInTheDocument()
    })

    it('still shows the Settings item for viewer role', async () => {
      const user = userEvent.setup({ delay: null })

      render(
        <MemoryRouter>
          <UserMenu />
        </MemoryRouter>,
      )

      const avatar = screen.getByTestId('user-menu-avatar')
      await user.click(avatar.closest('button') as HTMLButtonElement)

      expect(screen.getByTestId('user-menu-settings')).toBeInTheDocument()
    })

    it('opens keyboard help for viewers without editing commands', async () => {
      render(
        <MemoryRouter>
          <UserMenu />
          <HotKeyHandler />
          <DialogManager />
        </MemoryRouter>,
      )

      fireEvent.keyDown(window, { key: '/', code: 'Slash', ctrlKey: true })

      const help = await screen.findByTestId('shortcuts-help-dialog')
      expect(help).toBeVisible()
      expect(help).not.toHaveTextContent(
        /Edit page|Delete page|Copy page|Focus the document body/,
      )
    })
  })

  describe('logout redirect', () => {
    const renderWithLoginRoute = () =>
      render(
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<UserMenu />} />
            <Route
              path="/login"
              element={<div data-testid="login-form-sentinel">LOGIN</div>}
            />
          </Routes>
        </MemoryRouter>,
      )

    let originalLocation: Location

    beforeEach(() => {
      originalLocation = window.location
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: { ...originalLocation, href: '' },
      })
    })

    afterEach(() => {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      })
    })

    it('redirects straight to the logout URL without rendering the local login screen', async () => {
      const user = userEvent.setup({ delay: null })
      const logoutSpy = vi.spyOn(authAPI, 'logout').mockResolvedValue()
      useConfigStore.setState({
        logoutUrl: 'https://control-plane.example.com/logout',
      })

      renderWithLoginRoute()

      const avatar = screen.getByTestId('user-menu-avatar')
      await user.click(avatar.closest('button') as HTMLButtonElement)
      await user.click(screen.getByTestId('user-menu-logout'))

      expect(logoutSpy).toHaveBeenCalled()
      expect(window.location.href).toBe(
        'https://control-plane.example.com/logout',
      )
      expect(
        screen.queryByTestId('login-form-sentinel'),
      ).not.toBeInTheDocument()
    })

    it('keeps local accounts on the page until logout succeeds before an external redirect', async () => {
      const user = userEvent.setup({ delay: null })
      const logoutUrl = 'https://control-plane.example.com/logout'
      useConfigStore.setState({ logoutUrl })
      const logout = vi
        .spyOn(authAPI, 'logout')
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce(undefined)
      renderWithLoginRoute()
      const trigger = screen.getByRole('button', {
        name: 'Account menu for alice',
      })

      await user.click(trigger)
      await user.click(screen.getByTestId('user-menu-logout'))
      expect(window.location.href).toBe('')
      expect(trigger).toBeVisible()
      await user.click(trigger)
      await user.click(screen.getByTestId('user-menu-logout'))
      await waitFor(() => expect(window.location.href).toBe(logoutUrl))
      expect(logout).toHaveBeenCalledTimes(2)
    })

    it('leaves proxy-managed logout to the identity provider even if cookie cleanup fails', async () => {
      const user = userEvent.setup({ delay: null })
      const logoutUrl = 'https://control-plane.example.com/logout'
      useConfigStore.setState({ logoutUrl, httpRemoteUserEnabled: true })
      vi.spyOn(authAPI, 'logout').mockRejectedValueOnce(new Error('offline'))
      renderWithLoginRoute()

      await user.click(
        screen.getByRole('button', { name: 'Account menu for alice' }),
      )
      await user.click(screen.getByTestId('user-menu-logout'))
      expect(window.location.href).toBe(logoutUrl)
    })

    it('does not replace a completed logout redirect with the login URL', async () => {
      const user = userEvent.setup({ delay: null })
      const logoutUrl = 'https://control-plane.example.com/logout'
      useConfigStore.setState({
        logoutUrl,
        loginUrl: 'https://control-plane.example.com/login',
      })
      vi.spyOn(authAPI, 'logout').mockImplementationOnce(async () => {
        useSessionStore.setState({ user: null })
      })
      render(
        <MemoryRouter>
          <RequireAuth>
            <UserMenu />
          </RequireAuth>
        </MemoryRouter>,
      )

      await user.click(
        screen.getByRole('button', { name: 'Account menu for alice' }),
      )
      await user.click(screen.getByTestId('user-menu-logout'))
      expect(window.location.href).toBe(logoutUrl)
    })

    it('falls back to the local /login route when no logout URL is configured', async () => {
      const user = userEvent.setup({ delay: null })
      vi.spyOn(authAPI, 'logout').mockResolvedValue()
      useConfigStore.setState({ logoutUrl: '' })

      renderWithLoginRoute()

      const avatar = screen.getByTestId('user-menu-avatar')
      await user.click(avatar.closest('button') as HTMLButtonElement)
      await user.click(screen.getByTestId('user-menu-logout'))

      await waitFor(() => {
        expect(screen.getByTestId('login-form-sentinel')).toBeInTheDocument()
      })
    })
  })

  describe('login redirect', () => {
    let originalLocation: Location

    beforeEach(() => {
      originalLocation = window.location
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: { ...originalLocation, href: '' },
      })
      useSessionStore.setState({ user: null })
    })

    afterEach(() => {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      })
    })

    it('redirects to the login URL when clicking Login and loginUrl is configured', () => {
      useConfigStore.setState({
        loginUrl: 'https://idp.example.com/login',
      })

      render(
        <MemoryRouter>
          <UserMenu />
        </MemoryRouter>,
      )

      fireEvent.click(screen.getByRole('button', { name: 'Login' }))

      expect(window.location.href).toBe('https://idp.example.com/login')
    })
  })
})
