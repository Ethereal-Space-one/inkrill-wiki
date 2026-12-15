import { describe, expect, it } from 'vitest'
import { readVisualDraft } from './model'
import { mapEditorSelection } from './visualSourceSelection'

describe('mode selection offsets', () => {
  it.each([
    ['## 方案\n\n按[方案](/方案)核对**方案**。', '方案**', '方案'],
    ['前\n\n- [x] 处理\n  - 处理\n  - **处理**', '处理**', '处理'],
    ['文\r\n\r\n> 第一行\r\n> 第二行', '第二行', '第二行'],
    ['## 👩🏼‍💻任务\n\n初稿', '任务', '任务'],
    ['[前文](/采购)采购==清单==', '采购==', '采购'],
    ['整理=r=采购==清单', '采购', '采购'],
    ['整理<span style="color: #cc00ff">采购</span>清单', '采购', '采购'],
    ['内联`采购`清单', '采购', '采购'],
    [
      '编辑\n\n| 列一 | 列二 |\n| --- | --- |\n| 采购 | 采购 |',
      '采购 |',
      '采购',
    ],
    ['前文\n\n```js\njs\n```', 'js\n```', 'js'],
    ['前[采购](/docs)后', '采购', '采购'],
    ['前**~~采购~~**后', '采购', '采购'],
  ])('preserves a backward selection on %j', (md, needle, text) => {
    const { doc } = readVisualDraft(md)
    const at = md.lastIndexOf(needle)
    const range = mapEditorSelection(md, doc, at + text.length, at, 'visual')!
    expect(doc.textBetween(range.to, range.from)).toBe(text)
    expect(mapEditorSelection(md, doc, range.from, range.to, 'source')).toEqual(
      { from: at + text.length, to: at },
    )
  })
  it.each([
    ['申请**报销，**&#x540E;继续', '&#x540E;', '后'],
    ['申请**报销，**&#x540E;继续', '继续', '继续'],
    ['报销&#21518;继续', '&#21518;继续', '后继续'],
    ['报销&amp;继续', '&amp;', '&'],
    ['| 项目 |\n| --- |\n| A\\|B |', '\\|', '|'],
    ['| 项目 |\n| --- |\n| A\\|B |', 'B', 'B'],
    ['| 项目 |\n| --- |\n| A\\|B |', 'A\\|B', 'A|B'],
  ])(
    'preserves %j source spelling over a round trip on %s',
    (body, raw, text) => {
      const md = '前段\n\n' + body + '\n\n尾段'
      const { doc } = readVisualDraft(md)
      const from = md.lastIndexOf(raw)
      const to = from + raw.length
      const range = mapEditorSelection(md, doc, from, to, 'visual')!
      expect(doc.textBetween(range.from, range.to)).toBe(text)
      expect(
        mapEditorSelection(md, doc, range.from, range.to, 'source'),
      ).toEqual({ from, to })
    },
  )
  it('selects at heading syntax without reaching back into another paragraph', () => {
    const md = '首段\n\n## 采购记录\n\n尾段'
    const { doc } = readVisualDraft(md)
    const { from, to } = mapEditorSelection(
      md,
      doc,
      md.indexOf('#'),
      md.indexOf('记录'),
      'visual',
    )!
    expect(doc.textBetween(from, to, '\n')).toBe('采购')
  })
  it('does not select a neighbor when a link target is invisible', () => {
    const md = '开头[采购](/example)结束'
    const { doc } = readVisualDraft(md)
    const range = mapEditorSelection(
      md,
      doc,
      md.indexOf('/example'),
      md.indexOf(')'),
      'visual',
    )!
    expect(range.from).toBe(range.to)
  })
  it('leaves an empty document without a fabricated range', () => {
    expect(
      mapEditorSelection('', readVisualDraft('').doc, 0, 0, 'visual'),
    ).toBeUndefined()
  })
})
