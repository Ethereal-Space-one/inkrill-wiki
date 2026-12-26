// The colored caret is the authoritative position. The name can briefly
// occupy unused paper, but never displace text or cover the current line.
type Bounds = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>
type Size = Pick<DOMRect, 'width' | 'height'>

export function labelPosition(
  caret: Bounds,
  { width, height }: Size,
  space: Bounds,
  obstacles: Bounds[],
) {
  const gap = 3
  const x = Math.max(space.left, Math.min(caret.left - 6, space.right - width))
  const y = (caret.top + caret.bottom - height) / 2
  const candidates = [
    [x, caret.top - height - gap],
    [x, caret.bottom + gap],
    [caret.right + 7, y],
    [space.right - width, y],
  ]
  for (const [left, top] of candidates) {
    const right = left + width
    const bottom = top + height
    if (
      left < space.left ||
      right > space.right ||
      top < space.top ||
      bottom > space.bottom
    )
      continue
    if (
      obstacles.some(
        (r) =>
          left < r.right + gap &&
          r.left < right + gap &&
          top < r.bottom + gap &&
          r.top < bottom + gap,
      )
    )
      continue
    return { left, top, right, bottom }
  }
}

function placement(caret: HTMLElement, size: Size, occupied: Bounds[]) {
  const block = caret.closest('p,h1,h2,h3,h4,h5,h6')
  if (!block || !size.width) return
  const marker = caret.getBoundingClientRect()
  if (!marker.height || marker.bottom < 0 || marker.top > window.innerHeight)
    return
  const bounds = block.getBoundingClientRect()
  // Never enumerate the lines of a very long paragraph for a floating name.
  if (bounds.height > 480) return
  const parent = block.parentElement!.getBoundingClientRect()
  const above = block.previousElementSibling?.getBoundingClientRect()
  const below = block.nextElementSibling?.getBoundingClientRect()
  const clip = caret
    .closest('.tableWrapper, #scroll-container, [role="dialog"]')
    ?.getBoundingClientRect()
  const space = {
    left: Math.max(bounds.left, clip?.left ?? 0),
    right: Math.min(bounds.right, clip?.right ?? window.innerWidth),
    top: Math.max(above?.bottom ?? parent.top, clip?.top ?? 0),
    bottom: Math.min(
      below?.top ?? parent.bottom,
      clip?.bottom ?? window.innerHeight,
    ),
  }
  // The task counter is generated content, outside a text range.
  const task = block.closest('li[data-task-progress]')
  if (task) {
    const counter = getComputedStyle(task, '::before')
    const row = task.getBoundingClientRect()
    if (marker.top < row.top + parseFloat(counter.height)) {
      const width = parseFloat(counter.width)
      if (!Number.isFinite(width)) return
      space.right = Math.min(space.right, row.right - width - 8)
    }
  }
  const text = document.createRange()
  text.selectNodeContents(block)
  return labelPosition(marker, size, space, [
    marker,
    ...text.getClientRects(),
    ...occupied,
  ])
}

// Siblings of the ProseMirror root cannot become part of a selection,
// clipboard fragment or undo step. Only active widgets have a label timer.
export function createPeerLabels(host: HTMLElement) {
  const active = new Map<HTMLElement, { label: HTMLElement; timer: number }>()
  let frame = 0
  const resize =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(schedule)
  function schedule() {
    if (!frame && active.size) frame = requestAnimationFrame(layout)
  }
  function layout() {
    frame = 0
    const base = host.getBoundingClientRect()
    const occupied: Bounds[] = Array.from(
      document.querySelectorAll(
        '.visual-editor__selection:not([hidden]), .inline-return',
      ),
      (node) => node.getBoundingClientRect(),
    )
    const seen = new Set<string>()
    // A jump (or a new cursor) wins a shared position. Batch reads before writes.
    const placements = Array.from(active)
      .reverse()
      .sort(
        ([a], [b]) =>
          Number(b.hasAttribute('data-located')) -
          Number(a.hasAttribute('data-located')),
      )
      .map(([caret, { label }]) => {
        const head = caret.dataset.peerHead!
        const box =
          !seen.has(head) &&
          placement(caret, label.getBoundingClientRect(), occupied)
        seen.add(head)
        if (box) occupied.push(box)
        return { caret, label, box }
      })
    for (const { caret, label, box } of placements) {
      caret.toggleAttribute('data-labelled', !!box)
      label.toggleAttribute('data-visible', !!box)
      if (!box) continue
      label.style.left = box.left - base.left + 'px'
      label.style.top = box.top - base.top + 'px'
    }
  }
  function remove(caret: HTMLElement) {
    const entry = active.get(caret)
    if (!entry) return
    entry.label.remove()
    window.clearTimeout(entry.timer)
    active.delete(caret)
    delete caret.dataset.labelled
    delete caret.dataset.located
    if (!active.size) {
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      resize?.disconnect()
      host.removeEventListener('scroll', schedule, true)
      host.classList.remove('live-peer-host')
    } else schedule()
  }
  function show(caret: HTMLElement, located = false) {
    remove(caret)
    if (!active.size) {
      host.classList.add('live-peer-host')
      host.addEventListener('scroll', schedule, true)
      resize?.observe(host)
    }
    const label = document.createElement('span')
    label.className = 'live-peer-label'
    label.setAttribute('aria-hidden', 'true')
    label.dataset.username = caret.dataset.username
    label.style.setProperty(
      '--peer-color',
      caret.style.getPropertyValue('--peer-color'),
    )
    if (located) {
      for (const marker of active.keys()) delete marker.dataset.located
      caret.dataset.located = ''
    }
    host.append(label)
    active.set(caret, {
      label,
      timer: window.setTimeout(() => remove(caret), 2800),
    })
    schedule()
  }
  return { show, remove }
}
