import '@/lib/i18n'
import { DIALOG_LINK_INSERT } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'
import { useTreeStore } from '@/stores/tree'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LinkInsertDialog } from './LinkInsertDialog'

function setup(selectedText = '') {
  const onInsertLink = vi.fn()
  const onCloseFocus = vi.fn()
  useDialogsStore.getState().openDialog(DIALOG_LINK_INSERT)
  useTreeStore.setState({
    flatPages: [
      {
        id: 'handbook',
        title: 'Operations Handbook',
        path: 'operations/handbook',
        kind: 'page',
        breadcrumb: 'Operations / Operations Handbook',
        searchText: 'operations handbook',
        normalizedTitle: 'operations handbook',
        normalizedPath: 'operations/handbook',
        normalizedBreadcrumb: 'operations / operations handbook',
      },
    ],
  })
  render(
    <LinkInsertDialog
      selectedText={selectedText}
      onInsertLink={onInsertLink}
      onCloseFocus={onCloseFocus}
    />,
  )
  return { onInsertLink, onCloseFocus, user: userEvent.setup() }
}

afterEach(() => {
  cleanup()
  useDialogsStore.getState().closeDialog()
  useTreeStore.setState({ flatPages: [] })
})

describe('LinkInsertDialog', () => {
  it('selects a document from the tree and uses its title as the label', async () => {
    const { onInsertLink, onCloseFocus, user } = setup()
    await user.type(screen.getByLabelText('URL'), 'Handbook')
    await user.click(
      screen.getByRole('option', { name: /Operations Handbook/ }),
    )
    await user.click(screen.getByRole('button', { name: 'Insert' }))

    expect(onInsertLink).toHaveBeenCalledWith(
      'Operations Handbook',
      '/operations/handbook',
    )
    await waitFor(() => expect(onCloseFocus).toHaveBeenCalledOnce())
  })

  it.each([
    ['web URL', 'https://example.org/a?q=1#top'],
    ['mailto URL', 'mailto:editor@example.org'],
    ['heading anchor', '#contents'],
    ['relative wiki link', '../manual'],
  ])('inserts a valid %s with the selected text', async (_name, href) => {
    const { onInsertLink, user } = setup('Documentation')
    await user.type(screen.getByLabelText('URL'), href)
    await user.click(screen.getByRole('button', { name: 'Insert' }))

    expect(onInsertLink).toHaveBeenCalledWith('Documentation', href)
  })

  it.each([
    ['empty destination', ''],
    ['unsafe URL scheme', 'javascript:alert(1)'],
    ['malformed web URL', 'https://'],
    ['protocol-relative URL', '//example.org'],
  ])('keeps the dialog open for %s', async (_name, href) => {
    const { onInsertLink, user } = setup('Documentation')
    if (href) await user.type(screen.getByLabelText('URL'), href)
    await user.click(screen.getByRole('button', { name: 'Insert' }))

    expect(onInsertLink).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toBeVisible()
    expect(screen.getByRole('dialog')).toBeVisible()
  })
})
