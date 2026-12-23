import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { markdownFormats } from './markdownFormats'

function formats(marked: string) {
  const [prefix, content, suffix] = marked.split('|')
  const anchor = prefix.length
  const head = suffix === undefined ? anchor : anchor + content.length
  return markdownFormats(
    EditorState.create({
      doc: marked.replaceAll('|', ''),
      selection: { anchor, head },
      extensions: [markdown({ base: markdownLanguage })],
    }),
  )
}

describe('Markdown toolbar formats', () => {
  it.each([
    [
      '## [***说|明***](/guide)',
      { heading2: true, link: true, bold: true, italic: true },
    ],
    ['前**|加粗|**后', { bold: true }],
    ['前 |_斜体_| 后', { italic: true }],
    ['前|_斜体_|后', {}],
    ['~~删|除~~', { strikethrough: true }],
    ['=r=重|点==', { highlight: true }],
    ['**内容**==|强调==', { highlight: true }],
    ['==__|重点|__==', { highlight: true, bold: true }],
    ['一|级\n===', { heading1: true }],
    ['### 标题|', { heading3: true }],
    ['[链接][|ref]', { link: true }],
    ['<https://exa|mple.org>', { link: true }],
    ['`**==示|例==**`', { inlineCode: true }],
    ['```\n# **==标|题==**\n```', { codeBlock: true }],
    ['    # ## 文|本', { codeBlock: true }],
    ['前|**加粗**', {}],
    ['**加粗**|后', {}],
    ['前|后**加粗**|', { bold: 'mixed' }],
    ['# **明|细**后|', { heading1: true, bold: 'mixed' }],
    ['# |标题\n\n正|文', { heading1: 'mixed' }],
    ['=r=重|点==和|普通文字', { highlight: 'mixed' }],
    ['|**粗**\n\n~~划~~|', { bold: 'mixed', strikethrough: 'mixed' }],
    ['![图|片](https://example.org)', {}],
    ['[普|通]', {}],
    ['[**普|通**]', { bold: true }],
    ['[说明]: https://examp|le.org', {}],
    ['\\*\\*普通|文字**', {}],
    ['[说明](https://example.org/==文|字==)', { link: true }],
    ['`==` 与 ==文|字==', { highlight: true }],
  ])('reads %j', (source, expected) => {
    expect(formats(source)).toEqual(expected)
  })
})
