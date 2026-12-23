import { Suspense, useEffect, useState } from 'react'

import { dialogRegistry } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'

export function DialogManager() {
  const active = useDialogsStore()

  // Keep the last non-null dialog in the render tree so Radix UI Presence
  // can play the exit animation before the component unmounts.
  // BaseDialog derives open={store.dialogType === ownType}, so it gets
  // open=false and Radix handles the fade-out.
  const [retained, setRetained] = useState(active)

  useEffect(() => {
    if (active.dialogType !== null) {
      setRetained(active)
      return
    }
    const timeoutId = setTimeout(() => setRetained(active), 200)
    return () => clearTimeout(timeoutId)
  }, [active])

  // Only a closing dialog may reuse the previous instance. A rapid reopen
  // must mount with the new props, even if its type and target are unchanged.
  const { dialogType, dialogProps, instanceId } =
    active.dialogType === null ? retained : active
  if (dialogType === null) return null
  return (
    <Suspense key={instanceId} fallback={null}>
      {dialogRegistry.getDialog(dialogType)?.render({ ...dialogProps })}
    </Suspense>
  )
}
