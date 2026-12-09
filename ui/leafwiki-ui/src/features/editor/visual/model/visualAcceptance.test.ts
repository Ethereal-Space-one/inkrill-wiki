import type { Node } from 'prosemirror-model'
import { EditorState, TextSelection } from 'prosemirror-state'
import { describe, expect, it, vi } from 'vitest'
import { openVisualSession } from '../visualSession'
import { readVisualDraft, writeVisualDraft } from './index'

const list = ['7) 检查', '  + [X] 核对', '    1. 内部', '  + [ ] 校对']
const table = [
  '| 栏目| 比例 | 人员|',
  '| :---| :---: |---:|',
  '| _重点_ | `a\\|b` | ~~弃用~~ |',
]
const oldUrl = '/assets/p1/手册%20%28甲%29.pdf?page=2#审批'
const newUrl = '/assets/p1/手册%20%28乙%29.pdf?page=4#完成'
const visualUrl = '/assets/p1/手册%20%28丙%29.pdf?page=6#公示'
const attachmentLine =
  `下载 [**新版**](<${oldUrl}> "初稿")，查看 [旧版][ Guide ]、` +
  '![示意图][IMG] 和 ![细节](</assets/p1/花 %23.png> "旧图片"){width=62.50%}。'
const legacy = [
  "[GUIDE]:  </assets/p1/旧手册%23.pdf> '留档'",
  '[IMG]:  </assets/p1/示意图.png> "图注"',
  '',
  ':::appendix 旧格式',
  '   ',
  '<section><p>保留 &amp; 格式</p></section>',
  '',
  ':::',
  '',
  '   ',
]
const source = [
  '\uFEFF  # 上新 🥀 ##',
  '',
  '发布前',
  '',
  ...list,
  '',
  ...table,
  '',
  attachmentLine,
  '',
  ...legacy,
]

function textPosition(doc: Node, text: string) {
  let result = -1
  doc.descendants((node, position) => {
    if (node.isText && node.text === text) result = position
  })
  expect(result, `Position of ${text}`).toBeGreaterThan(0)
  return result
}

describe('editing a mixed Markdown document', () => {
  it.each([
    { name: 'LF', newline: '\n' },
    { name: 'CRLF', newline: '\r\n' },
  ])(
    'preserves imported list nesting and untouched source when toggling a task with $name',
    ({ newline }) => {
      const original = source.join(newline)
      const draft = readVisualDraft(original)
      const parentItem = draft.doc.child(2).child(0)
      expect(parentItem.children.map(({ type }) => type.name)).toEqual([
        'paragraph',
        'bullet_list',
      ])
      const taskList = parentItem.child(1)
      expect(taskList.children.map(({ attrs }) => attrs.checked)).toEqual([
        true,
        false,
      ])
      expect(taskList.child(0).child(1).attrs.order).toBe(1)
      const task = taskList.child(1)
      let taskPosition = -1
      draft.doc.descendants((node, position) => {
        if (node === task) taskPosition = position
      })
      expect(taskPosition).toBeGreaterThan(0)
      const { tr } = EditorState.create({ doc: draft.doc })
      const edited = writeVisualDraft(
        draft,
        tr.setNodeMarkup(taskPosition, undefined, {
          ...task.attrs,
          checked: true,
        }).doc,
      )
      const saved = readVisualDraft(edited)
      const savedList = saved.doc.child(2)
      expect(savedList.attrs.order).toBe(7)
      const savedTaskList = savedList.child(0).child(1)
      expect(savedTaskList.children.map(({ attrs }) => attrs.checked)).toEqual([
        true,
        true,
      ])
      expect(savedTaskList.child(0).child(1).attrs.order).toBe(1)
      expect(savedTaskList.child(0).child(1).textContent).toBe('内部')
      const beforeList = original.indexOf(list[0])
      const afterList = newline.repeat(2) + table[0]
      expect(edited.slice(0, saved.blocks[2].from)).toBe(
        original.slice(0, beforeList),
      )
      expect(edited.slice(saved.blocks[2].to)).toBe(
        original.slice(original.indexOf(afterList)),
      )
    },
  )

  it('carries only accepted visual changes into a source draft and reopens that draft', () => {
    const original = source.join('\r\n')
    let markdown = original
    const onChange = vi.fn((content: string) => {
      markdown = content
    })
    const update = vi.fn()
    const options: Parameters<typeof openVisualSession>[2] = {
      onChange,
      onOpenSource: vi.fn(),
      onOpenLink: vi.fn(),
      onOpenAssets: vi.fn(),
      update,
      commandLabel: (action) => action,
      menuId: 'visual-acceptance-menu',
      label: 'Visual editor',
      uploadingLabel: () => 'Uploading',
      upload: vi.fn(),
      uploadFinished: vi.fn(),
      addWidget: () => () => {},
    }
    const mountEditor = () =>
      openVisualSession(document.createElement('div'), markdown, options)
    const first = mountEditor()
    try {
      expect(onChange).not.toHaveBeenCalled()
      const cell = textPosition(first.view.state.doc, '比例')
      first.view.dispatch(
        first.view.state.tr.insertText('占比', cell, cell + 2),
      )
      const accepted = markdown
      expect(accepted).toContain('占比')
      expect(accepted.slice(accepted.indexOf(attachmentLine))).toBe(
        original.slice(original.indexOf(attachmentLine)),
      )

      const protectedNode = first.view.state.doc.lastChild!
      expect(protectedNode.type.name).toBe('protected_block')
      const end = first.view.state.doc.content.size
      first.view.dispatch(
        first.view.state.tr.delete(end - protectedNode.nodeSize, end),
      )
      expect(update.mock.lastCall?.[0].failed).toBe(true)
      expect(onChange).toHaveBeenCalledTimes(1)
      expect(markdown).toBe(accepted)
    } finally {
      first.destroy()
    }

    markdown = markdown.replace(oldUrl, newUrl)
    const reopened = mountEditor()
    try {
      expect(onChange).toHaveBeenCalledTimes(1)
      const reloaded = reopened.view.state.doc
      const savedTable = reloaded.children.find(
        (node) => node.type.name === 'table',
      )!
      const headers = savedTable.child(0).children
      expect(headers.map(({ attrs }) => attrs.align)).toEqual([
        'left',
        'center',
        'right',
      ])
      expect(headers[1].textContent).toBe('占比')
      expect(
        savedTable.child(1).child(0).firstChild?.firstChild?.marks[0].type.name,
      ).toBe('em')
      expect(savedTable.child(1).child(1).textContent).toBe('a|b')
      expect(
        savedTable.child(1).child(2).firstChild?.firstChild?.marks[0].type.name,
      ).toBe('strike')
      const versionPosition = textPosition(reloaded, '新版')
      const version = reloaded.nodeAt(versionPosition)!
      expect(version.marks.map(({ attrs }) => attrs.href)).toContain(newUrl)
      expect(version.marks.map(({ type }) => type.name)).toContain('strong')
      const selection = TextSelection.create(
        reloaded,
        versionPosition,
        versionPosition + 2,
      )
      reopened.view.dispatch(reopened.view.state.tr.setSelection(selection))
      expect(reopened.handle.insertLink('新版', visualUrl)).toBe(true)
      expect(onChange).toHaveBeenCalledTimes(2)
      const saved = readVisualDraft(markdown).doc
      const savedVersion = saved.nodeAt(textPosition(saved, '新版'))
      expect(savedVersion?.marks.map(({ attrs }) => attrs.href)).toContain(
        visualUrl,
      )
      expect(savedVersion?.marks.map(({ type }) => type.name)).toContain(
        'strong',
      )
      expect(
        saved.nodeAt(textPosition(saved, '旧版'))?.marks[0].attrs,
      ).toMatchObject({ href: '/assets/p1/旧手册%23.pdf', title: '留档' })
      const images = saved
        .resolve(textPosition(saved, '新版'))
        .parent.children.filter((node) => node.type.name === 'image')
      expect(images.map(({ attrs }) => attrs.src)).toEqual([
        '/assets/p1/示意图.png',
        '/assets/p1/花 %23.png',
      ])
      expect(images[1].attrs.width).toBe('62.5%')
      expect(markdown.slice(markdown.indexOf(legacy[0]))).toBe(
        legacy.join('\r\n'),
      )
    } finally {
      reopened.destroy()
    }
  })
})
