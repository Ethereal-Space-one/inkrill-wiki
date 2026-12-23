import type { PageNode } from '@/lib/api/pages'

// Show the path only where a title alone is ambiguous within this group.
export function duplicateTitles(pages: PageNode[]) {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const { title } of pages) {
    if (seen.has(title)) duplicates.add(title)
    seen.add(title)
  }
  return duplicates
}
