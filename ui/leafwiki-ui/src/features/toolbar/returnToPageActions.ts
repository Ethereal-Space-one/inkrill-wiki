// A menu and its preview can finish their exit animations in either order.
// Never undo a new click in the document when either one restores focus.
export function preserveDocumentFocus(event: Event) {
  if (
    !document.activeElement?.closest(
      '.live-editor, .visual-editor__selection, [role="dialog"][data-state="open"]',
    )
  )
    return false
  event.preventDefault()
  return true
}

// Menus unmount their items before the asynchronous page action opens a
// dialog. Radix has no DialogTrigger to restore in that case.
export function returnToPageActions(
  event: Event,
  preferred?: HTMLElement | null,
) {
  // The dialog has unmounted. Only restore when focus actually fell back
  // to the document, never over a later click or a newly opened menu.
  event.preventDefault()
  if (
    (document.activeElement && document.activeElement !== document.body) ||
    document.querySelector(
      ':is([role="dialog"], [role="alertdialog"], [role="menu"])[data-state="open"]',
    )
  )
    return
  const more = document.querySelector<HTMLButtonElement>(
    '.app-layout__page-actions [data-page-actions], .page-viewer__subheader [data-page-actions]',
  )
  const target = preferred?.isConnected ? preferred : more
  target?.focus({ preventScroll: true })
}

export function returnToPermalink(event: Event) {
  returnToPageActions(
    event,
    document.querySelector(
      '.app-layout__page-actions [data-permalink], .page-viewer__subheader [data-permalink]',
    ),
  )
}
