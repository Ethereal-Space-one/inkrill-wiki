import '@/lib/i18n'
import { User } from '@/lib/api/users'
import { useSessionStore } from '@/stores/session'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { UserActionsMenu } from './UserActionsMenu'

const admin: User = {
  id: 'admin-id',
  username: 'admin',
  email: 'admin@example.com',
  role: 'admin',
  totpEnabled: false,
  mustSetPassword: false,
}

const other: User = {
  id: 'other-id',
  username: 'jane',
  email: 'jane@example.com',
  role: 'editor',
  totpEnabled: false,
  mustSetPassword: false,
}

describe('UserActionsMenu', () => {
  beforeEach(() => {
    useSessionStore.setState({ user: admin })
  })

  it('renders for another user', () => {
    render(<UserActionsMenu user={other} />)
    expect(screen.getByRole('button', { name: /jane/ })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument()
  })

  it('hides administrative actions when the session loses permission', () => {
    useSessionStore.setState({ user: { ...admin, role: 'editor' } })
    render(<UserActionsMenu user={other} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('does not render for the current user (own password is changed in account settings)', () => {
    render(<UserActionsMenu user={admin} />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
