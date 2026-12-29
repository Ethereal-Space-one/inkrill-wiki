import { DIALOG_PAGE_REFACTOR_CONFIRMATION } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PageRefactorDialog } from './PageRefactorDialog'

const preview = {
  kind: 'rename' as const,
  pageId: 'page-1',
  oldPath: '/docs/alpha',
  newPath: '/docs/beta',
  affectedPages: [],
  counts: {
    affectedPages: 1,
    matchedLinks: 2,
  },
  warnings: [],
}

describe('PageRefactorDialog', () => {
  beforeEach(() => {
    useDialogsStore.setState({
      dialogType: DIALOG_PAGE_REFACTOR_CONFIRMATION,
      dialogProps: null,
    })
  })

  it.each([true, false])(
    'uses one choice to confirm rewrite=%s',
    async (rewrite) => {
      const user = userEvent.setup()
      const onResolve = vi.fn()

      render(<PageRefactorDialog preview={preview} onResolve={onResolve} />)
      const toggle = screen.getByRole('checkbox')
      const impact = screen.getByTestId('page-refactor-dialog-impact')
      expect(toggle).toBeChecked()
      const initial = impact.textContent
      if (!rewrite) {
        await user.click(toggle)
        expect(impact.textContent).not.toBe(initial)
      }
      expect(
        screen.queryByTestId(
          'page-refactor-dialog-button-save-without-rewrite',
        ),
      ).not.toBeInTheDocument()
      expect(onResolve).not.toHaveBeenCalled()
      await user.click(
        screen.getByTestId('page-refactor-dialog-button-confirm'),
      )
      expect(onResolve).toHaveBeenCalledExactlyOnceWith(rewrite)
    },
  )

  it('shows warnings without offering to rewrite nonexistent links', async () => {
    const user = userEvent.setup()
    const onResolve = vi.fn()
    render(
      <PageRefactorDialog
        preview={{
          ...preview,
          warnings: ['Check external links'],
          counts: { affectedPages: 0, matchedLinks: 0 },
        }}
        onResolve={onResolve}
      />,
    )
    expect(screen.getByText('Check external links')).toBeVisible()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('page-refactor-dialog-button-confirm'))
    expect(onResolve).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('keeps cancel as an abort path by default', async () => {
    const user = userEvent.setup()
    const onResolve = vi.fn()

    render(<PageRefactorDialog preview={preview} onResolve={onResolve} />)

    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByTestId('page-refactor-dialog-button-cancel'))

    expect(onResolve).toHaveBeenCalledWith(null)
  })
})
