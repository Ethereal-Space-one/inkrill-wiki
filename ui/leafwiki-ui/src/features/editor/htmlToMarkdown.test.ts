import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import { describe, expect, it } from 'vitest'
import { htmlToMarkdown } from './htmlToMarkdown'
import { readVisualDraft } from './visual/model'

describe('htmlToMarkdown', () => {
  describe('headings', () => {
    it('converts h1', () => {
      expect(htmlToMarkdown('<h1>Title</h1>')).toBe('# Title')
    })

    it('converts h2', () => {
      expect(htmlToMarkdown('<h2>Section</h2>')).toBe('## Section')
    })

    it('converts h3', () => {
      expect(htmlToMarkdown('<h3>Subsection</h3>')).toBe('### Subsection')
    })

    it('converts h4', () => {
      expect(htmlToMarkdown('<h4>Deep</h4>')).toBe('#### Deep')
    })

    it('converts h5', () => {
      expect(htmlToMarkdown('<h5>Deeper</h5>')).toBe('##### Deeper')
    })

    it('converts h6', () => {
      expect(htmlToMarkdown('<h6>Deepest</h6>')).toBe('###### Deepest')
    })
  })

  describe('inline formatting', () => {
    it('converts bold', () => {
      expect(htmlToMarkdown('<p><strong>bold</strong></p>')).toBe('**bold**')
    })

    it('converts italic', () => {
      expect(htmlToMarkdown('<p><em>italic</em></p>')).toBe('*italic*')
    })

    it('converts b tag as bold', () => {
      expect(htmlToMarkdown('<p><b>bold</b></p>')).toBe('**bold**')
    })

    it('converts i tag as italic', () => {
      expect(htmlToMarkdown('<p><i>italic</i></p>')).toBe('*italic*')
    })

    it('keeps emphasis between adjacent Chinese characters', () => {
      const markdown = htmlToMarkdown('<p>需<em>审批</em>后发布</p>')
      expect(fromMarkdown(markdown).children).toMatchObject([
        {
          type: 'paragraph',
          children: [
            { type: 'text', value: '需' },
            { type: 'emphasis', children: [{ type: 'text', value: '审批' }] },
            { type: 'text', value: '后发布' },
          ],
        },
      ])
    })

    it('converts strikethrough', () => {
      expect(htmlToMarkdown('<p><s>strikethrough</s></p>')).toBe(
        '~~strikethrough~~',
      )
    })

    it('converts del tag as strikethrough', () => {
      expect(htmlToMarkdown('<p><del>deleted</del></p>')).toBe('~~deleted~~')
    })

    it('converts inline code', () => {
      expect(htmlToMarkdown('<p><code>const x = 1</code></p>')).toBe(
        '`const x = 1`',
      )
    })
  })

  describe('links', () => {
    it('converts anchor tags to inline links', () => {
      expect(htmlToMarkdown('<a href="https://example.com">Example</a>')).toBe(
        '[Example](https://example.com)',
      )
    })

    it('converts link with title attribute', () => {
      expect(
        htmlToMarkdown(
          '<a href="https://example.com" title="My Site">Example</a>',
        ),
      ).toBe('[Example](https://example.com "My Site")')
    })

    it('ignores anchors without href', () => {
      expect(htmlToMarkdown('<a name="anchor">Text</a>')).toBe('Text')
    })
  })

  describe('images', () => {
    it('converts img tags', () => {
      expect(
        htmlToMarkdown(
          '<img src="https://example.com/img.png" alt="A picture">',
        ),
      ).toBe('![A picture](https://example.com/img.png)')
    })

    it('converts img without alt as empty alt', () => {
      expect(htmlToMarkdown('<img src="https://example.com/img.png">')).toBe(
        '![](https://example.com/img.png)',
      )
    })
  })

  describe('unordered lists', () => {
    it('converts simple unordered list', () => {
      const html = '<ul><li>Alpha</li><li>Beta</li><li>Gamma</li></ul>'
      const result = htmlToMarkdown(html)
      expect(result).toBe('- Alpha\n- Beta\n- Gamma')
    })

    it('converts nested unordered list', () => {
      const html = '<ul><li>Parent<ul><li>Child</li></ul></li></ul>'
      const result = htmlToMarkdown(html)
      expect(result).toBe('- Parent\n    - Child')
    })
  })

  describe('ordered lists', () => {
    it('converts simple ordered list', () => {
      const html = '<ol><li>First</li><li>Second</li><li>Third</li></ol>'
      const result = htmlToMarkdown(html)
      expect(result).toBe('1. First\n2. Second\n3. Third')
    })

    it('converts nested ordered list', () => {
      const html = '<ol><li>First<ol><li>Sub-first</li></ol></li></ol>'
      const result = htmlToMarkdown(html)
      expect(result).toBe('1. First\n    1. Sub-first')
    })

    it('preserves the ordered list start and a non-default nested start', () => {
      const markdown = htmlToMarkdown(
        '<ol start="7"><li>First<ol start="42"><li>Sub-first</li></ol></li><li>Second</li></ol>',
      )
      expect(fromMarkdown(markdown).children).toMatchObject([
        {
          type: 'list',
          ordered: true,
          start: 7,
          children: [
            {
              children: [
                { type: 'paragraph', children: [{ value: 'First' }] },
                { type: 'list', ordered: true, start: 42 },
              ],
            },
            {
              children: [
                { type: 'paragraph', children: [{ value: 'Second' }] },
              ],
            },
          ],
        },
      ])
    })
  })

  describe('task lists', () => {
    it('converts unchecked checkbox list item', () => {
      const html = '<ul><li><input type="checkbox"> Todo item</li></ul>'
      const result = htmlToMarkdown(html)
      expect(result).toBe('- [ ] Todo item')
    })

    it('converts checked checkbox list item', () => {
      const html = '<ul><li><input type="checkbox" checked> Done item</li></ul>'
      const result = htmlToMarkdown(html)
      expect(result).toBe('- [x] Done item')
    })
  })

  describe('code blocks', () => {
    it('converts pre/code blocks with fenced syntax', () => {
      const html =
        '<pre><code>function hello() {\n  return "world"\n}</code></pre>'
      const result = htmlToMarkdown(html)
      expect(result).toBe('```\nfunction hello() {\n  return "world"\n}\n```')
    })
  })

  describe('formatted clipboard fragments', () => {
    it('keeps emphasis next to Chinese punctuation and surrounding characters', () => {
      const md = htmlToMarkdown(
        '<p>申请<strong>报销，</strong>后继续</p><p>再次<em>（提交）</em>完成</p><p>已<s>撤销。</s>终止</p>',
      )
      const { doc } = readVisualDraft(md)
      expect(doc.textContent).toBe(
        '申请报销，后继续再次（提交）完成已撤销。终止',
      )
      expect(doc.child(0).child(1).marks[0].type.name).toBe('strong')
      expect(doc.child(1).child(1).marks[0].type.name).toBe('em')
      expect(doc.child(2).child(1).marks[0].type.name).toBe('strike')
    })

    it('preserves supported Word span styling and ignores unrelated CSS', () => {
      const md = htmlToMarkdown(
        '<p><span style="font-weight:700;color:#123456;position:fixed">甲</span>与<span style="font-style:italic">乙</span>及<span style="text-decoration:line-through">丙</span></p>',
      )
      expect(md).toBe(
        '<span style="color: #123456">**甲**</span>与*乙*及~~丙~~',
      )
      expect(readVisualDraft(md).doc.textContent).toBe('甲与乙及丙')
    })

    it('normalizes tag and CSS underlining without copying HTML attributes', () => {
      const md = htmlToMarkdown(
        '<p><u onclick="bad()"><u>甲</u></u><span style="text-decoration:underline">乙</span>和<span style="color:#123456;text-decoration-line:underline">丙</span></p>',
      )
      expect(md).toBe(
        '<u>甲乙</u>和<span style="color: #123456"><u>丙</u></span>',
      )
      const { doc } = readVisualDraft(md)
      expect(doc.textContent).toBe('甲乙和丙')
      expect(
        doc
          .child(0)
          .child(2)
          .marks.map((mark) => mark.type.name),
      ).toContain('underline')
    })

    it('merges adjacent bold spans without leaking delimiters into text', () => {
      const md = htmlToMarkdown(
        '<b style="font-weight:normal"><p>说明<span style="font-weight:700">费用</span><span style="font-weight:bold">情况，</span><span>提交</span></p></b>',
      )
      const { doc } = readVisualDraft(md)
      expect(doc.textContent).toBe('说明费用情况，提交')
      const bold = doc.child(0).child(1)
      expect(bold.text).toBe('费用情况，')
      expect(bold.marks[0].type.name).toBe('strong')
    })

    it('keeps HTML-only copies of colored marks and checked tasks editable', () => {
      const md = htmlToMarkdown(
        '<p><mark>默认</mark>和<mark class="flexible-marker flexible-marker-red">红色</mark></p><ul><li><input type="checkbox" checked disabled><div><p>完成</p></div></li><li><input type="checkbox" disabled><div><p>待办</p></div></li></ul>',
      )
      expect(md).toContain('==默认==和=r=红色==')
      const list = readVisualDraft(md).doc.child(1)
      expect(list.children.map((item) => item.attrs.checked)).toEqual([
        true,
        false,
      ])
      expect(list.textContent).toBe('完成待办')
    })

    it('merges equivalent adjacent and nested Word or web emphasis runs', () => {
      const md = htmlToMarkdown(
        '<p>申请<b>报</b><strong>销，</strong>后续</p>' +
          '<p>询问<strong>联络<b>方式</b></strong>后继续</p>' +
          '<p><i>甲</i><em>乙</em>和<s>丙</s><del>丁</del><strike>戊</strike></p>' +
          '<p><b>旧</b><span style="font-weight:700">版</span>合同</p>',
      )
      const { doc } = readVisualDraft(md)
      expect(doc.textContent).toBe(
        '申请报销，后续询问联络方式后继续甲乙和丙丁戊旧版合同',
      )
      expect(doc.child(0).child(1).marks[0].type.name).toBe('strong')
      expect(doc.child(1).child(1).text).toBe('联络方式')
      expect(doc.child(2).child(0).marks[0].type.name).toBe('em')
      expect(doc.child(2).child(2).marks[0].type.name).toBe('strike')
      expect(doc.child(3).child(0).text).toBe('旧版')
    })

    it('keeps adjacent bold and italic text across Chinese punctuation', () => {
      const md = htmlToMarkdown(
        '<p>申请<strong>报销，</strong><i>后续</i>清单</p>',
      )
      const paragraph = readVisualDraft(md).doc.child(0)
      expect(paragraph.textContent).toBe('申请报销，后续清单')
      expect(paragraph.child(1).marks[0].type.name).toBe('strong')
      expect(paragraph.child(2).marks[0].type.name).toBe('em')
    })

    it('reads the start number in a Word supportLists conditional comment', () => {
      const md = htmlToMarkdown(
        '<p style="mso-list:l1 level1 lfo1"><!--[if !supportLists]><span style="mso-list:Ignore">7.<span>&nbsp;</span></span><![endif]-->资料</p><p style="mso-list:l1 level1 lfo1"><!--[if !supportLists]><span style="mso-list:Ignore">8.</span><![endif]-->复核</p>',
      )
      expect(md).toBe('7. 资料\n8. 复核')
    })
  })

  describe('blockquotes', () => {
    it('converts blockquote', () => {
      const html = '<blockquote><p>Quoted text</p></blockquote>'
      const result = htmlToMarkdown(html)
      expect(result).toBe('> Quoted text')
    })

    it('converts nested blockquote', () => {
      const html =
        '<blockquote><p>Outer</p><blockquote><p>Inner</p></blockquote></blockquote>'
      const result = htmlToMarkdown(html)
      expect(result).toBe('> Outer\n> \n> > Inner')
    })
  })

  describe('tables', () => {
    it('preserves explicit cell breaks and CSS column alignment in mixed HTML', () => {
      const md = htmlToMarkdown(
        '<p>前文</p><table><tr><td>单号</td><td style="text-align:right">金额</td></tr>' +
          '<tr><td>甲|乙<br style="mso-data-placement:same-cell"><b>二行</b></td><td>18</td></tr></table><p>尾文</p>',
      )
      const { doc } = readVisualDraft(md)
      expect(doc.child(0).textContent).toBe('前文')
      expect(doc.child(2).textContent).toBe('尾文')
      const row = doc.child(1).child(1)
      expect(row.child(0).textContent).toBe('甲|乙二行')
      expect(row.child(0).child(0).child(1).type.name).toBe('hard_break')
      expect(row.child(0).child(0).child(2).marks[0].type.name).toBe('strong')
      expect(row.child(1).attrs.align).toBe('right')
    })

    it('closes and resumes inline cell formatting around hard breaks', () => {
      const md = htmlToMarkdown(
        '<p>前段</p><table><tr><td>步骤</td><td>说明</td></tr>' +
          '<tr><td><b>复核<br>签字<br>归档</b></td><td><a href="/docs">甲<br>乙</a></td></tr></table>',
      )
      expect(md).toContain('**复核**<br>**签字**<br>**归档**')
      expect(md).toContain('[甲](/docs)<br>[乙](/docs)')
      const row = readVisualDraft(md).doc.child(1).child(1)
      expect(row.child(0).child(0).child(4).marks[0].type.name).toBe('strong')
      expect(row.child(1).child(0).child(2).marks[0].attrs.href).toBe('/docs')
    })

    it('converts simple table', () => {
      const html = `
        <table>
          <thead><tr><th>Name</th><th>Age</th></tr></thead>
          <tbody><tr><td>Alice</td><td>30</td></tr></tbody>
        </table>
      `
      const result = htmlToMarkdown(html)
      expect(result).toBe('| Name | Age |\n| --- | --- |\n| Alice | 30 |')
    })

    it('converts table with multiple rows', () => {
      const html = `
        <table>
          <thead><tr><th>Item</th><th>Value</th></tr></thead>
          <tbody>
            <tr><td>A</td><td>1</td></tr>
            <tr><td>B</td><td>2</td></tr>
          </tbody>
        </table>
      `
      const result = htmlToMarkdown(html)
      expect(result).toBe(
        '| Item | Value |\n| --- | --- |\n| A | 1 |\n| B | 2 |',
      )
    })

    // Many real paste sources (Google Sheets, plain web tables, Excel-to-HTML)
    // render every cell as <td> with no <th> at all. turndown-plugin-gfm only
    // recognizes a header row made of literal <th> cells and otherwise keeps
    // the whole table as raw, unconverted HTML.
    it('converts table with no th header cells', () => {
      const html = `
        <table>
          <tbody>
            <tr><td>Name</td><td>Age</td></tr>
            <tr><td>Alice</td><td>30</td></tr>
          </tbody>
        </table>
      `
      const result = htmlToMarkdown(html)
      expect(result).toBe('| Name | Age |\n| --- | --- |\n| Alice | 30 |')
    })

    it('converts table with no thead/tbody at all', () => {
      const html = `
        <table>
          <tr><td>Name</td><td>Age</td></tr>
          <tr><td>Alice</td><td>30</td></tr>
        </table>
      `
      const result = htmlToMarkdown(html)
      expect(result).toBe('| Name | Age |\n| --- | --- |\n| Alice | 30 |')
    })

    it('converts table with paragraph-wrapped cells (LibreOffice Writer/Word paste)', () => {
      const html = `
        <table>
          <tbody>
            <tr><td><p>Name</p></td><td><p>Age</p></td></tr>
            <tr><td><p>Alice</p></td><td><p>30</p></td></tr>
          </tbody>
        </table>
      `
      const result = htmlToMarkdown(html)
      expect(result).toBe('| Name | Age |\n| --- | --- |\n| Alice | 30 |')
    })

    it.each([
      ['A|B', 'text', 'A|B'],
      ['<code>A|B</code>', 'inlineCode', 'A|B'],
      ['A\\|B', 'text', 'A\\|B'],
    ])(
      'keeps %s in one cell and preserves the next column',
      (cell, type, value) => {
        const markdown = htmlToMarkdown(`
        <table>
          <tr><th>规则</th><th>审批</th></tr>
          <tr><td>${cell}</td><td>须审批</td></tr>
        </table>
      `)
        const { children } = fromMarkdown(markdown, {
          extensions: [gfm()],
          mdastExtensions: [gfmFromMarkdown()],
        })
        expect(children).toMatchObject([
          {
            type: 'table',
            children: [
              { type: 'tableRow' },
              {
                type: 'tableRow',
                children: [
                  { type: 'tableCell', children: [{ type, value }] },
                  {
                    type: 'tableCell',
                    children: [{ type: 'text', value: '须审批' }],
                  },
                ],
              },
            ],
          },
        ])
        const visualRow = readVisualDraft(markdown).doc.firstChild?.lastChild
        expect(visualRow?.children.map((cell) => cell.textContent)).toEqual([
          value,
          '须审批',
        ])
      },
    )
  })

  describe('paragraphs', () => {
    it('converts paragraph text', () => {
      expect(htmlToMarkdown('<p>Hello world</p>')).toBe('Hello world')
    })

    it('converts multiple paragraphs with blank line separator', () => {
      const html = '<p>First paragraph</p><p>Second paragraph</p>'
      const result = htmlToMarkdown(html)
      expect(result).toBe('First paragraph\n\nSecond paragraph')
    })
  })

  describe('horizontal rule', () => {
    it('converts hr to ---', () => {
      expect(htmlToMarkdown('<hr>')).toBe('---')
    })
  })

  describe('Google Docs clipboard', () => {
    it('strips the Google Docs <b font-weight:normal> wrapper', () => {
      const html =
        '<b style="font-weight:normal;" id="docs-internal-guid-abc123"><p>Hello world</p></b>'
      expect(htmlToMarkdown(html)).toBe('Hello world')
    })

    it('preserves actual bold inside Google Docs wrapper', () => {
      const html =
        '<b style="font-weight:normal;" id="docs-internal-guid-abc123"><p>Hello <b>bold</b> world</p></b>'
      expect(htmlToMarkdown(html)).toBe('Hello **bold** world')
    })

    it('treats font-weight:400 the same as normal', () => {
      const html = '<b style="font-weight:400;">Just a wrapper</b>'
      expect(htmlToMarkdown(html)).toBe('Just a wrapper')
    })

    it('unwraps Google Docs redirect links', () => {
      const html =
        '<a href="https://www.google.com/url?q=https%3A%2F%2Fexample.com&sa=D&source=docs">Example</a>'
      expect(htmlToMarkdown(html)).toBe('[Example](https://example.com)')
    })

    it('leaves non-Google links unchanged', () => {
      const html = '<a href="https://example.com">Example</a>'
      expect(htmlToMarkdown(html)).toBe('[Example](https://example.com)')
    })

    it('strips list prefix from headings wrapped in ol/li with list-style-type:none', () => {
      const html = `<b style="font-weight:normal;" id="docs-internal-guid-abc">
        <ol><li dir="ltr" style="list-style-type:none;font-size:20pt;font-weight:700;">
          <p dir="ltr"><span style="font-size:20pt;font-weight:700;">My Heading</span></p>
        </li></ol>
      </b>`
      // No "1. " prefix — list-style-type:none marks this as a structural wrapper, not a real list
      expect(htmlToMarkdown(html)).toBe('**My Heading**')
    })

    it('converts h1 inside ol/li with list-style-type:none without list prefix', () => {
      const html = `<ol><li style="list-style-type:none;"><h1>Section Title</h1></li></ol>`
      expect(htmlToMarkdown(html)).toBe('# Section Title')
    })
  })

  describe('Microsoft Word / Outlook clipboard', () => {
    it('removes <o:p> tags', () => {
      expect(htmlToMarkdown('<p>Hello<o:p></o:p></p>')).toBe('Hello')
    })

    it('removes <o:p> with attributes', () => {
      expect(htmlToMarkdown('<p>Hello<o:p class="x"></o:p></p>')).toBe('Hello')
    })

    it('keeps the hierarchy and inline content of Word list paragraphs', () => {
      const result = htmlToMarkdown(`
        <p class="MsoListParagraph" style="mso-list:l0 level1 lfo1">
          <span style="mso-list:Ignore">7.<span>&nbsp;</span></span><strong>父项</strong>
        </p>
        <p class="MsoListParagraph" style="mso-list:l0 level2 lfo1">
          <span style="mso-list:Ignore">·&nbsp;</span><a href="https://example.com/">子项</a>
        </p>
        <p class="MsoListParagraph" style="mso-list:l0 level1 lfo1">
          <span style="mso-list:Ignore">8.&nbsp;</span>同级项
        </p>
        <p>普通正文</p>
        <p class="MsoListParagraph" style="mso-list:l0 level2 lfo1">另一组</p>
      `)
      expect(result).toBe(
        '7. **父项**\n    - [子项](https://example.com/)\n8. 同级项\n\n普通正文\n\n- 另一组',
      )
    })
  })

  describe('non-breaking spaces', () => {
    it('converts &nbsp; to regular space', () => {
      expect(htmlToMarkdown('<p>Hello&nbsp;world</p>')).toBe('Hello world')
    })

    it('converts multiple &nbsp; to regular spaces', () => {
      expect(htmlToMarkdown('<p>a&nbsp;&nbsp;b</p>')).toBe('a  b')
    })

    it('preserves &nbsp; inside fenced code blocks instead of converting it', () => {
      const html = '<pre><code>a&nbsp;&nbsp;b</code></pre>'
      expect(htmlToMarkdown(html)).toBe('```\na  b\n```')
    })

    it('preserves &nbsp; inside inline code instead of converting it', () => {
      const html = '<p><code>a&nbsp;b</code></p>'
      expect(htmlToMarkdown(html)).toBe('`a b`')
    })
  })

  describe('mixed content (Word/OneNote-like)', () => {
    it('converts a document with heading, paragraph, and list', () => {
      const html = `
        <h1>Meeting Notes</h1>
        <p>Summary of today's meeting.</p>
        <ul>
          <li>Action item 1</li>
          <li>Action item 2</li>
        </ul>
      `
      const result = htmlToMarkdown(html)
      expect(result).toBe(
        "# Meeting Notes\n\nSummary of today's meeting.\n\n- Action item 1\n- Action item 2",
      )
    })

    it('converts a document with heading, bold text, and ordered list', () => {
      const html = `
        <h2>Steps</h2>
        <p>Follow these <strong>important</strong> steps:</p>
        <ol>
          <li>Open the app</li>
          <li>Click <em>Settings</em></li>
        </ol>
      `
      const result = htmlToMarkdown(html)
      expect(result).toBe(
        '## Steps\n\nFollow these **important** steps:\n\n1. Open the app\n2. Click *Settings*',
      )
    })

    it('strips style and script elements', () => {
      const html =
        '<style>body { color: red; }</style><p>Text</p><script>alert(1)</script>'
      const result = htmlToMarkdown(html)
      expect(result).toBe('Text')
    })

    it('handles empty input', () => {
      expect(htmlToMarkdown('')).toBe('')
    })

    it('handles plain text without HTML tags', () => {
      expect(htmlToMarkdown('plain text')).toBe('plain text')
    })
  })
})
