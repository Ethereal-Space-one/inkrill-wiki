import { EditorState, type Transaction } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import {
  indexAssetReferences,
  inlineAssetReferences,
} from './inlineAssetReferences'
import { readLiveDraft } from './protectedMarkdown'

function build(markdown: string) {
  const view = {
    state: EditorState.create({ doc: readLiveDraft(markdown).doc }),
    dispatch(tr: Transaction) {
      this.state = this.state.apply(tr)
    },
  }
  return {
    view,
    references: () =>
      inlineAssetReferences(view.state, () => view as EditorView),
  }
}

it('groups split marks and matches exact attachment URLs, not code, other pages or external sites', () => {
  const { view } = build(
    [
      '[one **two**](/assets/p/file%20%2520.txt?x=1#test)',
      '[other](/assets/q/file%20%2520.txt)',
      '[external](https://other.invalid/assets/p/file%20%2520.txt)',
      '![image](/assets/p/file%20%2520.txt)',
      '[broken](/assets/p/invalid%zz)',
      '\u0060[code](/assets/p/file%20%2520.txt)\u0060',
    ].join('\n\n'),
  )
  expect(
    indexAssetReferences(view.state.doc).hits.get('/assets/p/file %20.txt'),
  ).toHaveLength(2)
})

it('marks counts as incomplete for preserved HTML or unstructured references', () => {
  expect(
    build('<video controls src="/assets/p/clip.mp4"></video>').references()
      .partial,
  ).toBe(true)
  expect(build('See /assets/p/clip.mp4').references().partial).toBe(true)
  expect(build('[video](/assets/p/clip.mp4)').references().partial).toBe(false)
})

it('selects individual references, retains the label when unlinking, and refuses stale removals', () => {
  const path = '/assets/p/photo.png'
  const { view, references } = build(
    '[link **title**](/assets/p/photo.png)\n\n![image](/assets/p/photo.png)',
  )
  const refs = references()
  expect(refs.count(path)).toBe(2)
  expect(refs.kind(path, 0)).toBe('caption')
  expect(refs.kind(path, 1)).toBe('image')
  expect(refs.apply(path, 1, 'unlink')).toBe(false)
  expect(refs.apply(path, 1, 'locate')).toBe(true)
  expect(view.state.selection.content().content.firstChild?.type.name).toBe(
    'image',
  )
  expect(refs.apply(path, 0, 'remove')).toBe(true)
  expect(view.state.doc.textContent).toBe('link title')
  expect(view.state.doc.firstChild?.lastChild?.marks).toHaveLength(1)
  expect(refs.isCurrent()).toBe(false)
  expect(refs.apply(path, 1, 'remove')).toBe(false)
  expect(references().count(path)).toBe(1)
  expect(references().apply(path, 0, 'remove')).toBe(true)
  expect(references().count(path)).toBe(0)
  expect(view.state.doc.textContent).toBe('link title')
})

it.each(['chan-pin-ji-yao.txt', '评审 2026%20纪要.txt'])(
  'removes only the selected filename for %s and lets the user unlink the other occurrence',
  (name) => {
    const path = '/assets/p/' + name
    const link = '[' + name + '](/assets/p/' + encodeURIComponent(name) + ')'
    const { view, references } = build('甲' + link + '乙' + link + '丙')
    const refs = references()
    expect(refs.count(path)).toBe(2)
    expect(refs.kind(path, 1)).toBe('filename')
    expect(refs.apply(path, 1, 'remove')).toBe(true)
    expect(view.state.doc.textContent).toBe('甲' + name + '乙丙')
    expect(refs.apply(path, 0, 'remove')).toBe(false)
    expect(references().count(path)).toBe(1)
    expect(references().apply(path, 0, 'unlink')).toBe(true)
    expect(view.state.doc.textContent).toBe('甲' + name + '乙丙')
    expect(references().count(path)).toBe(0)
  },
)

it.each([
  ['[说明：a.txt](/assets/p/a.txt)', '说明：a.txt'],
  ['[A.txt](/assets/p/a.txt)', 'A.txt'],
  ['[**a.txt**](/assets/p/a.txt)', 'a.txt'],
  ['[a.**txt**](/assets/p/a.txt)', 'a.txt'],
  ['[a.txt](/assets/p/a.txt "查看说明")', 'a.txt'],
])('protects custom labels including %s', (markdown, text) => {
  const path = '/assets/p/a.txt'
  const { view, references } = build(markdown)
  expect(references().kind(path, 0)).toBe('caption')
  expect(references().apply(path, 0, 'remove')).toBe(true)
  expect(view.state.doc.textContent).toBe(text)
  expect(references().count(path)).toBe(0)
})

it('tracks carousel, column and video references without treating the whole block as a disposable image', () => {
  const { view, references } = build(
    [
      ':::inkrill-carousel\n![一](/assets/p/a.png)\n\n![二](/assets/p/b.png)\n:::',
      ':::inkrill-columns 2\n\n![一](assets/p/a.png)\n\n<!-- inkrill:card -->\n\n[视频](/assets/p/file.webm)\n\n:::',
      ':::inkrill-video\n[视频](/assets/p/file.webm)\n:::',
      ':::inkrill-subpages\n<!-- children -->\n:::',
      '![普通](/assets/p/a.png)',
    ].join('\n\n'),
  )
  const refs = references()
  expect(refs.partial).toBe(false)
  expect(refs.count('assets/p/a.png')).toBe(3)
  expect(refs.count('assets/p/file.webm')).toBe(2)
  expect(refs.kind('/assets/p/a.png', 2)).toBe('image')
  for (const index of [0, 1]) {
    expect(refs.kind('assets/p/a.png', index)).toBe('block')
    expect(refs.apply('assets/p/a.png', index, 'locate')).toBe(true)
    expect(view.state.doc.nodeAt(view.state.selection.from)).toBe(
      view.state.doc.child(index),
    )
    expect(refs.apply('assets/p/a.png', index, 'remove')).toBe(false)
    expect(refs.apply('assets/p/a.png', index, 'unlink')).toBe(false)
  }
})
