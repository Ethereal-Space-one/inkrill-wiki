import { useTranslation } from 'react-i18next'
import type { EditorState } from 'prosemirror-state'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu'
import { isDiagramKind } from './DiagramSource'
import { canAlign, readAlignment } from '../editor/visual/paragraphAlignment'
import {
  additions,
  additionIcons,
  additionLabel,
  alignIcons,
  available,
  type Addition,
  type Alignment,
} from './inlineAdditionCommands'

export function AlignmentItems({
  state,
  choose,
}: {
  state: EditorState
  choose: (direction: Alignment) => void
}) {
  const { t } = useTranslation('editor')
  if (!canAlign(state)) return null
  const current = readAlignment(state)
  return (
    <div
      className="inline-alignment"
      role="group"
      aria-label={t('alignment.label')}
    >
      <span>{t('alignment.label')}</span>
      {(['left', 'center', 'right'] as const).map((direction) => {
        const Icon = alignIcons[direction]
        return (
          <DropdownMenuItem
            key={direction}
            data-testid={'live-align-' + direction}
            aria-label={t(`alignment.${direction}`)}
            title={t(`alignment.${direction}`)}
            aria-current={current === direction || undefined}
            textValue={t(`alignment.${direction}`)}
            onSelect={() => choose(direction)}
          >
            <Icon aria-hidden />
          </DropdownMenuItem>
        )
      })}
    </div>
  )
}

export function AdditionItems({
  state,
  choose,
  showAlign,
  align,
}: {
  state: EditorState
  choose: (kind: Addition) => void
  showAlign: boolean
  align: (direction: Alignment) => void
}) {
  const { t } = useTranslation('editor')
  const actions = additions.filter((kind) => available(state, kind))
  if (!actions.length && !(showAlign && canAlign(state))) return null
  return (
    <div
      role="group"
      className="inline-additions"
      aria-label={t('alignment.group')}
    >
      <DropdownMenuLabel className="visual-editor__line-label">
        {t('alignment.group')}
      </DropdownMenuLabel>
      {showAlign && <AlignmentItems state={state} choose={align} />}
      {[false, true].map((advanced) => {
        const commands = actions.filter(
          (kind) => (kind === 'equation' || isDiagramKind(kind)) === advanced,
        )
        if (!commands.length) return null
        return (
          <div key={String(advanced)}>
            {advanced && (
              <DropdownMenuLabel className="visual-editor__line-label">
                {t('diagrams.group')}
              </DropdownMenuLabel>
            )}
            <div className="grid grid-cols-2">
              {commands.map((kind) => {
                const Icon = additionIcons[kind]
                const title = t(additionLabel(kind))
                return (
                  <DropdownMenuItem
                    key={kind}
                    data-testid={'live-insert-' + kind}
                    data-line-handoff={
                      kind === 'divider' || kind === 'subpages' ? undefined : ''
                    }
                    textValue={title}
                    aria-label={title}
                    title={title + ' · /' + kind}
                    onSelect={() => choose(kind)}
                  >
                    <Icon aria-hidden />
                    <span>{title}</span>
                  </DropdownMenuItem>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}
