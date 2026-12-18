import { Button } from '@/components/ui/button'
import Page404 from '@/components/Page404'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { mapApiError, asApiLocalizedError } from '@/lib/api/errors'
import { createNavigationVisitState } from '@/lib/navigationVisit'
import { buildBrowserEditUrl, buildEditUrl } from '@/lib/routePath'
import { DIALOG_ASSET_MANAGER, DIALOG_LINK_INSERT } from '@/lib/registries'
import { getWikiTargetRoutePath } from '@/lib/wikiPath'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import { useEditorStore } from '@/stores/editor'
import { useSessionStore } from '@/stores/session'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import type { DocumentEditorHandle, EditorAssetKind } from './documentEditor'
import { watchEditorSession } from './editorSession'
import { ConflictReview } from './ConflictReview'
import { DraftRecovery } from './DraftRecovery'
import { EditorModeSurface } from './EditorModeSurface'
import { DocumentHistory, type DocumentHistoryBridge } from './documentHistory'
import {
  markdownEditorMode,
  sourceEditorMode,
  useEditorModes,
} from './editorModes'
import { PageFrontmatterPanel } from './PageFrontmatterPanel'
import { usePageEditorStore } from './pageEditorStore'
import { isDirtyState } from './pageEditorStore'
import { useAutoSave } from './useAutoSave'
import useNavigationGuard from './useNavigationGuard'
import { useToolbarActions } from './useToolbarActions'

type EditorVisit = { pathname: string; userId: string }
type SourceSelection = EditorVisit & { from: number; to: number }

export default function PageEditor() {
  const { t } = useTranslation('editor')
  const { '*': path } = useParams()

  const { pathname } = useLocation()
  const navigate = useNavigate()
  const editorRef = useRef<DocumentEditorHandle>(null)
  const focusOnConnect = useRef<'history' | 'mode' | null>(null)
  const [historyRevision, setHistoryRevision] = useState(0)
  const sourceSelection = useRef<SourceSelection | null>(null)
  const [sourceVisit, setSourceVisit] = useState<EditorVisit | null>(null)
  const isRenamingAsset = useRef(false)
  const modes = useEditorModes()
  const userId = useSessionStore((state) => state.user?.id ?? 'local')
  const preferredMode = useEditorStore((state) => state.modeByUser[userId])
  const rememberMode = useEditorStore((state) => state.rememberMode)
  const editingSourceTemporarily =
    sourceVisit?.pathname === pathname && sourceVisit.userId === userId
  const mode = editingSourceTemporarily
    ? sourceEditorMode
    : (modes.find(({ id }) => id === preferredMode) ?? sourceEditorMode)
  const skipNavigationGuardRef = useRef(false)
  const openDialog = useDialogsStore((s) => s.openDialog)
  const reloadTree = useTreeStore((s) => s.reloadTree)
  const savePage = usePageEditorStore((s) => s.savePage)
  const review = usePageEditorStore((s) => s.review)
  const [comparing, setComparing] = useState(false)
  const setContent = usePageEditorStore((s) => s.setContent)
  const setTags = usePageEditorStore((s) => s.setTags)
  const setFrontmatterFields = usePageEditorStore((s) => s.setFrontmatterFields)
  const loadPageData = usePageEditorStore((s) => s.loadPageData)
  const initialPage = usePageEditorStore((s) => s.initialPage) // contains the initial page data when loaded
  const tags = usePageEditorStore((s) => s.tags)
  const frontmatterFields = usePageEditorStore((s) => s.frontmatterFields)
  const frontmatterUnsupported = usePageEditorStore(
    (s) => s.frontmatterUnsupported,
  )
  const frontmatterErrors = usePageEditorStore((s) => s.frontmatterErrors)
  const notFound = usePageEditorStore((s) => s.notFound)
  const error = usePageEditorStore((s) => s.error)
  const openNode = useTreeStore((s) => s.openNode)
  const dirty = usePageEditorStore(isDirtyState)

  // The original loaded page, unlike its saved version, identifies this visit.
  const historyVisit = useMemo(
    () => ({
      page: initialPage,
      user: userId,
      timeline: new DocumentHistory(),
    }),
    [initialPage, userId],
  )
  const documentHistory = historyVisit.timeline
  const historyBridge = useMemo<DocumentHistoryBridge>(
    () => ({
      canRestore: (direction) => documentHistory.canRestore(direction),
      clearRedo: () => documentHistory.clearRedo(),
      restore(direction) {
        const state = usePageEditorStore.getState()
        if (
          state.initialPage !== historyVisit.page ||
          (useSessionStore.getState().user?.id ?? 'local') !==
            historyVisit.user ||
          editorRef.current?.isComposing?.()
        )
          return false
        const next = documentHistory.restore(
          direction,
          state.content,
          editorRef.current?.captureHistory?.(),
        )
        if (next === undefined) return false
        focusOnConnect.current = 'history'
        setContent(next)
        setHistoryRevision((revision) => revision + 1)
        return true
      },
    }),
    [documentHistory, historyVisit.page, historyVisit.user, setContent],
  )

  // Auto-save hook — must be called unconditionally
  useAutoSave()

  // Shows Unsaved Changes Dialog when navigating away with dirty state
  useNavigationGuard({
    when: () => dirty && !skipNavigationGuardRef.current,
    onNavigate: async () => {
      await reloadTree()
    },
  })

  // Load page data when path changes
  useEffect(() => {
    if (!path) return
    loadPageData(path)
  }, [path, loadPageData, userId])

  useEffect(() => {
    skipNavigationGuardRef.current = false
    setSourceVisit(null)
    setComparing(false)
    sourceSelection.current = null
  }, [pathname, userId])

  useEffect(
    () =>
      watchEditorSession(userId, () => {
        // Synchronously unmount the editor and flush only its local draft before
        // the browser starts a new request with the other account's cookies.
        flushSync(() => usePageEditorStore.getState().resetEditorState())
        window.location.reload()
      }),
    [userId],
  )

  // Open node
  useEffect(() => {
    if (!initialPage?.id) return
    openNode(initialPage.id)
  }, [openNode, initialPage?.id])

  // Reset the editor store on unmount so stale `page` data (and thus
  // currentEditorPageId reads elsewhere) doesn't outlive the editor session.
  // Declared after useAutoSave() so its cleanup runs after useAutoSave's own
  // unmount cleanup, which may synchronously kick off a flush save that reads
  // store state before it's cleared here.
  useEffect(() => {
    return () => {
      usePageEditorStore.getState().resetEditorState()
    }
  }, [])

  // callbacks to save / close
  const handleSave = useCallback(() => {
    if (editorRef.current?.isComposing?.()) return
    const beforeSave = usePageEditorStore.getState()
    if (beforeSave.review === 'conflict' && isDirtyState(beforeSave)) {
      setComparing(true)
      return
    }
    savePage()
      .then(async (page) => {
        if (
          page &&
          usePageEditorStore.getState().initialPage === beforeSave.initialPage
        ) {
          window.history.replaceState(
            null,
            '',
            buildBrowserEditUrl(`/${page?.path}`),
          )
          toast.success(t('pageEditor.savedToast'))
        }
      })
      .catch((err) => {
        const current = usePageEditorStore.getState()
        if (
          beforeSave.page?.frontmatterFields &&
          current.initialPage === beforeSave.initialPage &&
          current.page?.id === beforeSave.page.id &&
          current.page.path !== beforeSave.page.path
        ) {
          window.history.replaceState(
            null,
            '',
            buildBrowserEditUrl(`/${current.page.path}`),
          )
        }
        const localized = asApiLocalizedError(err)
        if (current.initialPage !== beforeSave.initialPage) return
        if (localized?.code === 'page_version_conflict') {
          setComparing(true)
        } else {
          const mapped = mapApiError(err, t('pageEditor.saveErrorFallback'))
          toast.error(mapped.message)
        }
      })
  }, [savePage, t])

  const handleClose = useCallback(() => {
    const state = usePageEditorStore.getState()
    const currentPage = state.page
    const hasUnsavedChanges = isDirtyState(state)

    if (!hasUnsavedChanges) {
      // Saving updates the editor store before React finishes re-rendering.
      // Skip the blocker for this close action when the latest store snapshot
      // is already clean.
      skipNavigationGuardRef.current = true
    }

    if (currentPage?.path) {
      navigate(`/${currentPage.path}`, {
        state: createNavigationVisitState(),
      })
    } else {
      navigate('/', { state: createNavigationVisitState() })
    }
  }, [navigate])

  const openLinkDialog = useCallback(() => {
    const origin = editorRef.current
    if (!origin) return
    openDialog(DIALOG_LINK_INSERT, {
      selectedText: origin.getSelectedText(),
      selectedHref: origin.getSelectedLinkHref?.(),
      onInsertLink: (text: string, href: string) => {
        if (editorRef.current === origin) origin.insertLink(text, href)
      },
      onCloseFocus: () => {
        if (editorRef.current === origin) origin.focus()
      },
    })
  }, [openDialog])

  const openAssetPicker = useCallback(
    (kind: EditorAssetKind) => {
      const origin = editorRef.current
      if (!initialPage || !origin) return
      openDialog(DIALOG_ASSET_MANAGER, {
        pageId: initialPage.id,
        mode: kind,
        isRenamingRef: isRenamingAsset,
        onInsert: (markup: string) =>
          editorRef.current === origin && origin.insertMarkdown(markup),
        onCloseFocus: () => {
          if (editorRef.current === origin) origin.focus()
        },
      })
    },
    [initialPage, openDialog],
  )

  const changeMode = useCallback(
    (id: string, sourceRange?: { from: number; to: number }) => {
      if (id === mode.id) return
      if (editorRef.current?.isComposing?.()) {
        toast.info(t('mode.finishInput'))
        return
      }
      documentHistory.capture(editorRef.current?.captureHistory?.())
      focusOnConnect.current = 'mode'
      const range =
        sourceRange ??
        editorRef.current?.getSourceSelection?.(
          usePageEditorStore.getState().content,
        )
      sourceSelection.current = range ? { ...range, pathname, userId } : null
      if (sourceRange) {
        setSourceVisit({ pathname, userId })
        return
      }
      setSourceVisit(null)
      rememberMode(userId, id)
    },
    [documentHistory, mode.id, pathname, rememberMode, t, userId],
  )

  const openSource = useCallback(
    (from: number, to: number) => {
      changeMode(markdownEditorMode, { from, to })
    },
    [changeMode],
  )

  const connectEditor = useCallback(
    (editor: DocumentEditorHandle | null) => {
      editorRef.current = editor
      if (!editor) return
      const selection = editor.selectSourceRange
        ? sourceSelection.current
        : null
      if (selection) sourceSelection.current = null
      const focus = focusOnConnect.current
      focusOnConnect.current = null
      if (!selection && !focus) return
      // Undo across modes remounts the editor. Restore focus during the
      // commit so a following redo keystroke cannot land on the page body.
      // A source editor may not have created its view until the next frame.
      if (focus === 'history' && !selection) {
        if (!editor.isFocused()) editor.focus()
        if (editor.isFocused()) return
      }
      requestAnimationFrame(() => {
        if (editorRef.current !== editor) return
        if (selection?.pathname === pathname && selection.userId === userId)
          editor.selectSourceRange?.(selection.from, selection.to)
        else if (focus && !editor.isFocused()) editor.focus()
      })
    },
    [pathname, userId],
  )

  // register toolbar actions
  useToolbarActions({
    savePage: () => handleSave(),
    closePage: handleClose,
    formatBold: () => editorRef.current?.formatInline('bold'),
    formatItalic: () => editorRef.current?.formatInline('italic'),
    formatInlineCode: () => editorRef.current?.formatInline('inlineCode'),
    openLinkDialog,
    insertHeading: (level) => editorRef.current?.insertHeading(level),
    getEditor: () => editorRef.current,
  })

  // content changes in the editor are synced to the store
  const handleEditorChange = useCallback(
    (value: string) => {
      if (usePageEditorStore.getState().initialPage === initialPage)
        setContent(value)
    },
    [initialPage, setContent],
  )

  if (notFound) {
    return <Page404 targetPath={getWikiTargetRoutePath(pathname)} />
  }

  if (error)
    return (
      <p className="page-editor__error">
        {t('pageEditor.errorPrefix', { error })}
      </p>
    )

  const surface = initialPage && (
    <EditorModeSurface
      key={
        initialPage.id +
        ':' +
        historyVisit.user +
        ':' +
        mode.id +
        ':' +
        historyRevision
      }
      mode={mode}
      pageId={initialPage.id}
      connect={connectEditor}
      historyBridge={historyBridge}
      onChange={handleEditorChange}
      onOpenSource={openSource}
      onOpenLink={openLinkDialog}
      onOpenAssets={openAssetPicker}
      onError={() => {
        setSourceVisit({ pathname, userId })
        toast.error(t('mode.unavailable'))
      }}
    />
  )

  return (
    <>
      <div className="page-editor">
        {initialPage && (
          <>
            <DraftRecovery
              key={JSON.stringify([userId, initialPage.id])}
              visit={initialPage}
              userId={userId}
              onRestore={() => {
                // Restoring replaces the active editor. Inactive modes must
                // also forget the document they were editing before recovery.
                documentHistory.reset()
                setHistoryRevision((revision) => revision + 1)
                if (usePageEditorStore.getState().review === 'conflict')
                  setComparing(true)
              }}
            />
            {dirty && review === 'conflict' && (
              <div
                className="bg-muted flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm"
                role="status"
              >
                {t('draft.changed')}
                <Button size="sm" onClick={() => setComparing(true)}>
                  {t('draft.compare')}
                </Button>
                {comparing && (
                  <ConflictReview
                    visit={initialPage}
                    close={() => setComparing(false)}
                    onSaved={(page, copy) => {
                      setComparing(false)
                      toast.success(
                        t(copy ? 'draft.copied' : 'pageEditor.savedToast'),
                      )
                      if (copy) {
                        skipNavigationGuardRef.current = true
                        navigate(buildEditUrl('/' + page.path), {
                          state: createNavigationVisitState(),
                        })
                      } else {
                        window.history.replaceState(
                          null,
                          '',
                          buildBrowserEditUrl('/' + page.path),
                        )
                      }
                    }}
                  />
                )}
              </div>
            )}
            <PageFrontmatterPanel
              tags={tags}
              fields={frontmatterFields}
              errors={frontmatterErrors}
              typed={initialPage.frontmatterFields !== undefined}
              hasUnsupportedFields={Boolean(frontmatterUnsupported)}
              onTagsChange={setTags}
              onFieldsChange={setFrontmatterFields}
            />
            {modes.length === 1 ? (
              surface
            ) : (
              <Tabs
                value={mode.id}
                onValueChange={changeMode}
                className="flex min-h-0 flex-1 flex-col"
              >
                <TabsList
                  className="mx-3 my-2 w-fit self-start"
                  aria-label={t('mode.label')}
                  onKeyDown={(event) => {
                    if (
                      !(event.ctrlKey || event.metaKey) ||
                      event.altKey ||
                      event.nativeEvent.isComposing
                    )
                      return
                    const key = event.key.toLowerCase()
                    const direction =
                      key === 'y' || (key === 'z' && event.shiftKey)
                        ? 'redo'
                        : key === 'z'
                          ? 'undo'
                          : undefined
                    if (!direction) return
                    event.preventDefault()
                    const editor = editorRef.current
                    if (editor) editor.moveHistory?.(direction)
                    else historyBridge.restore(direction)
                  }}
                >
                  {modes.map(({ id, label }) => (
                    <TabsTrigger key={id} value={id}>
                      {t(label)}
                    </TabsTrigger>
                  ))}
                </TabsList>
                <TabsContent
                  value={mode.id}
                  className="flex min-h-0 flex-1 flex-col"
                >
                  {surface}
                </TabsContent>
              </Tabs>
            )}
          </>
        )}
      </div>
    </>
  )
}
