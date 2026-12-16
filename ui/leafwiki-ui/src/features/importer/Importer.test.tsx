import * as importAPI from '@/lib/api/import'
import { useImportStore } from '@/stores/import'
import { useTreeStore } from '@/stores/tree'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { toast } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'
import Importer from './Importer'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn() },
}))

const existing: importAPI.ImportPlanItem = {
  source_path: 'taken.md',
  target_path: 'taken',
  title: 'Taken',
  kind: 'page',
  action: 'skip',
  exists: true,
  existing_id: 'old',
  desired_slug: 'taken',
  conflicts: null,
  notes: null,
}
const plan: importAPI.ImportPlan = {
  id: '123',
  tree_hash: 'old',
  items: [existing],
  errors: [],
  execution_status: 'planned',
  cancel_requested: false,
  processed_items: 0,
  total_items: 3,
}

afterEach(() => {
  cleanup()
  useImportStore.setState(useImportStore.getInitialState(), true)
  useTreeStore.setState(useTreeStore.getInitialState(), true)
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

async function execute(response: Partial<importAPI.ImportPlan>) {
  useTreeStore.setState({ reloadTree: vi.fn() })
  useImportStore.setState({ importPlan: plan, loadImportPlan: vi.fn() })
  vi.spyOn(importAPI, 'executeImportPlan').mockResolvedValue({
    ...plan,
    ...response,
  })
  await useImportStore.getState().executeImportPlan()
  render(
    <MemoryRouter basename="/docs" initialEntries={['/docs/settings/importer']}>
      <Importer />
    </MemoryRouter>,
  )
}

it('links only successful targets and separates failed writes from ordinary skips', async () => {
  const user = userEvent.setup()
  await execute({
    execution_status: 'completed',
    execution_result: {
      imported_count: 1,
      skipped_count: 2,
      updated_count: 0,
      items: [
        {
          source_path: 'in.md',
          target_path: 'docs/renamed',
          action: 'created',
        },
        { source_path: 'taken.md', target_path: 'taken', action: 'skipped' },
        {
          source_path: 'failed.md',
          target_path: 'failed',
          action: 'skipped',
          error: 'Write failed',
        },
      ],
      tree_hash: 'new',
      tree_hash_before: 'old',
    },
  })
  expect(toast.warning).toHaveBeenCalledOnce()
  expect(toast.success).not.toHaveBeenCalled()
  expect(screen.getByRole('status')).toHaveTextContent('Some items failed')
  const results = within(screen.getByRole('table'))
  expect(results.getByRole('link')).toHaveAttribute(
    'href',
    '/docs/docs/renamed',
  )
  expect(results.getByRole('link')).toHaveAccessibleName(
    'Open page docs/renamed',
  )
  await user.click(screen.getByRole('button', { name: 'Skipped' }))
  expect(results.getByText(/page already exists/)).toBeVisible()
  expect(results.queryByText('Write failed')).toBeNull()
  expect(results.queryByRole('link')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Failed' }))
  expect(results.getByText('Write failed')).toBeVisible()
  expect(results.getByText(/partially imported content/)).toBeVisible()
  expect(results.queryByText('taken.md')).toBeNull()
  expect(results.queryByRole('link')).toBeNull()
})

it('keeps the reason and recovery controls when a plan fails before the first result', async () => {
  await execute({
    execution_status: 'failed',
    execution_error: 'Import stopped',
  })
  expect(screen.getByRole('alert')).toHaveTextContent('Import stopped')
  expect(screen.getByRole('button', { name: 'Start New Import' })).toBeEnabled()
  expect(screen.queryByRole('table')).toBeNull()
})
