import { useViewerStore } from '@/features/viewer/viewer'
import { useConfigStore } from '@/stores/config'
import { DIALOG_SHORTCUTS_HELP } from '@/lib/registries'
import { createHotkeyDefinition } from '@/lib/shortcuts/shortcutCatalog'
import { useDialogsStore } from '@/stores/dialogs'
import { useHotKeysStore } from '@/stores/hotkeys'
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it } from 'vitest'
import { ShortcutsDialog } from './ShortcutsDialog'

describe('ShortcutsDialog', () => {
  beforeEach(() => {
    useDialogsStore.setState({
      dialogType: DIALOG_SHORTCUTS_HELP,
      dialogProps: null,
    })
  })

  it('shows only view-mode shortcuts on a normal page route', () => {
    render(
      <MemoryRouter initialEntries={['/docs/getting-started']}>
        <ShortcutsDialog />
      </MemoryRouter>,
    )

    expect(screen.getByText('Search knowledge base')).toBeInTheDocument()
    expect(screen.getByText('Open explorer')).toBeInTheDocument()
    expect(screen.getByText('Open search')).toBeInTheDocument()
    expect(screen.getByText('Close dialog')).toBeInTheDocument()
    expect(screen.getByText('Dialog default action')).toBeInTheDocument()
    expect(screen.queryByText('Save page')).not.toBeInTheDocument()
    expect(screen.queryByText('Back to page')).not.toBeInTheDocument()
  })

  it('only lists active page actions and updates when they are removed', () => {
    const { registerHotkey, unregisterHotkey } = useHotKeysStore.getState()
    const edit = createHotkeyDefinition('viewer.page.edit', () => {})
    const history = createHotkeyDefinition('viewer.page.history', () => {}, {
      enabled: false,
    })
    registerHotkey(edit)
    registerHotkey(history)
    render(
      <MemoryRouter initialEntries={['/docs']}>
        <ShortcutsDialog />
      </MemoryRouter>,
    )
    expect(screen.getByText('Edit page')).toBeVisible()
    expect(screen.queryByText('Page history')).not.toBeInTheDocument()
    expect(
      screen.queryByText('Toggle table of contents'),
    ).not.toBeInTheDocument()
    act(() => {
      unregisterHotkey(edit)
      unregisterHotkey(history)
    })
    expect(screen.queryByText('Edit page')).not.toBeInTheDocument()
    expect(screen.getByText('Search knowledge base')).toBeVisible()
  })

  it('describes the inline editor only on the page with active tools', () => {
    const { registerHotkey, unregisterHotkey } = useHotKeysStore.getState()
    const edit = createHotkeyDefinition('viewer.page.edit', () => {})
    registerHotkey(edit)
    useConfigStore.setState({ enableInlineEditing: true })
    useViewerStore.setState({
      page: {
        id: 'a',
        kind: 'page',
        title: 'Guide',
        slug: 'guide',
        path: 'guide',
        content: '',
        version: '1',
      },
      documentTools: {
        id: 'a',
        open: () => {},
        focusEditor: () => true,
        refreshMetadata: () => {},
      },
    })
    render(
      <MemoryRouter initialEntries={['/guide']}>
        <ShortcutsDialog />
      </MemoryRouter>,
    )
    expect(screen.getByText('Current page mode: inline editing')).toBeVisible()
    expect(screen.getByText('Focus the document body')).toBeVisible()
    expect(screen.getByText('Save while writing')).toBeVisible()
    expect(screen.getByText(/paste Markdown/)).toBeVisible()
    expect(screen.queryByText('Edit page')).not.toBeInTheDocument()

    act(() => useViewerStore.setState({ page: null }))
    expect(
      screen.queryByText('Focus the document body'),
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Save while writing')).not.toBeInTheDocument()
    expect(screen.queryByText('Edit page')).not.toBeInTheDocument()
    act(() => {
      unregisterHotkey(edit)
      useViewerStore.setState({ documentTools: undefined })
      useConfigStore.setState({ enableInlineEditing: false })
    })
  })

  it('shows edit-mode shortcuts on an editor route', () => {
    const { registerHotkey, unregisterHotkey } = useHotKeysStore.getState()
    const save = createHotkeyDefinition('editor.page.save', () => {})
    const close = createHotkeyDefinition('editor.page.close', () => {})
    registerHotkey(save)
    registerHotkey(close)
    render(
      <MemoryRouter initialEntries={['/e/docs/getting-started']}>
        <ShortcutsDialog />
      </MemoryRouter>,
    )

    expect(screen.getByText('Save page')).toBeInTheDocument()
    expect(screen.getByText('Close editor')).toBeInTheDocument()
    expect(screen.getByText('Open explorer')).toBeInTheDocument()
    expect(screen.getByText('Close dialog')).toBeInTheDocument()
    expect(screen.queryByText('Search knowledge base')).not.toBeInTheDocument()
    act(() => {
      unregisterHotkey(save)
      unregisterHotkey(close)
    })
    expect(screen.queryByText('Save page')).not.toBeInTheDocument()
    expect(screen.queryByText('Close editor')).not.toBeInTheDocument()
  })

  it('renders the current mode label via i18n', () => {
    render(
      <MemoryRouter initialEntries={['/history/docs/getting-started']}>
        <ShortcutsDialog />
      </MemoryRouter>,
    )

    expect(screen.getByText('Current page mode: history')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Dialog shortcuts are also included while this dialog is open.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Back to page')).toBeInTheDocument()
    expect(screen.getByText('Dialog default action')).toBeInTheDocument()
    expect(screen.queryByText('Save page')).not.toBeInTheDocument()
  })
})
