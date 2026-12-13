import type { PairingGame } from './pairing'
import type { MonradGameHistory, MonradPlayerInfo } from './pairing-monrad'

export const RECOVERY_LIMIT = 12

export interface Meeting {
  white: number
  round: number
}
export function pairKey(a: number, b: number) {
  return a < b ? a + '-' + b : b + '-' + a
}

// Enumerate unordered pairings of a small even field. At 12 players there
// are 10,395 possibilities. Keep the first minimum in score order.
export function fewestRematches(
  players: MonradPlayerInfo[],
  history: MonradGameHistory,
  last: Map<string, Meeting>,
  barred: boolean,
) {
  if (players.length > RECOVERY_LIMIT || players.length % 2) return null
  let best: PairingGame[] | null = null
  let minimum = Infinity
  const path: PairingGame[] = []
  function visit(remaining: MonradPlayerInfo[], count: number) {
    if (count >= minimum) return
    if (!remaining.length) {
      minimum = count
      best = path.slice()
      return
    }
    const [a, ...rest] = remaining
    for (const b of rest) {
      if (barred && a.clubId > 0 && a.clubId === b.clubId) continue
      const previous = last.get(pairKey(a.id, b.id))
      const aWhite = previous
        ? previous.white === b.id
        : (history.whiteCounts.get(a.id) ?? 0) < (history.whiteCounts.get(b.id) ?? 0)
      path.push({ whitePlayerId: aWhite ? a.id : b.id, blackPlayerId: aWhite ? b.id : a.id })
      visit(
        rest.filter((p) => p !== b),
        count + (previous ? 1 : 0),
      )
      path.pop()
    }
  }
  visit(players, 0)
  return best === null ? null : { games: best as PairingGame[], count: minimum }
}
