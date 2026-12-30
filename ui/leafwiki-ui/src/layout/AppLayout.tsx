import { DialogManager } from '@/components/DialogManager'
import { HotKeyHandler } from '@/components/HotKeyHandler'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import { CommentInbox } from '@/features/comments/CommentInbox'
import UserMenu from '@/components/UserMenu'
import { BackupWarningIndicator } from '@/features/backup/BackupWarningIndicator'
import { useSiteLogo } from '@/features/branding/useSiteLogo'
import DesignToggle from '@/features/designtoggle/DesignToggle'
import { EditorTitleBar } from '@/features/editor/EditorTitleBar'
import { PageQuickSwitcherTrigger } from '@/features/page-switcher/PageQuickSwitcherTrigger'
import { usePageQuickSwitcher } from '@/features/page-switcher/usePageQuickSwitcher'
import Progressbar from '@/features/progressbar/Progressbar'
import Sidebar from '@/features/sidebar/Sidebar'
import SettingsNav from '@/features/settings/SettingsNav'
import { Toolbar } from '@/features/toolbar/Toolbar'
import { SIDEBAR_OPEN_HOTKEYS } from '@/lib/shortcuts/shortcutCatalog'
import { useAppMode } from '@/lib/useAppMode'
import { useAutoCloseSidebarOnMobile } from '@/lib/useAutoCloseSidebarOnMobile'
import { useIsMobile } from '@/lib/useIsMobile'
import { useTrackLastWikiLocation } from '@/lib/useTrackLastWikiLocation'
import { cn } from '@/lib/utils'
import { useLayoutPortalsStore } from '@/stores/layoutPortals'
import { useSidebarStore } from '@/stores/sidebar'
import { useTocPanelStore } from '@/stores/tocPanel'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router'
import { DocumentBar, useBarDensity } from './documentBar'
import { SidebarFrame } from './SidebarFrame'

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation('viewer')
  const appMode = useAppMode()
  const { pathname } = useLocation()
  const inSettings = appMode === 'settings'
  const [isEditor, setIsEditor] = useState(appMode === 'edit')

  useTrackLastWikiLocation()
  usePageQuickSwitcher()

  const documentFocused = useLayoutPortalsStore((s) => s.documentFocused)
  const sidebarVisible = useSidebarStore((s) => s.sidebarVisible)
  const setSidebarVisible = useSidebarStore((s) => s.setSidebarVisible)
  const tocPanelCollapsed = useTocPanelStore((s) => s.collapsed)
  const setSubheaderRoot = useLayoutPortalsStore((s) => s.setSubheaderRoot)
  const setTocPaneRoot = useLayoutPortalsStore((s) => s.setTocPaneRoot)
  const isMobile = useIsMobile()
  useAutoCloseSidebarOnMobile(isMobile)
  const drawerOpen =
    !inSettings && isMobile && sidebarVisible && !documentFocused

  const { siteName, logo } = useSiteLogo()
  const library = appMode === 'view'
  const docked = library && !isMobile && sidebarVisible
  const brand = (
    <div className="app-layout__logo-n-title">
      <h2>
        <Link to="/" aria-label={siteName} title={siteName}>
          <img key={logo.src} {...logo} className="app-layout__logo-image" />
          <span className="app-layout__site-name">{siteName}</span>
        </Link>
      </h2>
    </div>
  )

  const header = useRef<HTMLDivElement>(null)
  const setFindRoot = useLayoutPortalsStore((s) => s.setFindRoot)
  const density = useBarDensity(header)
  const sidebarToggleRef = useRef<HTMLButtonElement>(null)
  const mainRef = useRef<HTMLElement>(null)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)

  // Sections share the same scroller, but each should open at its heading.
  useLayoutEffect(() => {
    if (inSettings && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0
    }
  }, [inSettings, pathname])

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setIsEditor(appMode === 'edit')
    })
    return () => cancelAnimationFrame(frame)
  }, [appMode])

  const mainContainerStyle = !isEditor
    ? 'app-layout__main-content-area-viewer'
    : 'app-layout__main-content-area-editor'

  return (
    <TooltipProvider delayDuration={300}>
      <Progressbar />
      <HotKeyHandler />
      <DialogManager />
      <div
        className="app-layout__workspace"
        data-library={library || undefined}
        data-docked={docked || undefined}
        data-focused={documentFocused || undefined}
      >
        {!drawerOpen && (
          <button
            type="button"
            className="app-layout__skip"
            onClick={() => mainRef.current?.focus({ preventScroll: true })}
          >
            {t('layout.skipToContent')}
          </button>
        )}
        <header
          className="app-layout__header"
          data-document-focused={documentFocused || undefined}
        >
          <div
            className="app-layout__header-inner"
            data-mode={appMode}
            ref={header}
            data-drawer={drawerOpen || undefined}
          >
            <div className="app-layout__home">
              {!inSettings && (
                <div className="app-layout__sidebar-toggle-container">
                  {/* Sidebar Toggle Button */}
                  <Button
                    variant="ghost"
                    className="app-layout__sidebar-toggle-button"
                    onClick={() => setSidebarVisible(!sidebarVisible)}
                    aria-label={t('layout.toggleSidebar')}
                    ref={sidebarToggleRef}
                    aria-controls="sidebar-container"
                    data-allow-hotkeys={SIDEBAR_OPEN_HOTKEYS}
                    aria-expanded={sidebarVisible}
                    data-testid="sidebar-toggle-button"
                  >
                    {sidebarVisible ? (
                      <PanelLeftClose aria-hidden />
                    ) : (
                      <PanelLeftOpen aria-hidden />
                    )}
                  </Button>
                </div>
              )}
              {!docked && brand}
            </div>
            <div className="app-layout__editor-title-bar-container">
              {library && !sidebarVisible && <PageQuickSwitcherTrigger />}
              <EditorTitleBar />
              {library && (
                <div
                  className="app-layout__document-bar app-layout__subheader-root"
                  id="app-subheader-root"
                  ref={setSubheaderRoot}
                  inert={drawerOpen}
                />
              )}
            </div>
            <div className="app-layout__editor-toolbar-container">
              <div className="app-layout__page-actions">
                {!docked && <DesignToggle />}
                <Toolbar
                  compact={documentFocused || (library && density !== 'full')}
                />
              </div>
              <BackupWarningIndicator />
              {!docked && <CommentInbox />}
              {!docked && <UserMenu />}
            </div>
          </div>
        </header>
        <div className="app-layout__header-spacer" />
        <div
          className={cn(
            'app-layout__content-wrapper',
            inSettings && isMobile && 'flex-col',
          )}
          data-document-focused={documentFocused || undefined}
        >
          {inSettings ? (
            <SettingsNav mobile={isMobile} />
          ) : (
            <SidebarFrame
              isMobile={isMobile}
              visible={sidebarVisible && !documentFocused}
              toggleRef={sidebarToggleRef}
            >
              <Sidebar
                brand={docked && brand}
                search={
                  library && sidebarVisible && <PageQuickSwitcherTrigger />
                }
                account={
                  docked && (
                    <>
                      <UserMenu showName />
                      <CommentInbox />
                      <DesignToggle />
                    </>
                  )
                }
              />
            </SidebarFrame>
          )}

          {/* Overlay for mobile sidebar */}
          {drawerOpen && (
            <button
              type="button"
              className="app-layout__sidebar-overlay-mobile"
              onClick={() => {
                setSidebarVisible(false)
                sidebarToggleRef.current?.focus({ preventScroll: true })
              }}
              aria-label={t('layout.closeSidebar')}
            />
          )}
          <div className="app-layout__main-column" inert={drawerOpen}>
            <div ref={setFindRoot} className="app-layout__find-root" />
            <div
              id="scroll-container"
              ref={scrollContainerRef}
              className={cn(
                'app-layout__content-row custom-scrollbar',
                drawerOpen && 'overflow-hidden',
              )}
            >
              {/* Main content area */}
              <main
                ref={mainRef}
                tabIndex={-1}
                className={`${mainContainerStyle} app-layout__main-content-area`}
              >
                <DocumentBar.Provider value={density}>
                  {children}
                </DocumentBar.Provider>
              </main>
              <div
                id="app-toc-pane-root"
                ref={setTocPaneRoot}
                className={cn(
                  'app-layout__toc-pane',
                  tocPanelCollapsed && 'app-layout__toc-pane--collapsed',
                )}
              />
            </div>
          </div>
        </div>
      </div>
    </TooltipProvider>
  )
}
