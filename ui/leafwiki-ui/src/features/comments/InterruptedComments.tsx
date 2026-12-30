import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { sessionMatches } from '../editor/editorSession'

import { interruptedComments, remove } from './interrupted'

export function InterruptedComments({
  scope,
  userId,
  active,
}: {
  scope: string
  userId: string
  active: string
}) {
  const { t } = useTranslation('editor')
  const [pending, setPending] = useState(() =>
    interruptedComments(scope, active),
  )
  const [discard, setDiscard] = useState<string>()
  if (!pending.length || !sessionMatches(userId)) return null
  return (
    <section className="comment-hint space-y-2" data-testid="comment-recovery">
      <p>{t('comments.recovery')}</p>
      {pending.map(([key, text]) => (
        <div key={key}>
          <Textarea
            rows={2}
            readOnly
            value={text}
            onFocus={(e) => e.target.select()}
            aria-label={t('comments.recovery')}
            data-testid="comment-recovery-body"
          />
          <div className="comment-actions">
            {discard === key ? (
              <>
                <span>{t('comments.discardConfirm')}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setDiscard(undefined)}
                >
                  {t('comments.cancel')}
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  data-testid="comment-recovery-confirm"
                  onClick={() => {
                    if (!sessionMatches(userId)) return
                    remove(key)
                    setPending(pending.filter(([id]) => id !== key))
                    setDiscard(undefined)
                  }}
                >
                  {t('comments.discard')}
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                data-testid="comment-recovery-discard"
                onClick={() => setDiscard(key)}
              >
                {t('comments.discard')}
              </Button>
            )}
          </div>
        </div>
      ))}
    </section>
  )
}
