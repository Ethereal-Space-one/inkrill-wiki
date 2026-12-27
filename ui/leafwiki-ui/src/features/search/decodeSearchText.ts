const htmlEntityDecoder =
  typeof document === 'undefined' ? null : document.createElement('textarea')

export function decodeSearchText(value: string) {
  if (!value.includes('&') || htmlEntityDecoder == null) {
    return value
  }

  // Safe: a <textarea>'s content is parsed as text (RCDATA), never as elements,
  // and only its decoded .value is rendered, as a React text node.
  // eslint-disable-next-line no-restricted-syntax
  htmlEntityDecoder.innerHTML = value
  return htmlEntityDecoder.value
}

// Remove the server's literal markers before decoding user-supplied text.
export function plainSearchText(value: string) {
  return decodeSearchText(value.replace(/<\/?b>/g, ''))
}
