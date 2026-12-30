import type { BackupConfig } from '@/lib/api/backup'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import BackupConfigForm from './BackupConfigForm'
import {
  BackupDraftContext,
  type BackupDraft,
  validRemote,
} from './backupDraft'

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const baseConfig: BackupConfig = {
  remoteUrl: 'https://github.com/acme/wiki-backup.git',
  path: '',
  branch: 'main',
  authorName: 'Backup Bot',
  authorEmail: 'bot@example.com',
  authMode: 'https',
  sshKeyPath: '',
  sshKnownHostsPath: '',
  httpUsername: 'acme-bot',
  hasSshKey: false,
  hasHttpPassword: true,
  intervalMinutes: 30,
}

let storeState: Record<string, unknown>

vi.mock('@/stores/backup', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/backup')>()
  return { ...actual, useBackupStore: () => storeState }
})

function makeState(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    enabled: true,
    config: baseConfig,
    configLoading: false,
    configError: '',
    encryptionKeyAvailable: true,
    minIntervalMinutes: 2,
    maxIntervalMinutes: 1440,
    testConfig: vi.fn(),
    saveConfig: vi.fn(),
    disable: vi.fn(),
    ...overrides,
  }
}

function toggleCredentials() {
  fireEvent.click(screen.getByRole('button', { name: /config.credentials/ }))
}

function toggleSchedule() {
  fireEvent.click(screen.getByRole('button', { name: /config.advanced/ }))
}

describe('BackupConfigForm', () => {
  beforeEach(() => {
    storeState = makeState()
  })

  it('keeps HTTPS credentials while typing and blocks incomplete or malformed URLs', () => {
    storeState = makeState({ enabled: false, config: null })
    render(<BackupConfigForm />)
    toggleCredentials()
    const remote = screen.getByLabelText('config.remoteUrl')
    const save = screen.getByRole('button', { name: 'config.saveButton' })
    const test = screen.getByRole('button', { name: 'config.testButton' })
    for (const value of [
      'h',
      'https:',
      'https:/',
      'https://',
      'https:///path',
      'https://bad host/path',
      'ftp://host/path',
    ]) {
      fireEvent.change(remote, { target: { value } })
      expect(screen.getByLabelText('config.httpPassword')).toBeVisible()
      expect(save).toBeDisabled()
      expect(test).toBeDisabled()
    }
    fireEvent.blur(remote)
    expect(remote).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('config.invalidRemote')).toBeVisible()
    fireEvent.change(remote, {
      target: { value: 'ssh://git@example.org:2222/repo.git' },
    })
    expect(remote).toHaveAttribute('aria-invalid', 'false')
    expect(screen.getByLabelText('config.sshKey')).toBeVisible()
    expect(save).toBeEnabled()
    expect(validRemote('git@example.org:')).toBe(false)
    expect(validRemote('git@example.org:org/repo.git')).toBe(true)
    expect(validRemote('ssh://user@host:99999/path')).toBe(false)
  })

  it('restores only edited settings over fresh server data and drops credentials and private URLs', () => {
    const draft = { current: null as BackupDraft | null }
    const mount = () =>
      render(
        <BackupDraftContext.Provider value={draft}>
          <BackupConfigForm />
        </BackupDraftContext.Provider>,
      )
    const first = mount()
    toggleSchedule()
    fireEvent.change(screen.getByLabelText('config.branch'), {
      target: { value: 'team-docs' },
    })
    const remote = screen.getByLabelText('config.remoteUrl')
    for (const value of [
      'https://user:example@host/repo',
      'https://host/repo?token=example',
      'ssh://user:example@host/repo',
    ]) {
      fireEvent.change(remote, { target: { value } })
      expect(draft.current).toEqual({ branch: 'team-docs', remoteUrl: '' })
    }
    toggleCredentials()
    fireEvent.change(screen.getByLabelText('config.sshKey'), {
      target: { value: 'example' },
    })
    fireEvent.change(remote, { target: { value: 'git@host:team/wiki.git' } })
    expect(draft.current).toEqual({
      branch: 'team-docs',
      remoteUrl: 'git@host:team/wiki.git',
    })
    first.unmount()
    storeState = makeState({
      config: {
        ...baseConfig,
        branch: 'new-main',
        authorName: 'Another author',
      },
    })
    mount()
    toggleCredentials()
    expect(screen.getByLabelText('config.sshKey')).toHaveValue('')
    toggleSchedule()
    expect(screen.getByLabelText('config.branch')).toHaveValue('team-docs')
    expect(screen.getByDisplayValue('Another author')).toBeVisible()
    fireEvent.click(screen.getByText('config.discard'))
    expect(draft.current).toBeNull()
    expect(screen.getByLabelText('config.branch')).toHaveValue('new-main')
    expect(screen.getByLabelText('config.remoteUrl')).toHaveValue(
      baseConfig.remoteUrl,
    )
  })

  it('lets an empty repository choose a method without sending a request, then follows the entered URL', () => {
    storeState = makeState({ enabled: false, config: null })
    render(<BackupConfigForm />)
    expect(screen.getByText('config.noRemote')).toBeVisible()
    expect(screen.queryByLabelText('config.httpUsername')).toBeNull()
    expect(screen.queryByLabelText('config.intervalMinutes')).toBeNull()
    const remote = screen.getByLabelText('config.remoteUrl')
    fireEvent.click(screen.getByRole('button', { name: 'SSH' }))
    expect(remote).toHaveValue('')
    expect(remote).toHaveAttribute(
      'placeholder',
      expect.stringMatching(/^git@/),
    )
    toggleCredentials()
    expect(screen.getByLabelText('config.sshKey')).toBeVisible()
    fireEvent.change(screen.getByLabelText('config.sshKey'), {
      target: { value: 'dummy' },
    })
    fireEvent.change(remote, {
      target: { value: 'https://example.invalid/wiki.git' },
    })
    expect(screen.queryByLabelText('config.sshKey')).toBeNull()
    expect(screen.getByLabelText('config.httpUsername')).toBeVisible()
    expect(storeState.testConfig).not.toHaveBeenCalled()
    expect(storeState.saveConfig).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'config.testButton' }))
    expect(storeState.testConfig).toHaveBeenCalledWith(
      expect.objectContaining({ sshKey: '' }),
    )
  })

  it('warns about credential reuse on a changed remote even with authentication collapsed', () => {
    render(<BackupConfigForm />)
    const remote = screen.getByLabelText('config.remoteUrl')
    expect(screen.queryByText('config.reuseWarning')).toBeNull()
    fireEvent.change(remote, {
      target: { value: 'https://example.invalid/wiki.git' },
    })
    expect(screen.getByRole('alert')).toHaveTextContent('config.reuseWarning')
    fireEvent.change(remote, { target: { value: baseConfig.remoteUrl } })
    expect(screen.queryByText('config.reuseWarning')).toBeNull()
  })

  it('rejects an interval below the minimum and disables Save', () => {
    render(<BackupConfigForm />)
    toggleSchedule()
    fireEvent.change(screen.getByLabelText('config.intervalMinutes'), {
      target: { value: '1' },
    })
    toggleSchedule()
    expect(screen.getByText(/config.intervalOutOfRange/)).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'config.saveButton' }),
    ).toBeDisabled()
  })

  it('accepts an interval within range', () => {
    render(<BackupConfigForm />)
    toggleSchedule()
    fireEvent.change(screen.getByLabelText('config.intervalMinutes'), {
      target: { value: '120' },
    })
    expect(
      screen.queryByText('config.intervalOutOfRange'),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'config.saveButton' }),
    ).not.toBeDisabled()
  })

  it('shows HTTP credential fields for an https remote', () => {
    storeState = makeState({
      config: { ...baseConfig, remoteUrl: 'https://example.com/wiki.git' },
    })
    render(<BackupConfigForm />)
    toggleCredentials()
    expect(screen.getByText('config.httpUsername')).toBeInTheDocument()
    expect(screen.queryByLabelText('config.sshKey')).not.toBeInTheDocument()
  })

  it('shows the SSH key fields for a git@ remote', () => {
    storeState = makeState({
      config: { ...baseConfig, remoteUrl: 'git@github.com:acme/wiki.git' },
    })
    render(<BackupConfigForm />)
    toggleCredentials()
    expect(screen.getByLabelText('config.sshKey')).toBeInTheDocument()
    expect(screen.queryByText('config.httpUsername')).not.toBeInTheDocument()
  })

  it('swaps credential fields when the remote URL scheme changes', () => {
    storeState = makeState({
      config: { ...baseConfig, remoteUrl: 'https://example.com/wiki.git' },
    })
    render(<BackupConfigForm />)
    toggleCredentials()
    expect(screen.getByText('config.httpUsername')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('config.remoteUrl'), {
      target: { value: 'git@github.com:acme/wiki.git' },
    })
    expect(screen.getByLabelText('config.sshKey')).toBeInTheDocument()
    expect(screen.queryByText('config.httpUsername')).not.toBeInTheDocument()
  })

  it('seeds the repository path field from the loaded config and submits a trimmed value', async () => {
    storeState = makeState({ config: { ...baseConfig, path: 'docs/wiki' } })
    render(<BackupConfigForm />)
    toggleSchedule()
    const pathInput = screen.getByLabelText('config.path') as HTMLInputElement
    expect(pathInput.value).toBe('docs/wiki')

    fireEvent.change(pathInput, { target: { value: '  docs/other  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'config.saveButton' }))

    expect(storeState.saveConfig).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'docs/other' }),
    )
  })

  it('keeps credential fields editable and shows a note when secrets are stored unencrypted', () => {
    storeState = makeState({
      encryptionKeyAvailable: false,
      config: { ...baseConfig, remoteUrl: 'git@github.com:acme/wiki.git' },
    })
    render(<BackupConfigForm />)
    toggleCredentials()
    expect(
      screen.getByText('config.credentialsUnencryptedHint'),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('config.sshKey')).not.toBeDisabled()
  })

  it('does not render an editable, autofillable HTTP username field when a username is already stored', () => {
    storeState = makeState({
      config: { ...baseConfig, remoteUrl: 'https://example.com/wiki.git' },
    })
    render(<BackupConfigForm />)
    toggleCredentials()
    expect(
      screen.queryByLabelText('config.httpUsername'),
    ).not.toBeInTheDocument()
    expect(screen.getByText(baseConfig.httpUsername)).toBeInTheDocument()
    // one Change button for the username, one for the password
    expect(
      screen.getAllByRole('button', { name: 'config.changeSecretButton' }),
    ).toHaveLength(2)
  })

  it('reveals an editable HTTP username field pre-filled with the current value after Change is clicked', () => {
    storeState = makeState({
      config: { ...baseConfig, remoteUrl: 'https://example.com/wiki.git' },
    })
    render(<BackupConfigForm />)
    toggleCredentials()
    fireEvent.click(
      screen.getAllByRole('button', { name: 'config.changeSecretButton' })[0],
    )
    const usernameInput = screen.getByLabelText('config.httpUsername')
    expect(usernameInput).toHaveValue(baseConfig.httpUsername)
    expect(usernameInput).toHaveAttribute('autocomplete', 'off')
  })

  it('shows the HTTP username field directly when nothing is configured yet', () => {
    storeState = makeState({
      config: {
        ...baseConfig,
        remoteUrl: 'https://example.com/wiki.git',
        httpUsername: '',
      },
    })
    render(<BackupConfigForm />)
    toggleCredentials()
    expect(screen.getByLabelText('config.httpUsername')).toBeInTheDocument()
  })

  it('does not render an editable, autofillable HTTP password field when a credential is already stored', () => {
    storeState = makeState({
      config: { ...baseConfig, remoteUrl: 'https://example.com/wiki.git' },
    })
    render(<BackupConfigForm />)
    toggleCredentials()
    expect(
      screen.queryByLabelText('config.httpPassword'),
    ).not.toBeInTheDocument()
    expect(screen.getByText('config.secretStoredLabel')).toBeInTheDocument()
    const passwordSection = screen
      .getByText('config.httpPassword')
      .closest('div')!
    expect(
      within(passwordSection).getByRole('button', {
        name: 'config.changeSecretButton',
      }),
    ).toBeInTheDocument()
  })

  it('reveals an empty, non-autofillable HTTP password field only after Change is clicked', () => {
    storeState = makeState({
      config: { ...baseConfig, remoteUrl: 'https://example.com/wiki.git' },
    })
    render(<BackupConfigForm />)
    toggleCredentials()
    const passwordSection = screen
      .getByText('config.httpPassword')
      .closest('div')!
    fireEvent.click(
      within(passwordSection).getByRole('button', {
        name: 'config.changeSecretButton',
      }),
    )
    const passwordInput = screen.getByLabelText('config.httpPassword')
    expect(passwordInput).toBeInTheDocument()
    expect(passwordInput).toHaveValue('')
    expect(passwordInput).toHaveAttribute('autocomplete', 'new-password')
  })

  it('shows the HTTP password field directly when no credential is stored yet', () => {
    storeState = makeState({
      config: {
        ...baseConfig,
        remoteUrl: 'https://example.com/wiki.git',
        hasHttpPassword: false,
      },
    })
    render(<BackupConfigForm />)
    toggleCredentials()
    expect(screen.getByLabelText('config.httpPassword')).toBeInTheDocument()
    expect(
      screen.queryByText('config.secretStoredLabel'),
    ).not.toBeInTheDocument()
  })

  it('does not render an editable, autofillable SSH key field when a key is already stored', () => {
    storeState = makeState({
      config: {
        ...baseConfig,
        remoteUrl: 'git@github.com:acme/wiki.git',
        hasSshKey: true,
      },
    })
    render(<BackupConfigForm />)
    toggleCredentials()
    expect(screen.queryByLabelText('config.sshKey')).not.toBeInTheDocument()
    expect(screen.getByText('config.secretStoredLabel')).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: 'config.changeSecretButton' }),
    )
    expect(screen.getByLabelText('config.sshKey')).toHaveValue('')
  })

  it('saving without touching a stored HTTP password submits a blank value so the backend keeps it', async () => {
    const saveConfig = vi.fn().mockResolvedValue(undefined)
    storeState = makeState({
      config: { ...baseConfig, remoteUrl: 'https://example.com/wiki.git' },
      saveConfig,
    })
    render(<BackupConfigForm />)
    fireEvent.click(screen.getByRole('button', { name: 'config.saveButton' }))
    await vi.waitFor(() => expect(saveConfig).toHaveBeenCalled())
    expect(saveConfig.mock.calls[0][0]).toMatchObject({ httpPassword: '' })
  })
})

it('retries failed reads without offering a blank form over unknown Git settings', () => {
  const loadConfig = vi.fn()
  storeState = makeState({ configError: 'unreachable', loadConfig })
  render(<BackupConfigForm />)
  expect(screen.getByRole('alert')).toHaveTextContent('unreachable')
  expect(screen.queryByLabelText('config.remoteUrl')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'config.retry' }))
  expect(loadConfig).toHaveBeenCalledTimes(1)
})

it('never shows configuration actions for unavailable Git on this server', () => {
  storeState = makeState({ configAvailable: false })
  render(<BackupConfigForm />)
  expect(screen.getByText('config.unavailable')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'config.saveButton' })).toBeNull()
})

it('locks the tested URL and save action until connection testing finishes', async () => {
  let complete!: () => void
  const onSubmitting = vi.fn()
  const testConfig = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve
      }),
  )
  storeState = makeState({ testConfig })
  render(<BackupConfigForm onSubmitting={onSubmitting} />)
  fireEvent.click(screen.getByRole('button', { name: 'config.testButton' }))
  expect(onSubmitting).toHaveBeenCalledWith(true)
  expect(screen.getByLabelText('config.remoteUrl')).toBeDisabled()
  expect(
    screen.getByRole('button', { name: 'config.saveButton' }),
  ).toBeDisabled()
  complete()
  expect(await screen.findByRole('status')).toHaveTextContent(
    'config.testSuccess',
  )
  expect(onSubmitting).toHaveBeenLastCalledWith(false)
  expect(screen.getByLabelText('config.remoteUrl')).toBeEnabled()
})

it('replaces a successful connection check with a persistent save error and keeps edits for retry', async () => {
  const saveConfig = vi
    .fn()
    .mockRejectedValueOnce(new Error('Save blocked'))
    .mockResolvedValueOnce(undefined)
  storeState = makeState({ saveConfig })
  const draft = { current: null as BackupDraft | null }
  render(
    <BackupDraftContext.Provider value={draft}>
      <BackupConfigForm />
    </BackupDraftContext.Provider>,
  )
  const remote = screen.getByLabelText('config.remoteUrl')
  const changed = 'https://example.invalid/acme/other.git'
  fireEvent.change(remote, { target: { value: changed } })
  fireEvent.click(screen.getByRole('button', { name: 'config.testButton' }))
  expect(await screen.findByRole('status')).toHaveTextContent(
    'config.testSuccess',
  )
  const save = screen.getByRole('button', { name: 'config.saveButton' })
  fireEvent.click(save)
  expect(await screen.findByText('Save blocked')).toBeVisible()
  expect(draft.current).toEqual({ remoteUrl: changed })
  expect(screen.queryByRole('status')).toBeNull()
  expect(remote).toHaveValue(changed)
  expect(save).toBeEnabled()
  fireEvent.click(save)
  await vi.waitFor(() => expect(screen.queryByText('Save blocked')).toBeNull())
  expect(saveConfig).toHaveBeenCalledTimes(2)
  await vi.waitFor(() => expect(draft.current).toBeNull())
  expect(saveConfig).toHaveBeenLastCalledWith(
    expect.objectContaining({ remoteUrl: changed }),
  )
})
