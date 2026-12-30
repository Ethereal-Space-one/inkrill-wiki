import { Checkbox } from '@/components/ui/checkbox'
import { SubpageCount } from '@/components/SubpageCount'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { CONTENT_WIDTHS, isContentWidth } from '@/lib/contentWidth'
import {
  HIDEABLE_PANEL_SECTIONS,
  type HideablePanelSection,
} from '@/lib/panelSections'
import { useConfigStore } from '@/stores/config'
import { Check, FolderOpen, Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useSetTitle } from '../viewer/setTitle'
import { useDisplaySettingSave } from './useDisplaySettingSave'

export default function DisplaySettings() {
  const { t } = useTranslation('display')
  useSetTitle({ title: t('pageTitle') })

  const alwaysShowToc = useConfigStore((s) => s.pageDisplay.alwaysShowToc)
  const contentWidth = useConfigStore((s) => s.pageDisplay.contentWidth)
  const showSubpageCount = useConfigStore((s) => s.pageDisplay.showSubpageCount)
  const toc = useDisplaySettingSave({
    saved: t('savedToast'),
    failed: t('updateError'),
  })
  const width = useDisplaySettingSave({
    saved: t('contentWidthSavedToast'),
    failed: t('contentWidthUpdateError'),
  })
  const subpageCount = useDisplaySettingSave({
    saved: t('subpageCountSavedToast'),
    failed: t('subpageCountUpdateError'),
  })

  const applyWidth = (value: string) => {
    if (!isContentWidth(value) || value === contentWidth) return
    void width.save({ contentWidth: value })
  }

  return (
    <div className="settings" data-testid="display-settings">
      <h1 className="settings__title">{t('pageTitle')}</h1>
      <DisplayPreview />
      <div className="settings__section">
        <h2 className="settings__section-title">{t('sectionTitle')}</h2>
        <p className="settings__section-description">
          {t('sectionDescription')}
        </p>

        <div className="settings__field">
          <DisplayControl status={toc}>
            <label className="settings__checkbox-label">
              <Checkbox
                data-testid="display-toc-checkbox"
                checked={alwaysShowToc}
                disabled={toc.saving}
                onCheckedChange={(checked) => {
                  if (!!checked !== alwaysShowToc)
                    void toc.save({ alwaysShowToc: !!checked })
                }}
              />

              {t('checkboxLabel')}
            </label>
          </DisplayControl>
          <p className="settings__section-description mt-2">
            {t('checkboxDescription')}
          </p>
        </div>
      </div>

      <div className="settings__section">
        <h2 className="settings__section-title">
          {t('contentWidthSectionTitle')}
        </h2>
        <p className="settings__section-description">
          {t('contentWidthSectionDescription')}
        </p>

        <div className="settings__field">
          <DisplayControl status={width}>
            <label
              id="display-content-width-label"
              className="settings__field-label"
            >
              {t('contentWidthLabel')}
            </label>
          </DisplayControl>
          <Select
            value={contentWidth}
            disabled={width.saving}
            onValueChange={applyWidth}
          >
            <SelectTrigger
              data-testid="display-content-width-select"
              aria-labelledby="display-content-width-label"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CONTENT_WIDTHS.map((width) => (
                <SelectItem key={width} value={width}>
                  {t(`contentWidthOptions.${width}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="settings__section-description mt-2">
            {t('contentWidthDescription')}
          </p>
        </div>
      </div>

      <div className="settings__section">
        <h2 className="settings__section-title">
          {t('subpageCountSectionTitle')}
        </h2>
        <p className="settings__section-description">
          {t('subpageCountSectionDescription')}
        </p>

        <div className="settings__field">
          <DisplayControl status={subpageCount}>
            <label className="settings__checkbox-label">
              <Checkbox
                data-testid="display-subpage-count-checkbox"
                checked={showSubpageCount}
                disabled={subpageCount.saving}
                onCheckedChange={(checked) => {
                  if (!!checked !== showSubpageCount)
                    void subpageCount.save({ showSubpageCount: !!checked })
                }}
              />

              {t('subpageCountCheckboxLabel')}
            </label>
          </DisplayControl>
          <p className="settings__section-description mt-2">
            {t('subpageCountCheckboxDescription')}
          </p>
        </div>
      </div>

      <div className="settings__section">
        <h2 className="settings__section-title">
          {t('pagePanelSectionTitle')}
        </h2>
        <p className="settings__section-description">
          {t('pagePanelSectionDescription')}
        </p>

        {HIDEABLE_PANEL_SECTIONS.map((section) => (
          <PanelSectionToggle key={section.id} section={section} />
        ))}
      </div>
    </div>
  )
}

// Reserve the indicator's width even while idle. Neither the spinner nor the
// brief confirmation changes a label's hit area or accessible name.
function DisplayControl({
  status,
  children,
}: {
  status: ReturnType<typeof useDisplaySettingSave>
  children: ReactNode
}) {
  const { t } = useTranslation('viewer')
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2">
      {children}
      <span role="status" className="text-success relative text-xs font-medium">
        <span className="sr-only">
          {status.saving ? t('collaboration.saving') : status.saved}
        </span>
        {status.saving && (
          <Loader2
            aria-hidden
            className="text-muted absolute right-0 size-4 animate-spin motion-reduce:animate-none"
          />
        )}
        <span
          aria-hidden
          className="flex items-center gap-1 data-[hidden=true]:invisible"
          data-hidden={!status.saved}
        >
          <Check className="size-3.5" />
          {t('collaboration.saved')}
        </span>
      </span>
      {status.error && (
        <p role="alert" className="text-error col-span-2 text-sm wrap-anywhere">
          {status.error}
        </p>
      )}
    </div>
  )
}

// One checkbox per hideable panel section, ticked while the section is shown.
// Each saves on its own, like the other settings on this page.
function PanelSectionToggle({ section }: { section: HideablePanelSection }) {
  const { t } = useTranslation('display')
  const shown = useConfigStore((s) => s.pageDisplay[section.settingKey])
  const panel = useDisplaySettingSave({
    saved: t('pagePanelSavedToast'),
    failed: t('pagePanelUpdateError'),
  })

  return (
    <div className="settings__field">
      <DisplayControl status={panel}>
        <label className="settings__checkbox-label">
          <Checkbox
            data-testid={`display-panel-section-${section.id}-checkbox`}
            checked={shown}
            disabled={panel.saving}
            onCheckedChange={(checked) => {
              if (!!checked !== shown)
                void panel.save({ [section.settingKey]: !!checked })
            }}
          />

          {t(section.labelKey)}
        </label>
      </DisplayControl>
    </div>
  )
}

// Render only server-confirmed choices. A failed save must leave the example unchanged.
function DisplayPreview() {
  const { t } = useTranslation('display')
  const display = useConfigStore((s) => s.pageDisplay)
  const sections = HIDEABLE_PANEL_SECTIONS.filter(
    (section) => display[section.settingKey],
  )
  return (
    <figure
      data-testid="display-preview"
      className="border-surface-border bg-background mb-5 rounded-2xl border p-4 sm:p-5"
    >
      <figcaption className="mb-3 text-sm">
        <strong className="mr-2">{t('preview')}</strong>
        <span className="text-muted">{t('scope')}</span>
      </figcaption>
      <div
        className="mb-3 flex items-center text-sm"
        data-testid="display-preview-section"
      >
        <FolderOpen
          size={16}
          aria-hidden
          className="text-muted-foreground mr-1.5 shrink-0"
        />
        {t('sampleSection')}
        <SubpageCount count={3} testId="display-preview-subpage-count" />
      </div>
      <div className="flex min-h-16 items-stretch gap-3 text-xs">
        <div className="flex min-w-0 flex-1 items-center">
          <div
            data-width={display.contentWidth}
            className="border-surface-border bg-surface mx-auto w-2/3 space-y-1.5 rounded-lg border p-3 transition-[width] duration-200 data-[width=wide]:w-full motion-reduce:transition-none"
          >
            <span className="break-words">
              {t(`contentWidthOptions.${display.contentWidth}`)}
            </span>
            <div className="bg-brand/40 h-1 rounded" />
            <div className="bg-brand/30 h-1 rounded" />
            <div className="bg-brand/20 h-1 w-3/5 rounded" />
          </div>
        </div>
        {(display.alwaysShowToc || sections.length > 0) && (
          <div className="border-surface-border text-muted flex max-w-[43%] flex-col justify-center gap-1 border-l pl-3 break-words">
            {display.alwaysShowToc && <span>{t('sectionTitle')}</span>}
            {sections.map((s) => (
              <span key={s.id}>{t(s.labelKey)}</span>
            ))}
          </div>
        )}
      </div>
    </figure>
  )
}
