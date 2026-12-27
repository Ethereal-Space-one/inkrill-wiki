import i18n from '@/lib/i18n'
import './taskProgress.css'

// Both renderers already walk lists for numbering. Carry one accumulator
// through nested lists, anchored to the first real checkbox in a mixed list.
// No additional document walk, content nodes or stored Markdown metadata.
export class TaskProgress<T> {
  first?: T
  private completed = 0
  private total = 0

  add(item: T, checked: boolean) {
    this.first ??= item
    this.total++
    if (checked) this.completed++
  }

  attributes() {
    const count = `${this.completed}/${this.total}`
    const label = i18n.t('visual.command.taskList', { ns: 'editor' })
    // Reserve both numbers at their widest so 9/10 → 10/10 never reflows text.
    const width = 2 * String(this.total).length + 1
    return {
      'data-task-progress': count,
      'aria-description': `${label} ${count}`,
      style: `--task-progress: ${(100 * this.completed) / this.total}%; --task-width: ${width}ch`,
    }
  }
}
