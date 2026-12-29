import { normalizeTextColor } from '@/lib/markdownTextColor'
import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'
import { clipboardHighlightCode } from './visual/model/highlightMarkers'

export function normalizeClipboardTextColor(value: string): string | null {
  const hex = normalizeTextColor(value)
  if (hex) return hex

  // CSSOM serializes ordinary hexadecimal HTML colors as integer RGB values.
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(
    value.trim(),
  )
  if (!rgb) return null
  const components = rgb.slice(1).map(Number)
  if (components.some((component) => component > 255)) return null
  return (
    '#' +
    components
      .map((component) => component.toString(16).padStart(2, '0'))
      .join('')
  )
}

function clipboardTextColor(element: HTMLElement) {
  const color = element.style?.getPropertyValue('color')
  return normalizeClipboardTextColor(
    color ||
      (element.nodeName === 'FONT' ? element.getAttribute('color') : '') ||
      '',
  )
}

function createConverter(): TurndownService {
  const td = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    fence: '```',
    emDelimiter: '*',
    strongDelimiter: '**',
    linkStyle: 'inlined',
  })

  td.use(gfm)

  td.remove(['style', 'script'])

  // A run of three stars between adjacent bold and italic text can be
  // ambiguous, particularly when the first run ends with punctuation.
  td.addRule('adjacentEmphasis', {
    filter: (node) => node.matches('em,i') && besideBold(node),
    replacement: (content) => (content.trim() ? '_' + content + '_' : ''),
  })

  td.addRule('highlight', {
    filter: 'mark',
    replacement(content, node) {
      const code = clipboardHighlightCode((node as HTMLElement).classList)
      return content ? '=' + code + '=' + content + '==' : ''
    },
  })

  td.addRule('underline', {
    filter: 'u',
    replacement: (content) => (content ? `<u>${content}</u>` : ''),
  })

  td.addRule('textColor', {
    filter: (node) =>
      (node.nodeName === 'SPAN' || node.nodeName === 'FONT') &&
      !!clipboardTextColor(node as HTMLElement),
    replacement(content, node) {
      const color = clipboardTextColor(node as HTMLElement)
      return color && content
        ? `<span style="color: ${color}">${content}</span>`
        : content
    },
  })

  // GFM plugin uses single tilde; override to use double tilde (standard GFM)
  td.addRule('strikethrough', {
    filter: (node) => ['DEL', 'S', 'STRIKE'].includes(node.nodeName),
    replacement: (content) => `~~${content}~~`,
  })

  // Turndown default adds 3 spaces after the bullet/number; override to 1 space
  td.addRule('listItem', {
    filter: 'li',
    replacement(content, node, options) {
      const parent = node.parentNode as HTMLElement
      const prefix =
        parent.nodeName === 'OL'
          ? `${orderedListStart(parent) + Array.from(parent.children).indexOf(node)}. `
          : `${options.bulletListMarker} `
      content = content
        .replace(/^\n+/, '')
        .replace(/\n+$/, '\n')
        .replace(/\n/g, `\n${' '.repeat(Math.max(4, prefix.length))}`)
        // A checkbox may be followed by a paragraph wrapper in HTML-only
        // copies from ProseMirror. A blank line would turn it into literal text.
        .replace(/^(\[[ x]\])\s+/, '$1 ')

      return `${prefix}${content}${node.nextSibling ? '\n' : ''}`
    },
  })

  // A nested ordered list starting at a number other than 1 needs a blank
  // line before it. Otherwise Markdown reads it as a paragraph continuation.
  td.addRule('nonDefaultNestedListStart', {
    filter: (node) =>
      node.nodeName === 'OL' &&
      node.parentElement?.nodeName === 'LI' &&
      orderedListStart(node) !== 1,
    replacement: (content) => `\n\n${content}\n\n`,
  })

  // Google Docs renders headings as <ol><li style="list-style-type:none"> to preserve
  // document structure. Strip the ordered-list prefix for these invisible list items.
  td.addRule('listStyleNone', {
    filter: (node) => {
      if (node.nodeName !== 'LI') return false
      return (node as HTMLElement).style?.listStyleType === 'none'
    },
    replacement: (content) => `\n\n${content.trim()}\n\n`,
  })

  // Google Docs wraps links in a redirect URL: https://www.google.com/url?q=ACTUAL_URL
  // Extract the real destination from the q parameter.
  td.addRule('googleDocsLink', {
    filter: (node) => {
      if (node.nodeName !== 'A') return false
      const href = (node as HTMLElement).getAttribute('href') ?? ''
      return /^https?:\/\/(www\.)?google\.com\/url[?]/.test(href)
    },
    replacement: (content, node) => {
      const href = (node as HTMLElement).getAttribute('href') ?? ''
      try {
        const realUrl = new URL(href).searchParams.get('q') ?? href
        return `[${content}](${realUrl})`
      } catch {
        return `[${content}](${href})`
      }
    },
  })

  // GFM tables require a header row, but turndown-plugin-gfm only recognizes
  // one when its cells are literal <th> elements — otherwise it keeps the
  // whole table as raw, unconverted HTML. Many real paste sources (Google
  // Sheets, plain web tables, Excel-to-HTML) render every cell as <td> with
  // no <th> at all, so their tables would silently survive as raw HTML.
  // Override the table rules to always treat a table's first row as the
  // header, regardless of whether its cells are <th> or <td>.
  td.addRule('table', {
    filter: 'table',
    replacement: (content) => `\n\n${content.replace('\n\n', '\n')}\n\n`,
  })

  td.addRule('tableSection', {
    filter: ['thead', 'tbody', 'tfoot'],
    replacement: (content) => content,
  })

  td.addRule('tableRow', {
    filter: 'tr',
    replacement: (content, node) => {
      const tr = node as HTMLTableRowElement
      let borderCells = ''
      if (isFirstTableRow(tr)) {
        const alignMap: Record<string, string> = {
          left: ':--',
          right: '--:',
          center: ':-:',
        }
        for (const cell of Array.from(tr.cells)) {
          const align = (
            cell.getAttribute('align') || cell.style.textAlign
          ).toLowerCase()
          borderCells += tableCell(alignMap[align] || '---', cell)
        }
      }
      return `\n${content}${borderCells ? `\n${borderCells}` : ''}`
    },
  })

  // A mixed clipboard (paragraphs plus a table) bypasses the dedicated
  // spreadsheet parser. Keep explicit line breaks inside the same GFM row.
  td.addRule('cellBreak', {
    filter: (node) => node.nodeName === 'BR' && !!node.closest('td,th'),
    replacement: () => '<br>',
  })

  td.addRule('tableCell', {
    filter: ['th', 'td'],
    replacement: (content, node) =>
      tableCell(content, node as HTMLTableCellElement),
  })

  return td
}

function isFirstTableRow(tr: HTMLTableRowElement): boolean {
  const table = tr.closest('table')
  return !!table && table.rows[0] === tr
}

function tableCell(content: string, node: HTMLTableCellElement): string {
  const prefix = node.cellIndex === 0 ? '| ' : ' '
  const flattened = content
    .trim()
    .replace(/\s*\n+\s*/g, ' ')
    // GFM counts the pipe as a cell boundary after an even number of
    // backslashes. Turndown has already escaped literal backslashes in text.
    .replace(/\\+\|?|\|/g, (run) =>
      run.endsWith('|') && run.length % 2 === 1 ? `\\${run}` : run,
    )
  return `${prefix}${flattened} |`
}

function orderedListStart(node: HTMLElement): number {
  const start = (node as HTMLOListElement).start
  return start >= 0 && start <= 999_999_999 ? start : 1
}

const wordListStyle =
  /(?:^|;)\s*mso-list\s*:\s*(l\d+)\s+level([1-9])\s+(lfo\d+)\s*(?:;|$)/i
const wordMarkerStyle = /(?:^|;)\s*mso-list\s*:\s*ignore\s*(?:;|$)/i

// Word can represent a list as adjacent paragraphs with an mso-list depth
// instead of list elements. Normalize these in the detached clipboard document
// so Turndown can handle them like semantic HTML without losing inline content.
function normalizeWordLists(body: HTMLElement) {
  const levels: {
    depth: number
    list: HTMLOListElement | HTMLUListElement
    item: HTMLLIElement
  }[] = []
  let nextSibling: Element | null = null
  let previousList = ''

  for (const paragraph of body.querySelectorAll('p[style]')) {
    const match = wordListStyle.exec(paragraph.getAttribute('style') ?? '')
    if (!match) continue
    const [, listId, level, overrideId] = match
    const key = `${listId}:${overrideId}`.toLowerCase()
    const depth = Number(level)
    if (paragraph !== nextSibling || key !== previousList) levels.length = 0
    nextSibling = paragraph.nextElementSibling
    previousList = key

    const marker = Array.from(paragraph.querySelectorAll('span[style]')).find(
      (span) => wordMarkerStyle.test(span.getAttribute('style') ?? ''),
    )
    // Word may hide the list marker in an HTML conditional comment.
    // Extract only the ordinal, without inserting the comment's HTML.
    const conditional =
      !marker &&
      Array.from(paragraph.childNodes).find(
        (node) =>
          node.nodeType === 8 &&
          /^\[if !supportLists\]>/i.test(node.nodeValue ?? ''),
      )
    const number =
      /^\s*(\d{1,9})[.)]$/.exec(marker?.textContent?.trim() ?? '')?.[1] ??
      (conditional
        ? /mso-list\s*:\s*Ignore[^>]*>\s*(\d{1,9})[.)]/i.exec(
            conditional.nodeValue ?? '',
          )?.[1]
        : undefined)
    marker?.remove()

    while ((levels.at(-1)?.depth ?? 0) > depth) levels.pop()
    const previous = levels.at(-1)?.depth === depth ? levels.pop() : undefined
    const tag = number ? 'ol' : 'ul'
    let list = previous?.list
    if (list?.localName !== tag) {
      list = body.ownerDocument.createElement(tag)
      if (number && number !== '1') list.setAttribute('start', number)
      const parent = levels.at(-1)?.item
      if (parent) parent.append(list)
      else paragraph.before(list)
    }

    const item = body.ownerDocument.createElement('li')
    while (paragraph.firstChild) item.append(paragraph.firstChild)
    list.append(item)
    paragraph.remove()
    levels.push({ depth, list, item })
  }
}

function besideBold(node: Element) {
  return [node.previousSibling, node.nextSibling].some(
    (neighbor) => neighbor?.nodeName === 'B' || neighbor?.nodeName === 'STRONG',
  )
}

// Browsers and Word can encode emphasis entirely as CSS. Materialize only
// the supported styles in the detached document, before Turndown runs.
function normalizeClipboardFormatting(body: HTMLElement) {
  for (const span of body.querySelectorAll<HTMLElement>('span,b[style]')) {
    if (span.closest('pre, code')) continue
    const { fontWeight, fontStyle, textDecoration, textDecorationLine } =
      span.style
    // Google Docs wraps whole paragraphs in a b with normal font weight.
    if (span.localName === 'b' && !/^(normal|400)$/.test(fontWeight)) continue
    const wrap = (tag: string) => {
      const inner = body.ownerDocument.createElement(tag)
      while (span.firstChild) inner.append(span.firstChild)
      span.append(inner)
    }
    if (/^(bold(er)?|[6-9]00)$/.test(fontWeight) && !span.closest('b,strong'))
      wrap('strong')
    if (fontStyle === 'italic' && !span.closest('em,i')) wrap('em')
    if (
      (textDecorationLine || textDecoration).includes('underline') &&
      !span.closest('u')
    )
      wrap('u')
    if (
      (textDecorationLine || textDecoration).includes('line-through') &&
      !span.closest('s,del,strike')
    )
      wrap('del')

    // Transparent wrappers hide adjacent runs and punctuation boundaries.
    if (span.localName === 'span' && clipboardTextColor(span)) continue
    while (span.firstChild) span.before(span.firstChild)
    span.remove()
  }

  // The table reader accepts a bare <br> between runs, never one nested
  // inside a link or a mark. Split from the end so only the next line moves.
  for (const br of Array.from(
    body.querySelectorAll('td br, th br'),
  ).reverse()) {
    while (
      br.parentElement?.matches('a,b,strong,i,em,s,del,strike,u,span,font,mark')
    ) {
      const before = br.parentElement
      const after = before.cloneNode(false)
      while (br.nextSibling) after.appendChild(br.nextSibling)
      before.after(br)
      if (after.firstChild) br.after(after)
      if (!before.firstChild) before.remove()
    }
  }

  // Word and web fragments can mix equivalent tags, even in the same
  // word. Remove redundant nesting and join adjacent runs before emitting
  // delimiters, so "one" and "two" do not become **one****two**.
  for (const tags of ['strong,b', 'em,i', 's,del,strike', 'u']) {
    for (const el of body.querySelectorAll(tags)) {
      if (!el.parentNode || el.closest('code, pre')) continue
      if (el.parentElement?.closest(tags)) {
        while (el.firstChild) el.before(el.firstChild)
        el.remove()
        continue
      }
      while (
        el.nextSibling instanceof Element &&
        el.nextSibling.matches(tags)
      ) {
        const next = el.nextSibling
        while (next.firstChild) el.append(next.firstChild)
        next.remove()
      }
    }
  }

  // Emphasis wrapping punctuation between two words is not recognized by
  // CommonMark. Escape the adjacent character, leaving the rendered text intact.
  for (const el of body.querySelectorAll('strong,b,em,i,s,del,strike')) {
    if (el.closest('code, pre')) continue
    // An underscore cannot open or close inside a word.
    if (el.matches('em,i') && besideBold(el)) {
      escapeNeighbor(el.previousSibling, true)
      escapeNeighbor(el.nextSibling, false)
      continue
    }
    const value = el.textContent ?? ''
    if (/^[\p{P}\p{S}]/u.test(value)) escapeNeighbor(el.previousSibling, true)
    if (/[\p{P}\p{S}]$/u.test(value)) escapeNeighbor(el.nextSibling, false)
  }
}

function escapeNeighbor(node: ChildNode | null, left: boolean) {
  if (node?.nodeType !== 3 || !node.nodeValue) return
  const edge = left ? /[^\s\p{P}\p{S}]$/u : /^[^\s\p{P}\p{S}]/u
  node.nodeValue = node.nodeValue.replace(
    edge,
    (letter) => '&#x' + letter.codePointAt(0)!.toString(16) + ';',
  )
}

const converter = createConverter()

// Turndown treats U+00A0 (nbsp) as significant whitespace and does not collapse
// runs of it the way it collapses regular spaces, so converting nbsp→space
// before running turndown would change consecutive-nbsp output (e.g. two nbsp
// would collapse to one space instead of staying two). So normalize nbsp→space
// on the *converted* markdown instead — but skip fenced/inline code spans, since
// code content must stay byte-for-byte as pasted (nbsp can be meaningful there).
const CODE_SPAN_RE = /(```[\s\S]*?```|`[^`\n]*`)/g

function normalizeNbspOutsideCode(markdown: string): string {
  return markdown
    .split(CODE_SPAN_RE)
    .map((part, i) => (i % 2 === 0 ? part.replace(/\u00A0/g, ' ') : part))
    .join('')
}

export function htmlToMarkdown(html: string): string {
  if (!html || html.trim() === '') return ''
  // Strip Word/Outlook <o:p> tags before DOM parsing; they survive as unknown
  // elements and produce empty noise in the output.
  const cleaned = html.replace(/<\/?o:p[^>]*>/gi, '')
  const { body } = new DOMParser().parseFromString(cleaned, 'text/html')
  if (/\bmso-list\s*:\s*l\d+\s+level[1-9]\s+lfo\d+\b/i.test(cleaned))
    normalizeWordLists(body)
  normalizeClipboardFormatting(body)
  const converted = converter.turndown(body).trim()
  return normalizeNbspOutsideCode(converted)
}
