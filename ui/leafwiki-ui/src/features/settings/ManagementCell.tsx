import type { ReactNode } from 'react'
import './management-table.css'

// Narrow rows have visible labels. Screen readers already get the column heading.
export function ManagementCell({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <td className="settings__table-cell">
      <span aria-hidden className="management-label text-muted text-xs">
        {label}
      </span>
      {children}
    </td>
  )
}
