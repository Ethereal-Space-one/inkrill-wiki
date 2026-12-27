import { labelPosition } from './peerLabels'

const caret = { left: 127, right: 129, top: 46, bottom: 66 }
const size = { width: 75, height: 18 }
const space = { left: 20, right: 300, top: 20, bottom: 100 }
const text = { left: 20, right: 240, top: 46, bottom: 66 }

it('keeps a transient name inside the visible paper and out of adjacent text', () => {
  const right = { ...caret, left: 290, right: 292 }
  expect(labelPosition(right, size, space, [text])).toEqual({
    left: 225,
    right: 300,
    top: 25,
    bottom: 43,
  })
})

it('tries the opposite edge when the local selection toolbar is already open', () => {
  const tools = { left: 30, right: 280, top: 5, bottom: 44 }
  expect(labelPosition(caret, size, space, [text, tools])).toEqual({
    left: 121,
    right: 196,
    top: 69,
    bottom: 87,
  })
})

it('uses whitespace at the end of a line or skips the label when there is no space', () => {
  const line = { ...space, top: 44, bottom: 68 }
  const end = { ...text, right: 150 }
  const first = labelPosition(caret, size, line, [end])!
  expect(first).toEqual({ left: 225, right: 300, top: 47, bottom: 65 })
  expect(labelPosition(caret, size, line, [end, first])).toBeUndefined()
  expect(labelPosition(caret, size, line, [text])).toBeUndefined()
})
