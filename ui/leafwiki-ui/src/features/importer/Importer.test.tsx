import i18next from '@/lib/i18n'
import * as importAPI from '@/lib/api/import'
import { useImportStore } from '@/stores/import'
import { useTreeStore } from '@/stores/tree'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router'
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

it('describes the selected ZIP and keeps preview separate from writing pages', async () => {
  const user = userEvent.setup()
  useImportStore.setState({ loadImportPlan: vi.fn() })
  const { container } = render(
    <MemoryRouter>
      <Importer />
    </MemoryRouter>,
  )
  const pick = screen.getByRole('button', { name: 'Select Zip File' })
  const preview = screen.getByRole('button', { name: 'Preview import plan' })
  const input = container.querySelector<HTMLInputElement>('input[type=file]')!
  expect(pick).toHaveAccessibleDescription(/No zip file selected/)
  expect(preview).toHaveAccessibleDescription(/until you confirm/)
  expect(preview).toBeDisabled()
  await user.upload(input, new File([], 'empty.zip'))
  expect(pick).toHaveAccessibleDescription(/empty.zip.*non-empty ZIP/)
  expect(preview).toBeDisabled()
  await user.upload(input, new File(['content'], 'notes.zip'))
  expect(pick).toHaveAccessibleDescription(/notes.zip/)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(preview).toBeEnabled()
})

it('shows localized types and counts only new and updated pages in the confirmation', async () => {
  const language = i18next.language
  try {
    await i18next.changeLanguage('zh')
    useImportStore.setState({
      loadImportPlan: vi.fn(),
      importPlan: {
        ...plan,
        items: [
          existing,
          {
            ...existing,
            source_path: 'new.md',
            target_path: 'new',
            action: 'create',
            exists: false,
            existing_id: null,
          },
          {
            ...existing,
            source_path: 'docs/index.md',
            target_path: 'docs',
            action: 'update',
            kind: 'section',
          },
        ],
      },
    })
    render(
      <MemoryRouter>
        <Importer />
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: '确认导入 2 页' })).toBeEnabled()
    expect(
      screen.getByRole('button', { name: '放弃计划并重选 ZIP' }),
    ).toBeEnabled()
    for (const label of ['将创建', '将更新', '将跳过']) {
      expect(screen.getByText(label).nextElementSibling).toHaveTextContent('1')
    }
    expect(screen.getAllByRole('cell', { name: '页面' })).toHaveLength(2)
    expect(screen.getByRole('cell', { name: '章节' })).toBeVisible()
  } finally {
    await i18next.changeLanguage(language)
  }
})

it('explains a reviewed plan where every destination will be skipped', () => {
  useImportStore.setState({ importPlan: plan, loadImportPlan: vi.fn() })
  render(
    <MemoryRouter>
      <Importer />
    </MemoryRouter>,
  )
  expect(
    screen.getByRole('button', { name: 'Confirm import (skip all)' }),
  ).toBeEnabled()
  expect(screen.getByText('Will Skip').nextElementSibling).toHaveTextContent(
    '1',
  )
})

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
  expect(results.getAllByRole('row')[1]).toHaveTextContent('failed.md')
  expect(results.getAllByRole('row')[2]).toHaveTextContent('taken.md')
  expect(
    screen.getByText(/Imported pages and attachments are kept/),
  ).toBeVisible()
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
  const search = screen.getByRole('searchbox')
  await user.type(search, 'skipped')
  expect(results.queryByText('Write failed')).toBeNull()
  await user.clear(search)
  await user.type(search, 'Needs attention')
  expect(results.getByText('Write failed')).toBeVisible()
})

const incomplete = {
  ...plan,
  errors: ['!!!/a.md: invalid_path'],
  plan_issues: [{ source_path: '!!!/a.md', reason: 'invalid_path' as const }],
}

it('warns before execution even if none of the files entered the plan', async () => {
  vi.spyOn(importAPI, 'createImportPlanFromZip').mockResolvedValue({
    ...incomplete,
    items: [],
  })
  await useImportStore.getState().createImportPlan(new File([], 'mixed.zip'))
  useImportStore.setState({ loadImportPlan: vi.fn() })
  render(
    <MemoryRouter>
      <Importer />
    </MemoryRouter>,
  )
  expect(toast.warning).toHaveBeenCalledOnce()
  expect(toast.success).not.toHaveBeenCalled()
  const alert = screen.getByRole('alert')
  expect(alert).toHaveTextContent('!!!/a.md')
  expect(alert).toHaveTextContent('Invalid page path')
  expect(screen.getByRole('button', { name: /^Confirm import/ })).toBeDisabled()
})

it('keeps planning omissions separate from failed writes and completed pages', async () => {
  await execute({
    ...incomplete,
    execution_status: 'completed',
    execution_result: {
      imported_count: 1,
      updated_count: 0,
      skipped_count: 0,
      tree_hash: 'new',
      tree_hash_before: 'old',
      items: [{ source_path: 'ok.md', target_path: 'ok', action: 'created' }],
    },
  })
  expect(toast.warning).toHaveBeenCalledOnce()
  expect(toast.success).not.toHaveBeenCalled()
  expect(screen.getByRole('status')).toHaveTextContent(
    'excluded from the import plan',
  )
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Files excluded from the plan (1)',
  )
  expect(screen.getByRole('link')).toHaveAccessibleName('Open page ok')
  expect(
    screen.getByText('Failed writes').nextElementSibling,
  ).toHaveTextContent('0')
})

it('shows a safe count after reloading a legacy plan with raw errors', async () => {
  vi.spyOn(importAPI, 'getImportPlan').mockResolvedValue({
    ...plan,
    execution_status: 'completed',
    errors: ['stat /workspace/source/a.md: file not found'],
  })
  render(
    <MemoryRouter>
      <Importer />
    </MemoryRouter>,
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Files excluded from the plan (1)',
  )
  expect(screen.queryByText(/workspace/)).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent(
    'excluded from the import plan',
  )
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

it.each([true, false])(
  'clears the report and navigates home only if the user stayed (left = %s)',
  async (left) => {
    const user = userEvent.setup()
    let finish!: () => void
    const cancel = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = () => resolve(true)
        }),
    )
    useImportStore.setState({
      importPlan: { ...plan, execution_status: 'failed' },
      loadImportPlan: vi.fn(),
      cancelImportPlan: cancel,
    })
    render(
      <MemoryRouter initialEntries={['/settings/importer']}>
        <Link to="/notes">Open notes</Link>
        <Routes>
          <Route path="/settings/importer" element={<Importer />} />
          <Route path="/notes" element={<p>Editing notes</p>} />
          <Route path="/" element={<p>Home</p>} />
        </Routes>
      </MemoryRouter>,
    )
    await user.click(
      screen.getByRole('button', { name: 'Close and clear report' }),
    )
    expect(cancel).toHaveBeenCalledOnce()
    if (left) {
      await user.click(screen.getByRole('link', { name: 'Open notes' }))
      expect(screen.getByText('Editing notes')).toBeVisible()
    }
    await act(async () => {
      finish()
    })
    expect(screen.getByText(left ? 'Editing notes' : 'Home')).toBeVisible()
  },
)

it('resumes monitoring a running plan without submitting a second execution', async () => {
  const user = userEvent.setup()
  const load = vi.fn()
  const executePlan = vi.fn()
  useImportStore.setState({
    importPlan: { ...plan, execution_status: 'running', processed_items: 1 },
    loadImportPlan: load,
    executeImportPlan: executePlan,
  })
  render(
    <MemoryRouter>
      <Importer />
    </MemoryRouter>,
  )
  expect(load).toHaveBeenCalledOnce()
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '33')
  expect(screen.queryByRole('button', { name: /^Confirm import/ })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Check import status' }))
  expect(load).toHaveBeenCalledTimes(2)
  expect(executePlan).not.toHaveBeenCalled()
})

it('does not start a second poll or write while canceling an active import', async () => {
  const running = { ...plan, execution_status: 'running' as const }
  useTreeStore.setState({ reloadTree: vi.fn() })
  useImportStore.setState({ importPlan: plan })
  const executePlan = vi
    .spyOn(importAPI, 'executeImportPlan')
    .mockResolvedValue(running)
  const read = vi
    .spyOn(importAPI, 'getImportPlan')
    .mockResolvedValue({ ...running, execution_status: 'canceled' })
  const cancel = vi
    .spyOn(importAPI, 'cancelImportPlan')
    .mockResolvedValue({ ...running, cancel_requested: true })
  vi.useFakeTimers()
  try {
    const store = useImportStore.getState()
    const run = store.executeImportPlan()
    await Promise.resolve()
    await store.loadImportPlan()
    await store.executeImportPlan()
    await store.cancelImportPlan()
    await store.cancelImportPlan()
    expect(cancel).toHaveBeenCalledExactlyOnceWith(running)
    expect(useImportStore.getState().importPlan?.cancel_requested).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    await run
    expect(read).toHaveBeenCalledOnce()
    expect(executePlan).toHaveBeenCalledOnce()
    expect(useImportStore.getState().importPlan?.execution_status).toBe(
      'canceled',
    )
  } finally {
    vi.useRealTimers()
  }
})

it('keeps a failed ZIP ready to retry and clears the file, error and focus together', async () => {
  const user = userEvent.setup()
  const createImportPlan = vi.fn().mockResolvedValue(false)
  const executeImportPlan = vi.fn()
  useImportStore.setState({
    loadImportPlan: vi.fn(),
    createImportPlan,
    executeImportPlan,
  })
  const { container } = render(
    <MemoryRouter>
      <Importer />
    </MemoryRouter>,
  )
  const choose = screen.getByRole('button', { name: 'Select Zip File' })
  const preview = screen.getByRole('button', { name: 'Preview import plan' })
  const input = container.querySelector<HTMLInputElement>('input[type=file]')!
  const file = new File(['archive'], 'review.zip')
  await user.upload(input, file)
  expect(choose).toHaveAccessibleDescription(/review.zip.*7 B/)
  await user.click(preview)
  expect(await screen.findByRole('alert')).toHaveTextContent(/try again/)
  expect(preview).toBeEnabled()
  await user.click(preview)
  expect(createImportPlan).toHaveBeenCalledTimes(2)
  expect(createImportPlan).toHaveBeenLastCalledWith(file)
  await user.click(screen.getByRole('button', { name: 'Clear selection' }))
  expect(choose).toHaveFocus()
  expect(input.files).toHaveLength(0)
  expect(preview).toBeDisabled()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(executeImportPlan).not.toHaveBeenCalled()
})
