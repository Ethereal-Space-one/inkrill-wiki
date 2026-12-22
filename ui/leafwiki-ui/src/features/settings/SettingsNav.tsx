import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  isSectionVisible,
  settingsSections,
  type SettingsSection,
  useSettingsSectionContext,
} from '@/lib/registries/settingsSectionRegistry'
import { cn } from '@/lib/utils'
import { ChevronDown, ExternalLink, Settings } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, matchPath, useLocation } from 'react-router'

export default function SettingsNav({ mobile = false }: { mobile?: boolean }) {
  const { t } = useTranslation('settings')
  const ctx = useSettingsSectionContext()
  const { pathname } = useLocation()
  const visible = settingsSections.filter((section) =>
    isSectionVisible(section, ctx),
  )
  if (!visible.length) return null

  const active = (section: SettingsSection) =>
    Boolean(matchPath('/settings/' + section.path, pathname))

  function item(section: SettingsSection, label?: string) {
    const Icon = section.icon
    const href = section.externalHref?.(ctx)
    const props = {
      'data-testid': 'settings-nav-item-' + section.id,
      className: cn(
        !mobile && 'list-view__item',
        !mobile && active(section) && 'list-view__item--active',
      ),
    }
    const content = (
      <>
        <Icon size={16} aria-hidden />
        <span>{label ?? t(section.labelKey, { ns: section.ns })}</span>
      </>
    )
    return href ? (
      <a
        key={section.id}
        {...props}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
      >
        {content}
        <ExternalLink
          aria-label={t('nav.newTab')}
          size={14}
          className="ml-auto"
        />
      </a>
    ) : (
      <Link
        key={section.id}
        {...props}
        replace
        to={'/settings/' + section.path}
        aria-current={active(section) ? 'page' : undefined}
      >
        {content}
      </Link>
    )
  }

  return (
    <nav
      className={mobile ? 'settings-tabs' : 'settings-nav'}
      aria-label={t('nav.title')}
      data-testid="settings-nav"
    >
      {!mobile && (
        <div className="settings-nav__title">
          <Settings size={18} aria-hidden />
          {t('nav.title')}
        </div>
      )}
      {(['personal', 'site'] as const).map((group) => {
        const sections = visible.filter(
          (section) => (section.roles.length === 0) === (group === 'personal'),
        )
        if (!sections.length) return null
        const title = t(`nav.${group}`)
        if (!mobile)
          return (
            <div
              key={group}
              role="group"
              aria-labelledby={'settings-group-' + group}
            >
              <h2 id={'settings-group-' + group}>{title}</h2>
              {sections.map((section) => item(section))}
            </div>
          )
        if (group === 'personal' && sections.length === 1)
          return item(sections[0], title)
        return (
          <SettingsMenu
            key={group}
            group={group}
            title={title}
            active={sections.some(active)}
          >
            {sections.map((section) => (
              <DropdownMenuItem
                key={section.id}
                asChild
                className="aria-[current=page]:text-brand min-h-10 cursor-pointer wrap-anywhere aria-[current=page]:font-semibold"
              >
                {item(section)}
              </DropdownMenuItem>
            ))}
          </SettingsMenu>
        )
      })}
    </nav>
  )
}

function SettingsMenu({
  group,
  title,
  active,
  children,
}: {
  group: string
  title: string
  active: boolean
  children: ReactNode
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  return (
    <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenuTrigger
        data-testid={'settings-nav-' + group}
        data-active={active}
      >
        <Settings size={16} aria-hidden />
        <span>{title}</span>
        <ChevronDown size={14} aria-hidden />
      </DropdownMenuTrigger>
      {menuOpen && (
        <DropdownMenuContent
          align="end"
          collisionPadding={8}
          className="w-64 max-w-[calc(100vw-1rem)]"
          onKeyDown={(event) => {
            if (event.key === 'Tab') {
              event.preventDefault()
              setMenuOpen(false)
            }
          }}
        >
          {children}
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  )
}
