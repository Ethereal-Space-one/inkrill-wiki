// Menus unmount their items before the asynchronous page action opens a
// dialog. Radix has no DialogTrigger to restore in that case.
export function returnToPageActions(
  event: Event,
  preferred?: HTMLElement | null,
) {
  const more = document.querySelector<HTMLButtonElement>(
    '.app-layout__page-actions [data-page-actions], .page-viewer__subheader [data-page-actions]',
  )
  const target = preferred?.isConnected ? preferred : more
  if (!target || document.querySelector('[role="dialog"][data-state="open"]'))
    return
  event.preventDefault()
  target.focus({ preventScroll: true })
}

export function returnToPermalink(event: Event) {
  returnToPageActions(
    event,
    document.querySelector('.app-layout__page-actions [data-permalink]'),
  )
}
