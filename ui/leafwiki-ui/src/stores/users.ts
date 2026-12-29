import * as authAPI from '@/lib/api/auth'
import { sessionGuard } from '@/lib/api/browserSession'
import * as userAPI from '@/lib/api/users'
import { create } from 'zustand'
import { useSessionStore } from './session'

type PasswordChange = 'saved' | 'signIn' | 'unverified' | 'sessionChanged'

type UserStore = {
  loading: boolean
  listFailed: boolean
  refreshUsers: () => void
  users: userAPI.User[]
  reset: () => void
  loadUsers: () => Promise<void>
  createUser: typeof userAPI.createUser
  updateUser: (data: Parameters<typeof userAPI.updateUser>[0]) => Promise<void>
  deleteUser: (id: string) => Promise<void>
  changeOwnPassword: (
    oldPassword: string,
    newPassword: string,
  ) => Promise<PasswordChange>
  inviteUser: (
    data: Parameters<typeof userAPI.inviteUser>[0],
  ) => Promise<userAPI.InviteUserResponse>
  resendInvite: (id: string) => Promise<void>
}

function currentAccount() {
  const active = sessionGuard()
  const id = useSessionStore.getState().user?.id
  return () => active() && useSessionStore.getState().user?.id === id
}

export const useUserStore = create<UserStore>((set, get) => {
  let listRequest = 0
  let generation = 0

  // The write is final once the API confirms it. Use only the public record
  // from the response, never the form data (which may include a password).
  function afterWrite() {
    const current = currentAccount()
    const started = generation
    return (result: userAPI.User | { deleted: string }, targetId?: string) => {
      if (!current()) return
      const saved =
        result && 'id' in result && (!targetId || targetId === result.id)
          ? result
          : null
      const session = useSessionStore.getState()
      if (saved && session.user && saved.id === session.user.id) {
        session.setUser({
          ...session.user,
          username: saved.username,
          email: saved.email,
        })
      }
      if (generation !== started) return
      if (saved) {
        set(({ users }) => ({
          users: users.some((u) => u.id === saved.id)
            ? users.map((u) => (u.id === saved.id ? saved : u))
            : [...users, saved],
        }))
      } else if (result && 'deleted' in result) {
        set(({ users }) => ({
          users: users.filter((u) => u.id !== result.deleted),
        }))
      }
      get().refreshUsers()
    }
  }

  return {
    users: [],
    loading: false,
    listFailed: false,
    reset: () => {
      generation++
      listRequest++
      set({ users: [], loading: false, listFailed: false })
    },

    loadUsers: async () => {
      const request = ++listRequest
      const current = currentAccount()
      set({ loading: true })
      try {
        const users = await userAPI.getUsers()
        if (request === listRequest && current())
          set({ users, listFailed: false })
      } catch (err) {
        if (request !== listRequest || !current()) return
        set({ listFailed: true })
        throw err
      } finally {
        if (request === listRequest) set({ loading: false })
      }
    },

    refreshUsers: () => {
      void get()
        .loadUsers()
        .catch(() => {
          // UserManagement shows a persistent, read-only retry action.
        })
    },

    createUser: async (data) => {
      const apply = afterWrite()
      const saved = await userAPI.createUser(data)
      apply(saved)
      return saved
    },

    updateUser: async (data) => {
      const apply = afterWrite()
      apply(await userAPI.updateUser(data), data.id)
    },

    deleteUser: async (id) => {
      const apply = afterWrite()
      await userAPI.deleteUser(id)
      apply({ deleted: id })
    },

    inviteUser: async (data) => {
      const apply = afterWrite()
      const result = await userAPI.inviteUser(data)
      apply(result.user)
      return result
    },

    resendInvite: async (id) => {
      await userAPI.resendInvite(id)
    },

    changeOwnPassword: async (oldPassword, newPassword) => {
      const current = currentAccount()
      await userAPI.changeOwnPassword(oldPassword, newPassword)
      if (!current()) return 'sessionChanged'

      // The server keeps this session and revokes the others. Verify the
      // current cookies without replaying the password or starting a TOTP login.
      try {
        await authAPI.ensureRefresh()
        return current() ? 'saved' : 'sessionChanged'
      } catch (err) {
        if (!current()) return 'sessionChanged'
        if (
          err instanceof authAPI.ApiError &&
          (err.status === 401 || err.status === 422)
        ) {
          useSessionStore.setState({ user: null, accessTokenExpiresAt: null })
          return 'signIn'
        }
        return 'unverified'
      }
    },
  }
})
