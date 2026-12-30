import { renderHook } from '@testing-library/react'
import {
  clearInterrupted,
  interruptedSheets,
  useInterruptedSheet,
} from './interrupted'
import type { Sheet } from './model'

let mount = '/wiki'
vi.mock('@/lib/config', () => ({
  get BASE_PATH() {
    return mount
  },
}))

it('keeps interrupted edits isolated by site path, generation, account and page', () => {
  const owner = { userId: 'author', pageId: 'page', generation: 'before' }
  const draft = { title: '修改中' } as Sheet
  const { unmount } = renderHook(() =>
    useInterruptedSheet(owner, draft, vi.fn()),
  )
  unmount()
  const [saved] = interruptedSheets(owner)
  try {
    expect(saved.name).toBe(draft.title)
    expect(interruptedSheets({ ...owner, generation: 'after' })).toEqual([])
    expect(interruptedSheets({ ...owner, pageId: 'other' })).toEqual([])
    expect(interruptedSheets({ ...owner, userId: 'reader' })).toEqual([])
    mount = '/other'
    expect(interruptedSheets(owner)).toEqual([])
  } finally {
    mount = '/wiki'
    clearInterrupted(saved.key)
  }
})
