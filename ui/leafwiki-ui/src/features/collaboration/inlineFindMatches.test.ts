import { EditorState } from 'prosemirror-state'
import { readLiveDraft } from './protectedMarkdown'
import { matches, replaceMatches } from './inlineFindMatches'

function create(markdown: string) {
  return EditorState.create({ doc: readLiveDraft(markdown).doc })
}

it('finds literal text and treats UTF-16 offsets and replacement dollars literally', () => {
  const state = create('a.$ A.$ 🙂a.$')
  expect(matches(state.doc, '', false)).toEqual([])
  expect(matches(state.doc, 'a.$', true)).toHaveLength(2)
  const hits = matches(state.doc, 'a.$', false)
  expect(hits).toHaveLength(3)
  const tr = replaceMatches(state, state.doc, hits, '$1')
  expect(tr?.doc.textContent).toBe('$1 $1 🙂$1')
})

it('keeps matches inside a single text run and leaves protected sources untouched', () => {
  const state = create(
    'red**blue** [red](https://example.com/red)\n\n$$\nred\n$$',
  )
  expect(matches(state.doc, 'redblue', false)).toHaveLength(0)
  const hits = matches(state.doc, 'red', true)
  expect(hits).toHaveLength(2)
  const tr = replaceMatches(state, state.doc, hits, '')
  expect(tr?.doc.firstChild?.textContent).toBe('blue ')
  expect(tr?.doc.lastChild).toBe(state.doc.lastChild)
})

it('rejects stale matches after a collaborator changes the document', () => {
  const state = create('One two three')
  const hits = matches(state.doc, 'two', false)
  const updated = state.apply(state.tr.insertText('Other ', 1))
  expect(replaceMatches(updated, state.doc, hits, 'TWO')).toBeUndefined()
})
