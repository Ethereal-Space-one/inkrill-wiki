import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useViewerStore } from '@/features/viewer/viewer'
import { avatarUrl } from '@/lib/api/avatar'
import * as authAPI from '@/lib/api/auth'
import i18next from '@/lib/i18n'
import { DIALOG_SHORTCUTS_HELP } from '@/lib/registries'
import { useTranslation } from 'react-i18next'
import { redirectToExternal } from '@/lib/redirectToExternal'
import {
  createHotkeyDefinition,
  getShortcutDisplayLabel,
} from '@/lib/shortcuts/shortcutCatalog'
import { useAvatarStore } from '@/stores/avatar'
import { useConfigStore } from '@/stores/config'
import { useDialogsStore } from '@/stores/dialogs'
import { useHotKeysStore } from '@/stores/hotkeys'
import { useSessionStore } from '@/stores/session'
import { Heart } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useNavigate } from 'react-router'
import { RoleGuard } from './RoleGuard'

const isMacOS =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/.test(navigator.platform)
const shortcutsDialogHotkeyLabel = getShortcutDisplayLabel(
  'shortcuts.help.open',
  isMacOS,
)

export default function UserMenu({ showName = false }: { showName?: boolean }) {
  const { t } = useTranslation('auth')
  const [menuOpen, setMenuOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const upstreamProjectUrl = 'https://github.com/perber/leafwiki'
  const user = useSessionStore((s) => s.user)
  const logout = useSessionStore((s) => s.logout)
  const avatarVersion = useAvatarStore((s) => s.avatarVersion)
  const navigate = useNavigate()
  const openDialog = useDialogsStore((state) => state.openDialog)
  const authDisabled = useConfigStore((s) => s.authDisabled)
  const httpRemoteUserEnabled = useConfigStore((s) => s.httpRemoteUserEnabled)
  const registerHotkey = useHotKeysStore((state) => state.registerHotkey)
  const unregisterHotkey = useHotKeysStore((state) => state.unregisterHotkey)
  const logoutUrl = useConfigStore((s) => s.logoutUrl)
  const loginUrl = useConfigStore((s) => s.loginUrl)

  useEffect(() => {
    if (!authDisabled && !user) {
      return
    }

    const hotkey = createHotkeyDefinition('shortcuts.help.open', () => {
      const origin = document.activeElement
      openDialog(DIALOG_SHORTCUTS_HELP, {
        onCloseAutoFocus(event: Event) {
          if (
            !(origin instanceof HTMLElement) ||
            !origin.isConnected ||
            origin === document.body
          )
            return
          event.preventDefault()
          if (useDialogsStore.getState().isAnyDialogOpen()) return
          const tools = useViewerStore.getState().documentTools
          if (!tools?.focusEditor(origin)) origin.focus({ preventScroll: true })
        },
      })
    })

    registerHotkey(hotkey)
    return () => unregisterHotkey(hotkey)
  }, [authDisabled, openDialog, registerHotkey, unregisterHotkey, user])

  if (!user && !authDisabled) {
    return (
      <div className="user-menu">
        <Button
          size="sm"
          onClick={() =>
            loginUrl ? redirectToExternal(loginUrl) : navigate('/login')
          }
        >
          {t('login.loginButton')}
        </Button>
      </div>
    )
  }

  if (authDisabled) {
    return (
      <div className="user-menu">
        <span className="user-menu__not-logged-in">
          {t('login.publicEditor')}
        </span>
      </div>
    )
  }

  const handleLogout = async () => {
    if (httpRemoteUserEnabled && logoutUrl) {
      // Only the upstream identity provider can end a proxy session.
      authAPI.logout().catch(() => {})
      redirectToExternal(logoutUrl)
      return
    }
    if (signingOut) return
    setSigningOut(true)
    try {
      // A custom destination alone does not make the session proxy-managed.
      // Wait for local revocation so failures can be retried on this page.
      await logout()
      if (logoutUrl) redirectToExternal(logoutUrl)
      else navigate('/login')
    } catch {
      toast.error(t('userMenu.logoutFailed'))
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <div className="user-menu">
      <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          ref={trigger}
          tabIndex={0}
          className="user-menu__dropdown-trigger"
          aria-label={t('userMenu.account', { name: user?.username })}
        >
          <Avatar className="user-menu__avatar" data-testid="user-menu-avatar">
            {user && (
              <AvatarImage src={avatarUrl(user.id, avatarVersion)} alt="" />
            )}
            <AvatarFallback className="user-menu__avatar-fallback">
              {user?.username[0].toUpperCase()}
            </AvatarFallback>
          </Avatar>
          {showName && <span className="truncate">{user?.username}</span>}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align={showName ? 'start' : 'end'}
          className="print:hidden"
          onKeyDown={(event) => {
            // Radix menus normally consume Tab. Close this non-modal menu
            // and restore the trigger so keyboard navigation can continue.
            if (event.key === 'Tab') {
              event.preventDefault()
              setMenuOpen(false)
            }
          }}
        >
          <DropdownMenuItem
            className="cursor-pointer"
            onClick={() => navigate('/settings')}
            data-testid="user-menu-settings"
          >
            {t('userMenu.settings')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
            {t('userMenu.version', { version: __APP_VERSION__ })}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="cursor-pointer"
            onSelect={() =>
              openDialog(DIALOG_SHORTCUTS_HELP, {
                onCloseAutoFocus(event: Event) {
                  if (
                    !trigger.current ||
                    useDialogsStore.getState().isAnyDialogOpen()
                  )
                    return
                  event.preventDefault()
                  trigger.current.focus({ preventScroll: true })
                },
              })
            }
          >
            {i18next.t('shortcutsHelp.menuItem', { ns: 'viewer' })}
            <DropdownMenuShortcut>
              {shortcutsDialogHotkeyLabel}
            </DropdownMenuShortcut>
          </DropdownMenuItem>
          {(!httpRemoteUserEnabled || logoutUrl) && (
            <DropdownMenuItem
              className="cursor-pointer"
              disabled={signingOut}
              onClick={handleLogout}
              data-testid="user-menu-logout"
            >
              {t('userMenu.logout')}
            </DropdownMenuItem>
          )}
          <RoleGuard roles={['admin']}>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              asChild
              className="text-muted-foreground hover:text-foreground cursor-pointer gap-2"
            >
              <a
                href={upstreamProjectUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Heart className="size-3.5 shrink-0" />
                <span>{t('userMenu.upstreamProject')}</span>
              </a>
            </DropdownMenuItem>
          </RoleGuard>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
