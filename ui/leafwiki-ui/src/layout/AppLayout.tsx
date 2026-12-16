import { DialogManager } from '@/components/DialogManager'
import { HotKeyHandler } from '@/components/HotKeyHandler'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import UserMenu from '@/components/UserMenu'
import { BackupWarningIndicator } from '@/features/backup/BackupWarningIndicator'
import DesignToggle from '@/features/designtoggle/DesignToggle'
import { EditorTitleBar } from '@/features/editor/EditorTitleBar'
import { PageQuickSwitcherTrigger } from '@/features/page-switcher/PageQuickSwitcherTrigger'
import Progressbar from '@/features/progressbar/Progressbar'
import Sidebar from '@/features/sidebar/Sidebar'
import SettingsNav from '@/features/settings/SettingsNav'
import { Toolbar } from '@/features/toolbar/Toolbar'
import { withBasePath } from '@/lib/routePath'
import { SIDEBAR_OPEN_HOTKEYS } from '@/lib/shortcuts/shortcutCatalog'
import { useAppMode } from '@/lib/useAppMode'
import { useAutoCloseSidebarOnMobile } from '@/lib/useAutoCloseSidebarOnMobile'
import { useIsMobile } from '@/lib/useIsMobile'
import { useTrackLastWikiLocation } from '@/lib/useTrackLastWikiLocation'
import { cn } from '@/lib/utils'
import { useBrandingStore } from '@/stores/branding'
import { useLayoutPortalsStore } from '@/stores/layoutPortals'
import { useSidebarStore } from '@/stores/sidebar'
import { useTocPanelStore } from '@/stores/tocPanel'
import { MenuIcon } from 'lucide-react'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { SidebarFrame } from './SidebarFrame'

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation('viewer')
  const appMode = useAppMode()
  const [isEditor, setIsEditor] = useState(appMode === 'edit')

  useTrackLastWikiLocation()

  const sidebarVisible = useSidebarStore((s) => s.sidebarVisible)
  const setSidebarVisible = useSidebarStore((s) => s.setSidebarVisible)
  const tocPanelCollapsed = useTocPanelStore((s) => s.collapsed)
  const setSubheaderRoot = useLayoutPortalsStore((s) => s.setSubheaderRoot)
  const setTocPaneRoot = useLayoutPortalsStore((s) => s.setTocPaneRoot)
  const isMobile = useIsMobile()
  const isPrintCycleRef = useRef(false)
  const sidebarVisibleBeforePrintRef = useRef<boolean | null>(null)

  useAutoCloseSidebarOnMobile()

  const { siteName, logoFile, logoVersion } = useBrandingStore()

  const sidebarToggleRef = useRef<HTMLButtonElement>(null)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    // Update sidebar visibility on mobile change
    if (isMobile && !isPrintCycleRef.current) setSidebarVisible(false)
  }, [isMobile, setSidebarVisible])

  useEffect(() => {
    const handleBeforePrint = () => {
      isPrintCycleRef.current = true
      sidebarVisibleBeforePrintRef.current = sidebarVisible
    }

    const handleAfterPrint = () => {
      const sidebarVisibleBeforePrint = sidebarVisibleBeforePrintRef.current

      if (sidebarVisibleBeforePrint !== null) {
        setSidebarVisible(sidebarVisibleBeforePrint)
      }

      sidebarVisibleBeforePrintRef.current = null

      requestAnimationFrame(() => {
        isPrintCycleRef.current = false
      })
    }

    window.addEventListener('beforeprint', handleBeforePrint)
    window.addEventListener('afterprint', handleAfterPrint)

    return () => {
      window.removeEventListener('beforeprint', handleBeforePrint)
      window.removeEventListener('afterprint', handleAfterPrint)
    }
  }, [setSidebarVisible, sidebarVisible])

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setIsEditor(appMode === 'edit')
    })
    return () => cancelAnimationFrame(frame)
  }, [appMode])

  // The subheader is a sibling of #scroll-container, not a child, so a
  // space-taking (classic) scrollbar narrows <main> but not the subheader:
  // its inner row then centers half a scrollbar to the right of the article.
  // Expose the scrollbar width as a custom property; the subheader reserves it
  // as a transparent right border (see .page-viewer__subheader in index.css).
  useLayoutEffect(() => {
    const el = scrollContainerRef.current
    if (!el) return

    const syncScrollbarWidth = () => {
      const scrollbarWidth = el.offsetWidth - el.clientWidth
      document.documentElement.style.setProperty(
        '--content-scrollbar-width',
        `${scrollbarWidth}px`,
      )
    }

    syncScrollbarWidth()

    // A scrollbar that appears or disappears changes the container's content
    // box, so observing the container catches navigation to a longer page, a
    // sidebar resize and a window resize alike. jsdom has no ResizeObserver;
    // the one-shot sync above still covers the mount case there.
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(syncScrollbarWidth)
    observer?.observe(el)

    return () => {
      observer?.disconnect()
      document.documentElement.style.removeProperty('--content-scrollbar-width')
    }
  }, [])

  const mainContainerStyle = !isEditor
    ? 'app-layout__main-content-area-viewer'
    : 'app-layout__main-content-area-editor'

  return (
    <TooltipProvider delayDuration={300}>
      <Progressbar />
      <HotKeyHandler />
      <DialogManager />
      {/* Header */}
      <header className="app-layout__header">
        <div className="app-layout__header-inner">
          <div className="app-layout__sidebar-toggle-container">
            {/* Sidebar Toggle Button */}
            <Button
              variant={'outline'}
              className="app-layout__sidebar-toggle-button"
              onClick={() => setSidebarVisible(!sidebarVisible)}
              aria-label={t('layout.toggleSidebar')}
              ref={sidebarToggleRef}
              aria-controls="sidebar-container"
              data-allow-hotkeys={SIDEBAR_OPEN_HOTKEYS}
              aria-expanded={sidebarVisible}
              data-testid="sidebar-toggle-button"
            >
              <MenuIcon className="app-layout__sidebar-toggle-button-icon" />
            </Button>
          </div>
          <div className="app-layout__logo-n-title">
            <h2>
              <Link to="/" aria-label={siteName}>
                {logoFile ? (
                  <img
                    src={`${withBasePath(`/branding/${logoFile}`)}?v=${logoVersion}`}
                    alt={siteName}
                    className="app-layout__logo-image"
                  />
                ) : (
                  <img
                    src={withBasePath('/favicon.svg')}
                    alt=""
                    className="app-layout__logo-image"
                  />
                )}{' '}
                <span className="app-layout__site-name max-md:hidden">
                  {siteName}
                </span>
              </Link>
            </h2>
          </div>
          <div className="app-layout__editor-title-bar-container">
            <EditorTitleBar />
          </div>
          <div className="app-layout__editor-toolbar-container">
            <PageQuickSwitcherTrigger />
            <DesignToggle />
            <Toolbar />
            <BackupWarningIndicator />
            <UserMenu />
          </div>
        </div>
      </header>
      <div className="app-layout__header-spacer" />
      <div className="app-layout__content-wrapper">
        <SidebarFrame
          isMobile={isMobile}
          visible={sidebarVisible}
          toggleRef={sidebarToggleRef}
        >
          {appMode === 'settings' ? <SettingsNav /> : <Sidebar />}
        </SidebarFrame>

        {/* Overlay for mobile sidebar */}
        {isMobile && sidebarVisible && (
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
        <div className="app-layout__main-column">
          <div
            id="app-subheader-root"
            ref={setSubheaderRoot}
            className="app-layout__subheader-root"
          />
          <div
            id="scroll-container"
            ref={scrollContainerRef}
            className={`app-layout__content-row custom-scrollbar${isMobile && sidebarVisible ? 'overflow-hidden' : ''}`}
          >
            {/* Main content area */}
            <main
              className={`${mainContainerStyle} app-layout__main-content-area`}
            >
              {children}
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
    </TooltipProvider>
  )
}
