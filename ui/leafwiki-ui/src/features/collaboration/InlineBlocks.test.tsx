import { act, fireEvent, render, screen } from '@testing-library/react'
import { useRef, useEffect } from 'react'
import { MemoryRouter } from 'react-router'
import copy from 'copy-to-clipboard'
import { InlineBlocks } from './InlineBlocks'
import { type BlockSourceTarget, useInlineBlocks } from './InlineBlocksViews'
import { openLiveEditor } from './liveEditor'

vi.mock('copy-to-clipboard', () => ({ default: vi.fn(() => true) }))

function start(initial: string) {
  let live!: ReturnType<typeof openLiveEditor>
  const onChange = vi.fn()
  const openSource = vi.fn<(target: BlockSourceTarget) => void>()
  const invalid = vi.fn()
  function Harness() {
    const host = useRef<HTMLDivElement>(null)
    const { blocks, onBlock } = useInlineBlocks()
    useEffect(() => {
      live = openLiveEditor(host.current!, initial, {
        label: 'content',
        inline: true,
        editable: true,
        onChange,
        onSelection: vi.fn(),
        onInvalid: invalid,
        onBlock,
      })
      return () => live.destroy()
    }, [onBlock])
    return (
      <>
        <div ref={host} />
        <InlineBlocks path="doc" blocks={blocks} openSource={openSource} />
      </>
    )
  }
  render(
    <MemoryRouter>
      <Harness />
    </MemoryRouter>,
  )
  return { live, onChange, openSource, invalid, view: live.commandView()! }
}

describe('inline block integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperties(Range.prototype, {
      getClientRects: { configurable: true, value: () => [] },
      getBoundingClientRect: { configurable: true, value: () => new DOMRect() },
    })
  })
  afterEach(() => {
    Reflect.deleteProperty(Range.prototype, 'getClientRects')
    Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect')
  })

  it('previews math without editing and opens the correct repeated source after a remote shift', () => {
    const formula = '$$\r\nE=mc^2\r\n$$'
    const initial = ['Intro', formula, 'Middle', formula].join('\r\n\r\n')
    const { onChange, invalid, openSource, live } = start(initial)
    expect(document.querySelectorAll('.katex-display')).toHaveLength(2)
    const block = screen.getAllByTestId('live-toggle-block')[1]
    fireEvent.click(block)
    expect(block).toHaveAttribute('aria-expanded', 'false')
    expect(document.querySelectorAll('.katex-display')).toHaveLength(1)
    fireEvent.click(screen.getAllByTestId('live-block-source')[1])
    const target = openSource.mock.calls[0][0]
    const changed = 'New\r\n\r\n' + initial
    act(() => {
      expect(live.applyRemote(changed)).toBe(true)
    })
    const text = changed.replaceAll('\r\n', '\n')
    expect(target.resolve(changed)).toEqual({
      from: text.lastIndexOf('$$\nE'),
      to: text.length,
    })
    expect(target.resolve(changed.slice(0, -2))).toBeNull()
    act(() => live.setEditable(false))
    expect(target.resolve(changed)).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
    expect(invalid).not.toHaveBeenCalled()
  })

  it('copies the exact current code after editing and remote changes without adding a save', () => {
    const { onChange, view, live } = start('~~~js\nabc\n~~~')
    act(() => view.dispatch(view.state.tr.insertText('!', 4)))
    fireEvent.click(screen.getByTestId('live-code-copy'))
    expect(copy).toHaveBeenCalledWith('abc!')
    expect(onChange).toHaveBeenCalledTimes(1)
    act(() => {
      expect(live.applyRemote('~~~js\nnew code\n~~~')).toBe(true)
    })
    fireEvent.click(screen.getByTestId('live-code-copy'))
    expect(copy).toHaveBeenLastCalledWith('new code')
    expect(onChange).toHaveBeenCalledTimes(1)
    act(() => {
      expect(live.applyRemote('Only prose')).toBe(true)
    })
    expect(screen.queryByTestId('live-code-copy')).toBeNull()
  })

  it('renders collapsed highlights as closed disclosures without changing the source', () => {
    const { onChange } = start(':::collapsed Notes\nInside ==hidden==\n:::')
    const preview = screen.getByTestId('live-block-preview')
    expect(preview.querySelector('details')).not.toHaveAttribute('open')
    expect(preview.querySelector('details mark')).toHaveTextContent('hidden')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('uses the sanitized reader for raw HTML only after an explicit preview request', () => {
    const raw = '<div><b>Label</b><script>bad()</script></div>'
    const { onChange } = start(raw)
    expect(document.querySelector('.live-block-literal')).toHaveTextContent(raw)
    expect(screen.queryByTestId('live-block-preview')).toBeNull()
    fireEvent.click(screen.getByTestId('live-toggle-block'))
    const preview = screen.getByTestId('live-block-preview')
    expect(preview).toHaveTextContent('Label')
    expect(preview.querySelector('script')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('never shows old controls after an updated document removes the protected node', () => {
    const initial = '$$\nx+y\n$$'
    const { openSource, live } = start(initial)
    fireEvent.click(screen.getByTestId('live-block-source'))
    const target = openSource.mock.calls[0][0]
    act(() => {
      expect(live.applyRemote('No formula')).toBe(true)
    })
    expect(target.resolve(initial)).toBeNull()
    expect(screen.queryByTestId('live-block-source')).toBeNull()
  })
})
