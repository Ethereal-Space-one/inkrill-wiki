import '@/lib/i18n'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PermalinkDialog } from './PermalinkDialog'

vi.mock('@/components/BaseDialog', () => ({
  default: ({
    children,
    dialogDescription,
  }: {
    children?: ReactNode
    dialogDescription?: ReactNode
  }) => (
    <div>
      <div>{dialogDescription}</div>
      {children}
    </div>
  ),
}))

const getConfig = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api/config', () => ({ getConfig }))

const copyMock = vi.fn<(text: string) => Promise<boolean>>()
vi.mock('copy-to-clipboard', () => ({
  default: (text: string) => copyMock(text),
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const page = { id: 'abc123', slug: 'my-page', title: 'My Page' }

describe('PermalinkDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    copyMock.mockResolvedValue(true)
    getConfig.mockResolvedValue({ publicAccess: false })
  })

  it('explains that the link survives moves and still requires sign-in', async () => {
    render(<PermalinkDialog page={page} />)

    expect(
      screen.getByTestId('permalink-dialog-purpose-note'),
    ).toHaveTextContent(/rename or move.*does not change access/i)
    expect(await screen.findByText(/Recipients must sign in/i)).toBeVisible()
    expect(screen.getByLabelText('Permanent link')).toHaveAttribute('readonly')
  })

  it.each([
    [{ publicAccess: true }, /reading without signing in/i],
    [
      { authDisabled: true, publicAccess: true },
      /read and edit without signing in/i,
    ],
    [{ httpRemoteUserEnabled: true, publicAccess: false }, /external sign-in/i],
  ] as const)(
    'shows the current access policy for %o',
    async (config, text) => {
      getConfig.mockResolvedValueOnce(config)
      render(<PermalinkDialog page={page} />)
      expect(await screen.findByText(text)).toBeVisible()
      expect(getConfig).toHaveBeenCalledOnce()
      expect(copyMock).not.toHaveBeenCalled()
    },
  )

  it('does not claim a private site when the current policy is unknown', async () => {
    getConfig.mockRejectedValueOnce(new Error('offline'))
    render(<PermalinkDialog page={page} />)
    expect(
      await screen.findByText(/could not verify site access/i),
    ).toBeVisible()
    expect(screen.getByTestId('permalink-dialog-copy-button')).toBeEnabled()
  })

  it('copies the fully-qualified permalink URL', async () => {
    const user = userEvent.setup()
    render(<PermalinkDialog page={page} />)

    const button = screen.getByTestId('permalink-dialog-copy-button')
    await user.click(button)

    expect(copyMock).toHaveBeenCalledTimes(1)
    expect(copyMock).toHaveBeenCalledWith(
      expect.stringContaining('/p/abc123/my-page'),
    )
    expect(button).toHaveAttribute('data-copied', 'true')
    expect(toast.success).toHaveBeenCalledWith('Permalink copied')

    copyMock.mockResolvedValueOnce(false)
    await user.click(button)
    expect(button).toHaveAttribute('data-copied', 'false')
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/copy it manually/i),
    )
    expect(toast.success).toHaveBeenCalledOnce()
  })

  it('ignores late clipboard success after a newer attempt was denied', async () => {
    const user = userEvent.setup()
    let complete!: (ok: boolean) => void
    const pending = new Promise<boolean>((resolve) => {
      complete = resolve
    })
    copyMock
      .mockReturnValueOnce(pending)
      .mockRejectedValueOnce(new Error('denied'))
    render(<PermalinkDialog page={page} />)
    const button = screen.getByTestId('permalink-dialog-copy-button')
    await user.click(button)
    expect(toast.success).not.toHaveBeenCalled()
    expect(button).toHaveAttribute('data-copied', 'false')
    await user.click(button)
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/copy it manually/i),
    )
    await act(async () => {
      complete(true)
      await pending
    })
    expect(toast.success).not.toHaveBeenCalled()
    expect(button).toHaveAttribute('data-copied', 'false')
  })
})
