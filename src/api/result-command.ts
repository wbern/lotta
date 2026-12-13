import type { GameDto, ResultType, SetResultRequest } from '../types/api'

export interface SetResultCommand extends SetResultRequest {
  tournamentId: number
  roundNr: number
  boardNr: number
  expectedPrior: ResultType
}

export type CommandOutcome =
  | { status: 'applied' }
  | { status: 'idempotent' }
  | { status: 'conflict'; current: ResultType }

export class ResultConflictError extends Error {
  readonly current: ResultType

  constructor(current: ResultType) {
    super(`Result conflict: board already has ${current}`)
    this.name = 'ResultConflictError'
    this.current = current
  }
}

interface CommandDeps {
  getCurrentResult: (tournamentId: number, roundNr: number, boardNr: number) => Promise<GameDto>
  applyResult: (
    tournamentId: number,
    roundNr: number,
    boardNr: number,
    result: SetResultRequest,
  ) => Promise<void>
}

export async function handleSetResult(
  cmd: SetResultCommand,
  deps: CommandDeps,
): Promise<CommandOutcome> {
  const { tournamentId, roundNr, boardNr, resultType, whiteScore, blackScore, expectedBoard } = cmd
  const game = await deps.getCurrentResult(tournamentId, roundNr, boardNr)
  const current = game.resultType
  if (
    expectedBoard &&
    (expectedBoard.whitePlayerId !== (game.whitePlayer?.id ?? null) ||
      expectedBoard.blackPlayerId !== (game.blackPlayer?.id ?? null))
  ) {
    return { status: 'conflict', current }
  }
  const sameResult =
    current === resultType &&
    (whiteScore === undefined || whiteScore === game.whiteScore) &&
    (blackScore === undefined || blackScore === game.blackScore)
  if (sameResult) {
    // A failed IndexedDB write leaves the score in memory. An explicit retry
    // must reach persistence, even when it would normally be a no-op.
    if (!cmd.retrySave || !expectedBoard) return { status: 'idempotent' }
  } else if (
    current !== cmd.expectedPrior ||
    (expectedBoard &&
      (expectedBoard.whiteScore !== game.whiteScore ||
        expectedBoard.blackScore !== game.blackScore))
  ) {
    return { status: 'conflict', current }
  }
  await deps.applyResult(tournamentId, roundNr, boardNr, { resultType, whiteScore, blackScore })
  return { status: 'applied' }
}

export function createCommandDeps(provider: {
  rounds: Pick<import('./data-provider').DataProvider['rounds'], 'get'>
  results: Pick<import('./data-provider').DataProvider['results'], 'set'>
}): CommandDeps {
  return {
    getCurrentResult: async (tournamentId, roundNr, boardNr) => {
      const round = await provider.rounds.get(tournamentId, roundNr)
      const game = round.games.find((g) => g.boardNr === boardNr)
      if (!game) throw new Error(`Board ${boardNr} not found in round ${roundNr}`)
      return game
    },
    applyResult: async (tournamentId, roundNr, boardNr, result) => {
      await provider.results.set(tournamentId, roundNr, boardNr, result)
    },
  }
}
