import { describe, expect, it } from 'vitest'
import { DocumentHistory, historyCursor } from './documentHistory'

function nativeSteps(...steps: string[]) {
  return historyCursor(
    0,
    (index) => steps.length - index,
    (index) => index + 1,
    (index) => steps[index - 1],
  )
}

describe('document history across editor modes', () => {
  it('preserves both the inactive past and the active native redo in chronological order', () => {
    const history = new DocumentHistory()
    const original = '4) First\n5) **Linked** [report](/report.pdf)\n6) Last'
    const numbered =
      '4. First\n\n- [x] **Linked** [report](/report.pdf)\n\n6. Last'
    const intermediate = numbered + '\n\n## Draft'
    const newest = numbered + '\n\n### Draft'
    history.capture({ undo: nativeSteps(original) })

    expect(
      history.restore('undo', numbered, {
        redo: nativeSteps(intermediate, newest),
      }),
    ).toBe(original)
    expect(history.restore('redo', original)).toBe(numbered)
    expect(history.restore('redo', numbered)).toBe(intermediate)
    expect(history.restore('redo', intermediate)).toBe(newest)
    expect(history.canRestore('redo')).toBe(false)
    expect(history.restore('undo', newest)).toBe(intermediate)
  })

  it('retains the old past and discards the redo branch after a subsequent edit', () => {
    const history = new DocumentHistory()
    history.capture({ undo: nativeSteps('second', 'first') })
    expect(history.restore('undo', 'third')).toBe('second')
    expect(history.canRestore('redo')).toBe(true)
    history.clearRedo()
    expect(history.canRestore('redo')).toBe(false)
    expect(history.restore('undo', 'second')).toBe('first')
  })

  it('drops both old branches on draft recovery and accepts new edits', () => {
    const history = new DocumentHistory()
    history.capture({ undo: nativeSteps('old'), redo: nativeSteps('other') })
    history.reset()
    expect(history.canRestore('undo')).toBe(false)
    expect(history.canRestore('redo')).toBe(false)
    expect(history.restore('redo', 'recovered')).toBeUndefined()
    history.capture({ undo: nativeSteps('recovered') })
    expect(history.restore('undo', 'edited')).toBe('recovered')
    expect(history.restore('undo', 'recovered')).toBeUndefined()
    expect(history.restore('redo', 'recovered')).toBe('edited')
  })

  it('skips transient native states whose Markdown matches the current draft', () => {
    const history = new DocumentHistory()
    history.capture({ undo: nativeSteps('draft', 'draft', 'original') })
    expect(history.restore('undo', 'draft')).toBe('original')
    expect(history.canRestore('undo')).toBe(false)
    expect(history.restore('redo', 'original')).toBe('draft')
  })
})
