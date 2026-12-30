import type { LiveState } from './session'

// Only the roster groups accounts. Each connection keeps its own cursor,
// color and client ID, including the current user's other windows.
export function memberGroups({
  members,
  clientId,
}: Pick<LiveState, 'members' | 'clientId'>) {
  const groups = new Map<string, LiveState['members']>()
  const current = members.find((member) => member.clientId === clientId)
  if (current) groups.set(current.userId, [current])
  for (const member of members) {
    if (member === current) continue
    const windows = groups.get(member.userId)
    if (windows) windows.push(member)
    else groups.set(member.userId, [member])
  }
  return Array.from(groups.values())
}
