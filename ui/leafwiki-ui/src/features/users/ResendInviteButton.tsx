import { Button } from '@/components/ui/button'
import { mapApiError } from '@/lib/api/errors'
import { User } from '@/lib/api/users'
import { useUserStore } from '@/stores/users'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

type ResendInviteButtonProps = {
  user: User
}

export function ResendInviteButton({ user }: ResendInviteButtonProps) {
  const { t } = useTranslation('users')
  const resendInvite = useUserStore((s) => s.resendInvite)
  const [status, setStatus] = useState<
    'idle' | 'sending' | 'sent' | { error: string }
  >('idle')

  const handleClick = async () => {
    setStatus('sending')
    try {
      await resendInvite(user.id)
      setStatus('sent')
    } catch (err) {
      setStatus({
        error: mapApiError(err, t('invite.resendErrorFallback')).message,
      })
    }
  }

  return (
    <>
      {typeof status === 'object' && (
        <span
          role="alert"
          className="text-error w-full text-xs leading-relaxed wrap-anywhere"
        >
          {status.error} {t('invite.retry')}
        </span>
      )}
      {status === 'sent' && (
        <span
          role="status"
          className="text-success w-full text-xs leading-relaxed wrap-anywhere"
        >
          {t('invite.resendSuccessToast')}
        </span>
      )}
      <Button
        size="sm"
        variant="secondary"
        disabled={status === 'sending'}
        onClick={handleClick}
      >
        {status === 'sending'
          ? t('invite.resending')
          : t('invite.resendAction')}
      </Button>
    </>
  )
}
