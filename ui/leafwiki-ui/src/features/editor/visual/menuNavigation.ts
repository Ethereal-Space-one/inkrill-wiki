// Radix handles up/down, typeahead and Escape. Also allow horizontal travel
// through the icon strips and pairs without registering global shortcuts.
export function moveAcross(event: React.KeyboardEvent<HTMLDivElement>) {
  if (
    event.defaultPrevented ||
    event.nativeEvent.isComposing ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
  )
    return
  const enabled = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      '[role^="menuitem"]:not([data-disabled])',
    ),
  )
  const index = enabled.findIndex((item) => item === event.target)
  if (index < 0) return
  event.preventDefault()
  enabled[index + (event.key === 'ArrowRight' ? 1 : -1)]?.focus()
}
