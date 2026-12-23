import { DIALOG_IMAGE_PREVIEW } from '@/lib/registries'
import { useDialogsStore } from '@/stores/dialogs'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { MarkdownImage } from './MarkdownImage'

describe('MarkdownImage', () => {
  beforeEach(() => {
    useDialogsStore.setState({ dialogType: null, dialogProps: null })
  })

  it('appends a ?v= cache-busting param to an /assets/ src', () => {
    render(<MarkdownImage src="/assets/foo.png" alt="foo" />)

    const src = screen.getByAltText('foo').getAttribute('src') ?? ''
    expect(src).toContain('/assets/foo.png')
    expect(src).toMatch(/\?v=\d+$/)
  })

  it('offers the original file on failure and retries when the URL changes', () => {
    const { rerender } = render(
      <MarkdownImage src="/assets/failed.png" alt="plan" />,
    )
    const image = screen.getByAltText('plan')
    const src = image.getAttribute('src')
    fireEvent.error(image)
    expect(screen.getByRole('link', { name: /plan/ })).toHaveAttribute(
      'href',
      src,
    )
    rerender(<MarkdownImage src="/assets/updated.png" alt="plan" />)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.getByAltText('plan')).toBeVisible()
  })

  it('does not create nested or non-web links for failed images', () => {
    render(
      <>
        <a href="/docs">
          <MarkdownImage src="/assets/a.png" alt="a" />
        </a>
        <MarkdownImage src="data:image/png;base64,eA==" alt="b" />
      </>,
    )
    fireEvent.error(screen.getByAltText('a'))
    fireEvent.error(screen.getByAltText('b'))
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.getByRole('link')).toHaveAttribute('href', '/docs')
  })

  it('opens the image preview dialog when not wrapped in a link', () => {
    render(<MarkdownImage src="/assets/foo.png" alt="foo" />)

    fireEvent.click(screen.getByAltText('foo'))

    expect(useDialogsStore.getState().dialogType).toBe(DIALOG_IMAGE_PREVIEW)
  })

  it('renders inline-block so trailing text stays on the same line (#1471)', () => {
    render(<MarkdownImage src="/assets/foo.png" alt="foo" />)

    expect(screen.getByAltText('foo')).toHaveStyle({ display: 'inline-block' })
  })

  it('has no vertical margin so paragraph spacing governs the gap around it (#1524)', () => {
    render(<MarkdownImage src="/assets/foo.png" alt="foo" />)

    expect(screen.getByAltText('foo')).toHaveStyle({
      marginTop: '0px',
      marginBottom: '0px',
    })
  })

  it('lets the surrounding link handle the click instead of opening the preview', () => {
    render(
      <a href="https://github.com/perber/leafwiki">
        <MarkdownImage src="/assets/foo.png" alt="foo" />
      </a>,
    )

    fireEvent.click(screen.getByAltText('foo'))

    expect(useDialogsStore.getState().dialogType).toBeNull()
  })
})
