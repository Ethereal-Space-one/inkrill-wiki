import { Button } from '@/components/ui/button'
import {
  useRef,
  useLayoutEffect,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { EditorView } from 'prosemirror-view'
import { formatIcons, type VisualAction } from './visualCommands'

type Menu<T extends string> = {
  from: number
  query: string
  active: number
  items: T[]
}

export function FormatMenu<T extends string = VisualAction>({
  id,
  menu,
  view,
  pick,
  header,
  renderExtra,
}: {
  id: string
  menu: Menu<T>
  view: EditorView
  pick(action: T): void
  renderExtra?: (action: T) => ReactNode
  header?: ReactNode
}) {
  const { t } = useTranslation('editor')
  const selected = useRef<HTMLButtonElement>(null)
  const [position, setPosition] = useState<CSSProperties>()
  const anchor = menu.from

  useLayoutEffect(() => {
    function move() {
      if (!view.isDestroyed && anchor <= view.state.doc.content.size)
        setPosition(menuPosition(view, anchor))
    }
    move()
    window.addEventListener('scroll', move, true)
    window.addEventListener('resize', move)
    window.visualViewport?.addEventListener('resize', move)
    window.visualViewport?.addEventListener('scroll', move)
    return () => {
      window.removeEventListener('scroll', move, true)
      window.removeEventListener('resize', move)
      window.visualViewport?.removeEventListener('resize', move)
      window.visualViewport?.removeEventListener('scroll', move)
    }
  }, [anchor, view])

  useLayoutEffect(() => {
    selected.current?.scrollIntoView?.({ block: 'nearest' })
  }, [menu.active, menu.query])

  return createPortal(
    <div className="visual-editor__menu" style={position}>
      {header}
      <div id={id} role="listbox" aria-label={t('visual.formatMenu')}>
        {menu.items.length === 0 && (
          <p role="status">{t('visual.noFormats')}</p>
        )}
        {menu.items.map((action, index) => {
          const base = action as VisualAction
          const Icon = formatIcons[base]
          const active = menu.active === index
          return (
            <Button
              type="button"
              variant="ghost"
              role="option"
              tabIndex={-1}
              id={`${id}-${action}`}
              key={action}
              aria-selected={active}
              ref={active ? selected : undefined}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(action)}
            >
              {Icon ? (
                <>
                  <Icon aria-hidden="true" size={17} />
                  {t(`visual.command.${base}`)}
                </>
              ) : (
                renderExtra?.(action)
              )}
            </Button>
          )
        })}
      </div>
    </div>,
    view.dom.ownerDocument.body,
  )
}

function menuPosition(view: EditorView, anchor: number): CSSProperties {
  const caret = view.coordsAtPos(anchor)
  const { visualViewport, innerWidth, innerHeight } = window
  const viewportTop = visualViewport?.offsetTop ?? 0
  const viewportLeft = visualViewport?.offsetLeft ?? 0
  const width = Math.min(256, (visualViewport?.width ?? innerWidth) - 16)
  const dock = document.documentElement.hasAttribute('data-inline-keyboard')
    ? 48
    : 0
  const bottom = viewportTop + (visualViewport?.height ?? innerHeight) - dock
  const after = bottom - caret.bottom - 10
  const before = caret.top - viewportTop - 10
  const above = after < 210 && before > after
  return {
    width,
    left: Math.max(
      viewportLeft + 8,
      Math.min(
        caret.left,
        viewportLeft + (visualViewport?.width ?? innerWidth) - width - 8,
      ),
    ),
    top: above ? caret.top - 4 : caret.bottom + 4,
    transform: above ? 'translateY(-100%)' : undefined,
    maxHeight: Math.min(288, Math.max(64, above ? before : after)),
  }
}
