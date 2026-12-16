// Rebase only isolated paragraph replacements. A whole-document digest plus
// the previousVersion in a live event identifies the exact common parent.
// Reconnects, history restores and independent saves have no such proof.
export function mergeParagraphs(
  base: string,
  local: string,
  remote: string,
): string | null {
  if (local === remote || remote === base) return local
  if (local === base) return remote
  const original = base.split('\n')
  const mine = local.split('\n')
  const theirs = remote.split('\n')
  if (mine.length !== original.length || theirs.length !== original.length)
    return null
  let localChange = false
  let remoteChange = false
  const result = []
  for (let i = 0; i < original.length; i++) {
    const a = original[i],
      b = mine[i],
      c = theirs[i]
    if (a !== b) localChange = true
    if (a !== c) remoteChange = true
    if (localChange && remoteChange) return null
    if (!a.trim() && !b.trim() && !c.trim()) {
      localChange = remoteChange = false
    }
    result.push(a === b ? c : b)
  }
  return result.join('\n')
}
