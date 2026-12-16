import {
  autocompletion,
  closeCompletion,
  completionStatus,
} from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { syntaxTree } from '@codemirror/language'
import { openSearchPanel, search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState, Prec, Transaction } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { EditorView, keymap } from '@codemirror/view'
import { githubLight } from '@fsegurai/codemirror-theme-github-light'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { shallow } from 'zustand/shallow'
import { useResolvedDesignMode } from '@/useApplyDesignMode'
import {
  insertHeadingAtStart,
  insertWrappedText,
  tabIndentKeyBinding,
  tabIndentUnit,
} from './editorCommands'
import type { InternalLinkCompletion } from './internalLinkCompletion'
import {
  internalLinkCompletionSource,
  wikiLinkCompletionSource,
} from './internalLinkCompletion'
import { listBackspaceKeyBinding } from './markdownListCommands'
import type { DocumentHistoryBridge } from './documentHistory'
import { markdownFormats, type MarkdownFormats } from './markdownFormats'
import { moveMarkdownHistory } from './markdownHistory'
import { spellcheck as spellcheckExtension } from './spellcheck'

// Extensions toggled via lineWrapCompartment
const noWrapExtensions = EditorView.theme({
  '.cm-content': { whiteSpace: 'pre', width: 'max-content' },
  '.cm-line': { whiteSpace: 'pre' },
})

// font-size is 13px; 1.5*13 + 3 + 3 = 25.5px — matches "Enter" spacing
const wrapExtensions = [
  EditorView.lineWrapping,
  EditorView.theme({
    '.cm-content': { lineHeight: 'calc(1.5em + 6px)' },
    '.cm-line': {
      lineHeight: 'calc(1.5em + 6px)',
      paddingTop: '0',
      paddingBottom: '0',
    },
  }),
]

type MarkdownCodeEditorProps = {
  initialValue: string
  resetKey: string
  historyBridge?: DocumentHistoryBridge
  onChange: (value: string) => void
  onCursorLineChange?: (line: number) => void
  onFormatsChange?: (state: MarkdownFormats) => void
  editorViewRef: React.RefObject<EditorView | null>
  composingRef?: React.RefObject<boolean>
  lineWrap?: boolean
  spellcheck?: boolean
  // Rich paste (HTML → Markdown) is intentionally not wired to plain Ctrl/Cmd+V
  // yet — it's only reachable via Ctrl/Cmd+Shift+V and the toolbar buttons
  // while it's being tested. See MarkdownEditor's `pasteRich`.
  onPasteRich?: () => void | Promise<void>
}

// CodeMirror uses 80 for the built-in detail slot, so render the path just before it.
const COMPLETION_PATH_POSITION_BEFORE_DETAIL = 79

function openReplacePanel(view: EditorView) {
  openSearchPanel(view)

  requestAnimationFrame(() => {
    if (!view.dom.isConnected) return
    const replaceField = view.dom.querySelector(
      '.cm-search input[name="replace"]',
    ) as HTMLInputElement | null

    replaceField?.focus()
    replaceField?.select()
  })

  return true
}

export default function MarkdownCodeEditor({
  initialValue,
  resetKey,
  historyBridge,
  editorViewRef,
  composingRef,
  onChange,
  onCursorLineChange,
  onFormatsChange,
  lineWrap = true,
  spellcheck = true,
  onPasteRich,
}: MarkdownCodeEditorProps) {
  const { t } = useTranslation('editor')
  const editorRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const bridgeRef = useRef(historyBridge)
  const onPasteRichRef = useRef(onPasteRich)
  // Always tracks the latest initialValue so the setup effect can read it
  // without having it in the dependency array (which would reinitialize on every keystroke).
  const initialValueRef = useRef(initialValue)
  useLayoutEffect(() => {
    initialValueRef.current = initialValue
    bridgeRef.current = historyBridge
  })

  const designMode = useResolvedDesignMode()
  const [themeCompartment] = useState(() => new Compartment())
  const [lineWrapCompartment] = useState(() => new Compartment())
  const [spellcheckCompartment] = useState(() => new Compartment())
  const [phrasesCompartment] = useState(() => new Compartment())
  const phrases = useMemo(
    () =>
      EditorState.phrases.of(
        t('codeMirror', { returnObjects: true }) as Record<string, string>,
      ),
    [t],
  )

  // Always use the latest onChange function
  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  // Always use the latest paste-rich handler without reinitializing the editor
  useEffect(() => {
    onPasteRichRef.current = onPasteRich
  }, [onPasteRich])

  // Initial editor setup (only once)
  useEffect(() => {
    if (!editorRef.current) return

    // CodeMirror applies each IME candidate to its own document. Keep those
    // changes local so even a previously scheduled save sees committed text.
    const composing = composingRef ?? { current: false }
    let clearRedo = false
    let finishTimer: ReturnType<typeof setTimeout> | undefined
    const publish = (doc: EditorState['doc']) => {
      if (!doc.eq(published)) {
        if (clearRedo) bridgeRef.current?.clearRedo()
        published = doc
        onChangeRef.current(doc.toString())
      }
      clearRedo = false
    }

    let activeFormats: MarkdownFormats | undefined
    const reportFormats = (state: EditorState) => {
      if (!onFormatsChange) return
      const next = markdownFormats(state)
      if (activeFormats && shallow(activeFormats, next)) return
      activeFormats = next
      onFormatsChange(next)
    }

    const updateListener = EditorView.updateListener.of((update) => {
      // CodeMirror can finish parsing the visible text after a jump.
      if (
        onFormatsChange &&
        (update.selectionSet ||
          update.docChanged ||
          syntaxTree(update.startState) !== syntaxTree(update.state))
      )
        reportFormats(update.state)

      if (update.docChanged) {
        clearRedo ||= update.transactions.some(
          (tr) =>
            tr.docChanged &&
            !tr.isUserEvent('undo') &&
            !tr.isUserEvent('redo') &&
            tr.annotation(Transaction.addToHistory) !== false,
        )
        if (!composing.current) publish(update.state.doc)
      }

      if (update.selectionSet && onCursorLineChange) {
        const pos = update.state.selection.main.head
        const line = update.state.doc.lineAt(pos).number
        onCursorLineChange(line)
      }
    })

    const customShortcuts = [
      {
        key: 'Mod-h',
        run: openReplacePanel,
        preventDefault: true,
      },
      {
        key: 'Mod-b',
        run: (view: EditorView) => {
          insertWrappedText(view, '**')
          return true
        },
        preventDefault: true,
      },
      {
        key: 'Mod-i',
        run: (view: EditorView) => {
          insertWrappedText(view, '*')
          return true
        },
        preventDefault: true,
      },
      {
        key: 'Mod-`',
        run: (view: EditorView) => {
          insertWrappedText(view, '`')
          return true
        },
        preventDefault: true,
      },
      {
        key: 'Mod-Alt-1',
        run: (view: EditorView) => {
          insertHeadingAtStart(view, 1)
          return true
        },
        preventDefault: true,
      },
      {
        key: 'Mod-Alt-2',
        run: (view: EditorView) => {
          insertHeadingAtStart(view, 2)
          return true
        },
        preventDefault: true,
      },
      {
        key: 'Mod-Alt-3',
        run: (view: EditorView) => {
          insertHeadingAtStart(view, 3)
          return true
        },
        preventDefault: true,
      },
      {
        // Rich paste (HTML → Markdown conversion) lives behind this explicit
        // shortcut for now, not plain Ctrl/Cmd+V, while it's being tested.
        key: 'Shift-Mod-v',
        run: () => {
          onPasteRichRef.current?.()
          return true
        },
        preventDefault: true,
      },
      {
        key: 'Escape',
        run: (view: EditorView) => {
          if (completionStatus(view.state) === null) {
            return false
          }

          return closeCompletion(view)
        },
        stopPropagation: true,
      },
    ]

    const state = EditorState.create({
      doc: initialValueRef.current,
      extensions: [
        themeCompartment.of(designMode === 'light' ? githubLight : oneDark),
        lineWrapCompartment.of(lineWrap ? wrapExtensions : noWrapExtensions),
        markdown({ base: markdownLanguage }),
        spellcheckCompartment.of(spellcheck ? spellcheckExtension : []),
        phrasesCompartment.of(phrases),
        tabIndentUnit,
        search({
          top: true,
        }),
        autocompletion({
          override: [internalLinkCompletionSource, wikiLinkCompletionSource],
          icons: false,
          optionClass: () => 'cm-internal-link-option',
          addToOptions: [
            {
              render: (completion) => {
                const option = completion as InternalLinkCompletion
                const path = document.createElement('div')
                path.className = 'cm-internal-link-option__path'
                path.textContent = `/${option.path}`
                return path
              },
              position: COMPLETION_PATH_POSITION_BEFORE_DETAIL,
            },
          ],
        }),
        history(),
        Prec.highest(
          keymap.of([
            listBackspaceKeyBinding,
            {
              key: 'Mod-z',
              run: (view) =>
                moveMarkdownHistory(view, 'undo', bridgeRef.current),
              preventDefault: true,
            },
            {
              key: 'Mod-y',
              run: (view) =>
                moveMarkdownHistory(view, 'redo', bridgeRef.current),
              preventDefault: true,
            },
            {
              key: 'Shift-Mod-z',
              run: (view) =>
                moveMarkdownHistory(view, 'redo', bridgeRef.current),
              preventDefault: true,
            },
          ]),
        ),
        Prec.highest(
          EditorView.domEventHandlers({
            beforeinput(event, view) {
              const direction =
                event.inputType === 'historyUndo'
                  ? 'undo'
                  : event.inputType === 'historyRedo'
                    ? 'redo'
                    : undefined
              if (!direction || !bridgeRef.current) return false
              event.preventDefault()
              moveMarkdownHistory(view, direction, bridgeRef.current)
              return true
            },
          }),
        ),
        keymap.of([
          ...customShortcuts,
          ...searchKeymap,
          tabIndentKeyBinding,
          ...historyKeymap,
          ...defaultKeymap,
        ]),
        // Prevent Chrome from applying its own italic/bold formatting via beforeinput
        // when Ctrl+I / Ctrl+B is pressed. CodeMirror's keymap already handles these.
        EditorView.domEventHandlers({
          beforeinput(event) {
            if (
              event.inputType === 'formatItalic' ||
              event.inputType === 'formatBold' ||
              event.inputType === 'formatCode'
            ) {
              event.preventDefault()
            }
          },
          // CodeMirror's built-in drop handler reads every dropped file as
          // text and inlines whatever doesn't look binary (.txt, .md, .csv…).
          // File drops are uploads, handled by the outer React onDrop
          // (useEditorFileUpload); returning true skips CodeMirror's handler
          // while the event still bubbles there.
          drop(event) {
            return (event.dataTransfer?.files.length ?? 0) > 0
          },
          // Rich paste (HTML → Markdown) is not wired to the plain paste event
          // here — it's only reachable via the Shift-Mod-v keymap above and the
          // toolbar buttons while it's being tested. Plain Ctrl/Cmd+V and file
          // pastes fall through to CodeMirror's default handling / the outer
          // React onPaste handler (asset upload).
        }),
        updateListener,
        EditorView.theme({
          '&': {
            height: '100%',
            backgroundColor: 'hsl(var(--surface-alt)) !important',
            fontSize: '13px !important', // gleiche Größe wie githubLight
            fontFamily: 'monospace !important',
            color: 'hsl(var(--interface-text)) !important',
          },
          '.cm-editor': { height: '100%' },
          '.cm-scroller': {
            height: '100%',
            overflowX: 'auto',
            overflowY: 'auto',
          },
          '.cm-content': {
            lineHeight: '1.5',
            minWidth: '100%',
          },
          '.cm-line': {
            lineHeight: '1.5',
            paddingTop: '3px',
            paddingBottom: '3px',
            paddingLeft: '15px',
          },
          '.cm-gutters': {
            lineHeight: '1.5',
          },
          '.cm-panels': {
            // CodeMirror's base theme uses z-index 300, which put the sticky
            // search panel above dialogs (z-50) like the Asset Manager (#1800).
            // .cm-scroller is its own stacking context at z-index 0, so any
            // positive value keeps the panel above the editor content.
            zIndex: 10,
            backgroundColor: 'hsl(var(--surface))',
            color: 'hsl(var(--interface-text))',
          },
          '.cm-panel.cm-search': {
            borderBottom: '1px solid hsl(var(--surface-border))',
            padding: '10px 12px 8px',
            gap: '4px',
          },
          '.cm-panel.cm-search [name="close"]': {
            color: 'hsl(var(--muted-foreground))',
            cursor: 'pointer',
          },
          '.cm-panel.cm-search label': {
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '12px',
          },
          '.cm-panel.cm-search input.cm-textfield': {
            border: '1px solid hsl(var(--surface-border))',
            borderRadius: '6px',
            backgroundColor: 'hsl(var(--surface-alt))',
            color: 'hsl(var(--interface-text))',
            padding: '6px 8px',
            minWidth: '140px',
          },
          '.cm-panel.cm-search input.cm-textfield:focus': {
            outline: '2px solid hsl(var(--ring))',
            outlineOffset: '1px',
          },
          '.cm-panel.cm-search button.cm-button': {
            border: '1px solid hsl(var(--surface-border))',
            borderRadius: '6px',
            backgroundColor: 'hsl(var(--surface-alt))',
            color: 'hsl(var(--interface-text))',
            padding: '6px 10px',
            cursor: 'pointer',
          },
          '.cm-panel.cm-search button.cm-button:hover': {
            backgroundColor: 'hsl(var(--accent))',
          },
          '.cm-panel.cm-search button.cm-button:disabled': {
            cursor: 'not-allowed',
            opacity: '0.6',
          },
          '.cm-searchMatch': {
            backgroundColor: 'hsl(var(--warning) / 0.22)',
          },
          '.cm-searchMatch.cm-searchMatch-selected': {
            backgroundColor: 'hsl(var(--primary) / 0.28)',
          },
          '&.cm-focused': {
            outline: 'none',
          },
        }),
      ],
    })

    const view = new EditorView({
      state,
      parent: editorRef.current,
    })

    let published = view.state.doc
    // Android may send composition events to EditContext instead of the DOM.
    const content = view.contentDOM as HTMLElement & {
      editContext?: EventTarget
    }
    const input = content.editContext ?? content
    let replacing: EditorState | undefined
    const startComposition = () => {
      const { selection } = view.state
      replacing =
        selection.ranges.length === 1 && !selection.main.empty
          ? view.state
          : undefined
      clearTimeout(finishTimer)
      composing.current = true
    }
    const endComposition = (event: Event) => {
      const cancelled = (event as CompositionEvent).data === ''
      // The final mutation can reach CodeMirror before or after compositionend.
      clearTimeout(finishTimer)
      finishTimer = setTimeout(() => {
        const before = replacing
        replacing = undefined
        // A cancelled IME replacement can leave the source selection deleted.
        // Discard the candidate's undo steps along with this exact deletion.
        if (cancelled && before) {
          const { from, to } = before.selection.main
          if (
            before.changes({ from, to }).apply(before.doc).eq(view.state.doc)
          ) {
            view.setState(before)
            reportFormats(before)
          }
        }
        composing.current = false
        publish(view.state.doc)
      }, 0)
    }
    input.addEventListener('compositionstart', startComposition, true)
    input.addEventListener('compositionend', endComposition)

    viewRef.current = view
    editorViewRef.current = view
    reportFormats(view.state)

    requestAnimationFrame(() => {
      view.focus()
    })

    return () => {
      input.removeEventListener('compositionstart', startComposition, true)
      input.removeEventListener('compositionend', endComposition)
      clearTimeout(finishTimer)
      composing.current = false
      view.destroy()
      viewRef.current = null
      editorViewRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    resetKey,
    onCursorLineChange,
    onFormatsChange,
    editorViewRef,
    composingRef,
    themeCompartment,
  ])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: themeCompartment.reconfigure(
        designMode === 'light' ? githubLight : oneDark,
      ),
    })
  }, [designMode, themeCompartment])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: lineWrapCompartment.reconfigure(
        lineWrap ? wrapExtensions : noWrapExtensions,
      ),
    })
  }, [lineWrap, lineWrapCompartment])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: spellcheckCompartment.reconfigure(
        spellcheck ? spellcheckExtension : [],
      ),
    })
  }, [spellcheck, spellcheckCompartment])

  useEffect(() => {
    const view = viewRef.current
    if (!view || phrasesCompartment.get(view.state) === phrases) return
    view.dispatch({ effects: phrasesCompartment.reconfigure(phrases) })
  }, [phrases, phrasesCompartment])

  return <div ref={editorRef} className="markdown-code-editor" />
}
