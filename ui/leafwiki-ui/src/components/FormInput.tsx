import { useId, type ComponentProps } from 'react'
import { Input } from '@/components/ui/input'

type FormInputProps = {
  label?: string
  name?: string
  value: string
  onChange: (value: string) => void
  onFocus?: () => void
  onBlur?: () => void
  placeholder?: string
  testid?: string
  error?: string
  type?: string
  inputMode?: ComponentProps<'input'>['inputMode']
  autoComplete?: string
  autoFocus?: boolean
  readOnly?: boolean
  allowedHotkeys?: string
}

export function FormInput({
  label,
  name,
  value,
  autoComplete,
  autoFocus,
  onChange,
  onFocus,
  onBlur,
  testid,
  placeholder,
  error,
  type = 'text',
  inputMode,
  readOnly = false,
  allowedHotkeys,
}: FormInputProps) {
  // Hidden account panels can contain fields with the same autocomplete name.
  const id = useId()
  const errorId = id + '-error'

  return (
    <div className="form-input">
      {label && (
        <label className="form-input__label" htmlFor={id}>
          {label}
        </label>
      )}
      <Input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        autoFocus={autoFocus || false}
        name={name}
        type={type}
        inputMode={inputMode}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={onFocus}
        onBlur={onBlur}
        placeholder={placeholder}
        autoComplete={autoComplete}
        readOnly={readOnly}
        className={error ? 'form-input__input-error' : ''}
        data-testid={testid}
        data-allow-hotkeys={allowedHotkeys}
      />
      {error && (
        <p className="form-input__error" id={errorId} aria-live="polite">
          {error}
        </p>
      )}
    </div>
  )
}
