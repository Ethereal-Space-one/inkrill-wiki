import { describe, expect, it } from 'vitest'
import { buildRevisionAssetUrl, resolveRevisionAssetUrl } from './revisions'

describe('revision attachment paths', () => {
  const base = '/api/pages/p/revisions/r/assets/'
  const resolve = (src: string) => resolveRevisionAssetUrl('p', 'r', src)

  it('accepts both Unicode and escaped Markdown without changing the suffix', () => {
    const name = '评审 #1?.pdf'
    const src = encodeURIComponent(name) + '?v=3#page=2'
    expect(resolve('/assets/p/' + src)).toBe(base + src)
    expect(resolve('assets/p/评审%20%231%3F.pdf?v=3#page=2')).toBe(base + src)
    expect(buildRevisionAssetUrl('p', 'r', name)).toBe(
      base + encodeURIComponent(name),
    )
  })

  it('preserves literal percent sequences in the name and in the manifest', () => {
    expect(resolve('/assets/p/100%.txt')).toBe(base + '100%25.txt')
    expect(resolve('/assets/p/part%2520one.txt')).toBe(
      base + 'part%2520one.txt',
    )
    expect(buildRevisionAssetUrl('p', 'r', 'part%20one.txt')).toBe(
      base + 'part%2520one.txt',
    )
  })

  it('does not retarget other pages or interpret encoded separators as folders', () => {
    for (const src of [
      '/assets/other/a.png',
      '/assets/p/a%2Fb',
      '/assets/p/%2e%2e',
      'https://example.org/assets/p/a.png',
    ]) {
      expect(resolve(src)).toBe(src)
    }
  })
})
