import { normalizeAssetSrc } from '@/lib/assetSrc'
import { normalizeTextColor } from '@/lib/markdownTextColor'
import {
  type MarkSpec,
  type Node,
  type NodeSpec,
  Schema,
} from 'prosemirror-model'
import { tableNodes } from 'prosemirror-tables'
import { defaultUrlTransform } from 'react-markdown'
import { highlightClasses } from './highlightMarkers'
import { readTextColorStyle } from './textColorSpan'

export function imageWidth(value: string): string | null {
  const width = Number(value.slice(0, -1))
  return /^\d+(?:\.\d+)?%$/.test(value) && width > 0 && width <= 100
    ? `${width}%`
    : null
}

function format(tag: string, alternative?: string): MarkSpec {
  return {
    parseDOM: [{ tag }, ...(alternative ? [{ tag: alternative }] : [])],
    toDOM: () => [tag, 0],
  }
}

function alignedAttrs(align: unknown) {
  return align === 'center' || align === 'right'
    ? { style: `text-align: ${align}` }
    : {}
}

function readAlignment(dom: HTMLElement) {
  const align = dom.style.textAlign
  return align === 'center' || align === 'right' ? align : null
}

const nodes: Record<string, NodeSpec> = {
  doc: { content: 'block+' },
  paragraph: {
    attrs: { align: { default: null } },
    group: 'block',
    content: 'inline*',
    parseDOM: [
      { tag: 'p', getAttrs: (dom) => ({ align: readAlignment(dom) }) },
    ],
    toDOM: ({ attrs }) => ['p', alignedAttrs(attrs.align), 0],
  },
  heading: {
    attrs: { level: { default: 1 }, align: { default: null } },
    group: 'block',
    content: 'inline*',
    defining: true,
    parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({
      tag: `h${level}`,
      getAttrs: (dom: HTMLElement) => ({ level, align: readAlignment(dom) }),
    })),
    toDOM: ({ attrs }) => [`h${attrs.level}`, alignedAttrs(attrs.align), 0],
  },
  blockquote: {
    group: 'block',
    content: 'block+',
    defining: true,
    parseDOM: [{ tag: 'blockquote' }],
    toDOM: () => ['blockquote', 0],
  },
  horizontal_rule: {
    group: 'block',
    parseDOM: [{ tag: 'hr' }],
    toDOM: () => ['hr'],
  },
  code_block: {
    attrs: { language: { default: null }, meta: { default: null } },
    content: 'text*',
    marks: '',
    group: 'block',
    code: true,
    defining: true,
    parseDOM: [{ tag: 'pre', preserveWhitespace: 'full' }],
    toDOM: () => ['pre', ['code', 0]],
  },
  text: { group: 'inline' },
  hard_break: {
    inline: true,
    linebreakReplacement: true,
    group: 'inline',
    selectable: false,
    parseDOM: [{ tag: 'br' }],
    toDOM: () => ['br'],
  },
  image: {
    inline: true,
    group: 'inline',
    attrs: {
      src: {},
      alt: { default: '' },
      title: { default: null },
      width: { default: null },
      reference: { default: null },
    },
    toDOM: ({ attrs }) => {
      const src = defaultUrlTransform(attrs.src)
      const width = imageWidth(attrs.width ?? '')
      return [
        'img',
        {
          src: src ? normalizeAssetSrc(src) : null,
          alt: attrs.alt,
          title: attrs.title,
          style: width ? `width: ${width}` : null,
        },
      ]
    },
  },
  bullet_list: {
    attrs: { spread: { default: false } },
    group: 'block',
    content: 'list_item+',
    parseDOM: [{ tag: 'ul' }],
    toDOM: () => ['ul', 0],
  },
  ordered_list: {
    attrs: { order: { default: 1 }, spread: { default: false } },
    group: 'block',
    content: 'list_item+',
    parseDOM: [
      {
        tag: 'ol',
        getAttrs: (dom) => ({ order: Number(dom.getAttribute('start') ?? 1) }),
      },
    ],
    toDOM: ({ attrs }) => ['ol', { start: attrs.order }, 0],
  },
  list_item: {
    attrs: { checked: { default: null }, spread: { default: false } },
    content: 'paragraph block*',
    defining: true,
    parseDOM: [{ tag: 'li' }],
    toDOM: ({ attrs }) => ['li', { 'data-checked': attrs.checked }, 0],
  },
  ...tableNodes({
    tableGroup: 'block',
    cellContent: 'paragraph',
    cellAttributes: {
      align: {
        default: null,
        getFromDOM: (dom) => dom.getAttribute('data-align'),
        setDOMAttr: (value, attrs) => {
          if (value === 'left' || value === 'right' || value === 'center') {
            attrs['data-align'] = value
            attrs.style = `text-align: ${value}`
          }
        },
      },
    },
  }),
  protected_block: {
    group: 'block',
    atom: true,
    isolating: true,
    attrs: { id: {}, kind: {}, source: {} },
    toDOM: ({ attrs }) => [
      'div',
      { 'data-protected-kind': attrs.kind, contenteditable: 'false' },
      attrs.source,
    ],
  },
}

const marks: Record<string, MarkSpec> = {
  link: {
    attrs: { href: {}, title: { default: null }, reference: { default: null } },
    inclusive: false,
    parseDOM: [
      {
        tag: 'a[href]',
        getAttrs: (dom) => ({
          href: dom.getAttribute('href'),
          title: dom.getAttribute('title'),
        }),
      },
    ],
    toDOM: ({ attrs }) => [
      'a',
      { 'data-visual-link': '', title: attrs.title },
      0,
    ],
  },
  highlight: {
    attrs: { code: { default: '' } },
    inclusive: false,
    toDOM: ({ attrs }) => ['mark', { class: highlightClasses(attrs.code) }, 0],
  },
  em: format('em', 'i'),
  strong: format('strong', 'b'),
  underline: format('u'),
  strike: format('s', 'del'),
  code: { ...format('code'), code: true },
  text_color: {
    attrs: { color: {} },
    parseDOM: [
      {
        tag: 'span[data-visual-text-color]',
        getAttrs: (dom) => {
          // The browser normalizes hex CSS into rgb() in live editor DOM.
          const value = dom.getAttribute('data-visual-text-color') ?? ''
          const color = normalizeTextColor(value)
          return color && color === value ? { color } : false
        },
      },
      {
        tag: 'span[style]',
        getAttrs: (dom) => {
          const color = readTextColorStyle(dom.getAttribute('style') ?? '')
          return color ? { color } : false
        },
      },
    ],
    toDOM: ({ attrs }) => {
      const color =
        typeof attrs.color === 'string' && normalizeTextColor(attrs.color)
      return color
        ? [
            'span',
            { style: `color: ${color}`, 'data-visual-text-color': color },
            0,
          ]
        : ['span', 0]
    },
  },
}

export const visualSchema = new Schema({ nodes, marks })

export function persistedInline(node: Node): readonly Node[] {
  let end = node.childCount
  while (end > 0 && node.child(end - 1).type === visualSchema.nodes.hard_break)
    end--
  const inline =
    end === node.childCount ? node.children : node.children.slice(0, end)
  // A hard break immediately before a soft newline would create a blank
  // paragraph in Markdown. As at the end of the paragraph, keep it in the
  // editor until the user types on the new line.
  if (!inline.some((child) => child.type === visualSchema.nodes.hard_break))
    return inline
  return inline.filter(
    (child, i) =>
      child.type !== visualSchema.nodes.hard_break ||
      !inline[i + 1]?.text?.startsWith('\n'),
  )
}
