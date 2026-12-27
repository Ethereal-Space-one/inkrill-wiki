import TagInputWithSuggestions from '@/components/TagInputWithSuggestions'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { FrontmatterScalarType } from '@/lib/api/pages'
import { ChevronDown, ChevronRight, Plus, Tag, Trash2 } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import {
  type EditorPropertyField,
  isEditableProperty,
} from './typedFrontmatter'

const METADATA_ALLOWED_HOTKEYS = 'Mod+KeyS Escape'

type PageFrontmatterPanelProps = {
  defaultExpanded?: boolean
  onPendingTagChange?: (value: string) => void
  tags: string[]
  fields: EditorPropertyField[]
  errors: Record<string, string>
  typed: boolean
  hasUnsupportedFields: boolean
  onTagsChange: (tags: string[]) => void
  onFieldsChange: (fields: EditorPropertyField[]) => void
}

function getFieldValue(field: EditorPropertyField) {
  if (field.type === 'list') {
    return field.value
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean)
      .join(', ')
  }

  return field.value
}

export function PageFrontmatterPanel({
  defaultExpanded = false,
  onPendingTagChange,
  tags,
  fields,
  errors,
  typed,
  hasUnsupportedFields,
  onTagsChange,
  onFieldsChange,
}: PageFrontmatterPanelProps) {
  const { t } = useTranslation('editor')
  const [showInternalFields, setShowInternalFields] = useState(false)
  const [focusFieldId, setFocusFieldId] = useState<string>()
  const formId = useId()
  const nextFieldId = useRef(0)
  const newKeyInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    newKeyInput.current?.focus()
  }, [focusFieldId])

  const normalizedTags = useMemo(() => {
    const seen = new Set<string>()
    return tags.filter((tag) => {
      const normalized = tag.trim().toLocaleLowerCase()
      if (!normalized) return false
      if (seen.has(normalized)) return false
      seen.add(normalized)
      return true
    })
  }, [tags])

  const visibleFields = useMemo(
    () =>
      fields.flatMap((field, index) =>
        field.internal ? [] : [{ field, index }],
      ),
    [fields],
  )

  const internalFields = useMemo(
    () => fields.filter((field) => field.internal),
    [fields],
  )

  const updateField = (index: number, patch: Partial<EditorPropertyField>) => {
    onFieldsChange(
      fields.map((field, currentIndex) =>
        currentIndex === index ? { ...field, ...patch } : field,
      ),
    )
  }

  const removeField = (index: number) => {
    onFieldsChange(fields.filter((_, currentIndex) => currentIndex !== index))
  }

  const addField = () => {
    const id = `${formId}-property-${nextFieldId.current++}`
    onFieldsChange([...fields, { id, key: '', type: 'text', value: '' }])
    setFocusFieldId(id)
  }

  const hasErrors = Object.keys(errors).length > 0

  const protectedFields =
    typed && visibleFields.some(({ field }) => !isEditableProperty(field))
  const summaryParts = [
    t('frontmatterPanel.tagCount', { count: normalizedTags.length }),
    t('frontmatterPanel.propertyCount', { count: visibleFields.length }),
  ]

  return (
    <section
      className="page-frontmatter-panel"
      data-testid="page-frontmatter-panel"
    >
      <Accordion
        type="single"
        collapsible
        defaultValue={defaultExpanded ? 'metadata' : undefined}
        className="page-frontmatter-panel__accordion"
      >
        <AccordionItem
          value="metadata"
          className="page-frontmatter-panel__item"
        >
          <AccordionTrigger
            className={`page-frontmatter-panel__trigger${hasErrors ? 'page-frontmatter-panel__trigger--has-errors' : ''}`}
          >
            <div className="page-frontmatter-panel__topline flex-wrap gap-y-1">
              <div
                className={`page-frontmatter-panel__title-row${hasErrors ? 'page-frontmatter-panel__title-row--has-errors' : ''}`}
              >
                <Tag className="page-frontmatter-panel__title-icon" size={14} />
                <span className="page-frontmatter-panel__title">
                  {t('frontmatterPanel.metadataTitle')}
                </span>
              </div>
              <span
                className={`page-frontmatter-panel__summary max-w-full whitespace-normal${hasErrors ? 'page-frontmatter-panel__summary--has-errors' : ''}`}
              >
                {summaryParts.join(' • ')}
              </span>
            </div>
          </AccordionTrigger>
          <AccordionContent className="page-frontmatter-panel__content">
            <div className="page-frontmatter-panel__stack">
              <div className="page-frontmatter-panel__row page-frontmatter-panel__row--tags">
                <div className="page-frontmatter-panel__section-heading page-frontmatter-panel__section-heading--inline">
                  {t('frontmatterPanel.tagsHeading')}
                </div>
                <div className="page-frontmatter-panel__tags-field">
                  <TagInputWithSuggestions
                    tags={normalizedTags}
                    onTagsChange={onTagsChange}
                    onPendingTagChange={onPendingTagChange}
                    placeholder={t('frontmatterPanel.addTagPlaceholder')}
                    variant="metadata"
                    inputTestId="page-frontmatter-tag-input"
                    inputHotkeys={METADATA_ALLOWED_HOTKEYS}
                  />
                  {errors.tags ? (
                    <p
                      className="page-frontmatter-panel__error"
                      data-testid="page-frontmatter-tags-error"
                    >
                      {errors.tags}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="page-frontmatter-panel__row page-frontmatter-panel__row--properties">
                <div className="page-frontmatter-panel__section-heading page-frontmatter-panel__section-heading--inline">
                  {t('frontmatterPanel.propertiesHeading')}
                </div>
                <div className="page-frontmatter-panel__properties">
                  <div className="page-frontmatter-panel__properties-scroll custom-scrollbar">
                    {visibleFields.length > 0 && (
                      <div className="page-frontmatter-panel__fields">
                        {visibleFields.map(({ field, index }) => {
                          const editable = typed
                            ? isEditableProperty(field)
                            : true
                          const keyReadOnly =
                            !editable || (field.path?.length ?? 0) > 1
                          const keyError = errors[`properties.${index}.key`]
                          const valueError = errors[`properties.${index}.value`]
                          const ValueInput = field.multiline ? Textarea : Input
                          const valueProps = {
                            'aria-label': t('frontmatterPanel.valueLabel', {
                              field: field.key || index + 1,
                            }),
                            'aria-invalid': Boolean(valueError),
                            'aria-describedby': valueError
                              ? `${formId}-value-error-${index}`
                              : undefined,
                            className: `page-frontmatter-panel__field-value${!editable ? ' page-frontmatter-panel__field-value--readonly' : ''}${valueError ? ' page-frontmatter-panel__input--error' : ''}`,
                            'data-testid': `page-frontmatter-field-value-${index}`,
                            'data-allow-hotkeys': METADATA_ALLOWED_HOTKEYS,
                          }
                          return (
                            <div key={field.id ?? index}>
                              <div
                                className={`page-frontmatter-panel__field-row${typed ? 'page-frontmatter-panel__field-row--typed' : ''}`}
                              >
                                <Input
                                  ref={
                                    focusFieldId === field.id && field.id
                                      ? newKeyInput
                                      : undefined
                                  }
                                  value={field.key}
                                  readOnly={keyReadOnly}
                                  onChange={(event) =>
                                    updateField(index, {
                                      key: event.target.value,
                                    })
                                  }
                                  placeholder={t(
                                    'frontmatterPanel.keyPlaceholder',
                                  )}
                                  aria-label={t(
                                    'frontmatterPanel.keyPlaceholder',
                                  )}
                                  aria-invalid={Boolean(keyError)}
                                  aria-describedby={
                                    keyError
                                      ? `${formId}-key-error-${index}`
                                      : undefined
                                  }
                                  title={keyReadOnly ? field.key : undefined}
                                  className={`page-frontmatter-panel__field-key${keyReadOnly ? 'page-frontmatter-panel__field-key--readonly' : ''}${keyError ? 'page-frontmatter-panel__input--error' : ''}`}
                                  data-testid={`page-frontmatter-field-key-${index}`}
                                  data-allow-hotkeys={METADATA_ALLOWED_HOTKEYS}
                                />
                                {typed &&
                                editable &&
                                field.type === 'boolean' ? (
                                  <select
                                    {...valueProps}
                                    value={field.value}
                                    onChange={(event) =>
                                      updateField(index, {
                                        value: event.target.value,
                                      })
                                    }
                                  >
                                    <option value="true">
                                      {t('frontmatterPanel.boolean.true')}
                                    </option>
                                    <option value="false">
                                      {t('frontmatterPanel.boolean.false')}
                                    </option>
                                  </select>
                                ) : (
                                  <ValueInput
                                    {...valueProps}
                                    value={
                                      typed ? field.value : getFieldValue(field)
                                    }
                                    onChange={(event) =>
                                      updateField(index, {
                                        value: event.target.value,
                                        ...(typed ? {} : { type: 'text' }),
                                      })
                                    }
                                    readOnly={!editable}
                                    inputMode={
                                      field.type === 'number'
                                        ? 'decimal'
                                        : undefined
                                    }
                                    rows={field.multiline ? 2 : undefined}
                                    placeholder={t(
                                      'frontmatterPanel.valuePlaceholder',
                                    )}
                                  />
                                )}
                                {typed &&
                                  (editable && !field.path ? (
                                    <select
                                      aria-label={t(
                                        'frontmatterPanel.typeLabel',
                                      )}
                                      className="page-frontmatter-panel__field-type page-frontmatter-panel__field-key"
                                      data-testid={`page-frontmatter-field-type-${index}`}
                                      data-allow-hotkeys={
                                        METADATA_ALLOWED_HOTKEYS
                                      }
                                      value={field.type}
                                      onChange={(event) => {
                                        const type = event.target
                                          .value as FrontmatterScalarType
                                        updateField(index, {
                                          type,
                                          value:
                                            type === 'boolean' &&
                                            field.value !== 'true' &&
                                            field.value !== 'false'
                                              ? 'false'
                                              : field.value,
                                        })
                                      }}
                                    >
                                      <option value="text">
                                        {t('frontmatterPanel.types.text')}
                                      </option>
                                      <option value="number">
                                        {t('frontmatterPanel.types.number')}
                                      </option>
                                      <option value="boolean">
                                        {t('frontmatterPanel.types.boolean')}
                                      </option>
                                    </select>
                                  ) : (
                                    <span
                                      className="page-frontmatter-panel__field-type"
                                      data-testid={`page-frontmatter-field-type-${index}`}
                                    >
                                      {t(
                                        `frontmatterPanel.types.${field.type}`,
                                      )}
                                      {!editable && (
                                        <small>
                                          {t('frontmatterPanel.readOnly')}
                                        </small>
                                      )}
                                    </span>
                                  ))}
                                {editable ? (
                                  <button
                                    type="button"
                                    className="page-frontmatter-panel__field-remove"
                                    onClick={() => removeField(index)}
                                    aria-label={t(
                                      'frontmatterPanel.removeFieldAriaLabel',
                                      {
                                        field: field.key || index + 1,
                                      },
                                    )}
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                ) : (
                                  <span className="page-frontmatter-panel__field-spacer" />
                                )}
                              </div>
                              {keyError && (
                                <p
                                  id={`${formId}-key-error-${index}`}
                                  className="page-frontmatter-panel__error"
                                  data-testid={`page-frontmatter-field-key-error-${index}`}
                                >
                                  {keyError}
                                </p>
                              )}
                              {valueError && (
                                <p
                                  id={`${formId}-value-error-${index}`}
                                  className="page-frontmatter-panel__error"
                                  data-testid={`page-frontmatter-field-value-error-${index}`}
                                >
                                  {valueError}
                                </p>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}

                    {internalFields.length > 0 ? (
                      <div className="page-frontmatter-panel__internal">
                        <button
                          type="button"
                          className="page-frontmatter-panel__internal-toggle"
                          onClick={() =>
                            setShowInternalFields((current) => !current)
                          }
                          data-testid="page-frontmatter-internal-toggle"
                        >
                          {showInternalFields ? (
                            <ChevronDown size={14} />
                          ) : (
                            <ChevronRight size={14} />
                          )}
                          {t('frontmatterPanel.internalFieldsToggle')}
                        </button>

                        {showInternalFields ? (
                          <div className="page-frontmatter-panel__fields page-frontmatter-panel__fields--internal">
                            {internalFields.map((field, index) => (
                              <div
                                key={`internal-field-${index}`}
                                className="page-frontmatter-panel__field-row"
                              >
                                <Input
                                  value={field.key}
                                  readOnly
                                  className="page-frontmatter-panel__field-key page-frontmatter-panel__field-key--readonly"
                                />
                                <Input
                                  type="text"
                                  value={getFieldValue(field)}
                                  readOnly
                                  className="page-frontmatter-panel__field-value page-frontmatter-panel__field-value--readonly"
                                />
                                <span className="page-frontmatter-panel__field-spacer" />
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  <div className="page-frontmatter-panel__actions">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={addField}
                      className="page-frontmatter-panel__add-button"
                      data-testid="page-frontmatter-add-field"
                    >
                      <Plus size={14} />
                      {t('frontmatterPanel.addPropertyButton')}
                    </Button>
                  </div>

                  {visibleFields.length > 0 && (
                    <p className="page-frontmatter-panel__hint">
                      <Trans
                        i18nKey={
                          typed
                            ? 'frontmatterPanel.typedHint'
                            : 'frontmatterPanel.flatHint'
                        }
                        ns="editor"
                        components={{ code: <code /> }}
                      />
                    </p>
                  )}

                  {protectedFields && !hasUnsupportedFields && (
                    <p
                      className="page-frontmatter-panel__notice"
                      data-testid="page-frontmatter-protected"
                    >
                      {t('frontmatterPanel.protectedHint')}
                    </p>
                  )}
                  {hasUnsupportedFields ? (
                    <p
                      className="page-frontmatter-panel__notice"
                      data-testid="page-frontmatter-unsupported-notice"
                    >
                      {t('frontmatterPanel.unsupportedNotice')}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </section>
  )
}
