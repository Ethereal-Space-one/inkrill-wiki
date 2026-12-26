// components/page/SortPagesDialog.tsx
import BaseDialog from '@/components/BaseDialog'
import { Button } from '@/components/ui/button'
import { NODE_KIND_PAGE, NODE_KIND_SECTION, sortPages } from '@/lib/api/pages'
import type { PageNode } from '@/lib/api/pages'
import { handleFieldErrors } from '@/lib/handleFieldErrors'
import { DIALOG_SORT_PAGES } from '@/lib/registries'
import { useTreeStore } from '@/stores/tree'
import {
  DndContext,
  DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

function SortableItem({
  id,
  title,
  index,
  total,
  onMove,
  dragHandleLabel,
}: {
  id: string
  title: string
  index: number
  total: number
  onMove: (index: number, direction: -1 | 1) => void
  dragHandleLabel: string
}) {
  const { t } = useTranslation('page')
  const up = useRef<HTMLButtonElement>(null)
  const down = useRef<HTMLButtonElement>(null)
  const moveItem = (direction: -1 | 1) => {
    // Keep focus on this item when the pressed button is about to be disabled.
    const opposite = direction === -1 ? down.current : up.current
    const targetIndex = index + direction
    const hitEdge = targetIndex === 0 || targetIndex === total - 1
    if (opposite && hitEdge) {
      requestAnimationFrame(() => {
        if (opposite.isConnected) opposite.focus()
      })
    }
    onMove(index, direction)
  }
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  }

  return (
    <li
      ref={setNodeRef}
      style={style}
      className="sort-pages-dialog__item"
      data-testid={`sort-page-item-${id}`}
    >
      <button
        className="sort-pages-dialog__drag-handle"
        aria-label={`${dragHandleLabel} · ${title}`}
        {...attributes}
        {...listeners}
      >
        <GripVertical size={14} />
      </button>
      <span
        className="sort-pages-dialog__item-title"
        data-testid={`sort-page-title-${id}`}
      >
        {title}
      </span>
      <div className="sort-pages-dialog__item-actions">
        <Button
          variant="ghost"
          size="sm"
          data-testid={`move-up-button-${id}`}
          ref={up}
          aria-label={t('sortDialog.up', { title })}
          onClick={() => moveItem(-1)}
          disabled={index === 0}
        >
          <ArrowUp size={14} />
        </Button>
        <Button
          data-testid={`move-down-button-${id}`}
          variant="ghost"
          size="sm"
          ref={down}
          aria-label={t('sortDialog.down', { title })}
          onClick={() => moveItem(1)}
          disabled={index === total - 1}
        >
          <ArrowDown size={14} />
        </Button>
      </div>
    </li>
  )
}

export function SortPagesDialog({
  parent,
  onCloseAutoFocus,
}: {
  parent: PageNode
  onCloseAutoFocus?: (event: Event) => void
}) {
  const { t } = useTranslation('page')
  const itemLabel =
    parent.kind === NODE_KIND_PAGE ? t('common.page') : t('common.section')
  const itemLabelCapitalized =
    parent.kind === NODE_KIND_PAGE
      ? t('common.pageCapitalized')
      : t('common.sectionCapitalized')
  const [announcement, setAnnouncement] = useState('')
  const [order, setOrder] = useState(parent.children?.map((c) => c.id) || [])
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc')
  const [loading, setLoading] = useState(false)
  const [, setFieldErrors] = useState<Record<string, string>>({})
  const reloadTree = useTreeStore((s) => s.reloadTree)

  const nodeMap = useMemo(
    () => new Map(parent.children?.map((c) => [c.id, c]) ?? []),
    [parent.children],
  )

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )

  useEffect(() => {
    if (!parent) {
      setOrder([])
      return
    }
    setOrder(parent.children?.map((c) => c.id) || [])
  }, [parent])

  const move = (index: number, direction: -1 | 1) => {
    const newOrder = [...order]
    const target = index + direction
    if (target < 0 || target >= newOrder.length) return
    const temp = newOrder[index]
    newOrder[index] = newOrder[target]
    newOrder[target] = temp
    setOrder(newOrder)
    setAnnouncement(
      t('sortDialog.position', {
        title: nodeMap.get(newOrder[target])?.title,
        index: target + 1,
        total: order.length,
      }),
    )
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (over && active.id !== over.id) {
      setOrder((prev) => {
        const oldIndex = prev.indexOf(active.id as string)
        const newIndex = prev.indexOf(over.id as string)
        return arrayMove(prev, oldIndex, newIndex)
      })
    }
  }

  const applySort = (
    direction: 'asc' | 'desc',
    sectionPosition?: 'first' | 'last',
  ) => {
    setOrder((prev) =>
      [...prev].sort((a, b) => {
        const nodeA = nodeMap.get(a)
        const nodeB = nodeMap.get(b)

        if (sectionPosition && nodeA?.kind !== nodeB?.kind) {
          if (nodeA?.kind === NODE_KIND_SECTION) {
            return sectionPosition === 'first' ? -1 : 1
          }
          return sectionPosition === 'first' ? 1 : -1
        }

        const titleA = nodeA?.title ?? ''
        const titleB = nodeB?.title ?? ''
        return direction === 'asc'
          ? titleA.localeCompare(titleB)
          : titleB.localeCompare(titleA)
      }),
    )
  }

  const sortAlphabetically = (direction: 'asc' | 'desc') => {
    setSortDirection(direction)
    applySort(direction)
  }

  const sortBySectionPosition = (position: 'first' | 'last') => {
    applySort(sortDirection, position)
  }

  const handleSave = async (): Promise<boolean> => {
    setLoading(true)
    try {
      await sortPages(parent.id, order)
      await reloadTree()
      toast.success(t('sortDialog.sortedToast', { item: itemLabelCapitalized }))
      return true
    } catch (err) {
      console.warn(err)
      handleFieldErrors(
        err,
        setFieldErrors,
        t('sortDialog.sortErrorFallback', { item: itemLabel }),
      )
      return false
    } finally {
      setLoading(false)
    }
  }

  return (
    <BaseDialog
      onCloseAutoFocus={onCloseAutoFocus}
      dialogType={DIALOG_SORT_PAGES}
      testidPrefix="sort-pages-dialog"
      dialogTitle={t('sortDialog.title', { item: itemLabelCapitalized })}
      dialogDescription={t('sortDialog.description')}
      onClose={() => true}
      onConfirm={async (type) => {
        if (type === 'confirm') {
          return await handleSave()
        }
        return false
      }}
      cancelButton={{
        label: t('common.cancel'),
        variant: 'outline',
        autoFocus: false,
        disabled: loading,
      }}
      buttons={[
        {
          label: t('sortDialog.save'),
          actionType: 'confirm',
          disabled: loading,
          variant: 'default',
          autoFocus: true,
        },
      ]}
    >
      <div className="sort-pages-dialog__toolbar flex-wrap">
        <span className="sort-pages-dialog__toolbar-label">
          {t('sortDialog.sortAlphabetically')}
        </span>
        <Button
          variant="outline"
          size="sm"
          data-testid="sort-az-button"
          onClick={() => sortAlphabetically('asc')}
        >
          {t('sortDialog.ascending')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          data-testid="sort-za-button"
          onClick={() => sortAlphabetically('desc')}
        >
          {t('sortDialog.descending')}
        </Button>
      </div>
      <div className="sort-pages-dialog__toolbar flex-wrap">
        <span className="sort-pages-dialog__toolbar-label">
          {t('sortDialog.sortSections')}
        </span>
        <Button
          variant="outline"
          size="sm"
          data-testid="sort-sections-first-button"
          onClick={() => sortBySectionPosition('first')}
        >
          {t('sortDialog.sectionsFirst')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          data-testid="sort-sections-last-button"
          onClick={() => sortBySectionPosition('last')}
        >
          {t('sortDialog.sectionsLast')}
        </Button>
      </div>
      <div role="status" className="sr-only">
        {announcement}
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext items={order} strategy={verticalListSortingStrategy}>
          <ul
            className="custom-scrollbar sort-pages-dialog__list"
            style={{
              maxHeight: 'min(40dvh, 400px)',
              overflowY: 'auto',
            }}
          >
            {order.map((id, i) => {
              const node = nodeMap.get(id)
              if (!node) return null
              return (
                <SortableItem
                  key={id}
                  id={id}
                  title={node.title}
                  index={i}
                  total={order.length}
                  onMove={move}
                  dragHandleLabel={t('sortDialog.dragToReorder')}
                />
              )
            })}
          </ul>
        </SortableContext>
      </DndContext>
    </BaseDialog>
  )
}
