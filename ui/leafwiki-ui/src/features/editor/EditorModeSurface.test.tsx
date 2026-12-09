import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { EditorModeSurface } from './EditorModeSurface'
import type { EditorMode } from './editorModes'
import { usePageEditorStore } from './pageEditorStore'

afterEach(() =>
  usePageEditorStore.setState(usePageEditorStore.getInitialState()),
)

const markdown =
  '3. 发布\n   - 执行\n     - [x] 检查\n\n![图](assets/page/image.png)\n'
const mode = (id: string): EditorMode => ({
  id,
  label: id,
  render: ({ initialValue, onChange }) => (
    <textarea
      aria-label={id}
      defaultValue={initialValue}
      onChange={(event) => onChange(event.currentTarget.value)}
    />
  ),
})
const shell = () => ({
  pageId: 'page',
  connect: vi.fn(),
  onChange: vi.fn((content: string) =>
    usePageEditorStore.getState().setContent(content),
  ),
  onOpenSource: vi.fn(),
  onOpenLink: vi.fn(),
  onOpenAssets: vi.fn(),
  onError: vi.fn(),
})

it('mounts each mode with the same draft and only publishes actual edits', () => {
  usePageEditorStore.getState().setContent(markdown)
  const props = shell()
  const source = mode('markdown')
  const visual = mode('visual')
  const { rerender } = render(
    <EditorModeSurface key={source.id} mode={source} {...props} />,
  )

  rerender(<EditorModeSurface key={visual.id} mode={visual} {...props} />)
  expect(screen.getByRole('textbox', { name: 'visual' })).toHaveValue(markdown)
  expect(props.onChange).not.toHaveBeenCalled()

  const edited = markdown.replace('检查', '核对附件')
  fireEvent.change(screen.getByRole('textbox', { name: 'visual' }), {
    target: { value: edited },
  })
  rerender(<EditorModeSurface key={source.id} mode={source} {...props} />)
  expect(screen.getByRole('textbox', { name: 'markdown' })).toHaveValue(edited)
  expect(props.onChange).toHaveBeenCalledTimes(1)
})
