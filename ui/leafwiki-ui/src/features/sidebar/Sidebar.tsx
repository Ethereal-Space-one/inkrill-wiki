import ScrollableContainer from '@/components/ScrollableContainer'
import { TooltipWrapper } from '@/components/TooltipWrapper'
import {
  panelItemRegistry,
  SIDEBAR_SEARCH_PANEL_ID,
  SIDEBAR_TREE_PANEL_ID,
} from '@/lib/registries'
import {
  createHotkeyDefinition,
  SIDEBAR_OPEN_HOTKEYS,
} from '@/lib/shortcuts/shortcutCatalog'
import { useAppMode } from '@/lib/useAppMode'
import { useHotKeysStore } from '@/stores/hotkeys'
import { useLayoutPortalsStore } from '@/stores/layoutPortals'
import { useSidebarStore } from '@/stores/sidebar'
import {
  JSX,
  type ReactNode,
  Suspense,
  useEffect,
  useMemo,
  useReducer,
  useRef,
} from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'

const registeredItems = panelItemRegistry.getAllItems()
const sidebarShortcutIds: Partial<
  Record<string, 'sidebar.explorer.open' | 'sidebar.search.open'>
> = {
  [SIDEBAR_TREE_PANEL_ID]: 'sidebar.explorer.open',
  [SIDEBAR_SEARCH_PANEL_ID]: 'sidebar.search.open',
}

export default function Sidebar({
  brand,
  search,
  account,
}: {
  brand?: ReactNode
  search?: ReactNode
  account?: ReactNode
} = {}) {
  // Panel item labels are resolved lazily (see PanelItem.label); re-rendering
  // on language change keeps them in sync with the app-wide default language.
  const { i18n, t } = useTranslation('viewer')
  const documentFocused = useLayoutPortalsStore((s) => s.documentFocused)
  const appMode = useAppMode()
  const sidebarVisible = useSidebarStore((s) => s.sidebarVisible)
  const sidebarMode = useSidebarStore((state) => state.sidebarMode)
  const setSidebarMode = useSidebarStore((state) => state.setSidebarMode)
  const setSidebarVisible = useSidebarStore((state) => state.setSidebarVisible)
  const requestSearchFocus = useSidebarStore(
    (state) => state.requestSearchFocus,
  )

  const items = useMemo(
    () =>
      registeredItems.filter((item) => {
        if (item.modes && !item.modes.includes(appMode)) return false
        if (item.isEnabled && !item.isEnabled()) return false
        return true
      }),
    [appMode],
  )

  const tabs: { id: string; label: string; icon: () => JSX.Element }[] =
    useMemo(
      () =>
        items.map((item) => ({
          id: item.id,
          label: item.label(),
          icon: item.icon,
        })),
      // item.label() reads from the global i18n instance, so it must be
      // recomputed on language change even though i18n.language isn't
      // referenced directly in the callback.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [items, i18n.language],
    )

  useEffect(() => {
    if (items.length === 0) return

    const hasActiveItem = items.some((item) => item.id === sidebarMode)
    if (!hasActiveItem) {
      setSidebarMode(items[0].id)
    }
  }, [items, setSidebarMode, sidebarMode])

  // add hotkeys for each tab
  const registerHotkey = useHotKeysStore((s) => s.registerHotkey)
  const unregisterHotkey = useHotKeysStore((s) => s.unregisterHotkey)

  // Focus mode hides the panel without changing its saved mode or visibility.
  // Handle each explicit shortcut after the frame has dropped its inert flag.
  const treeTab = useRef<HTMLButtonElement>(null)
  const [treeFocusRequest, requestTreeFocus] = useReducer((id) => id + 1, 0)
  useEffect(() => {
    if (treeFocusRequest) treeTab.current?.focus({ preventScroll: true })
  }, [treeFocusRequest])

  // Create stable action functions outside of the map using useMemo
  // This prevents actions from being recreated on every render
  const actions = useMemo(() => {
    const actionMap = new Map<string, () => void>()
    items.forEach((item) => {
      actionMap.set(item.id, () => {
        const state = useSidebarStore.getState()
        const alreadyActive =
          state.sidebarVisible && state.sidebarMode === item.id
        if (!state.sidebarVisible) setSidebarVisible(true)
        if (state.sidebarMode !== item.id) setSidebarMode(item.id)
        if (item.id === SIDEBAR_TREE_PANEL_ID) {
          useLayoutPortalsStore.setState({ documentFocused: false })
          requestTreeFocus()
        } else if (alreadyActive && item.id === SIDEBAR_SEARCH_PANEL_ID) {
          requestSearchFocus()
        }
      })
    })
    return actionMap
  }, [items, setSidebarMode, setSidebarVisible, requestSearchFocus])

  // Memoize hotkey definitions using the stable actions
  const hotKeyDefs = useMemo(
    () =>
      items
        .map((item) => {
          const shortcutId = sidebarShortcutIds[item.id]
          if (!shortcutId) return null

          return createHotkeyDefinition(shortcutId, actions.get(item.id)!)
        })
        .filter(Boolean) as {
        keyCombo: string
        enabled: boolean
        action: () => void
        mode: string[]
      }[],
    [items, actions],
  )

  useEffect(() => {
    hotKeyDefs.forEach((hotKeyDef) => {
      registerHotkey(hotKeyDef)
    })
    return () => {
      hotKeyDefs.forEach((hotKeyDef) => {
        unregisterHotkey(hotKeyDef)
      })
    }
  }, [hotKeyDefs, registerHotkey, unregisterHotkey])

  return (
    <aside
      key={'sidebar'}
      data-testid="sidebar"
      id="sidebar"
      className="sidebar"
      data-library={appMode === 'view' || undefined}
    >
      {/*
        The actual width is controlled by the parent container (AppLayout)
        so this element just stretches to full width.
      */}
      <div className="sidebar__inner">
        {brand && <div className="sidebar__brand">{brand}</div>}
        {tabs.length > 0 ? (
          <div className="sidebar__tabs">
            {search}
            <div className="sidebar__tabs-list">
              {tabs.map((tab) => (
                <TooltipWrapper
                  label={
                    appMode === 'view' && tab.id === SIDEBAR_SEARCH_PANEL_ID
                      ? t('pageSwitcher.advanced')
                      : tab.label
                  }
                  key={tab.id}
                  parentClassName="min-w-0 flex-1"
                >
                  <button
                    ref={tab.id === SIDEBAR_TREE_PANEL_ID ? treeTab : undefined}
                    data-allow-hotkeys={SIDEBAR_OPEN_HOTKEYS}
                    data-testid={`sidebar-${tab.id}-tab-button`}
                    type="button"
                    aria-label={
                      appMode === 'view' && tab.id === SIDEBAR_SEARCH_PANEL_ID
                        ? t('pageSwitcher.advanced')
                        : tab.label
                    }
                    aria-pressed={sidebarMode === tab.id}
                    onClick={() => {
                      if (
                        tab.id === SIDEBAR_SEARCH_PANEL_ID &&
                        sidebarMode === tab.id
                      )
                        requestSearchFocus()
                      setSidebarMode(tab.id)
                    }}
                    className={`sidebar__tab-button ${
                      sidebarMode === tab.id
                        ? 'sidebar__tab-button--active'
                        : 'sidebar__tab-button--inactive'
                    }`}
                  >
                    {appMode === 'view' &&
                    tab.id === SIDEBAR_SEARCH_PANEL_ID ? (
                      <SlidersHorizontal size={16} aria-hidden />
                    ) : (
                      tab.icon()
                    )}{' '}
                    {appMode !== 'view' && (
                      <span className="truncate">{tab.label}</span>
                    )}
                  </button>
                </TooltipWrapper>
              ))}
            </div>
          </div>
        ) : null}
        <div className={`sidebar__content`}>
          {items.map((item) => (
            <ScrollableContainer
              key={item.id}
              tree={item.id === SIDEBAR_TREE_PANEL_ID}
              hidden={sidebarMode !== item.id}
            >
              <Suspense fallback={null}>
                {item.render({
                  active:
                    sidebarVisible &&
                    sidebarMode === item.id &&
                    (item.id !== SIDEBAR_TREE_PANEL_ID || !documentFocused),
                })}
              </Suspense>
            </ScrollableContainer>
          ))}
        </div>
        {account && <div className="sidebar__account">{account}</div>}
      </div>
    </aside>
  )
}
