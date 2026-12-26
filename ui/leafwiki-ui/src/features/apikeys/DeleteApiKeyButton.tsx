import { Button } from '@/components/ui/button'
import type { ApiKey } from '@/lib/api/apikeys'
import { DIALOG_DELETE_API_KEY_CONFIRMATION } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'
import { useTranslation } from 'react-i18next'

type DeleteApiKeyButtonProps = {
  apiKey: ApiKey
}

export function DeleteApiKeyButton({ apiKey }: DeleteApiKeyButtonProps) {
  const { t } = useTranslation('apikeys')
  const openDialog = useDialogsStore((s) => s.openDialog)

  return (
    <Button
      id={'key-action-' + apiKey.id}
      size="sm"
      variant="ghost"
      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
      onClick={() =>
        openDialog(DIALOG_DELETE_API_KEY_CONFIRMATION, {
          apiKeyId: apiKey.id,
          apiKeyName: apiKey.name,
          apiKeyPrefix: apiKey.prefix,
        })
      }
    >
      {t('delete.button')}
    </Button>
  )
}
