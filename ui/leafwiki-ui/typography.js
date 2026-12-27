// Tailwind Typography normally resets the top margin for "h2 + *", etc.
// A universal sibling can make Blink restyle the entire editor on Enter.
// Target Markdown blocks with source lines, preview wrappers or editor decorations.
const blocks =
  ':is([data-line], [data-block-spacing], .table-wrapper, .markdown-code-block, .markdown-shoutout, .markdown-collapsible)'
const css = {}
for (const tag of ['hr', 'h2', 'h3', 'h4']) {
  css[tag + ' + *'] = { marginTop: null }
  css[tag + ' + ' + blocks] = { marginTop: '0' }
}

export default {
  theme: {
    extend: {
      typography: {
        DEFAULT: { css: [css] },
        base: { css: [css] },
      },
    },
  },
}
