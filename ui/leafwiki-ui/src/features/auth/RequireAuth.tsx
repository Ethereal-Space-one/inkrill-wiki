import { useConfigStore } from '@/stores/config'
import { useSessionStore } from '@/stores/session'
import { withBasePath } from '@/lib/routePath'
import { useTranslation } from 'react-i18next'
import { loginTarget } from './loginTarget'
import { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'
import ExternalRedirect from './ExternalRedirect'

type Props = {
  children: ReactNode
}

export default function RequireAuth({ children }: Props) {
  const user = useSessionStore((state) => state.user)
  const isRefreshing = useSessionStore((state) => state.isRefreshing)
  const authDisabled = useConfigStore((state) => state.authDisabled)
  const loginUrl = useConfigStore((state) => state.loginUrl)
  const location = useLocation()
  const { t } = useTranslation('auth')

  if (authDisabled) return <>{children}</>

  if (!user && !isRefreshing) {
    const redirectTo = loginTarget(
      `${location.pathname}${location.search}${location.hash}`,
    )
    if (loginUrl) {
      return (
        <ExternalRedirect to={loginUrl} returnTo={withBasePath(redirectTo)} />
      )
    }
    return <Navigate to="/login" replace state={{ redirectTo }} />
  }

  if (!user && isRefreshing) {
    return (
      <p role="status" className="text-muted-foreground p-4 text-sm">
        {t('login.wait')}
      </p>
    )
  }

  return <>{children}</>
}
