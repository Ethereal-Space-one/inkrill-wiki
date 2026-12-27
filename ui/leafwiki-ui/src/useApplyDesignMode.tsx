import { useDesignModeStore } from '@/features/designtoggle/designmode'
import { useLayoutEffect, useSyncExternalStore } from 'react'

function systemTheme() {
  if (typeof window === 'undefined') return
  return window.matchMedia?.('(prefers-color-scheme: light)')
}

function subscribe(onChange: () => void) {
  const query = systemTheme()
  query?.addEventListener('change', onChange)
  return () => query?.removeEventListener('change', onChange)
}

function ignoreChanges() {
  return () => {}
}

function prefersLight() {
  return systemTheme()?.matches ?? true
}

export function useResolvedDesignMode() {
  const mode = useDesignModeStore((s) => s.mode)
  const light = useSyncExternalStore(
    mode === 'system' ? subscribe : ignoreChanges,
    mode === 'system' ? prefersLight : () => mode === 'light',
    () => true,
  )
  return light ? 'light' : 'dark'
}

export default function useApplyDesignMode(userId: string | null) {
  useLayoutEffect(() => {
    useDesignModeStore.getState().loadMode(userId)
  }, [userId])
  const mode = useResolvedDesignMode()
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', mode === 'dark')
  }, [mode])
  return mode
}
