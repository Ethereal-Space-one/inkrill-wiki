import { TooltipProvider } from '@/components/ui/tooltip'
import { cleanup, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { EditorView } from 'prosemirror-view'
import { EditorState, TextSelection } from 'prosemirror-state'
import MarkdownPreview from '../preview/MarkdownPreview'
import { readLiveDraft } from '../collaboration/protectedMarkdown'
import { buildAnchor, showReaderAnchor, clearReaderAnchor } from './anchor'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it.each([
  ['## 方案\n\n**第一次** 读书会\n\n第二次 [读书会](/plans)', '读书会'],
  ['- [x] 核对路线\n- [ ] 核对地点', '核对'],
  ['| 模块 | 状态 |\n| --- | --- |\n| 首日 | 完成 |\n| 次日 | 完成 |', '完成'],
  ['## 日期\n\n> 请核对 📅 日期', '日期'],
])(
  'links the same selected duplicate in a read-only MarkdownPreview: %s',
  (content, quote) => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    )
    const doc = readLiveDraft(content).doc
    let start = 0
    doc.descendants((node, pos) => {
      if (node.isText && node.text?.includes(quote))
        start = pos + node.text.indexOf(quote)
    })
    expect(start).toBeGreaterThan(0)
    const view = new EditorView(document.body, {
      state: EditorState.create({
        doc,
        selection: TextSelection.create(doc, start, start + quote.length),
      }),
    })
    const anchor = buildAnchor(view)!
    view.destroy()
    expect(anchor.count).toBe(2)
    const { container } = render(
      <MemoryRouter>
        <TooltipProvider>
          <MarkdownPreview content={content} />
        </TooltipProvider>
      </MemoryRouter>,
    )
    expect(showReaderAnchor(container, anchor)).toBe(true)
    const selected = document.getSelection()!
    expect(selected.toString()).toBe(quote)
    const preceding = document.createRange()
    preceding.selectNodeContents(container)
    preceding.setEnd(selected.anchorNode!, selected.anchorOffset)
    expect(preceding.toString()).toContain(quote)
    clearReaderAnchor(container)
  },
)
