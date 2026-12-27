import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { ChevronDown, History, ListTree } from 'lucide-react'
import { Fragment, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  panelTitleKey,
  visiblePanelSections,
  type PagePanelItem,
  type PagePanelSection,
} from './pagePanelSection'

type Props = {
  compact?: boolean
  sections: PagePanelSection[]
  onOpenHistory?: () => void
  historyTriggerRef?: React.Ref<HTMLButtonElement>
  historyOpen?: boolean
}

function getTocEntryClassName(level: number) {
  if (level <= 1) {
    return 'text-sm font-semibold'
  }

  if (level === 2) {
    return 'pl-6 text-sm font-medium text-foreground/90'
  }

  if (level === 3) {
    return 'pl-10 text-sm'
  }

  return 'pl-12 text-sm'
}

export function TocDropdownButton({
  sections,
  compact,
  onOpenHistory,
  historyOpen,
  historyTriggerRef,
}: Props) {
  const { t } = useTranslation(['viewer', 'history'])
  const openingHistory = useRef(false)
  const visibleSections = visiblePanelSections(sections)
  const historyLabel = t('history:list.title')

  if (onOpenHistory && !visibleSections.length) {
    return (
      <Button
        variant={compact ? 'ghost' : 'outline'}
        aria-label={historyLabel}
        title={historyLabel}
        size="sm"
        ref={historyTriggerRef}
        onClick={onOpenHistory}
        aria-haspopup="dialog"
        aria-expanded={historyOpen}
        data-testid="toc-dropdown-version-history"
      >
        <History size={14} aria-hidden="true" />
        <span>{historyLabel}</span>
      </Button>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={historyTriggerRef}
          variant={compact ? 'ghost' : 'outline'}
          size="sm"
          aria-label={t(panelTitleKey(sections))}
          title={t(panelTitleKey(sections))}
        >
          {compact && <ListTree aria-hidden />}
          <span>{t(panelTitleKey(sections))}</span>
          {!compact && <ChevronDown size={12} />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        collisionPadding={8}
        onCloseAutoFocus={(event) => {
          // Radix would otherwise steal focus back from the new drawer.
          if (openingHistory.current) event.preventDefault()
          openingHistory.current = false
        }}
        className="page-action-menu max-h-[min(70dvh,var(--radix-dropdown-menu-content-available-height))] max-w-[min(24rem,95vw)] min-w-48 overflow-y-auto"
      >
        {visibleSections.map((section, index) => (
          <Fragment key={section.id}>
            {/* The first section is titled by the trigger button. */}
            {index > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{t(section.titleKey)}</DropdownMenuLabel>
              </>
            )}
            {section.items.map((item) => (
              <DropdownItem key={item.key} item={item} />
            ))}
          </Fragment>
        ))}
        {onOpenHistory && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                openingHistory.current = true
                onOpenHistory()
              }}
              data-testid="toc-dropdown-version-history"
              aria-haspopup="dialog"
              aria-expanded={historyOpen}
            >
              <History size={14} aria-hidden="true" />
              {historyLabel}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function DropdownItem({ item }: { item: PagePanelItem }) {
  if (item.kind === 'download') {
    return (
      <DropdownMenuItem asChild>
        <a
          href={item.href}
          download={item.fileName}
          className="cursor-pointer text-sm"
          title={item.label}
          data-testid={`toc-dropdown-${item.testId}`}
        >
          {item.label}
        </a>
      </DropdownMenuItem>
    )
  }

  return (
    <DropdownMenuItem
      className={cn(
        getTocEntryClassName(item.level ?? 1),
        item.active && 'text-brand',
        item.onSelect && 'cursor-pointer',
      )}
      onSelect={item.onSelect}
      data-testid={`toc-dropdown-${item.testId}`}
    >
      {item.thumbnail && (
        <img
          loading="lazy"
          src={item.thumbnail}
          alt=""
          className="me-2 inline-block size-6 rounded object-cover"
        />
      )}
      {item.label}
    </DropdownMenuItem>
  )
}
