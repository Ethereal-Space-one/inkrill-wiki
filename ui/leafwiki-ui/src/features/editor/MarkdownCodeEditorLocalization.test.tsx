import i18n from '@/lib/i18n'
import { openSearchPanel } from '@codemirror/search'
import type { EditorView } from '@codemirror/view'
import { act, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it, vi } from 'vitest'
import MarkdownCodeEditor from './MarkdownCodeEditor'

describe('MarkdownCodeEditor localization', () => {
  it('updates the search panel language while retaining the current draft', async () => {
    const locale = i18n.cloneInstance({ lng: 'en' })
    const editorViewRef = createRef<EditorView>()

    render(
      <I18nextProvider i18n={locale}>
        <MarkdownCodeEditor
          initialValue="draft"
          resetKey="page-1"
          onChange={vi.fn()}
          editorViewRef={editorViewRef}
        />
      </I18nextProvider>,
    )

    const view = editorViewRef.current!
    act(() => {
      view.dispatch({ changes: { from: 5, insert: ' edits' } })
      openSearchPanel(view)
    })
    expect(screen.getByRole('textbox', { name: 'Find' })).toBeInTheDocument()

    await act(async () => {
      await locale.changeLanguage('zh')
    })

    expect(screen.getByRole('textbox', { name: '查找' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: '替换' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '关闭' })).toBeInTheDocument()
    expect(view.state.doc.toString()).toBe('draft edits')
  })
})
