import { bcp47 } from '@/lib/dateLocale'
import { useDateTimeFormat } from '@/lib/useDateTimeFormat'
import { useUserSettingsStore } from '@/stores/userSettings'
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

// Include seconds in history and the restore confirmation without changing
// the shorter date/time used by other parts of the app.
export function useRevisionTime() {
  const { i18n, t } = useTranslation('history')
  const { formatDateOnly } = useDateTimeFormat()
  const preference = useUserSettingsStore((s) => s.timeFormat)
  const locale =
    preference === '12h'
      ? 'en-US'
      : preference === '24h'
        ? 'en-GB'
        : bcp47(i18n.language)
  const clock = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        timeStyle: 'medium',
      }),
    [locale],
  )
  return useCallback(
    (value: string, includeDate = false) => {
      const instant = new Date(value)
      if (Number.isNaN(instant.getTime()))
        return value || t('common.unknownTime')
      const time = clock.format(instant)
      return includeDate ? `${formatDateOnly(value)} ${time}` : time
    },
    [clock, formatDateOnly, t],
  )
}
