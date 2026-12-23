import * as apiKeyAPI from '@/lib/api/apikeys'
import { sessionGuard } from '@/lib/api/browserSession'
import { create } from 'zustand'

type ApiKeyStore = {
  apiKeys: apiKeyAPI.ApiKey[]
  listFailed: boolean
  reset: () => void
  loadApiKeys: () => Promise<void>
  createApiKey: (
    data: Parameters<typeof apiKeyAPI.createApiKey>[0],
  ) => Promise<apiKeyAPI.CreateApiKeyResult>
  deleteApiKey: (id: string) => Promise<void>
}

export const useApiKeyStore = create<ApiKeyStore>((set, get) => {
  let request = 0
  let generation = 0

  // A refresh is a separate read. Its failure must never turn a committed
  // write into a retry or prevent delivery of the one-time secret.
  function afterWrite() {
    const active = sessionGuard()
    const started = generation
    return (id: string, key?: apiKeyAPI.ApiKey) => {
      if (started !== generation || !active()) return
      set(({ apiKeys }) => {
        const rest = apiKeys.filter((entry) => entry.id !== id)
        return { apiKeys: key ? [key, ...rest] : rest }
      })
      void get()
        .loadApiKeys()
        .catch(() => {
          // ApiKeysManagement shows listFailed and offers a read-only retry.
        })
    }
  }

  return {
    apiKeys: [],
    listFailed: false,

    reset: () => {
      generation++
      request++
      set({ apiKeys: [], listFailed: false })
    },

    loadApiKeys: async () => {
      const current = ++request
      const active = sessionGuard()
      try {
        const apiKeys = await apiKeyAPI.getApiKeys()
        if (request === current && active()) set({ apiKeys, listFailed: false })
      } catch (error) {
        if (request !== current || !active()) return
        set({ listFailed: true })
        throw error
      }
    },

    createApiKey: async (data) => {
      const apply = afterWrite()
      const result = await apiKeyAPI.createApiKey(data)
      apply(result.key.id, result.key)
      return result
    },

    deleteApiKey: async (id) => {
      const apply = afterWrite()
      await apiKeyAPI.deleteApiKey(id)
      apply(id)
    },
  }
})
