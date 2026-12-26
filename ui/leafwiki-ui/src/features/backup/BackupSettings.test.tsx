import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiLocalizedError } from '@/lib/api/errors'
import { toast } from 'sonner'
import BackupSettings from './BackupSettings'

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('@/lib/useDateTimeFormat', () => ({
  useDateTimeFormat: () => ({ formatDateTime: () => '' }),
}))

vi.mock('../viewer/setTitle', () => ({ useSetTitle: () => {} }))

// BackupConfigForm has its own test file; stub it so these tests only exercise
// the wrapper's status view + "show the form iff not env-managed" decision.
vi.mock('./BackupConfigForm', () => ({
  default: () => <div data-testid="backup-config-form" />,
}))

let storeState: Record<string, unknown>

vi.mock('@/stores/backup', () => ({
  useBackupStore: () => storeState,
}))

function makeState(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    enabled: true,
    envManaged: false,
    bootError: '',
    lastBackupAt: null,
    lastError: '',
    needsIntervention: false,
    conflictDetails: '',
    conflictKind: null,
    isLoading: false,
    isPolling: false,
    pollingFromAt: null,
    statusError: '',
    loadStatus: vi.fn(),
    triggerPush: vi.fn(),
    forcePush: vi.fn(),
    stopPolling: vi.fn(),
    loadConfig: vi.fn(),
    ...overrides,
  }
}

function confirmForcePush() {
  fireEvent.click(screen.getByText('forcePushButton'))
  fireEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'forcePushButton',
    }),
  )
}

describe('BackupSettings', () => {
  beforeEach(() => {
    storeState = makeState()
  })

  it('keeps the disabled status next to the page title without a second status section', () => {
    storeState = makeState({ enabled: false })
    render(<BackupSettings />)
    expect(
      screen.getByRole('heading', { name: 'pageTitle' }).parentElement,
    ).toHaveTextContent('statusDisabled')
    expect(screen.queryByText('sectionTitle')).toBeNull()
    expect(screen.getByText('pageDescription')).toBeVisible()
    expect(screen.getByRole('button', { name: 'refreshStatus' })).toBeEnabled()
  })

  it('renders the configuration form when the backup is settings-managed', () => {
    render(<BackupSettings />)
    expect(screen.getByTestId('backup-config-form')).toBeInTheDocument()
    expect(screen.queryByText('config.envManagedHint')).not.toBeInTheDocument()
  })

  it('hides the form and shows a hint when the backup is env-managed', () => {
    storeState = makeState({ envManaged: true })
    render(<BackupSettings />)
    expect(screen.getByText('config.envManagedHint')).toBeInTheDocument()
    expect(screen.queryByTestId('backup-config-form')).not.toBeInTheDocument()
  })

  it.each([
    {
      conflictKind: 'diverged',
      shown: ['conflictTitle', 'conflictWarning', 'forcePushButton'],
      hidden: ['fileConflictTitle', 'fileConflictDescription'],
    },
    {
      conflictKind: 'fileConflict',
      shown: ['fileConflictTitle', 'fileConflictDescription'],
      hidden: ['conflictTitle', 'conflictWarning', 'forcePushButton'],
    },
  ])(
    'explains the $conflictKind conflict and offers Force Push only when diverged',
    ({ conflictKind, shown, hidden }) => {
      storeState = makeState({
        needsIntervention: true,
        conflictKind,
        conflictDetails: 'details from the server',
      })
      render(<BackupSettings />)
      expect(screen.getByText('details from the server')).toBeInTheDocument()
      for (const key of shown) {
        expect(screen.getByText(key)).toBeInTheDocument()
      }
      for (const key of hidden) {
        expect(screen.queryByText(key)).not.toBeInTheDocument()
      }
    },
  )

  it('reloads the status and explains a refused force push (409)', async () => {
    const loadStatus = vi.fn()
    const forcePush = vi.fn().mockRejectedValue(
      new ApiLocalizedError({
        code: 'backup_force_push_conflict',
        message: 'refused',
        template: 'force push refused',
      }),
    )
    storeState = makeState({
      needsIntervention: true,
      conflictKind: 'diverged',
      loadStatus,
      forcePush,
    })
    render(<BackupSettings />)
    loadStatus.mockClear()

    confirmForcePush()

    await waitFor(() => expect(loadStatus).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith('force push refused')
  })
})

// Server-side template for the 409 (internal/wiki/backup/routes.go); the route
// test pins the same string.
const FORCE_PUSH_CONFLICT_TEMPLATE =
  'force push refused: the remote has changes the local backup has not applied yet'

const errorLocales = import.meta.glob<{ default: Record<string, string> }>(
  '../../locales/*/errors.json',
  { eager: true },
)
const errorsByLang = Object.entries(errorLocales).map(([path, mod]) => ({
  lang: /locales\/([^/]+)\/errors\.json$/.exec(path)![1],
  translation: mod.default[FORCE_PUSH_CONFLICT_TEMPLATE],
}))

describe('BackupSettings conflict edge cases', () => {
  beforeEach(() => {
    vi.mocked(toast.error).mockClear()
  })

  it('falls back to the file-conflict explanation (no Force Push) when the server sends no conflictKind', () => {
    storeState = makeState({
      needsIntervention: true,
      conflictKind: null,
      conflictDetails: 'details from an older server',
    })
    render(<BackupSettings />)
    expect(screen.getByText('fileConflictTitle')).toBeInTheDocument()
    expect(screen.getByText('details from an older server')).toBeInTheDocument()
    expect(screen.queryByText('forcePushButton')).not.toBeInTheDocument()
  })

  it.each(['diverged', 'fileConflict'])(
    'shows no conflict panel for a stale %s kind once needsIntervention is false',
    (conflictKind) => {
      storeState = makeState({ needsIntervention: false, conflictKind })
      render(<BackupSettings />)
      for (const key of [
        'conflictTitle',
        'fileConflictTitle',
        'forcePushButton',
      ]) {
        expect(screen.queryByText(key)).not.toBeInTheDocument()
      }
    },
  )

  it('renders a long file-conflict list in full as the server sent it', () => {
    const details =
      'pull conflict: changed both on the remote and locally: ' +
      Array.from(
        { length: 10 },
        (_, i) => `"root/Über uns/seite-${i}.md"`,
      ).join(', ') +
      ' and 15 more; revert the change to each file on the remote'
    storeState = makeState({
      needsIntervention: true,
      conflictKind: 'fileConflict',
      conflictDetails: details,
    })
    render(<BackupSettings />)
    expect(screen.getByText(details)).toBeInTheDocument()
  })

  it.each(errorsByLang)(
    'toasts the translated 409 refusal in $lang',
    async ({ lang, translation }) => {
      expect(
        translation,
        `locales/${lang}/errors.json lacks the force push refusal`,
      ).toBeTruthy()
      const i18next = (await import('@/lib/i18n')).default
      await i18next.changeLanguage(lang)
      try {
        storeState = makeState({
          needsIntervention: true,
          conflictKind: 'diverged',
          forcePush: vi.fn().mockRejectedValue(
            new ApiLocalizedError({
              code: 'backup_force_push_conflict',
              message: 'raw server message',
              template: FORCE_PUSH_CONFLICT_TEMPLATE,
            }),
          ),
        })
        render(<BackupSettings />)
        confirmForcePush()
        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(translation),
        )
      } finally {
        await i18next.changeLanguage('en')
      }
    },
  )

  it('shows the raw message and does not reload the status for other force push failures', async () => {
    const loadStatus = vi.fn()
    storeState = makeState({
      needsIntervention: true,
      conflictKind: 'diverged',
      loadStatus,
      forcePush: vi.fn().mockRejectedValue(
        new ApiLocalizedError({
          code: 'backup_internal_error',
          message: 'force push failed: network down',
          template: 'backup internal error',
        }),
      ),
    })
    render(<BackupSettings />)
    loadStatus.mockClear()
    confirmForcePush()
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'force push failed: network down',
      ),
    )
    expect(loadStatus).not.toHaveBeenCalled()
    expect(screen.getByText('forcePushButton')).toBeInTheDocument()
  })
})

it.each([
  'https://secret:masked@example.invalid/team/wiki.git?token=private#secret',
  'secret@example.invalid:team/wiki.git',
])(
  'identifies the saved target in a force push confirmation without repeating credentials (%s)',
  (remoteUrl) => {
    storeState = makeState({
      needsIntervention: true,
      conflictKind: 'diverged',
      config: { remoteUrl, branch: 'release', path: 'docs' },
    })
    render(<BackupSettings />)
    expect(screen.getByText('example.invalid/team/wiki.git')).toBeVisible()
    fireEvent.click(screen.getByText('forcePushButton'))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveAccessibleDescription(
      /example.invalid\/team\/wiki.git.*release.*docs/,
    )
    expect(document.body).not.toHaveTextContent(/secret|masked|private/)
    expect(storeState.forcePush).not.toHaveBeenCalled()
  },
)

it.each([false, true])(
  'blocks push until failed configuration is reloaded (envManaged = %s)',
  (envManaged) => {
    storeState = makeState({
      envManaged,
      configError: 'Repository unavailable',
      config: { remoteUrl: 'https://example.invalid/old.git' },
    })
    const { rerender } = render(<BackupSettings />)
    expect(screen.getByText('pushNow')).toBeDisabled()
    expect(document.body).not.toHaveTextContent('example.invalid/old.git')
    storeState.needsIntervention = true
    storeState.conflictKind = 'diverged'
    rerender(<BackupSettings />)
    expect(screen.getByText('forcePushButton')).toBeDisabled()
    fireEvent.click(screen.getByText('refreshStatus'))
    expect(storeState.loadConfig).toHaveBeenCalledTimes(2)
  },
)
