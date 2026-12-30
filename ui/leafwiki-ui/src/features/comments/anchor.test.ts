import { EditorView } from 'prosemirror-view'
import { EditorState, TextSelection } from 'prosemirror-state'
import { readLiveDraft } from '../collaboration/protectedMarkdown'
import {
  buildAnchor,
  clearAnchor,
  clearReaderAnchor,
  locateAnchor,
  showAnchor,
  showReaderAnchor,
} from './anchor'

const views: EditorView[] = []
function open(markdown: string, from?: number, to?: number) {
  const doc = readLiveDraft(markdown).doc
  const selection =
    from === undefined ? undefined : TextSelection.create(doc, from, to)
  const view = new EditorView(document.body, {
    state: EditorState.create({ doc, selection }),
  })
  views.push(view)
  return view
}
function root() {
  const article = document.createElement('article')
  document.body.append(article)
  return article
}
afterEach(() => {
  for (const view of views.splice(0)) {
    clearAnchor(view)
    if (!view.isDestroyed) view.destroy()
  }
  document.body.replaceChildren()
  document.getSelection()?.removeAllRanges()
  vi.unstubAllGlobals()
})

it('projects reverse selections, Chinese, surrogate pairs and mixed Markdown marks without syntax', () => {
  const view = open('📅 今**天**有个[活动](/2019)！', 10, 1)
  const anchor = buildAnchor(view)!
  expect(anchor).toMatchObject({
    quote: '📅 今天有个活动',
    prefix: '',
    suffix: '！',
    start: 0,
    count: 1,
    occurrence: 0,
  })
  expect(locateAnchor(view, anchor)).toEqual({ from: 1, to: 10 })
  const other = open('说明\n\n📅 今天有个**活动**！')
  expect(locateAnchor(other, anchor)).toEqual({ from: 5, to: 14 })
})
it('clips context at UTF-16 scalar boundaries', () => {
  const source = '📅' + '中'.repeat(63) + '点' + '文'.repeat(63) + '📅'
  const anchor = buildAnchor(open(source, 66, 67))!
  expect(anchor.prefix).toBe('中'.repeat(63))
  expect(anchor.suffix).toBe('文'.repeat(63))
  expect(buildAnchor(open(source, 1, 2))).toBeUndefined()
})
it('round trips a multi-paragraph quote and skips structural edge offsets', () => {
  const view = open('前一段\n\n后一段', 2, 8)
  const anchor = buildAnchor(view)!
  expect(anchor.quote).toBe('一段\n后一')
  const updated = open('标题\n\n前一段\n\n后一段')
  expect(locateAnchor(updated, anchor)).toEqual({ from: 6, to: 12 })
  expect(buildAnchor(open('前一段\n\n后一段', 2, 6))?.quote).toBe('一段')
})
it('does not expose generated blocks, images or hidden literal source as quote or context', () => {
  const md = '前文\n\n$$\nsecret\n$$\n\n尾声'
  const view = open(md, 1, 9)
  expect(buildAnchor(view)).toBeUndefined()
  expect(buildAnchor(open(md, 1, 3))?.suffix).not.toContain('secret')
  expect(buildAnchor(open('首![图](/x)末', 1, 4))).toBeUndefined()
  expect(buildAnchor(open('首![图](/x)末', 1, 3))).toBeUndefined()
  expect(buildAnchor(open('首![图](/x)末', 2, 4))).toBeUndefined()
})
it('does not guess on empty, whitespace-only, very long or dead selections', () => {
  expect(buildAnchor(open('hello', 1, 1))).toBeUndefined()
  expect(buildAnchor(open('a b', 2, 3))).toBeUndefined()
  expect(buildAnchor(open('a'.repeat(1001), 1, 1002))).toBeUndefined()
  const view = open('test', 1, 5)
  const anchor = buildAnchor(view)!
  view.destroy()
  expect(buildAnchor(view)).toBeUndefined()
  expect(locateAnchor(view, anchor)).toBeUndefined()
  expect(showAnchor(view, anchor)).toBe(false)
})
it('resolves repeated phrases by adjacent context after reordering, never by their old offset', () => {
  const view = open('甲 讨论项\n\n乙 讨论项', 10, 13)
  const anchor = buildAnchor(view)!
  expect(anchor).toMatchObject({
    quote: '讨论项',
    count: 2,
    occurrence: 1,
    start: 8,
  })
  const swapped = open('乙 讨论项\n\n甲 讨论项')
  expect(locateAnchor(swapped, anchor)).toEqual({ from: 3, to: 6 })
  const inserted = open('丙 讨论项\n\n甲 讨论项\n\n乙 讨论项')
  expect(locateAnchor(inserted, anchor)).toEqual({ from: 17, to: 20 })
  const gone = open('甲 讨论项\n\n乙 已结束')
  expect(locateAnchor(gone, anchor)).toBeUndefined()
})
it('does not jump if the original is deleted or peers introduce indistinguishable copies', () => {
  const anchor = buildAnchor(open('批注', 1, 3))!
  expect(locateAnchor(open('更换'), anchor)).toBeUndefined()
  expect(locateAnchor(open('批注\n\n批注'), anchor)).toBeUndefined()
  const changed = buildAnchor(open('甲提示乙', 2, 4))!
  expect(locateAnchor(open('别的提示区'), changed)).toBeUndefined()
})
it('handles overlapping occurrences and nearby edits without searching the Markdown source', () => {
  const view = open('aaaa', 2, 5)
  const anchor = buildAnchor(view)!
  expect(anchor).toMatchObject({
    quote: 'aaa',
    count: 2,
    occurrence: 1,
    start: 1,
  })
  expect(locateAnchor(open('文字aaaa'), anchor)).toEqual({ from: 4, to: 7 })
  expect(
    locateAnchor(open('文字[已改](https://a.aaa)'), anchor),
  ).toBeUndefined()
})
it('locates a word after peers insert at its left or right and move its paragraph', () => {
  const anchor = buildAnchor(open('写作会议纪要', 3, 5))!
  expect(locateAnchor(open('今日写作分享会议纪要'), anchor)).toEqual({
    from: 7,
    to: 9,
  })
  expect(locateAnchor(open('写作会议最终纪要'), anchor)).toEqual({
    from: 3,
    to: 5,
  })
  expect(locateAnchor(open('标题\n\n写作会议纪要'), anchor)).toEqual({
    from: 7,
    to: 9,
  })
})
it('uses a transient highlight, never changing the editor document or its selection', async () => {
  const view = open('链接 **目标** 缩写', 4, 6)
  const anchor = buildAnchor(view)!
  const state = view.state
  class FakeHighlight {
    constructor(readonly range: Range) {}
  }
  const registry = new Map<string, FakeHighlight>()
  vi.stubGlobal('CSS', { highlights: registry })
  vi.stubGlobal('Highlight', FakeHighlight)
  expect(showAnchor(view, anchor)).toBe(true)
  expect(registry.get('inkrill-comment')?.range.toString()).toBe('目标')
  expect(view.state).toBe(state)
  clearAnchor(view)
  expect(registry.size).toBe(0)
  expect(showAnchor(view, anchor)).toBe(true)
  view.dispatch(view.state.tr.insertText('修订', 4, 6))
  await Promise.resolve()
  expect(registry.size).toBe(0)
  expect(showAnchor(view, anchor)).toBe(false)
})
it('locates the original reader text across elements and paragraphs, skipping generated controls', () => {
  const anchor = buildAnchor(open('段**落**\n\n目标', 1, 7))!
  const article = root()
  for (const field of ['button', 'p', 'p']) {
    const row = document.createElement(field)
    if (!article.children.length || article.children.length === 1) {
      row.append('段')
      const strong = document.createElement('strong')
      strong.textContent = '落'
      row.append(strong)
    } else row.textContent = '目标'
    article.append(row)
  }
  expect(showReaderAnchor(article, anchor)).toBe(true)
  expect(document.getSelection()?.toString()).toBe('段落目标')
  clearReaderAnchor(article)
  expect(document.getSelection()?.rangeCount).toBe(0)
})
it('ignores generated reader content when it duplicates the quote', () => {
  const article = root()
  const generated = document.createElement('div')
  generated.dataset.layoutBlock = 'columns'
  const label = document.createElement('p')
  label.textContent = '段落'
  generated.append(label)
  article.append(generated)
  const anchor = buildAnchor(open('段落', 1, 3))!
  expect(showReaderAnchor(article, anchor)).toBe(false)
  article.append(label.cloneNode(true))
  expect(showReaderAnchor(article, anchor)).toBe(true)
  expect(document.getSelection()?.anchorNode?.parentElement).toBe(
    article.lastElementChild,
  )
  clearReaderAnchor(article)
})
it('follows an identical paragraph with its neighbors, resisting punctuation-only clues', () => {
  const anchor = buildAnchor(open('甲\n\n重复\n\n乙\n\n重复', 11, 13))!
  expect(
    locateAnchor(open('标题\n\n甲\n\n重复\n\n乙\n\n重复'), anchor),
  ).toEqual({ from: 15, to: 17 })
  expect(locateAnchor(open('乙\n\n重复\n\n甲\n\n重复'), anchor)).toEqual({
    from: 4,
    to: 6,
  })
  expect(locateAnchor(open('丙\n\n重复\n\n丁\n\n重复'), anchor)).toBeUndefined()
  const punctuation = buildAnchor(open('讨论。\n\n讨论！', 1, 3))!
  expect(
    locateAnchor(open('评语\n\n讨论？\n\n讨论。'), punctuation),
  ).toBeUndefined()
})
it('matches a hard break with or without its extra CommonMark newline', () => {
  const anchor = buildAnchor(open('三  \n四', 1, 4))!
  expect(anchor.quote).toBe('三\n四')
  for (const text of ['四', '\n四']) {
    const article = root()
    const p = document.createElement('p')
    p.append('三', document.createElement('br'), text)
    article.append(p)
    expect(showReaderAnchor(article, anchor)).toBe(true)
    expect(document.getSelection()?.toString()).toBe('三' + text)
    clearReaderAnchor(article)
  }
})
it('runs through a very long repetitive document without materializing all candidate ranges', () => {
  const doc = open('字'.repeat(100000), 50001, 50002)
  const anchor = buildAnchor(doc)!
  expect(anchor).toMatchObject({
    start: 50000,
    occurrence: 50000,
    count: 100000,
  })
  expect(locateAnchor(doc, anchor)).toEqual({ from: 50001, to: 50002 })
})
