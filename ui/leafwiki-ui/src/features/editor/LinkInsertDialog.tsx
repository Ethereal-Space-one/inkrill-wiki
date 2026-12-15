import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { deferStateUpdate } from '@/lib/deferState'
import { searchFlatPageSearchItems } from '@/lib/pageSearch'
import { DIALOG_LINK_INSERT } from '@/lib/registries'
import { createHotkeyDefinition } from '@/lib/shortcuts/shortcutCatalog'
import { useDialogsStore } from '@/stores/dialogs'
import { HotKeyDefinition, useHotKeysStore } from '@/stores/hotkeys'
import { useTreeStore } from '@/stores/tree'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

export type LinkInsertDialogProps = {
  selectedText: string
  selectedHref?: string
  onInsertLink: (text: string, href: string) => void
  onCloseFocus?: () => void
}

const EXTERNAL_URL_PREFIX = /^(?:https?|mailto)(?::|$)/i
const MAX_SUGGESTIONS = 8

export function LinkInsertDialog({
  selectedText,
  selectedHref = '',
  onInsertLink,
  onCloseFocus,
}: LinkInsertDialogProps) {
  const { t } = useTranslation('editor')
  const closeDialog = useDialogsStore((s) => s.closeDialog)
  const open = useDialogsStore((s) => s.dialogType === DIALOG_LINK_INSERT)
  const registerHotkey = useHotKeysStore((s) => s.registerHotkey)
  const unregisterHotkey = useHotKeysStore((s) => s.unregisterHotkey)
  const flatPages = useTreeStore((s) => s.flatPages)

  const [text, setText] = useState(selectedText)
  const [url, setUrl] = useState(selectedHref)
  const [urlFocused, setUrlFocused] = useState(false)
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const [urlError, setUrlError] = useState(false)

  const urlInputRef = useRef<HTMLInputElement>(null)
  const textInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    deferStateUpdate(() => {
      setText(selectedText)
      setUrl(selectedHref)
      setHighlightedIndex(0)
      setUrlError(false)
    })
  }, [open, selectedText, selectedHref])

  const query = url.startsWith('/') ? url.slice(1) : url
  // flatPages is built from the signed-in user's server-scoped tree.
  const showSuggestions =
    urlFocused && !EXTERNAL_URL_PREFIX.test(url.trimStart())
  const suggestions = showSuggestions
    ? searchFlatPageSearchItems(flatPages, query, MAX_SUGGESTIONS)
    : []

  const selectSuggestion = (path: string, title: string) => {
    setUrl(`/${path}`)
    if (!text.trim()) setText(title)
    setUrlFocused(false)
    setUrlError(false)
  }

  const handleConfirm = () => {
    const href = url.trim()
    if (!isInsertableUrl(href)) {
      setUrlError(true)
      urlInputRef.current?.focus()
      return
    }
    onInsertLink(text.trim() ? text : href, href)
    closeDialog()
  }

  useEffect(() => {
    const cancelHotkey: HotKeyDefinition = createHotkeyDefinition(
      'dialog.close',
      () => {
        if (open) closeDialog()
      },
    )
    registerHotkey(cancelHotkey)
    return () => unregisterHotkey(cancelHotkey)
  }, [open, closeDialog, registerHotkey, unregisterHotkey])

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) closeDialog()
      }}
    >
      <DialogContent
        className="max-w-sm"
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          const initialInput = selectedText ? urlInputRef : textInputRef
          initialInput.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          if (onCloseFocus && !useDialogsStore.getState().isAnyDialogOpen()) {
            event.preventDefault()
            onCloseFocus()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('linkInsertDialog.dialogTitle')}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="link-text">
              {t('linkInsertDialog.displayTextLabel')}
            </Label>
            <Input
              id="link-text"
              ref={textInputRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t('linkInsertDialog.textPlaceholder')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing)
                  handleConfirm()
              }}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="link-url">{t('linkInsertDialog.urlLabel')}</Label>
            <div className="relative">
              <Input
                id="link-url"
                ref={urlInputRef}
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value)
                  setHighlightedIndex(0)
                  setUrlFocused(true)
                  setUrlError(false)
                }}
                placeholder={t('linkInsertDialog.urlPlaceholder')}
                onFocus={() => setUrlFocused(true)}
                onBlur={() => setUrlFocused(false)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (suggestions.length > 0) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      setHighlightedIndex((i) =>
                        Math.min(i + 1, suggestions.length - 1),
                      )
                      return
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault()
                      setHighlightedIndex((i) => Math.max(i - 1, 0))
                      return
                    }
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      const s = suggestions[highlightedIndex]
                      if (s) selectSuggestion(s.path, s.title)
                      return
                    }
                  }
                  if (e.key === 'Enter') handleConfirm()
                }}
                autoComplete="off"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={suggestions.length > 0}
                aria-controls={
                  suggestions.length > 0 ? 'link-page-options' : undefined
                }
                aria-activedescendant={
                  suggestions[highlightedIndex]
                    ? `link-page-option-${suggestions[highlightedIndex].id}`
                    : undefined
                }
                aria-invalid={urlError || undefined}
                aria-describedby={urlError ? 'link-url-error' : undefined}
              />
              {suggestions.length > 0 && (
                <ul
                  id="link-page-options"
                  role="listbox"
                  className="border-border bg-surface absolute top-full right-0 left-0 z-50 mt-1 max-h-48 overflow-y-auto rounded-md border shadow-md"
                >
                  {suggestions.map((s, i) => (
                    <li key={s.id} role="presentation">
                      <button
                        type="button"
                        id={`link-page-option-${s.id}`}
                        role="option"
                        aria-selected={i === highlightedIndex}
                        tabIndex={-1}
                        className={`w-full px-3 py-2 text-left text-sm ${i === highlightedIndex ? 'bg-accent' : 'hover:bg-accent'}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => selectSuggestion(s.path, s.title)}
                        onMouseEnter={() => setHighlightedIndex(i)}
                      >
                        <div className="font-medium">{s.title}</div>
                        <div className="text-muted-foreground text-xs">
                          {s.breadcrumb}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {urlError && (
              <p
                id="link-url-error"
                role="alert"
                className="text-destructive text-sm"
              >
                {t('linkInsertDialog.invalidUrl')}
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={closeDialog}>
            {t('linkInsertDialog.cancelButton')}
          </Button>
          <Button onClick={handleConfirm}>
            {t('linkInsertDialog.insertButton')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function isInsertableUrl(href: string) {
  if (!href || /[\p{Cc}\s<>\\]/u.test(href) || href.startsWith('//'))
    return false
  const firstSegment = href.split(/[/?#]/, 1)[0]
  if (!firstSegment.includes(':')) return !firstSegment.includes('&')
  if (!/^(?:https?:\/\/[^/]|mailto:)/i.test(href)) return false

  try {
    const parsed = new URL(href)
    return parsed.protocol === 'mailto:' ? !!parsed.pathname : !!parsed.hostname
  } catch {
    return false
  }
}
