import { Eye, EyeOff } from 'lucide-react'
import { useId, useState, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'

export function PasswordInput({
  label,
  ...props
}: ComponentProps<typeof Input> & { label: string }) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  const { t } = useTranslation('auth')
  const reveal = visible && !props.readOnly
  const hint = t(reveal ? 'login.hidePassword' : 'login.showPassword')
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <div className="login__password">
        <Input
          {...props}
          id={id}
          className="h-11 pr-12"
          type={reveal ? 'text' : 'password'}
        />
        <button
          type="button"
          aria-controls={id}
          title={hint}
          aria-label={hint}
          disabled={props.readOnly}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setVisible((v) => !v)}
        >
          {reveal ? (
            <EyeOff aria-hidden size={18} />
          ) : (
            <Eye aria-hidden size={18} />
          )}
        </button>
      </div>
    </>
  )
}
