import { TooltipProvider } from '@/components/ui/tooltip'
import MarkdownPreview from './MarkdownPreview'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PlantUmlPreview } from './PlantUmlPreview'
import { parseSequence, plantError, plantExample } from './PlantUmlSource'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const frame = (source: string) => '@startuml\n' + source + '\n@enduml'

it('shows a stand-alone sequence for the built-in example and updates as it changes', () => {
  const { rerender } = render(<PlantUmlPreview code={plantExample} />)
  expect(screen.getByRole('img').textContent).toContain('Markdown')
  rerender(<PlantUmlPreview code={frame('A ->')} />)
  expect(screen.getByRole('alert').textContent).toBeTruthy()
  expect(screen.queryByRole('img')).toBeNull()
  rerender(<PlantUmlPreview code={frame('A -> B : 继续')} />)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByText('继续')).toBeTruthy()
})

it('parses quoted aliases, implicit participants, notes, replies, number labels and self messages', () => {
  const code = frame(
    [
      "' internal draft",
      'title 请求',
      'actor "小 林" as U',
      'participant A as "墨溪 编辑器"',
      'autonumber',
      'U -> A : 新建',
      'note over A : 准备',
      'A ->> 存储 : 记录',
      '== 回复 ==',
      'A <<-- 存储 : 完成',
      'A -> A : 下一步',
      'U <-- A : 收到',
    ].join('\n'),
  ).replace(/\n/g, '\r\n')
  expect(parseSequence(code)).toEqual({
    diagram: {
      title: '请求',
      participants: [
        { kind: 'actor', name: '小 林' },
        { kind: 'participant', name: '墨溪 编辑器' },
        { kind: 'participant', name: '存储' },
      ],
      rows: [
        { kind: 'message', from: 0, to: 1, dashed: false, text: '1. 新建' },
        { kind: 'note', at: 1, position: 'over', text: '准备' },
        { kind: 'message', from: 1, to: 2, dashed: false, text: '2. 记录' },
        { kind: 'separator', text: '回复' },
        { kind: 'message', from: 2, to: 1, dashed: true, text: '3. 完成' },
        { kind: 'message', from: 1, to: 1, dashed: false, text: '4. 下一步' },
        { kind: 'message', from: 1, to: 0, dashed: true, text: '5. 收到' },
      ],
    },
  })
  expect(plantError(code)).toBeUndefined()
})

it.each([
  '',
  'A -> B',
  '@startuml\nA -> B',
  frame(''),
  frame('participant A'),
  frame('participant A\nactor A\nA -> B : fail'),
  frame('actor A\nA -> : missing'),
  frame('title T\nclass Example'),
  frame('A -> B : hi\n!include chart.puml'),
  frame('note over missing : ?\nA->B'),
  frame('a -> b') + '\n' + frame('x -> y'),
  frame(Array.from({ length: 17 }, (_, i) => 'A -> N' + i).join('\n')),
  frame('A->B:' + 'a'.repeat(480)),
  frame('A->B\n' + '\n'.repeat(240)),
  frame('A->B\n' + "' comment\n".repeat(1600)),
])('requires a valid, self-contained and bounded sequence (%#)', (code) => {
  expect(plantError(code)).toBeTruthy()
})

it('does not resolve URLs or interpolate raw strings as markup in diagrams or source fallback', () => {
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  const src = 'https://example.invalid/secret'
  const html = '<img src="' + src + '">'
  const { container, rerender } = render(
    <PlantUmlPreview code={frame('A -> B : ' + html)} />,
  )
  expect(
    Array.from(
      screen.getByRole('img').querySelectorAll('text'),
      (node) => node.textContent,
    ),
  ).toContain(html)
  expect(
    container.querySelector('a, image, img, script, foreignObject'),
  ).toBeNull()
  const broken = frame('!includeurl ' + src + '\n' + html)
  rerender(<PlantUmlPreview code={broken} />)
  expect(screen.getByTestId('plantuml-source').textContent).toBe(broken)
  expect(container.querySelector('a, svg, img, script')).toBeNull()
  expect(request).not.toHaveBeenCalled()
})

it('makes space for left and right notes, long labels and rightmost self calls', () => {
  const code = frame(
    [
      '读者 -> 文档 : ' + '笔记'.repeat(40),
      'note left of 读者 : 左侧',
      'note right of 文档 : 右侧',
      '文档 -> 文档 : 读取\\n下一步',
    ].join('\n'),
  )
  render(<PlantUmlPreview code={code} />)
  const diagram = screen.getByTestId('plantuml-sequence')
  const width = Number(diagram.getAttribute('width'))
  expect(diagram.querySelectorAll('tspan').length).toBeGreaterThan(12)
  expect(screen.getByText('下一步')).toBeTruthy()
  for (const box of diagram.querySelectorAll('rect')) {
    expect(Number(box.getAttribute('x'))).toBeGreaterThan(0)
    expect(
      Number(box.getAttribute('x')) + Number(box.getAttribute('width')),
    ).toBeLessThan(width)
  }
})

it('keeps the complete unsupported source next to a valid PlantUML fence in article preview', () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  )
  const unsupported = frame(
    '!includeurl https://example.invalid/private.puml\nA -> B : 目标',
  )
  const content = [
    '~~~PlantUML',
    plantExample,
    '~~~',
    '',
    '```plantuml',
    unsupported,
    '```',
  ].join('\n')
  render(
    <TooltipProvider>
      <MarkdownPreview content={content} />
    </TooltipProvider>,
  )
  expect(screen.getByTestId('plantuml-sequence')).toBeTruthy()
  expect(screen.getByTestId('plantuml-source').textContent).toBe(unsupported)
  expect(screen.getByRole('alert').textContent).toContain('2')
})
