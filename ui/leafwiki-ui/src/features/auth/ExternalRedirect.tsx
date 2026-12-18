import { useTranslation } from 'react-i18next'
import { useEffect } from 'react'
import { redirectToExternal } from '@/lib/redirectToExternal'

export default function ExternalRedirect({
  to,
  returnTo,
}: {
  to: string
  returnTo?: string
}) {
  const { t } = useTranslation('auth')
  useEffect(() => {
    redirectToExternal(to, returnTo)
  }, [to, returnTo])
  return (
    <p role="status" className="text-muted-foreground p-4 text-sm">
      {t('login.external')}
    </p>
  )
}
