import { render } from '@testing-library/react'
import { redo, undo } from 'prosemirror-history'
import { AllSelection } from 'prosemirror-state'
import { TooltipProvider } from '@/components/ui/tooltip'
import { openLiveEditor } from '../collaboration/liveEditor'
import { clipboardSerializer } from '../editor/visual/visualInput'
import MarkdownPreview from './MarkdownPreview'

const mixed = [
  '- ordinary',
  '- [x] done',
  '  - [ ] nested',
  '  - [x] nested done',
  '- [ ] last',
  '',
  '## Next',
  '',
  '- [x] solo',
  '',
  'plain',
  '',
  '- no tasks',
].join('\n')

function fill(root: ParentNode) {
  return root
    .querySelector<HTMLElement>('[data-task-progress]')
    ?.style.getPropertyValue('--task-progress')
    .trim()
}

function counts(root: ParentNode) {
  return Array.from(root.querySelectorAll('[data-task-progress]'), (el) =>
    el.getAttribute('data-task-progress'),
  )
}

let editor: ReturnType<typeof openLiveEditor> | undefined
function start(content: string) {
  const onChange = vi.fn()
  editor = openLiveEditor(document.body, content, {
    label: 'Tasks',
    inline: true,
    editable: true,
    onSelection: vi.fn(),
    onChange,
    onInvalid: vi.fn(),
  })
  return { live: editor, view: editor.commandView()!, onChange }
}

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  )
})

afterEach(() => {
  editor?.destroy()
  editor = undefined
  vi.unstubAllGlobals()
})

it('groups nested tasks, skips ordinary markers and keeps counters out of clipboard content', () => {
  const { view, onChange } = start(mixed)
  expect(counts(view.dom)).toEqual(['2/4', '1/1'])
  expect(fill(view.dom)).toBe('50%')
  expect(view.dom.querySelector('[data-task-progress]')).toHaveTextContent(
    'done',
  )
  expect(view.dom.querySelector('[data-task-progress]')).toHaveAttribute(
    'aria-description',
    expect.stringContaining('2/4'),
  )
  expect(view.dom.textContent).not.toContain('2/4')
  const selection = new AllSelection(view.state.doc)
  view.dispatch(view.state.tr.setSelection(selection))
  const clipboard = document.createElement('div')
  clipboard.append(
    clipboardSerializer.serializeFragment(selection.content().content),
  )
  expect(clipboard.innerHTML).not.toContain('data-task-progress')
  expect(clipboard.querySelectorAll('input:checked')).toHaveLength(3)
  expect(onChange).not.toHaveBeenCalled()
})

it('uses real task state for toggle, undo, redo, remote changes and read-only rejection', () => {
  const source = '- [ ] One\n- [x] Two'
  const { view, live, onChange } = start(source)
  const checkbox = () => view.dom.querySelector<HTMLInputElement>('input')!
  const animate = vi.fn()
  checkbox().animate = animate
  checkbox().click()
  expect(counts(view.dom)).toEqual(['2/2'])
  expect(fill(view.dom)).toBe('100%')
  expect(animate).not.toHaveBeenCalled()
  expect(onChange).toHaveBeenLastCalledWith('- [x] One\n- [x] Two')
  undo(view.state, view.dispatch)
  expect(counts(view.dom)).toEqual(['1/2'])
  redo(view.state, view.dispatch)
  expect(counts(view.dom)).toEqual(['2/2'])
  onChange.mockClear()
  expect(live.applyRemote('- [ ] One\n- [ ] Two')).toBe(true)
  expect(counts(view.dom)).toEqual(['0/2'])
  expect(fill(view.dom)).toBe('0%')
  live.setEditable(false)
  checkbox().click()
  expect(checkbox()).not.toBeChecked()
  expect(counts(view.dom)).toEqual(['0/2'])
  expect(live.applyRemote('- One\n- Two')).toBe(true)
  expect(counts(view.dom)).toEqual([])
  expect(onChange).not.toHaveBeenCalled()
})

it('pulses only the checked task on successful local completion', () => {
  vi.mocked(window.matchMedia).mockImplementation(
    (media) =>
      ({
        matches: media.includes('no-preference'),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  )
  const { view } = start('- [ ] One')
  const checkbox = view.dom.querySelector<HTMLInputElement>('input')!
  const animate = vi.fn()
  checkbox.animate = animate
  checkbox.click()
  expect(animate).toHaveBeenCalledTimes(1)
  checkbox.click()
  expect(animate).toHaveBeenCalledTimes(1)
})

it('shows the same aggregate in read-only Markdown and ignores code, loose text and literal checkbox examples', () => {
  const source = [
    mixed,
    '- [x] first\n\n- [ ] second',
    '~~~\n- [ ] example\n~~~',
    '<ul><li class="task-list-item">example</li></ul>',
  ].join('\n\n')
  const { container } = render(
    <TooltipProvider>
      <MarkdownPreview content={source} />
    </TooltipProvider>,
  )
  expect(counts(container)).toEqual(['2/4', '1/1', '1/2'])
  expect(fill(container)).toBe('50%')
  expect(
    container.querySelectorAll('input[type="checkbox"]:enabled'),
  ).toHaveLength(0)
  expect(container.textContent).not.toContain('2/4')
})
