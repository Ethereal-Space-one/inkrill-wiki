import { expect, it } from 'vitest'
import { memberGroups } from './memberGroups'

const member = (userId: string, clientId: string, username = 'Alex') => ({
  userId,
  clientId,
  username,
  canEdit: true,
  color: clientId,
})

it('groups by account rather than displayed name and keeps each cursor addressable', () => {
  const one = member('a', '1')
  const other = member('b', '2')
  const here = member('a', '3', 'Renamed')
  const third = member('a', '4')
  const members = [one, other, here, third]
  expect(memberGroups({ members, clientId: '3' })).toEqual([
    [here, one, third],
    [other],
  ])
  expect(memberGroups({ members, clientId: '2' })).toEqual([
    [other],
    [one, here, third],
  ])
  expect(members).toEqual([one, other, here, third])
})

it('drops disconnected windows without counting the same account twice on reconnect', () => {
  const one = member('a', '1')
  const other = member('b', '2')
  const again = member('a', '3')
  const here = member('a', '4')
  expect(memberGroups({ members: [one, other], clientId: '4' })).toEqual([
    [one],
    [other],
  ])
  expect(
    memberGroups({ members: [other, again, here], clientId: '4' }),
  ).toEqual([[here, again], [other]])
  expect(memberGroups({ members: [other, here], clientId: '4' })).toEqual([
    [here],
    [other],
  ])
  expect(memberGroups({ members: [] })).toEqual([])
})
