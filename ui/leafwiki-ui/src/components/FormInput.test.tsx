import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { FormInput } from './FormInput'

it('links labels to the right field even when two password panels share a name', async () => {
  const user = userEvent.setup()
  const props = {
    type: 'password',
    name: 'current-password',
    autoComplete: 'current-password',
    value: '',
    onChange: vi.fn(),
  }
  render(
    <>
      <FormInput {...props} label="Change password" />
      <FormInput {...props} label="Disable verification" />
    </>,
  )

  const first = screen.getByLabelText('Change password')
  const second = screen.getByLabelText('Disable verification')
  expect(first.id).not.toBe(second.id)
  await user.click(screen.getByText('Disable verification'))
  expect(second).toHaveFocus()
  expect(second).toHaveAttribute('autocomplete', 'current-password')
})

it('associates a validation message with its input only while invalid', () => {
  const props = {
    label: 'Expiration date',
    type: 'date',
    value: '',
    onChange: vi.fn(),
  }
  const { rerender } = render(<FormInput {...props} />)
  const field = screen.getByLabelText('Expiration date')
  rerender(<FormInput {...props} error="Choose a future date" />)
  expect(field).toHaveAttribute('aria-invalid', 'true')
  expect(field).toHaveAccessibleDescription('Choose a future date')
  rerender(<FormInput {...props} />)
  expect(field).not.toHaveAttribute('aria-invalid')
  expect(field).not.toHaveAttribute('aria-describedby')
})
