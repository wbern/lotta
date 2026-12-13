import type { PairingGame } from './pairing.ts'

export const BERGER_CLUB_RESTRICTION =
  'Berger kan inte kombineras med klubbspärr. Stäng av klubbspärren eller välj ett annat lottningssystem.'

export function hasBergerClubConflict(settings: {
  pairingSystem: string
  barredPairing: boolean
}): boolean {
  return settings.pairingSystem === 'Berger' && settings.barredPairing
}

export function bergerRoundCounts(playerCount: number) {
  const full = playerCount % 2 === 0 ? playerCount - 1 : playerCount
  // Keep the existing minimum for shorter club schedules with an odd field.
  return { full, minimum: playerCount - 1 }
}

export function isBergerPlayerActive(player: { withdrawnFromRound: number }): boolean {
  return player.withdrawnFromRound === -1 || player.withdrawnFromRound > 1
}

export function bergerScheduleWarning(planned: number, full: number): string {
  if (planned > full) return `Efter ${full} ${full === 1 ? 'rond' : 'ronder'} blir det returmöten.`
  return `Med ${planned} ${planned === 1 ? 'rond' : 'ronder'} möter inte alla varandra. För ett komplett schema behövs ${full} ${full === 1 ? 'rond' : 'ronder'}.`
}

/**
 * Berger round-robin pairing algorithm.
 * Generates pairings for a single round of a round-robin tournament.
 *
 * @param playerIds Player IDs in seed order (sorted by score then lotNr)
 * @param roundNr The round number to generate (1-indexed)
 * @returns Array of game pairings with white/black player IDs
 */
export function pairBergerRound(playerIds: (number | null)[], roundNr: number): PairingGame[] {
  const gamesPerRound = Math.ceil(playerIds.length / 2)

  // Construct upper and lower rows
  const upper: (number | null)[] = []
  const lower: (number | null)[] = []

  for (let i = 0; i < gamesPerRound; i++) {
    let pos: number
    if (i % 2 === 0) {
      pos = Math.floor(i / 2)
    } else {
      pos = Math.floor(playerIds.length / 2) + Math.floor(i / 2)
    }
    upper.push(playerIds[pos])
    lower.push(playerIds[playerIds.length - 1 - pos])
  }

  // Rotate to the correct round
  for (let i = 1; i < roundNr; i++) {
    rotate(upper, lower)
  }

  // Create games with color assignment
  return createGames(upper, lower, roundNr)
}

function rotate(upper: (number | null)[], lower: (number | null)[]): void {
  // Move first element from upper to position 1 in lower
  const fromUpper = upper.shift()!
  lower.splice(1, 0, fromUpper)

  // Move last element from lower to end of upper
  const fromLower = lower.pop()!
  upper.push(fromLower)
}

function createGames(
  upper: (number | null)[],
  lower: (number | null)[],
  roundNr: number,
): PairingGame[] {
  const games: PairingGame[] = []

  for (let i = 0; i < upper.length; i++) {
    let whiteId: number | null
    let blackId: number | null

    if (roundNr % 2 === 1) {
      // Odd round: positions 0, 2, 4... → upper has white
      if (i % 2 === 0) {
        whiteId = upper[i]
        blackId = lower[i]
      } else {
        whiteId = lower[i]
        blackId = upper[i]
      }
    } else {
      // Even round: positions 2, 4, 6... → upper has white; 0, 1 → lower has white
      if (i % 2 === 0 && i >= 2) {
        whiteId = upper[i]
        blackId = lower[i]
      } else {
        whiteId = lower[i]
        blackId = upper[i]
      }
    }

    games.push({ whitePlayerId: whiteId, blackPlayerId: blackId })
  }

  return games
}
