import type { PairingGame, PairingPlayerInfo } from '../domain/pairing'
import { preparePairing } from '../domain/pairing'
import {
  BERGER_CLUB_RESTRICTION,
  bergerRoundCounts,
  hasBergerClubConflict,
  isBergerPlayerActive,
  pairBergerRound,
} from '../domain/pairing-berger'
import type { MonradGameHistory, MonradPlayerInfo } from '../domain/pairing-monrad'
import type { NordicPlayerInfo } from '../domain/pairing-nordic'
import { PairingAlternative, type PairingProposal } from '../domain/pairing-proposal'
import { fewestRematches, type Meeting, pairKey, RECOVERY_LIMIT } from '../domain/pairing-recovery'
import {
  type PairingRequest,
  PairingTimeoutError,
  runPairingWithDeadline,
} from '../domain/pairing-runner'
import { compareSwedishNames } from '../domain/player-names'
import { getPlayerRating } from '../domain/ratings'
import { sv } from '../lib/swedish-text'
import type { RoundDto } from '../types/api'
import { getActiveDataProvider, getDataProvider } from './active-provider'
import { getPairingExecutor } from './pairing-executor-provider'
import { getDatabaseService, withSave } from './service-provider'

const PAIRING_TIMEOUT_MS = 10_000

export async function listRoundsLocal(tournamentId: number): Promise<RoundDto[]> {
  return getDatabaseService().games.listRounds(tournamentId)
}

export async function getRoundLocal(tournamentId: number, roundNr: number): Promise<RoundDto> {
  const result = getDatabaseService().games.getRound(tournamentId, roundNr)
  if (!result) throw new Error(`Round ${roundNr} not found`)
  return result
}

function insertGames(
  tournamentId: number,
  roundNr: number,
  games: { whitePlayerId: number | null; blackPlayerId: number | null }[],
  lotNrMap: Map<number, number>,
): void {
  const db = getDatabaseService()
  for (let i = 0; i < games.length; i++) {
    const g = games[i]
    db.games.insertGame(
      tournamentId,
      roundNr,
      i + 1, // boardNr is 1-indexed
      g.whitePlayerId,
      g.blackPlayerId,
      g.whitePlayerId != null ? (lotNrMap.get(g.whitePlayerId) ?? 0) : 0,
      g.blackPlayerId != null ? (lotNrMap.get(g.blackPlayerId) ?? 0) : 0,
    )
  }
}

function assignLotNumbers(players: PairingPlayerInfo[], initialPairing: string): void {
  // Sort by rating descending; equal ratings in Swedish name order so the
  // seeding does not depend on database order.
  players.sort(
    (a, b) =>
      b.rating - a.rating ||
      compareSwedishNames(a.lastName ?? '', a.firstName ?? '', b.lastName ?? '', b.firstName ?? ''),
  )

  if (initialPairing === 'Slumpad' || initialPairing === 'Random') {
    for (const p of players) {
      p.lotNr = Math.floor(Math.random() * 1000000000)
    }
  } else {
    for (let i = 0; i < players.length; i++) {
      players[i].lotNr = i + 1
    }
  }
}

function sortByScoreAndLotNr(players: PairingPlayerInfo[]): void {
  // For Berger: sort by score (descending), then lotNr (ascending)
  // Since we don't track score in PairingPlayerInfo, we assume lotNr order
  // is the initial order (players already have lotNr assigned)
  players.sort((a, b) => {
    if (a.lotNr !== b.lotNr) return a.lotNr - b.lotNr
    return 0
  })
}

// Reads tournament state, awaits pairing (up to PAIRING_TIMEOUT_MS), then writes.
// Safe because pairing is triggered by a single TD per client; there's no local
// UI path to mutate the tournament mid-await. P2P replication only applies
// inbound changes between explicit user actions, not during this function.
export async function pairNextRoundLocal(tournamentId: number): Promise<RoundDto> {
  const db = getDatabaseService()
  const tournament = db.tournaments.get(tournamentId)
  if (!tournament) throw new Error(`Tournament ${tournamentId} not found`)

  const players = db.tournamentPlayers.list(tournamentId)
  const rounds = db.games.listRounds(tournamentId)
  const roundsPlayed = rounds.length
  const nextRoundNr = roundsPlayed + 1

  const allResultsEntered = rounds.every((r) => r.hasAllResults)

  const pairingPlayers: PairingPlayerInfo[] = players.map((p) => ({
    id: p.id,
    rating: getPlayerRating(p, tournament.ratingChoice),
    withdrawnFromRound: p.withdrawnFromRound,
    lotNr: p.lotNr,
    lastName: p.lastName,
    firstName: p.firstName,
    addedAtRound: p.addedAtRound,
    protectFromByeInDebut: p.protectFromByeInDebut,
  }))

  // Berger is a deterministic round-robin; keep the legacy synchronous path.
  // Note: Berger has its own bye logic (every player byes exactly once across
  // a full cycle in an odd field), so the late-add bye protection further down
  // does NOT apply here. Late-adds to a Berger tournament are blocked at the
  // repository layer (see tournamentplayers.assertCanAdd).
  if (tournament.pairingSystem === 'Berger') {
    if (roundsPlayed === 0 && hasBergerClubConflict(tournament)) {
      throw new Error(BERGER_CLUB_RESTRICTION)
    }
    return withSave(
      () => pairBerger(tournamentId, tournament, pairingPlayers, roundsPlayed),
      'Lotta rond',
      (r) => `Rond ${r.roundNr}`,
      (r) => ({ kind: 'pairing', tournamentId, roundNr: r.roundNr }),
    )
  }

  const eligible = preparePairing({
    nrOfRounds: tournament.nrOfRounds,
    roundsPlayed,
    nextRoundNr,
    initialPairing: tournament.initialPairing,
    allResultsEntered,
    players: pairingPlayers,
  })

  const history = buildGameHistory(rounds)
  const isNordic =
    tournament.pairingSystem === 'Nordisk Schweizer' ||
    tournament.pairingSystem === 'Nordic Schweizer'
  const playerScores = buildPlayerScores(eligible, rounds)
  const order = (monrad: boolean) => {
    const activePlayers = eligible.map((p) => ({ ...p }))
    // Monrad round 2+: restore lot numbers from the previous round's game
    // records rather than re-assigning by rating. NordicSchweizer always
    // re-initializes (rating-based) regardless of round.
    if (roundsPlayed > 0 && monrad) {
      activePlayers.sort((a, b) => b.rating - a.rating)
      restoreLotNrsFromRound(activePlayers, rounds[rounds.length - 1])
    } else {
      assignLotNumbers(activePlayers, tournament.initialPairing)
    }

    activePlayers.sort((a, b) => {
      const scoreA = playerScores.get(a.id) ?? 0
      const scoreB = playerScores.get(b.id) ?? 0
      if (scoreA !== scoreB) return scoreB - scoreA
      return a.lotNr - b.lotNr
    })
    for (let i = 0; i < activePlayers.length; i++) {
      activePlayers[i].lotNr = i + 1
    }

    return activePlayers
  }
  const ordered = order(!isNordic)
  const choices = byeCandidates(ordered, rounds, nextRoundNr)
  const bye = choices[0] ?? null

  async function attempt(
    roster: PairingPlayerInfo[],
    skip: PairingPlayerInfo | null,
    nordic: boolean,
  ) {
    const activePlayers = roster
      .filter((p) => p.id !== skip?.id)
      .map((p, i) => ({ ...p, lotNr: i + 1 }))
    const req: PairingRequest = nordic
      ? {
          kind: 'nordic',
          args: {
            players: activePlayers.map<NordicPlayerInfo>((p) => ({
              id: p.id,
              lotNr: p.lotNr,
              clubId: players.find((pl) => pl.id === p.id)?.clubIndex ?? 0,
              score: playerScores.get(p.id) ?? 0,
            })),
            history,
            barredPairing,
            roundsPlayed,
          },
        }
      : {
          kind: 'monrad',
          args: {
            players: activePlayers.map<MonradPlayerInfo>((p) => ({
              id: p.id,
              lotNr: p.lotNr,
              clubId: players.find((pl) => pl.id === p.id)?.clubIndex ?? 0,
            })),
            history,
            barredPairing,
          },
        }

    try {
      const result = await runPairingWithDeadline(getPairingExecutor(), req, PAIRING_TIMEOUT_MS)
      return result.games
    } catch (err) {
      if (err instanceof PairingTimeoutError) {
        throw new Error(
          'Det gick inte att lotta rundan i tid. Försök igen eller kontakta support om problemet kvarstår.',
        )
      }
      throw err
    }
  }
  const barredPairing = tournament.barredPairing
  // An odd field with no eligible bye cannot form a full round.
  const games = choices.length ? await attempt(ordered, bye, isNordic) : null
  if (games) return saveRound(games, ordered, bye)

  const message = pairingImpossibleMessage(barredPairing, roundsPlayed)
  if (!roundsPlayed || ordered.length > RECOVERY_LIMIT || tournament.chess4 || !choices.length)
    throw new Error(message)
  const last = new Map<string, Meeting>()
  for (const round of rounds)
    for (const game of round.games) {
      if (game.whitePlayer && game.blackPlayer)
        last.set(pairKey(game.whitePlayer.id, game.blackPlayer.id), {
          white: game.whitePlayer.id,
          round: round.roundNr,
        })
    }
  const snapshot = JSON.stringify([tournament, players, rounds])
  function offer(
    games: PairingGame[],
    roster: PairingPlayerInfo[],
    skip: PairingPlayerInfo | null,
    reason: string,
  ): never {
    const name = (id: number | null) => {
      const p = players.find((p) => p.id === id)!
      return [p.firstName, p.lastName].filter(Boolean).join(' ')
    }
    const boards: PairingProposal['boards'] = games.map((g) => ({
      white: name(g.whitePlayerId),
      black: name(g.blackPlayerId),
      previous: last.get(pairKey(g.whitePlayerId!, g.blackPlayerId!))?.round,
    }))
    if (skip) boards.push({ white: name(skip.id), black: 'Frirond' })
    throw new PairingAlternative(message, {
      tournamentId,
      roundNr: nextRoundNr,
      reason,
      boards,
      approve: async () => {
        if (
          getActiveDataProvider() ||
          getDatabaseService() !== db ||
          snapshot !==
            JSON.stringify([
              db.tournaments.get(tournamentId),
              db.tournamentPlayers.list(tournamentId),
              db.games.listRounds(tournamentId),
            ])
        ) {
          throw new Error('Turneringen har ändrats. Försök lotta på nytt.')
        }
        return saveRound(games, roster, skip, reason)
      },
    })
  }

  for (const skip of choices) {
    if (skip?.id === bye?.id) continue
    const alternative = await attempt(ordered, skip, isNordic)
    if (alternative) offer(alternative, ordered, skip, 'Annan frirond')
  }
  if (isNordic) {
    const monrad = order(true)
    for (const skip of byeCandidates(monrad, rounds, nextRoundNr)) {
      const alternative = await attempt(monrad, skip, false)
      if (alternative)
        offer(
          alternative,
          monrad,
          skip,
          'Monrad' + (skip?.id !== bye?.id ? ' med annan frirond' : ''),
        )
    }
  }
  let best: { games: PairingGame[]; count: number; skip: PairingPlayerInfo | null } | undefined
  for (const skip of choices) {
    const field = ordered
      .filter((p) => p.id !== skip?.id)
      .map((p) => ({ ...p, clubId: players.find((pl) => pl.id === p.id)?.clubIndex ?? 0 }))
    const result = fewestRematches(field, history, last, barredPairing)
    if (result && (!best || result.count < best.count)) best = { ...result, skip }
  }
  if (best) {
    const reason = best.count
      ? best.count + ' returmöte' + (best.count === 1 ? '' : 'n')
      : 'Alternativ lottning'
    offer(
      best.games,
      ordered,
      best.skip,
      reason + (best.skip?.id !== bye?.id ? ' med annan frirond' : ''),
    )
  }
  throw new Error(message)

  function saveRound(
    games: PairingGame[],
    roster: PairingPlayerInfo[],
    bye: PairingPlayerInfo | null,
    reason?: string,
  ) {
    const lotNrMap = new Map(roster.map((p) => [p.id, p.lotNr]))
    const allGames = [...games]
    if (bye) {
      allGames.push({ whitePlayerId: bye.id, blackPlayerId: null })
    }

    return withSave(
      () => {
        insertGames(tournamentId, nextRoundNr, allGames, lotNrMap)
        if (bye) {
          db.games.setResult(tournamentId, nextRoundNr, allGames.length, {
            resultType: 'WHITE_WIN_WO',
          })
        }
        return db.games.getRound(tournamentId, nextRoundNr)!
      },
      'Lotta rond',
      (r) => (reason ? `Rond ${r.roundNr}, ${reason}` : `Rond ${r.roundNr}`),
      (r) => ({ kind: 'pairing', tournamentId, roundNr: r.roundNr }),
    )
  }
}

/**
 * Shown in the "Kan inte lotta" dialog (rendered with white-space: pre-line).
 * Barred pairing can only be switched off before round 1 is paired, so the
 * club hint is only offered then.
 */
function pairingImpossibleMessage(barredPairing: boolean, roundsPlayed: number): string {
  if (barredPairing && roundsPlayed === 0) {
    return (
      'Lottning är inte möjlig!\nFör att lösa detta, avmarkera ' +
      `"${sv.tournament.barredPairing}" i turneringsinställningarna, ` +
      'eller ändra vilka spelare som deltar.'
    )
  }
  return (
    'Lottning är inte möjlig!\nFör att lösa detta, ändra vilka spelare som deltar ' +
    '(utgå/lägg till) eller avsluta turneringen genom att sätta antal ronder till ' +
    'antalet lottade ronder.'
  )
}

/**
 * Restore lot numbers from the previous round's game records. Reads the
 * lotNr stored at pairing time. Players not found in the round (e.g. newly
 * un-withdrawn) get MAX_VALUE so they sort to the end.
 */
function restoreLotNrsFromRound(players: PairingPlayerInfo[], round: RoundDto): void {
  for (const p of players) {
    let found = false
    for (const g of round.games) {
      if (g.whitePlayer?.id === p.id) {
        p.lotNr = g.whitePlayer.lotNr
        found = true
        break
      }
      if (g.blackPlayer?.id === p.id) {
        p.lotNr = g.blackPlayer.lotNr
        found = true
        break
      }
    }
    if (!found) {
      p.lotNr = 2147483647
    }
  }
}

/**
 * Return eligible byes in priority order, lowest ranked first.
 * Even fields have a single option with no bye.
 *
 * A late-added player whose first paired round is `nextRoundNr` and who
 * has `protectFromByeInDebut` set is excluded on the first pass since it's
 * unkind to give a newcomer a bye in the first round they actually play.
 * If protection eliminates every candidate, fall back to the original rule.
 */
function byeCandidates(
  sortedPlayers: PairingPlayerInfo[],
  rounds: RoundDto[],
  nextRoundNr: number,
): (PairingPlayerInfo | null)[] {
  if (sortedPlayers.length % 2 === 0) return [null]
  const hadBye = new Set<number>()
  for (const round of rounds) {
    for (const g of round.games) {
      if (g.whitePlayer && !g.blackPlayer) {
        hadBye.add(g.whitePlayer.id)
      }
      if (g.blackPlayer && !g.whitePlayer) {
        hadBye.add(g.blackPlayer.id)
      }
    }
  }

  const isProtectedDebut = (p: PairingPlayerInfo): boolean =>
    p.protectFromByeInDebut === true && (p.addedAtRound ?? 0) + 1 === nextRoundNr

  const available = sortedPlayers.filter((p) => !hadBye.has(p.id)).reverse()
  const regular = available.filter((p) => !isProtectedDebut(p))
  return regular.length ? regular : available
}

function buildPlayerScores(players: PairingPlayerInfo[], rounds: RoundDto[]): Map<number, number> {
  const scores = new Map<number, number>()
  for (const p of players) scores.set(p.id, 0)

  for (const round of rounds) {
    for (const g of round.games) {
      if (g.whitePlayer) {
        scores.set(g.whitePlayer.id, (scores.get(g.whitePlayer.id) ?? 0) + g.whiteScore)
      }
      if (g.blackPlayer) {
        scores.set(g.blackPlayer.id, (scores.get(g.blackPlayer.id) ?? 0) + g.blackScore)
      }
    }
  }
  return scores
}

function buildGameHistory(rounds: RoundDto[]): MonradGameHistory {
  const meetings = new Set<string>()
  const whiteCounts = new Map<number, number>()

  for (const round of rounds) {
    for (const g of round.games) {
      const wId = g.whitePlayer?.id
      const bId = g.blackPlayer?.id

      if (wId != null && bId != null) {
        const key = wId < bId ? `${wId}-${bId}` : `${bId}-${wId}`
        meetings.add(key)
      }

      if (wId != null) {
        whiteCounts.set(wId, (whiteCounts.get(wId) ?? 0) + 1)
      }
    }
  }

  return { meetings, whiteCounts }
}

interface TournamentInfo {
  nrOfRounds: number
  initialPairing: string
}

function pairBerger(
  tournamentId: number,
  tournament: TournamentInfo,
  players: PairingPlayerInfo[],
  roundsPlayed: number,
): RoundDto {
  const db = getDatabaseService()

  if (roundsPlayed > 0) {
    throw new Error('Det finns redan lottade ronder! Berger lottar alla ronder i ett svep!')
  }

  const activePlayers = players.filter(isBergerPlayerActive)

  if (activePlayers.length < 2) {
    throw new Error('Lägg till några spelare först!')
  }

  const { minimum: minRounds } = bergerRoundCounts(activePlayers.length)
  if (tournament.nrOfRounds < minRounds) {
    throw new Error(
      `För att lotta en Berger-turnering med ${activePlayers.length} spelare krävs minst ${minRounds} ronder.`,
    )
  }

  // Assign lot numbers
  assignLotNumbers(activePlayers, tournament.initialPairing)
  sortByScoreAndLotNr(activePlayers)

  // Build lotNr map for DB storage
  const lotNrMap = new Map<number, number>()
  for (const p of activePlayers) {
    lotNrMap.set(p.id, p.lotNr)
  }

  // Build player ID list (add null for bye if odd)
  const playerIds: (number | null)[] = activePlayers.map((p) => p.id)
  if (playerIds.length % 2 === 1) {
    playerIds.push(null)
  }

  // Generate all rounds
  const hasBye = playerIds.includes(null)
  for (let roundNr = 1; roundNr <= tournament.nrOfRounds; roundNr++) {
    const games = pairBergerRound(playerIds, roundNr)
    insertGames(tournamentId, roundNr, games, lotNrMap)

    // Berger rotates the empty seat between white and black.
    if (hasBye) {
      const byeGame = games.findIndex((g) => g.blackPlayerId === null || g.whitePlayerId === null)
      if (byeGame !== -1) {
        db.games.setResult(tournamentId, roundNr, byeGame + 1, {
          resultType: games[byeGame].whitePlayerId === null ? 'BLACK_WIN_WO' : 'WHITE_WIN_WO',
        })
      }
    }
  }

  return db.games.getRound(tournamentId, 1)!
}

export async function unpairLastRoundLocal(tournamentId: number): Promise<void> {
  const db = getDatabaseService()
  const rounds = db.games.listRounds(tournamentId)
  const lastRoundNr = rounds.length > 0 ? rounds[rounds.length - 1].roundNr : 0
  const isBerger = db.tournaments.get(tournamentId)?.pairingSystem === 'Berger'
  return withSave(
    () => {
      if (rounds.length === 0) throw new Error('No rounds to unpair')

      if (isBerger) {
        // Berger: remove all rounds
        for (const r of rounds) {
          db.games.unpairRound(tournamentId, r.roundNr)
        }
      } else {
        db.games.unpairRound(tournamentId, lastRoundNr)
      }
    },
    'Ångra lottning',
    isBerger ? 'Alla ronder' : `Rond ${lastRoundNr}`,
  )
}

export async function listRounds(tournamentId: number): Promise<RoundDto[]> {
  return getDataProvider().rounds.list(tournamentId)
}

export async function getRound(tournamentId: number, roundNr: number): Promise<RoundDto> {
  return getDataProvider().rounds.get(tournamentId, roundNr)
}

export async function pairNextRound(tournamentId: number): Promise<RoundDto> {
  return getDataProvider().rounds.pairNext(tournamentId)
}

export async function unpairLastRound(tournamentId: number): Promise<void> {
  return getDataProvider().rounds.unpairLast(tournamentId)
}
