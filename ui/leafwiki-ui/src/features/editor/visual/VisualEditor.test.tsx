import { TooltipProvider } from '@/components/ui/tooltip'
import i18next from '@/lib/i18n'
import VisualEditor from '@/lib/registries/VisualDocumentEditor'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { TextSelection } from 'prosemirror-state'
import { CellSelection } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import { createRef } from 'react'
import { MemoryRouter } from 'react-router'
import type { DocumentEditorHandle } from '../documentEditor'
import { readVisualDraft } from './model'
import { actions, type VisualAction } from './visualCommands'

const { uploadFile, uploadFinished } = vi.hoisted(() => ({
  uploadFile: vi.fn<(file: File) => Promise<string | undefined>>(),
  uploadFinished: vi.fn(),
}))
let view: EditorView
const captureView = (editor: EditorView) => {
  view = editor
}

vi.mock('../documentAssets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../documentAssets')>()),
  useDocumentAssetUpload: () => uploadFile,
  useDocumentAssetUploadFeedback: () => uploadFinished,
}))

vi.mock('prosemirror-view', async (importOriginal) => {
  const original = await importOriginal<typeof import('prosemirror-view')>()
  return {
    ...original,
    EditorView: class extends original.EditorView {
      constructor(...args: ConstructorParameters<typeof original.EditorView>) {
        super(...args)
        captureView(this)
      }
    },
  }
})

function openEditor(initialValue = '') {
  const ref = createRef<DocumentEditorHandle>()
  const onChange = vi.fn<(markdown: string) => void>()
  const onOpenSource = vi.fn<(from: number, to: number) => void>()
  const onOpenLink = vi.fn()
  const onOpenAssets = vi.fn()
  const result = render(
    <MemoryRouter>
      <TooltipProvider>
        <VisualEditor
          ref={ref}
          initialValue={initialValue}
          pageId="visual-test"
          onChange={onChange}
          onOpenSource={onOpenSource}
          onOpenLink={onOpenLink}
          onOpenAssets={onOpenAssets}
        />
      </TooltipProvider>
    </MemoryRouter>,
  )
  return { ...result, ref, onChange, onOpenSource, onOpenLink, onOpenAssets }
}

function typeText(text: string) {
  act(() => view.dispatch(view.state.tr.insertText(text)))
}

function moveCaretTo(text: string) {
  let start = -1
  view.state.doc.descendants((node, pos) => {
    if (node.text === text) start = pos
  })
  expect(start).toBeGreaterThanOrEqual(0)
  act(() =>
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, start)),
    ),
  )
}

function applyFormat(action: VisualAction) {
  act(() => actions[action]?.(view.state, view.dispatch, view))
}

function selectText(text: string) {
  moveCaretTo(text)
  const from = view.state.selection.from
  act(() =>
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, from, from + text.length),
      ),
    ),
  )
}

function chooseTableAction(axis: 'Row' | 'Column', name: string) {
  const trigger = screen.getByRole('button', { name: `${axis} actions` })
  fireEvent.keyDown(trigger, { key: 'Enter' })
  fireEvent.click(screen.getByRole('menuitem', { name }))
}

function chooseLineAction(name: string) {
  fireEvent.keyDown(view.dom, { key: 'F10', shiftKey: true })
  const menu = screen.getByRole('menu', {
    name: 'Block formatting and insertion',
  })
  fireEvent.click(within(menu).getByRole('menuitem', { name }))
}

beforeEach(async () => {
  uploadFile.mockReset()
  uploadFinished.mockReset()
  await i18next.changeLanguage('en')
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  )
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(Range.prototype, 'getClientRects')
  Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
})

describe('VisualEditor', () => {
  it('renders Markdown formatting and emits nothing when opening the document', () => {
    const { onChange } = openEditor('# Plan\n\nA **bold**, _italic_ note.\n')

    expect(
      screen.getByRole('heading', { name: 'Plan' }).closest('.ProseMirror'),
    ).toHaveAttribute('contenteditable', 'true')
    expect(screen.getByText('bold').tagName).toBe('STRONG')
    expect(screen.getByText('italic').tagName).toBe('EM')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('types into a temporary paragraph after clicking below a standalone title', () => {
    const { onChange } = openEditor('# 旧文档\n')
    fireEvent.click(view.dom, { clientY: 180 })
    expect(view.state.selection.$from.parent.type.name).toBe('paragraph')
    expect(onChange).not.toHaveBeenCalled()
    typeText('第一段')
    expect(view.dom.querySelector('h1')).toHaveTextContent('旧文档')
    expect(view.dom.querySelector('p')).toHaveTextContent('第一段')
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['==核对==', 'flexible-marker-default'],
    ['=r=核**对**==', 'flexible-marker-red'],
  ])(
    'edits a list with %s without losing its highlight',
    (markup, colorClass) => {
      const { container, onChange } = openEditor(`- ${markup}\n- 下一项\n`)
      expect(container.querySelector('li mark')).toHaveClass(colorClass)
      expect(
        screen.queryByRole('button', { name: 'Edit in Markdown' }),
      ).toBeNull()

      let nextItem = 0
      view.state.doc.descendants((node, pos) => {
        if (node.text === '下一项') nextItem = pos
      })
      expect(nextItem).toBeGreaterThan(0)
      act(() =>
        view.dispatch(
          view.state.tr.insertText('已更新', nextItem, nextItem + 3),
        ),
      )
      expect(onChange.mock.lastCall?.[0]).toContain(markup)
      expect(onChange.mock.lastCall?.[0]).toContain('- 已更新')
      expect(container.querySelector('li mark')).toHaveClass(colorClass)
    },
  )

  it.each([
    '==Read [guide](/foo) today==',
    '[Read ==guide== today](/foo)',
    '=r=**Read** [guide](/foo)==',
  ])(
    'preserves enclosing highlights and links when editing a neighboring item',
    (markup) => {
      const { onChange } = openEditor(`- ${markup}\n- Next\n`)
      let start = 0
      view.state.doc.descendants((node, pos) => {
        if (node.text === 'Next') start = pos
      })
      expect(start).toBeGreaterThan(0)
      act(() =>
        view.dispatch(view.state.tr.insertText('Updated', start, start + 4)),
      )
      expect(onChange.mock.lastCall?.[0]).toContain(markup)
      expect(onChange.mock.lastCall?.[0]).toContain('- Updated')
    },
  )

  it('allows typing a space just after a highlight', () => {
    const { onChange } = openEditor('- ==核对==\n- 下一项')
    const caret =
      view.state.doc.firstChild!.firstChild!.firstChild!.nodeSize - 2 + 3
    act(() =>
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, caret)),
      ),
    )
    typeText(' ')
    expect(onChange.mock.lastCall?.[0]).toMatch(/==核对==(?: |&#x20;)/)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps history and common formatting in the toolbar', () => {
    openEditor('A paragraph')
    const toolbar = within(
      screen.getByRole('toolbar', { name: 'Document formatting' }),
    )
    expect(
      toolbar
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual([
      'Undo',
      'Redo',
      'Block formats',
      'Bold',
      'Italic',
      'Strikethrough',
      'Inline code',
      'Text color',
    ])

    fireEvent.keyDown(toolbar.getByRole('button', { name: 'Block formats' }), {
      key: 'Enter',
    })
    const menu = within(screen.getByRole('menu'))
    for (const name of [
      'Paragraph',
      'Heading 1',
      'Bulleted list',
      'Numbered list',
      'Task list',
      'Quote',
      'Code block',
    ])
      expect(menu.getByRole('menuitem', { name })).toBeVisible()
    expect(menu.queryByRole('menuitem', { name: 'Table' })).toBeNull()
  })

  it('stages color presets and restores the selected text on cancel', async () => {
    const { onChange } = openEditor('**Review** and plain')
    selectText('Review')
    const selection = view.state.selection
    const open = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Text color' }))
      return within(screen.getByRole('dialog', { name: 'Text color' }))
    }
    const picker = open()
    const options = within(
      picker.getByRole('radiogroup', { name: 'Common colors' }),
    )
    expect(options.getAllByRole('radio')).toHaveLength(10)
    expect(options.getByRole('radio', { name: 'Ink' })).toHaveFocus()
    const blue = options.getByRole('radio', { name: 'Blue' })
    fireEvent.click(blue)
    expect(blue).toBeChecked()
    expect(picker.getByRole('textbox', { name: 'Hex color' })).toHaveValue(
      '#245acc',
    )
    expect(picker.getByLabelText('Pick a color')).toHaveValue('#245acc')
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(picker.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(view.state.selection.eq(selection)).toBe(true)
    expect(onChange).not.toHaveBeenCalled()

    const next = open()
    expect(next.getByRole('radio', { name: 'Blue' })).not.toBeChecked()
    fireEvent.click(next.getByRole('radio', { name: 'Blue' }))
    fireEvent.click(next.getByRole('button', { name: 'Apply' }))
    expect(
      view.dom.querySelector('[data-visual-text-color="#245acc"]'),
    ).toHaveTextContent('Review')
    expect(view.state.selection.eq(selection)).toBe(true)
    const current = open()
    expect(current.getByRole('radio', { name: 'Blue' })).toBeChecked()
    expect(current.getByRole('radio', { name: 'Blue' })).toHaveFocus()
    fireEvent.change(current.getByRole('textbox', { name: 'Hex color' }), {
      target: { value: '#777' },
    })
    expect(current.queryByRole('radio', { checked: true })).toBeNull()
    fireEvent.click(current.getByRole('button', { name: 'Cancel' }))
    expect(
      view.dom.querySelector('[data-visual-text-color="#245acc"]'),
    ).toHaveTextContent('Review')
  })

  it('validates custom color, preloads it and restores the default without losing bold', () => {
    const { onChange } = openEditor('**Bold** and plain')
    selectText('Bold')
    const dialog = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Text color' }))
      return within(screen.getByRole('dialog', { name: 'Text color' }))
    }
    const picker = dialog()
    const hex = picker.getByRole('textbox', { name: 'Hex color' })
    const apply = picker.getByRole('button', { name: 'Apply' })
    expect(apply).toBeDisabled()
    fireEvent.change(hex, { target: { value: 'red; position: fixed' } })
    expect(hex).toHaveAttribute('aria-invalid', 'true')
    expect(apply).toBeDisabled()
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.change(hex, { target: { value: '#7BC' } })
    fireEvent.click(apply)
    expect(
      view.dom.querySelector('[data-visual-text-color="#77bbcc"]'),
    ).toHaveTextContent('Bold')
    expect(view.dom.querySelector('strong')).toHaveTextContent('Bold')
    expect(onChange.mock.lastCall?.[0]).toContain(
      '<span style="color: #77bbcc">',
    )

    const reopen = dialog()
    expect(reopen.getByRole('textbox', { name: 'Hex color' })).toHaveValue(
      '#77bbcc',
    )
    const palette = reopen.getByLabelText('Pick a color')
    fireEvent.change(palette, { target: { value: '#1a2b3c' } })
    expect(reopen.getByRole('textbox', { name: 'Hex color' })).toHaveValue(
      '#1a2b3c',
    )
    fireEvent.click(reopen.getByRole('button', { name: 'Apply' }))
    expect(
      view.dom.querySelector('[data-visual-text-color="#1a2b3c"]'),
    ).toHaveTextContent('Bold')

    fireEvent.click(dialog().getByRole('button', { name: 'Default color' }))
    expect(view.dom.querySelector('[data-visual-text-color]')).toBeNull()
    expect(view.dom.querySelector('strong')).toHaveTextContent('Bold')
    expect(onChange.mock.lastCall?.[0]).toMatch(/^\*\*Bold\*\* and plain\n?$/)
  })

  it('offers row and column actions only at the active table', () => {
    const { onChange } = openEditor(
      'Outside\n\n| First | Second |\n| --- | --- |\n| a | b |\n',
    )
    const toolbar = within(
      screen.getByRole('toolbar', { name: 'Document formatting' }),
    )

    expect(screen.queryByRole('button', { name: 'Row actions' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Column actions' })).toBeNull()

    moveCaretTo('a')
    expect(toolbar.queryByRole('button', { name: 'Row actions' })).toBeNull()
    expect(toolbar.queryByRole('button', { name: 'Column actions' })).toBeNull()

    fireEvent.keyDown(view.dom, { key: 'F10', shiftKey: true })
    const rowMenu = within(screen.getByRole('menu'))
    const selectRow = rowMenu.getByRole('menuitem', { name: 'Select row' })
    expect(rowMenu.getAllByRole('menuitem')[0]).toBe(selectRow)
    fireEvent.click(selectRow)
    expect(view.state.selection).toBeInstanceOf(CellSelection)
    expect((view.state.selection as CellSelection).isRowSelection()).toBe(true)

    moveCaretTo('Second')
    chooseTableAction('Column', 'Select column')
    expect(view.state.selection).toBeInstanceOf(CellSelection)
    expect((view.state.selection as CellSelection).isColSelection()).toBe(true)
    expect(onChange).not.toHaveBeenCalled()

    moveCaretTo('Outside')
    expect(screen.queryByRole('button', { name: 'Row actions' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Column actions' })).toBeNull()
  })

  it('inserts a real table from the filtered format menu and adds rows in place', () => {
    const { onChange } = openEditor()
    typeText('/')
    typeText('tabl')

    expect(screen.getByRole('option', { name: 'Table' })).toBeVisible()
    expect(screen.queryByRole('option', { name: 'Code block' })).toBeNull()
    fireEvent.keyDown(view.dom, { key: 'Enter' })

    const picker = screen.getByRole('dialog', { name: 'Table size' })
    expect(picker).toBeVisible()
    expect(within(picker).getByText('Insert on this blank line')).toBeVisible()
    expect(within(picker).queryByRole('radio')).toBeNull()
    fireEvent.click(
      within(picker).getByRole('button', { name: '2 rows × 3 columns' }),
    )
    expect(screen.getByRole('table')).toBeVisible()
    expect(screen.queryByRole('listbox')).toBeNull()
    const rows = screen.getAllByRole('row').length
    chooseTableAction('Row', 'Add row')
    expect(screen.getAllByRole('row')).toHaveLength(rows + 1)
    expect(onChange.mock.lastCall?.[0]).toMatch(/^\|(?: -+ \|){3}$/m)
    expect(onChange.mock.lastCall?.[0]).not.toContain('/tabl')
  })

  it('keeps column alignment when a body row becomes the table header', () => {
    const { onChange } = openEditor(
      '| First | Second |\n| :--- | ---: |\n| a | b |\n',
    )
    chooseTableAction('Row', 'Add row')
    chooseTableAction('Row', 'Delete row')

    const headers = screen.getAllByRole('columnheader')
    expect(screen.queryByRole('columnheader', { name: 'First' })).toBeNull()
    expect(screen.getAllByRole('row')).toHaveLength(2)
    expect(headers.map((cell) => cell.getAttribute('data-align'))).toEqual([
      'left',
      'right',
    ])
    expect(onChange.mock.lastCall?.[0]).toMatch(/:-+\s+\|\s+-+:/)
  })

  it('removes numbering with Backspace after applying the slash menu format', () => {
    const { onChange } = openEditor()
    typeText('/numbered')
    fireEvent.keyDown(view.dom, { key: 'Enter' })
    expect(screen.getByRole('list')).toBeVisible()
    typeText('项目')
    moveCaretTo('项目')

    fireEvent.keyDown(view.dom, { key: 'Backspace' })

    expect(view.dom.querySelector('ol')).toBeNull()
    expect(onChange.mock.lastCall?.[0]?.trim()).toBe('项目')
    expect(view.state.selection.$from.parentOffset).toBe(0)
  })

  it('unwraps a numbered item and updates subsequent numbers while retaining the list start', () => {
    const { onChange } = openEditor(
      '4. First\n5. **Second** [file](/assets/example.txt)\n6. Last\n',
    )
    moveCaretTo('Second')
    fireEvent.keyDown(view.dom, { key: 'Backspace' })

    expect(view.dom.querySelector(':scope > p > strong')).toHaveTextContent(
      'Second',
    )
    expect(view.dom.querySelector(':scope > p > a')).toHaveTextContent('file')
    expect(view.dom.querySelector(':scope > ol')).toHaveAttribute('start', '4')
    expect(view.dom.querySelectorAll(':scope > ol')[1]).toHaveAttribute(
      'start',
      '5',
    )
    expect(onChange.mock.lastCall?.[0]).toContain(
      '**Second** [file](/assets/example.txt)',
    )
  })

  it.each([
    ['4. First\n5. Middle\n6. Last', 'First'],
    ['4. First\n5. Middle\n6. Last', 'Middle'],
    ['4. First\n5. Middle\n6. Last', 'Last'],
    ['4. Only item', 'Only item'],
    ['1. Independent\n\n20) Target\n21) Later', 'Target'],
  ])(
    'restores the original numbered list when reapplying to %s (%s)',
    (source, row) => {
      const { onChange } = openEditor(source)
      moveCaretTo(row)
      fireEvent.keyDown(view.dom, { key: 'Backspace' })
      applyFormat('orderedList')
      expect(onChange.mock.lastCall?.[0]).toBe(source)
      expect(view.state.selection.$from.parent.textContent).toBe(row)
    },
  )

  it('reclaims original continuation blocks after editing a cleared item', () => {
    const source =
      '4. First\n5. Target\n\n   Continuation\n\n   - Nested\n6. Last'
    openEditor(source)
    moveCaretTo('Target')
    fireEvent.keyDown(view.dom, { key: 'Backspace' })
    typeText('Edited ')
    applyFormat('orderedList')
    expect(view.dom.querySelectorAll(':scope > ol')).toHaveLength(1)
    const restored = view.dom.querySelectorAll(':scope > ol > li')[1]
    expect(restored).toHaveTextContent('Edited Target')
    expect(restored).toHaveTextContent('Continuation')
    expect(restored.querySelector('ul li')).toHaveTextContent('Nested')
  })

  it.each([
    ['- First\n- **Middle**\n- Last', '- First', '- Last'],
    ['- [ ] First\n- [x] **Middle**\n- [x] Last', '- [ ] First', '- [x] Last'],
  ])(
    'removes a bullet or task prefix without modifying the remaining items',
    (source, before, after) => {
      const { onChange } = openEditor(source)
      moveCaretTo('Middle')
      fireEvent.keyDown(view.dom, { key: 'Backspace' })

      expect(view.dom.querySelector(':scope > p > strong')).toHaveTextContent(
        'Middle',
      )
      expect(view.dom.querySelectorAll(':scope > ul')).toHaveLength(2)
      expect(onChange.mock.lastCall?.[0]).toBe(
        `${before}\n\n**Middle**\n\n${after}`,
      )
    },
  )

  it('outdents a checked task and keeps the other task and its checked state', () => {
    const { onChange } = openEditor(
      '- Parent\n  - [x] Move\n    - Child\n  - [ ] Stay\n- Next',
    )
    moveCaretTo('Move')
    fireEvent.keyDown(view.dom, { key: 'Backspace' })

    const items = view.dom.querySelectorAll(':scope > ul > li')
    expect(items).toHaveLength(3)
    const retainedTask = items[0].querySelector(':scope li > input')
    expect(retainedTask).toBeVisible()
    expect(retainedTask).not.toBeChecked()
    expect(items[1].querySelector('input')).toBeChecked()
    expect(items[1].querySelector('li')).toHaveTextContent('Child')
    expect(onChange.mock.lastCall?.[0]).toContain('- [x] Move')
  })

  it('keeps both remaining task lists when a blank task becomes a paragraph', () => {
    const { onChange } = openEditor('- [x] First\n- [ ] &#x20;\n- [ ] Third')
    moveCaretTo(' ')
    fireEvent.keyDown(view.dom, { key: 'Backspace' })

    expect(view.state.selection.$from.depth).toBe(1)
    expect(view.dom.querySelectorAll(':scope > ul')).toHaveLength(2)
    expect(onChange.mock.lastCall?.[0]).toContain('+ [ ] Third')
    typeText('Plain')
    expect(onChange.mock.lastCall?.[0]).toContain('Plain')
  })

  it('advances later numbers after converting the selected numbered items', () => {
    const { onChange } = openEditor(
      '4. Before\n5. Selected\n6. Also selected\n7. After',
    )
    let first = -1
    let last = -1
    view.state.doc.descendants((node, position) => {
      if (node.text === 'Selected') first = position
      if (node.text === 'After') last = position
    })
    expect(first).toBeGreaterThan(0)
    expect(last).toBeGreaterThan(first)
    act(() =>
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, first, last),
        ),
      ),
    )
    applyFormat('taskList')

    expect(onChange.mock.lastCall?.[0]).toBe(
      '4. Before\n\n- [ ] Selected\n- [ ] Also selected\n\n5. After',
    )
    expect(view.state.selection.$from.parent.textContent).toBe('Selected')
    expect(view.state.selection.$to.parent.textContent).toBe('After')
  })

  it('changes one checkbox without changing surrounding tasks', () => {
    const { onChange } = openEditor('- [x] Before\n- [ ] Target\n- [x] After')
    moveCaretTo('Target')
    applyFormat('bulletList')
    expect(onChange.mock.lastCall?.[0]).toBe(
      '- [x] Before\n- Target\n- [x] After',
    )
  })

  it('returns a numbered row to body text and renumbers its successor', () => {
    const { onChange } = openEditor('4. First\n5. Middle\n6. Last')
    moveCaretTo('Middle')
    applyFormat('paragraph')
    expect(onChange.mock.lastCall?.[0]).toBe('4. First\n\nMiddle\n\n5. Last')
  })

  it('lifts only the selected nested item when choosing body text', () => {
    const { onChange } = openEditor(
      '1. Owner\n\n   5. Before\n   6. Selected\n   7. After\n2. Last',
    )
    moveCaretTo('Selected')
    applyFormat('paragraph')
    const top = view.dom.querySelectorAll(':scope > ol > li')
    expect(top).toHaveLength(3)
    expect(top[0].querySelector('ol')).toHaveTextContent('BeforeAfter')
    expect(top[1]).toHaveTextContent('Selected')
    expect(onChange.mock.lastCall?.[0]).toContain('2. Selected')
  })

  it('leaves unselected nested items in place when a body conversion crosses list levels', () => {
    const { onChange } = openEditor(
      '1. Owner\n   1. Before\n   2. Selected\n   3. After\n2. Last',
    )
    let start = -1
    let end = -1
    view.state.doc.descendants((node, position) => {
      if (node.text === 'Owner') start = position
      if (node.text === 'Selected') end = position + 2
    })
    expect(start).toBeGreaterThan(0)
    expect(end).toBeGreaterThan(start)
    act(() =>
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, start, end),
        ),
      ),
    )
    applyFormat('paragraph')
    expect(onChange).not.toHaveBeenCalled()
    expect(view.dom.querySelector('ol > li ol')).toHaveTextContent(
      'BeforeSelectedAfter',
    )
  })

  it('does not lift other paragraphs when the caret is on a continuation of a list item', () => {
    const { onChange } = openEditor(
      '- Owner\n\n  Selected continuation.\n\n  Another paragraph.\n- Next',
    )
    moveCaretTo('Selected continuation.')
    applyFormat('paragraph')
    expect(onChange).not.toHaveBeenCalled()
    expect(view.dom.querySelector('ul > li')).toHaveTextContent(
      'Another paragraph.',
    )
  })

  it('preserves rich content if conversion to code would discard it', () => {
    const { onChange } = openEditor(
      '**Target** [doc](/wiki) ![photo](/photo.png)',
    )
    moveCaretTo('Target')
    applyFormat('codeBlock')
    expect(view.dom.querySelector('pre')).toBeNull()
    expect(view.dom.querySelector('img')).not.toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('toggles a code block off without flattening its line breaks', () => {
    const { onChange } = openEditor(
      '\x60\x60\x60js\nFirst\nSecond\n\x60\x60\x60',
    )
    moveCaretTo('First\nSecond')
    applyFormat('codeBlock')
    expect(view.dom.querySelector('p > br')).not.toBeNull()
    expect(onChange.mock.lastCall?.[0]).toBe('First\\\nSecond')
    applyFormat('undo')
    expect(view.dom.querySelector('pre')).not.toBeNull()
    expect(view.state.doc.firstChild?.attrs.language).toBe('js')
  })

  it('keeps selected text when inserting a table after toggling a quote off', () => {
    const { onChange } = openEditor('Keep these words.\n\n> Existing quote')
    moveCaretTo('Existing quote')
    applyFormat('quote')
    expect(onChange.mock.lastCall?.[0]).toBe(
      'Keep these words.\n\nExisting quote',
    )
    selectText('Keep these words.')
    chooseLineAction('Table')
    const picker = screen.getByRole('dialog', { name: 'Table size' })
    expect(
      within(picker).getByRole('radio', { name: 'Below this paragraph' }),
    ).toBeChecked()
    fireEvent.click(
      within(picker).getByRole('button', { name: '2 rows × 3 columns' }),
    )
    expect(view.dom.querySelector('table')).not.toBeNull()
    expect(onChange.mock.lastCall?.[0]).toMatch(
      /^Keep these words\.\n\n\|[\s\S]+\|\n\nExisting quote$/,
    )
  })

  it('inserts above only on request and cancels without writing', () => {
    const { onChange } = openEditor('## Heading')
    moveCaretTo('Heading')
    chooseLineAction('Table')
    const above = () =>
      screen.getByRole('radio', { name: 'Above this paragraph' })
    fireEvent.click(above())
    fireEvent.keyDown(above(), { key: 'Escape' })
    expect(onChange).not.toHaveBeenCalled()
    chooseLineAction('Table')
    expect(above()).not.toBeChecked()
    fireEvent.click(above())
    fireEvent.click(screen.getByRole('button', { name: '2 rows × 3 columns' }))
    expect(onChange.mock.lastCall?.[0]).toMatch(/^\|[\s\S]+\|\n\n## Heading$/)
    applyFormat('undo')
    expect(onChange.mock.lastCall?.[0]).toBe('## Heading')
  })

  it.each([
    ['> Quoted', 0],
    ['> Quoted', 3],
    ['> Quoted\n\nNeighbor', 6],
    ['> > Quoted\n\nNeighbor', 6],
    ['- List item\n\n  > Quoted\n\n- Neighbor', 6],
  ])('splits a quoted paragraph in %s at offset %s', (source, offset) => {
    const { onChange } = openEditor(source)
    moveCaretTo('Quoted')
    act(() => {
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(
            view.state.doc,
            view.state.selection.from + offset,
          ),
        ),
      )
    })
    fireEvent.keyDown(view.dom, { key: 'Enter' })

    expect(view.state.selection.$from.node(-1).type.name).toBe('blockquote')
    expect(view.state.selection.$from.node(-1).childCount).toBe(2)
    const stored = onChange.mock.lastCall?.[0]
    expect(stored).toBeDefined()
    expect(readVisualDraft(stored!).doc.eq(view.state.doc)).toBe(true)
    typeText('New line ')
    expect(view.dom.querySelector('blockquote')).toHaveTextContent('New line')
  })

  it.each([
    ['> Quoted\n>\n> &#x20;\n\nNeighbor', 'doc'],
    ['> > Quoted\n> >\n> > &#x20;', 'blockquote'],
    ['- List item\n\n  > Quoted\n  >\n  > &#x20;', 'list_item'],
  ])(
    'exits a reopened blank quote at the current level in %s',
    (source, parent) => {
      const { onChange } = openEditor(source)
      let blank = -1
      view.state.doc.descendants((node, pos) => {
        if (node.type.name === 'paragraph' && node.content.size === 0)
          blank = pos + 1
      })
      expect(blank).toBeGreaterThan(0)
      act(() => {
        view.dispatch(
          view.state.tr.setSelection(
            TextSelection.create(view.state.doc, blank),
          ),
        )
      })
      fireEvent.keyDown(view.dom, { key: 'Enter' })
      expect(view.state.selection.$from.node(-1).type.name).toBe(parent)
      typeText('Outside current quote')
      expect(onChange.mock.lastCall?.[0]).toContain('Outside current quote')
      expect(view.dom.querySelector('blockquote')).toHaveTextContent('Quoted')
    },
  )

  it('keeps a hard break inside the same quoted paragraph', () => {
    const { onChange } = openEditor('> Quoted\n\nOutside')
    moveCaretTo('Quoted')
    act(() => {
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, view.state.selection.from + 6),
        ),
      )
    })
    fireEvent.keyDown(view.dom, { key: 'Enter', shiftKey: true })
    typeText('Next line')
    expect(view.dom.querySelectorAll('blockquote p')).toHaveLength(1)
    expect(view.dom.querySelector('blockquote p br')).not.toBeNull()
    expect(onChange.mock.lastCall?.[0]).toBe(
      '> Quoted\\\n> Next line\n\nOutside',
    )
  })

  it('keeps the title and common formatting when replacing a link label and URL', () => {
    const { onChange, ref } = openEditor('[**Original**](/old "title")')
    selectText('Original')
    act(() => ref.current?.insertLink('Renamed', '/new'))
    expect(onChange.mock.lastCall?.[0]).toBe('[**Renamed**](/new "title")')
  })

  it('outdents a numbered item with its children while leaving other items in place', () => {
    const { onChange } = openEditor(
      '1. Parent\n   1. Move\n      - Child\n   2. Stay\n2. Next\n',
    )
    moveCaretTo('Move')
    fireEvent.keyDown(view.dom, { key: 'Backspace' })

    const items = view.dom.querySelectorAll(':scope > ol > li')
    expect(items).toHaveLength(3)
    expect(items[0].querySelector('ol li')).toHaveTextContent('Stay')
    expect(items[1].querySelector('ul li')).toHaveTextContent('Child')
    expect(items[2]).toHaveTextContent('Next')
    expect(onChange.mock.lastCall?.[0]).toContain('2. Move')
    expect(view.state.selection.$from.parent.textContent).toBe('Move')
  })

  it('places the caret in a blank paragraph when removing an empty numbered item', () => {
    const { onChange } = openEditor('1. First\n2.\n3. Third')
    let start = -1
    view.state.doc.descendants((node, pos) => {
      if (node.type.name === 'paragraph' && !node.content.size) start = pos + 1
    })
    expect(start).toBeGreaterThan(0)
    act(() => {
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, start)),
      )
    })
    fireEvent.keyDown(view.dom, { key: 'Backspace' })

    expect(view.state.selection.$from.depth).toBe(1)
    expect(view.dom.querySelectorAll(':scope > ol')[1]).toHaveAttribute(
      'start',
      '2',
    )
    expect(onChange.mock.lastCall?.[0]).toContain('2) Third')
    typeText('Plain')
    expect(onChange.mock.lastCall?.[0]).toContain('\n\nPlain\n\n2. Third')
  })

  it.each([
    ['1. First\n2.\n3. Third', 'ol', '1. First\n2. Third'],
    ['- First\n-\n- Third', 'ul', '- First\n- Third'],
    ['- First\n- [ ] &#x20;\n- Third', 'ul', '- First\n- Third'],
    [
      '- [ ] First\n- [ ] &#x20;\n- [x] Third',
      'ul',
      '- [ ] First\n- [x] Third',
    ],
  ])(
    'removes the empty row after clearing its list format in %s',
    (input, list, expected) => {
      const { ref, onChange } = openEditor(input)
      let pos = -1
      view.state.doc.descendants((node, start) => {
        if (node.type.name === 'paragraph' && !node.textContent.trim())
          pos = start + 1
      })
      expect(pos).toBeGreaterThan(0)
      act(() => {
        view.dispatch(
          view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)),
        )
      })
      fireEvent.keyDown(view.dom, { key: 'Backspace' })
      expect(view.dom.querySelector(':scope > p')).not.toBeNull()
      expect(view.dom.querySelector(':scope > p')).toHaveTextContent(/^\s*$/)
      fireEvent.keyDown(view.dom, { key: 'Backspace' })
      expect(view.dom.querySelector(':scope > p')).toBeNull()
      expect(view.dom.querySelectorAll('li')).toHaveLength(2)
      expect(view.dom.querySelectorAll(list)).toHaveLength(1)
      expect(onChange.mock.lastCall?.[0]).toBe(expected)
      expect(view.state.selection.$from.parent.textContent).toBe('First')
      expect(view.state.selection.$from.parentOffset).toBe('First'.length)
      act(() => ref.current?.moveHistory?.('undo'))
      expect(view.dom.querySelector(':scope > p')).not.toBeNull()
      if (list === 'ol')
        expect(view.dom.querySelectorAll('ol')[1]).toHaveAttribute('start', '2')
      act(() => ref.current?.moveHistory?.('undo'))
      expect(view.dom.querySelectorAll('li')).toHaveLength(3)
      expect(onChange.mock.lastCall?.[0]).toBe(input)
      act(() => ref.current?.moveHistory?.('redo'))
      act(() => ref.current?.moveHistory?.('redo'))
      expect(onChange.mock.lastCall?.[0]).toBe(expected)
    },
  )

  it('outdents only the chosen item when there are following nested siblings', () => {
    openEditor('1. Parent\n   1. Move\n      - Child\n   2. Stay\n2. Next')
    moveCaretTo('Move')
    fireEvent.keyDown(view.dom, { key: 'Tab', shiftKey: true })
    const items = view.dom.querySelectorAll(':scope > ol > li')
    expect(items).toHaveLength(3)
    expect(items[0].querySelector('ol li')).toHaveTextContent('Stay')
    expect(items[0].querySelector('ol')).toHaveAttribute('start', '1')
    expect(items[1].querySelector('ul li')).toHaveTextContent('Child')
    expect(items[1]).not.toHaveTextContent('Stay')
  })

  it('restores the original sibling position when reindenting an outdented numbered item', () => {
    const source = '1. Parent\n   1. Move\n   2. Stay\n2. Next'
    const { onChange } = openEditor(source)
    moveCaretTo('Move')
    fireEvent.keyDown(view.dom, { key: 'Tab', shiftKey: true })
    fireEvent.keyDown(view.dom, { key: 'Tab' })
    expect(onChange.mock.lastCall?.[0]).toBe(source)
  })

  it('does not indent the next item when the selection ends at its start', () => {
    openEditor('4. Parent\n5. Selected\n6. Untouched')
    moveCaretTo('Selected')
    const from = view.state.selection.from
    moveCaretTo('Untouched')
    const to = view.state.selection.from
    act(() => {
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, from, to),
        ),
      )
    })
    fireEvent.keyDown(view.dom, { key: 'Tab' })
    expect(view.dom.querySelector(':scope > ol > li ol')).toHaveTextContent(
      'Selected',
    )
    expect(view.dom.querySelectorAll(':scope > ol > li')[1]).toHaveTextContent(
      'Untouched',
    )
  })

  it('exits a reopened blank numbered item on Enter without restarting the list', () => {
    openEditor('4. First\n5. &#x20;\n6. Last')
    moveCaretTo(' ')
    fireEvent.keyDown(view.dom, { key: 'Enter' })
    expect(view.dom.querySelector(':scope > p')).not.toBeNull()
    expect(view.dom.querySelectorAll(':scope > ol')[1]).toHaveAttribute(
      'start',
      '5',
    )
    expect(view.dom.querySelectorAll('li')).toHaveLength(2)
  })

  it('merges text with the previous row without restoring the removed list item', () => {
    openEditor('1. First\n2. **Second**\n3. Third')
    moveCaretTo('Second')
    fireEvent.keyDown(view.dom, { key: 'Backspace' })
    expect(view.dom.querySelector(':scope > p')).toHaveTextContent('Second')
    fireEvent.keyDown(view.dom, { key: 'Backspace' })
    expect(view.dom.querySelector(':scope > p')).toBeNull()
    expect(view.dom.querySelectorAll('ol')).toHaveLength(1)
    expect(view.dom.querySelectorAll('li')).toHaveLength(2)
    expect(view.dom.querySelector('li')).toHaveTextContent('FirstSecond')
    expect(view.dom.querySelector('li strong')).toHaveTextContent('Second')
  })

  it('retains the start of an imported numbered list when its first number is removed', () => {
    openEditor('8. First\n9. Second\n10. Third')
    moveCaretTo('First')
    fireEvent.keyDown(view.dom, { key: 'Backspace' })
    expect(view.dom.querySelector(':scope > ol')).toHaveAttribute('start', '8')
    expect(view.dom.querySelector(':scope > ol > li')).toHaveTextContent(
      'Second',
    )
  })

  it('merges a cleared bullet with its previous row without splitting the list', () => {
    const { onChange } = openEditor('- First\n- Second\n- [x] Third')
    moveCaretTo('Second')
    fireEvent.keyDown(view.dom, { key: 'Backspace' })
    typeText('New')
    moveCaretTo('NewSecond')
    fireEvent.keyDown(view.dom, { key: 'Backspace' })
    expect(view.dom.querySelectorAll(':scope > ul')).toHaveLength(1)
    expect(onChange.mock.lastCall?.[0]).toBe('- FirstNewSecond\n- [x] Third')
  })

  it('keeps independently authored bullet lists separate when deleting their intervening paragraph', () => {
    openEditor('- First\n\nMiddle\n\n+ Third')
    moveCaretTo('Middle')
    fireEvent.keyDown(view.dom, { key: 'Backspace' })
    expect(view.dom.querySelectorAll(':scope > ul')).toHaveLength(2)
    expect(view.dom.querySelector('li')).toHaveTextContent('FirstMiddle')
  })

  it('keeps distinct ordered lists separate after deleting a blank item from the second list', () => {
    openEditor('1. First\n\n2)\n3) Third')
    let pos = -1
    view.state.doc.descendants((node, start) => {
      if (node.type.name === 'paragraph' && !node.content.size) pos = start + 1
    })
    expect(pos).toBeGreaterThan(0)
    act(() => {
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)),
      )
    })
    fireEvent.keyDown(view.dom, { key: 'Backspace' })
    fireEvent.keyDown(view.dom, { key: 'Backspace' })
    expect(view.dom.querySelectorAll(':scope > ol')).toHaveLength(2)
    expect(view.dom.querySelectorAll(':scope > ol')[1]).toHaveAttribute(
      'start',
      '2',
    )
  })

  it('keeps focus and content when Tab on the first item cannot indent it', () => {
    const { onChange } = openEditor('- First\n- Second')
    moveCaretTo('First')
    expect(fireEvent.keyDown(view.dom, { key: 'Tab' })).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
    expect(view.state.selection.$from.parent.textContent).toBe('First')
  })

  it.each(['- First\n-\n- Third', '1. First\n2.\n3. Third'])(
    'supports Tab on an empty list item in %s',
    (input) => {
      const { onChange } = openEditor(input)
      let pos = -1
      view.state.doc.descendants((node, start) => {
        if (node.type.name === 'paragraph' && !node.content.size)
          pos = start + 1
      })
      expect(pos).toBeGreaterThan(0)
      act(() => {
        view.dispatch(
          view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)),
        )
      })
      fireEvent.keyDown(view.dom, { key: 'Tab' })
      expect(view.dom.querySelector('li li')).not.toBeNull()
      expect(onChange.mock.lastCall?.[0]).toContain('&#x20;')
    },
  )

  it('indents and outdents code without leaving the editor', () => {
    const { onChange } = openEditor('```js\nFirst\nSecond\n```')
    selectText('First\nSecond')
    fireEvent.keyDown(view.dom, { key: 'Tab' })
    expect(onChange.mock.lastCall?.[0]).toBe('```js\n\tFirst\n\tSecond\n```')
    fireEvent.keyDown(view.dom, { key: 'Tab', shiftKey: true })
    expect(onChange.mock.lastCall?.[0]).toBe('```js\nFirst\nSecond\n```')
  })

  it('indents existing tasks and keeps checkbox states after switching back to Markdown', () => {
    const { onChange } = openEditor('- [x] Water flowers\n- [ ] Label stems\n')
    view.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === 'Label stems') {
        act(() =>
          view.dispatch(
            view.state.tr.setSelection(
              TextSelection.create(view.state.doc, pos + node.nodeSize),
            ),
          ),
        )
      }
    })
    fireEvent.keyDown(view.dom, { key: 'Tab' })
    expect(screen.getAllByRole('list')).toHaveLength(2)
    expect(
      screen.getByRole('checkbox', { name: 'Label stems' }),
    ).not.toBeChecked()
    expect(onChange.mock.lastCall?.[0]).toMatch(
      /- \[x\] Water flowers\n +[-*] \[ \] Label stems/,
    )
  })

  it.each(['/assets/picture.png', 'https://example.test'])(
    'keeps %s as literal text',
    (text) => {
      openEditor()
      for (const character of text) typeText(character)

      expect(view.dom).toHaveTextContent(text)
      expect(screen.queryByRole('listbox')).toBeNull()
    },
  )

  it('dismisses the menu with Escape and leaves the typed text in the document', () => {
    openEditor()
    typeText('/')
    typeText('list')
    expect(screen.getByRole('listbox')).toBeVisible()

    fireEvent.keyDown(view.dom, { key: 'Escape' })
    typeText('s')
    expect(view.dom).toHaveTextContent('/lists')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('waits for Chinese IME composition before updating the draft and the query', async () => {
    await i18next.changeLanguage('zh')
    const { onChange, ref } = openEditor()
    typeText('/')
    onChange.mockClear()

    fireEvent.compositionStart(view.dom)
    typeText('表格')
    fireEvent.keyDown(view.dom, {
      key: 'Enter',
      isComposing: true,
      keyCode: 229,
    })
    expect(ref.current?.isComposing?.()).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.queryByRole('table')).toBeNull()

    fireEvent.compositionEnd(view.dom, { data: '表格' })
    await waitFor(() =>
      expect(screen.getByRole('option', { name: '表格' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    )
    expect(onChange.mock.lastCall?.[0]).toContain('/表格')
    expect(ref.current?.isComposing?.()).toBe(false)
    fireEvent.keyDown(view.dom, { key: 'Enter' })
    const picker = screen.getByRole('dialog', { name: '表格尺寸' })
    fireEvent.click(within(picker).getByRole('button', { name: '2 行 × 3 列' }))
    expect(screen.getByRole('table')).toBeVisible()
  })

  it('undoes an accepted slash format in one step and redoes the format without the command', () => {
    const { onChange } = openEditor('Target')
    moveCaretTo('Target')
    typeText('/numbered')
    fireEvent.keyDown(view.dom, { key: 'Enter' })
    expect(onChange.mock.lastCall?.[0]).toBe('1. Target')

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(onChange.mock.lastCall?.[0]).toBe('Target')
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
    expect(onChange.mock.lastCall?.[0]).toBe('1. Target')
  })

  it('undoes text typed after a heading replacement before undoing the heading itself', () => {
    const { onChange, ref } = openEditor('## Target')
    moveCaretTo('Target')
    act(() => ref.current?.insertHeading(3))
    typeText('X')
    expect(onChange.mock.lastCall?.[0]).toBe('### XTarget')

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(onChange.mock.lastCall?.[0]).toBe('### Target')
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(onChange.mock.lastCall?.[0]).toBe('## Target')

    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
    expect(onChange.mock.lastCall?.[0]).toBe('### Target')
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
    expect(onChange.mock.lastCall?.[0]).toBe('### XTarget')
  })

  it('toggles task state in Markdown and can undo the change', () => {
    const { onChange } = openEditor('- [ ] Water flowers\n')
    const checkbox = screen.getByRole('checkbox')
    expect(checkbox).not.toBeChecked()

    fireEvent.click(checkbox)
    expect(screen.getByRole('checkbox')).toBeChecked()
    expect(onChange.mock.lastCall?.[0]).toContain('[x] Water flowers')

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    expect(onChange.mock.lastCall?.[0]).toBe('- [ ] Water flowers\n')
  })

  it('preserves protected content and opens its updated source range', () => {
    const raw = '<div><strong>Locked</strong></div>'
    const { onChange, onOpenSource } = openEditor(`Plan\n\n${raw}\n`)
    typeText('New ')
    const updated = onChange.mock.lastCall?.[0] ?? ''
    expect(updated).toContain(raw)

    const from = updated.indexOf(raw)
    fireEvent.click(screen.getByRole('button', { name: 'Edit in Markdown' }))
    expect(onOpenSource).toHaveBeenCalledWith(from, from + raw.length)

    const protectedNode = view.state.doc.lastChild
    expect(protectedNode?.type.name).toBe('protected_block')
    const end = view.state.doc.content.size
    onChange.mockClear()
    act(() =>
      view.dispatch(view.state.tr.delete(end - protectedNode!.nodeSize, end)),
    )
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Show preview' }))
    expect(screen.getByText('Locked')).toBeVisible()
  })

  it('renders one protected preview at a time and skips definitions', () => {
    openEditor(
      '<div>First block</div>\n\n<div>Second block</div>\n\n[ref]: /page',
    )
    const buttons = screen.getAllByRole('button', { name: 'Show preview' })
    expect(buttons).toHaveLength(2)
    expect(screen.queryByText('First block')).toBeNull()

    fireEvent.click(buttons[0])
    expect(screen.getByText('First block')).toBeVisible()
    expect(screen.queryByText('Second block')).toBeNull()
    fireEvent.click(buttons[1])
    expect(screen.getByText('Second block')).toBeVisible()
    expect(screen.queryByText('First block')).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Hide preview' }),
    ).toHaveAttribute('aria-expanded', 'true')
  })

  it('inserts links into the selection through the shared editor handle', () => {
    const { ref, onChange } = openEditor('Water **flowers**.')
    const from = 1 + 'Water '.length
    act(() =>
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, from, from + 'flowers'.length),
        ),
      ),
    )
    expect(ref.current?.getSelectedText()).toBe('flowers')

    act(() =>
      expect(ref.current?.insertLink('flowers', '/care/flowers')).toBe(true),
    )
    expect(screen.getByText('flowers').closest('strong')).toBeTruthy()
    expect(onChange.mock.lastCall?.[0]).toContain('/care/flowers')

    onChange.mockClear()
    act(() =>
      expect(ref.current?.insertLink('Unsafe', 'javascript:alert(1)')).toBe(
        false,
      ),
    )
    expect(onChange).not.toHaveBeenCalled()
    expect(view.dom.querySelector('[href^="javascript:"]')).toBeNull()
  })

  it('opens the shared link picker from the line menu without losing the selected text', () => {
    const { ref, onChange, onOpenLink } = openEditor('Water **flowers**.')
    selectText('flowers')
    chooseLineAction('Link')
    expect(onOpenLink).toHaveBeenCalledOnce()
    expect(ref.current?.getSelectedText()).toBe('flowers')
    act(() =>
      expect(ref.current?.insertLink('flowers', '/care/flowers')).toBe(true),
    )
    expect(onChange.mock.lastCall?.[0]).toContain('/care/flowers')
    expect(screen.getByText('flowers').closest('strong')).toBeTruthy()
  })

  it.each([
    ['Image', 'image'],
    ['Attachment', 'attachment'],
  ])('opens the shared %s picker from the line menu', (name, kind) => {
    const { onChange, onOpenAssets } = openEditor('A paragraph')
    moveCaretTo('A paragraph')
    chooseLineAction(name)
    expect(onOpenAssets).toHaveBeenCalledExactlyOnceWith(kind)
    expect(onChange).not.toHaveBeenCalled()
  })

  it.each([
    { label: 'image', callback: 'image' },
    { label: 'attachment', callback: 'attachment' },
    { label: 'link', callback: 'link' },
  ])(
    'opens the shared $label picker from the slash menu',
    ({ label, callback }) => {
      const { onOpenAssets, onOpenLink } = openEditor()
      typeText(`/${label}`)
      fireEvent.keyDown(view.dom, { key: 'Enter' })
      if (callback === 'link') expect(onOpenLink).toHaveBeenCalledTimes(1)
      else expect(onOpenAssets).toHaveBeenCalledWith(callback)
      expect(view.state.doc.textContent).toBe('')
    },
  )

  it('omits active URL schemes from the editable image and protected preview', () => {
    openEditor(
      '![Unsafe](javascript:alert%281%29)\n\n<div><script>alert(1)</script><img alt="Broken" src="javascript:alert(1)"></div>\n',
    )
    expect(screen.getByText('Unsafe')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Show preview' }))
    expect(view.dom.querySelector('script')).toBeNull()
    expect(view.dom.querySelector('[src^="javascript:"]')).toBeNull()
  })

  it('anchors an upload to the original location as the user edits', async () => {
    const { onChange } = openEditor('Bloom')
    act(() =>
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, 6)),
      ),
    )
    let complete!: (markdown: string) => void
    uploadFile.mockReturnValue(
      new Promise((resolve) => {
        complete = resolve
      }),
    )
    const file = new File(['image bytes'], 'picture.png', { type: 'image/png' })
    fireEvent.paste(view.dom, { clipboardData: { files: [file] } })
    expect(uploadFile).toHaveBeenCalledWith(file)
    expect(screen.getByRole('status')).toHaveTextContent('Uploading')

    act(() => view.dispatch(view.state.tr.insertText('Spring ', 1)))
    typeText(' later')
    await act(async () =>
      complete('![picture.png](/assets/visual-test/picture.png)\n'),
    )

    expect(onChange.mock.lastCall?.[0]).toBe(
      'Spring Bloom![picture.png](/assets/visual-test/picture.png) later',
    )
    expect(screen.getByRole('img', { name: 'picture.png' })).toBeVisible()
    expect(uploadFinished).toHaveBeenCalledWith(file.name, true)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('keeps a pending upload anchored when accepting a slash format', async () => {
    const { onChange } = openEditor('Target')
    moveCaretTo('Target')
    typeText('/numbered')
    let complete!: (markdown: string) => void
    uploadFile.mockReturnValue(
      new Promise((resolve) => {
        complete = resolve
      }),
    )
    const file = new File(['bytes'], 'example.txt')
    fireEvent.paste(view.dom, { clipboardData: { files: [file] } })
    expect(screen.getByRole('status')).toBeVisible()

    fireEvent.keyDown(view.dom, { key: 'Enter' })
    expect(onChange.mock.lastCall?.[0]).toBe('1. Target')
    expect(screen.getByRole('status')).toBeVisible()

    await act(async () =>
      complete('[example.txt](/assets/visual-test/example.txt)'),
    )
    expect(onChange.mock.lastCall?.[0]).toContain(
      '[example.txt](/assets/visual-test/example.txt)',
    )
    expect(uploadFinished).toHaveBeenCalledWith('example.txt', true)
  })

  it('reports an upload without inserting it after leaving its editor', async () => {
    const original = openEditor('Original document')
    let complete!: (markdown: string) => void
    uploadFile.mockReturnValue(
      new Promise((resolve) => {
        complete = resolve
      }),
    )
    const file = new File(['file bytes'], 'file.txt')
    fireEvent.paste(view.dom, { clipboardData: { files: [file] } })
    original.unmount()
    const next = openEditor('New document')

    await act(async () =>
      complete('[file.txt](/assets/visual-test/file.txt)\n'),
    )

    expect(uploadFinished).toHaveBeenCalledWith(file.name, false)
    expect(next.onChange).not.toHaveBeenCalled()
    expect(view.state.doc.textContent).toBe('New document')
  })
})
