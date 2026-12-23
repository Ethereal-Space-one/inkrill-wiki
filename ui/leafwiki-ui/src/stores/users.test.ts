import * as authAPI from '@/lib/api/auth'
import * as userAPI from '@/lib/api/users'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSessionStore } from './session'
import { useUserStore } from './users'

vi.mock('@/lib/api/users', () => ({
  getUsers: vi.fn(),
  createUser: vi.fn(),
  inviteUser: vi.fn(),
  updateUser: vi.fn(),
  deleteUser: vi.fn(),
  changeOwnPassword: vi.fn(),
}))

const admin: userAPI.User = {
  id: '1',
  username: 'admin',
  email: 'admin@example.org',
  role: 'admin',
  totpEnabled: true,
  mustSetPassword: false,
}
const editor: userAPI.User = {
  id: '2',
  username: 'editor',
  email: 'editor@example.org',
  role: 'editor',
  totpEnabled: false,
  mustSetPassword: false,
}

const state = useUserStore.getState
const session = useSessionStore.getState

beforeEach(() => {
  vi.resetAllMocks()
  state().reset()
  useSessionStore.setState({ user: admin, accessTokenExpiresAt: 123456 })
  vi.mocked(userAPI.getUsers).mockRejectedValue(new Error('list unavailable'))
  vi.spyOn(authAPI, 'ensureRefresh').mockResolvedValue(undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('account writes and list reloads', () => {
  it('keeps the confirmed public record, never the submitted password, on a failed reload', async () => {
    vi.mocked(userAPI.createUser).mockResolvedValue(editor)
    await state().createUser({ ...editor, password: 'only-in-request' })
    await vi.waitFor(() => expect(state().listFailed).toBe(true))
    expect(state().users).toEqual([editor])
    vi.mocked(userAPI.getUsers).mockResolvedValue([admin, editor])
    await state().loadUsers()
    expect(state().users).toEqual([admin, editor])
    expect(state().listFailed).toBe(false)
    expect(userAPI.createUser).toHaveBeenCalledTimes(1)
  })

  it('does not refresh or accept an unsuccessful creation', async () => {
    vi.mocked(userAPI.createUser).mockRejectedValue(new Error('conflict'))
    await expect(
      state().createUser({ ...editor, password: 'unused' }),
    ).rejects.toThrow('conflict')
    expect(userAPI.getUsers).not.toHaveBeenCalled()
    expect(state().users).toEqual([])
    expect(state().listFailed).toBe(false)
  })

  it('preserves invite delivery status and confirmed deletion through failed reads', async () => {
    const result = {
      user: { ...editor, mustSetPassword: true },
      emailSent: false,
    }
    vi.mocked(userAPI.inviteUser).mockResolvedValue(result)
    await expect(state().inviteUser(editor)).resolves.toEqual(result)
    expect(state().users).toEqual([result.user])
    await state().deleteUser(editor.id)
    expect(state().users).toEqual([])
    await vi.waitFor(() => expect(state().loading).toBe(false))
    expect(state().listFailed).toBe(true)
  })

  it('syncs the confirmed name and email in memory even when both storage and the list are unavailable', async () => {
    const saved = {
      ...admin,
      username: 'renamed',
      email: 'new@example.org',
      totpEnabled: false,
    }
    vi.mocked(userAPI.updateUser).mockResolvedValue(saved)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError')
    })
    await state().updateUser({ ...admin, username: 'submitted' })
    await vi.waitFor(() => expect(state().listFailed).toBe(true))
    expect(session().user).toEqual({
      ...admin,
      username: saved.username,
      email: saved.email,
    })
    expect(session().accessTokenExpiresAt).toBe(123456)
  })

  it('ignores late updates after switching accounts', async () => {
    vi.mocked(userAPI.updateUser).mockResolvedValue({
      ...admin,
      username: 'renamed',
    })
    const request = state().updateUser(admin)
    session().setUser(editor)
    await request
    expect(session().user).toEqual(editor)
    expect(state().users).toEqual([])
    expect(userAPI.getUsers).not.toHaveBeenCalled()
  })

  it('rejects stale list results after a newer refresh or reset', async () => {
    let finish!: (users: userAPI.User[]) => void
    vi.mocked(userAPI.getUsers)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve
        }),
      )
      .mockResolvedValue([editor])
    const older = state().loadUsers()
    await state().loadUsers()
    finish([admin])
    await older
    expect(state().users).toEqual([editor])
    const pending = state().loadUsers()
    state().reset()
    await pending
    expect(state().users).toEqual([])
    expect(state().loading).toBe(false)
  })
})

describe('password change session checks', () => {
  it('does not verify a failed change', async () => {
    vi.mocked(userAPI.changeOwnPassword).mockRejectedValue(
      new Error('invalid password'),
    )
    await expect(state().changeOwnPassword('old', 'new')).rejects.toThrow(
      'invalid password',
    )
    expect(authAPI.ensureRefresh).not.toHaveBeenCalled()
  })

  it.each([401, 422, 503])(
    'handles a %i after a successful change',
    async (status) => {
      vi.mocked(authAPI.ensureRefresh).mockRejectedValue(
        new authAPI.ApiError('session', status),
      )
      const result = await state().changeOwnPassword('old', 'new')
      expect(result).toBe(status === 503 ? 'unverified' : 'signIn')
      expect(session().user).toEqual(status === 503 ? admin : null)
      expect(session().accessTokenExpiresAt).toBe(
        status === 503 ? 123456 : null,
      )
      expect(userAPI.changeOwnPassword).toHaveBeenCalledTimes(1)
    },
  )

  it('never signs out a new account when the previous check fails', async () => {
    vi.mocked(authAPI.ensureRefresh).mockImplementation(async () => {
      session().setUser(editor)
      throw new authAPI.ApiError('expired', 401)
    })
    await expect(state().changeOwnPassword('old', 'new')).resolves.toBe(
      'sessionChanged',
    )
    expect(session().user).toEqual(editor)
  })
})
