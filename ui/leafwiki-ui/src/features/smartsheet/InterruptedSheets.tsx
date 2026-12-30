import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { sessionGuard } from '@/lib/api/browserSession'
import { sessionMatches } from '../editor/editorSession'
import { clearInterrupted, interruptedSheets, type Owner } from './interrupted'
import { downloadDraft } from './exports'

export function InterruptedSheets(owner: Owner) {
  const { t } = useTranslation('editor')
  const [currentSession] = useState(sessionGuard)
  const ownsDraft = () => currentSession() && sessionMatches(owner.userId)
  const [pending, setPending] = useState(() =>
    ownsDraft() ? interruptedSheets(owner) : [],
  )
  const [discard, setDiscard] = useState<string>()
  if (!pending.length) return null
  return (
    <aside
      className="bg-surface-alt my-3 space-y-1 rounded-lg p-3 text-sm"
      data-testid="sheet-recovery"
    >
      <p>{t('smartSheet.recovery')}</p>
      {pending.map(({ key, text, name }) => (
        <div className="flex flex-wrap items-center gap-1" key={key}>
          <strong className="me-auto break-all">
            {name || t('smartSheet.label')}
          </strong>
          {discard === key ? (
            <>
              <span>{t('smartSheet.discard')}</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDiscard(undefined)}
              >
                {t('structured.cancel')}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                data-testid="sheet-recovery-confirm"
                onClick={() => {
                  if (!ownsDraft()) return
                  clearInterrupted(key)
                  setPending(pending.filter((item) => item.key !== key))
                  setDiscard(undefined)
                }}
              >
                {t('comments.discard')}
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                data-testid="sheet-recovery-download"
                onClick={() => {
                  if (!ownsDraft()) return
                  try {
                    downloadDraft(text)
                  } catch {
                    toast.error(t('smartSheet.exportFailed'))
                  }
                }}
              >
                {t('smartSheet.draft')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                data-testid="sheet-recovery-discard"
                onClick={() => setDiscard(key)}
              >
                {t('comments.discard')}
              </Button>
            </>
          )}
        </div>
      ))}
    </aside>
  )
}
