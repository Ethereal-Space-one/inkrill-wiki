import {
  ListView,
  ListViewHeader,
  ListViewItem,
  ListViewList,
} from '@/components/ListView'
import {
  isSectionVisible,
  settingsSections,
  useSettingsSectionContext,
} from '@/lib/registries/settingsSectionRegistry'
import { ExternalLink, Settings } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'

export default function SettingsNav() {
  const { t } = useTranslation('settings')
  const navigate = useNavigate()
  const location = useLocation()
  const ctx = useSettingsSectionContext()

  const visibleSections = settingsSections.filter((section) =>
    isSectionVisible(section, ctx),
  )

  if (ctx.authDisabled) return null

  return (
    <ListView
      header={
        <ListViewHeader>
          <Settings size={16} />
          {t('nav.title')}
        </ListViewHeader>
      }
      className="settings-nav"
      testId="settings-nav"
    >
      <ListViewList>
        {(['personal', 'site'] as const).map((group) => {
          const sections = visibleSections.filter(
            (section) =>
              (section.roles.length === 0) === (group === 'personal'),
          )
          if (!sections.length) return null
          return (
            <div
              key={group}
              role="group"
              aria-labelledby={`settings-group-${group}`}
            >
              <h2
                id={`settings-group-${group}`}
                className="text-muted px-3 pt-3 pb-1 text-xs font-semibold"
              >
                {t(`nav.${group}`)}
              </h2>
              {sections.map((section) => {
                const Icon = section.icon
                const externalHref = section.externalHref?.(ctx)
                const active = location.pathname
                  .replace(/\/$/, '')
                  .endsWith(`/settings/${section.path}`)

                if (externalHref) {
                  return (
                    <a
                      key={section.id}
                      href={externalHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="list-view__item"
                      data-testid={`settings-nav-item-${section.id}`}
                    >
                      <Icon size={16} />
                      {t(section.labelKey, { ns: section.ns })}
                      <ExternalLink
                        aria-label={t('nav.newTab')}
                        size={14}
                        className="shrink-0"
                      />
                    </a>
                  )
                }

                return (
                  <ListViewItem
                    key={section.id}
                    active={active}
                    onClick={() =>
                      navigate(`/settings/${section.path}`, { replace: true })
                    }
                    testId={`settings-nav-item-${section.id}`}
                  >
                    <Icon size={16} />
                    {t(section.labelKey, { ns: section.ns })}
                  </ListViewItem>
                )
              })}
            </div>
          )
        })}
      </ListViewList>
    </ListView>
  )
}
