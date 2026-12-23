import { Button } from '@/components/ui/button'
import { mapApiError } from '@/lib/api/errors'
import { User } from '@/lib/api/users'
import { useUserStore } from '@/stores/users'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

type ResendInviteButtonProps = {
  user: User
}

export function ResendInviteButton({ user }: ResendInviteButtonProps) {
  const { t } = useTranslation('users')
  const resendInvite = useUserStore((s) => s.resendInvite)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(false)

  const handleClick = async () => {
    setFailed(false)
    setLoading(true)
    try {
      await resendInvite(user.id)
      toast.success(t('invite.resendSuccessToast'))
    } catch (err) {
      setFailed(true)
      const mapped = mapApiError(err, t('invite.resendErrorFallback'))
      toast.error(mapped.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      {failed && (
        <span role="alert" className="text-destructive text-xs">
          {t('invite.retry')}
        </span>
      )}
      <Button
        size="sm"
        variant="secondary"
        disabled={loading}
        onClick={handleClick}
      >
        {loading ? t('invite.resending') : t('invite.resendAction')}
      </Button>
    </>
  )
}
