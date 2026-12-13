import type { Database } from 'sql.js'
import { normaliseRatingChoice } from '../../domain/ratings.ts'
import { calculateScores } from '../../domain/scoring.ts'
import type {
  GameDto,
  PlayerSummaryDto,
  ResultType,
  RoundDto,
  SetResultRequest,
  UpdateBoardOptions,
} from '../../types/api.ts'
import { formatPlayerName, getPlayerPresentation } from '../format-name.ts'

const DEFAULT_SCORES: Record<ResultType, [number, number]> = {
  NO_RESULT: [0, 0],
  WHITE_WIN: [1, 0],
  DRAW: [0.5, 0.5],
  BLACK_WIN: [0, 1],
  WHITE_WIN_WO: [1, 0],
  BLACK_WIN_WO: [0, 1],
  DOUBLE_WO: [0, 0],
  POSTPONED: [1, 1],
  CANCELLED: [0, 0],
}

const RESULT_TYPES: ResultType[] = [
  'NO_RESULT',
  'WHITE_WIN',
  'DRAW',
  'BLACK_WIN',
  'WHITE_WIN_WO',
  'BLACK_WIN_WO',
  'DOUBLE_WO',
  'POSTPONED',
  'CANCELLED',
]

function formatResultDisplay(
  resultType: ResultType,
  whiteScore: number,
  blackScore: number,
): string {
  if (resultType === 'NO_RESULT') return ''
  if (resultType === 'POSTPONED') return 'uppskj'
  if (resultType === 'CANCELLED') return 'inställd'

  const formatScore = (score: number): string => {
    const intPart = Math.floor(score)
    const hasHalf = score - intPart >= 0.4
    if (intPart === 0 && hasHalf) return '½'
    if (intPart === 0 && !hasHalf) return '0'
    return hasHalf ? `${intPart}½` : `${intPart}`
  }

  const suffix =
    resultType === 'WHITE_WIN_WO' || resultType === 'BLACK_WIN_WO' || resultType === 'DOUBLE_WO'
      ? ' wo'
      : ''

  return `${formatScore(whiteScore)}-${formatScore(blackScore)}${suffix}`
}

export class GameRepository {
  private db: Database
  constructor(db: Database) {
    this.db = db
  }

  listRounds(tournamentId: number): RoundDto[] {
    const result = this.db.exec(
      `SELECT DISTINCT round FROM tournamentgames WHERE tournament = ? ORDER BY round`,
      [tournamentId],
    )
    if (result.length === 0) return []

    return result[0].values.map((row) => {
      const roundNr = row[0] as number
      return this.getRound(tournamentId, roundNr)!
    })
  }

  getRound(tournamentId: number, roundNr: number): RoundDto | null {
    const ratingExpr = this.ratingExpression(tournamentId)
    const result = this.db.exec(
      `SELECT
        g.boardnr, g.round, g.whiteplayer, g.blackplayer,
        g.resulttype, g.whitescore, g.blackscore,
        g.whiteplayerlotnr, g.blackplayerlotnr,
        wp.lastname AS wlast, wp.firstname AS wfirst, wc.club AS wclub,
        ${ratingExpr.replace(/P\./g, 'wp.')} AS wrating, wp."index" AS wpid,
        bp.lastname AS blast, bp.firstname AS bfirst, bc.club AS bclub,
        ${ratingExpr.replace(/P\./g, 'bp.')} AS brating, bp."index" AS bpid
      FROM tournamentgames g
      LEFT JOIN tournamentplayers wp ON wp."index" = g.whiteplayer
      LEFT JOIN clubs wc ON wc."index" = wp.clubindex
      LEFT JOIN tournamentplayers bp ON bp."index" = g.blackplayer
      LEFT JOIN clubs bc ON bc."index" = bp.clubindex
      WHERE g.tournament = ? AND g.round = ?
      ORDER BY g.boardnr`,
      [tournamentId, roundNr],
    )

    if (result.length === 0) return null

    const presentation = getPlayerPresentation(this.db)

    let hasAllResults = true
    const games: GameDto[] = result[0].values.map((row) => {
      const resultTypeIndex = row[4] as number
      const resultType = RESULT_TYPES[resultTypeIndex] ?? 'NO_RESULT'
      const whiteScore = row[5] as number
      const blackScore = row[6] as number

      if (resultType === 'NO_RESULT') hasAllResults = false

      const whitePlayer: PlayerSummaryDto | null =
        row[13] != null
          ? {
              id: row[13] as number,
              name: formatPlayerName((row[10] as string) ?? '', row[9] as string, presentation),
              club: row[11] as string | null,
              rating: (row[12] as number) ?? 0,
              lotNr: (row[7] as number) ?? 0,
            }
          : null

      const blackPlayer: PlayerSummaryDto | null =
        row[18] != null
          ? {
              id: row[18] as number,
              name: formatPlayerName((row[15] as string) ?? '', row[14] as string, presentation),
              club: row[16] as string | null,
              rating: (row[17] as number) ?? 0,
              lotNr: (row[8] as number) ?? 0,
            }
          : null

      return {
        boardNr: row[0] as number,
        roundNr: row[1] as number,
        whitePlayer,
        blackPlayer,
        resultType,
        whiteScore,
        blackScore,
        resultDisplay: formatResultDisplay(resultType, whiteScore, blackScore),
      }
    })

    return {
      roundNr,
      hasAllResults,
      gameCount: games.length,
      games,
    }
  }

  setResult(
    tournamentId: number,
    roundNr: number,
    boardNr: number,
    req: SetResultRequest,
  ): GameDto {
    const resultTypeIndex = RESULT_TYPES.indexOf(req.resultType)
    const [defaultWhite, defaultBlack] = this.defaultScoresForTournament(
      tournamentId,
      req.resultType,
    )
    const whiteScore = req.whiteScore ?? defaultWhite
    const blackScore = req.blackScore ?? defaultBlack

    this.db.run(
      `UPDATE tournamentgames SET resulttype = ?, whitescore = ?, blackscore = ?
       WHERE tournament = ? AND round = ? AND boardnr = ?`,
      [resultTypeIndex, whiteScore, blackScore, tournamentId, roundNr, boardNr],
    )

    const round = this.getRound(tournamentId, roundNr)!
    return round.games.find((g) => g.boardNr === boardNr)!
  }

  private defaultScoresForTournament(
    tournamentId: number,
    resultType: ResultType,
  ): [number, number] {
    const rc = this.db.exec(
      'SELECT chess4, pointspergame, maxpointsforwin FROM tournaments WHERE "index" = ?',
      [tournamentId],
    )
    if (rc.length === 0 || rc[0].values.length === 0) return DEFAULT_SCORES[resultType]
    const row = rc[0].values[0]
    const chess4 = row[0] === 'true'
    const pointsPerGame = row[1] as number
    // NULL maxpointsforwin falls back to the legacy chess4 derivation (ADR-0006).
    const maxPointsForWin = row[2] != null ? (row[2] as number) : undefined
    const scores = calculateScores(resultType, { chess4, pointsPerGame, maxPointsForWin })
    return [scores.whiteScore, scores.blackScore]
  }

  insertGame(
    tournamentId: number,
    roundNr: number,
    boardNr: number,
    whitePlayerId: number | null,
    blackPlayerId: number | null,
    whiteLotNr = 0,
    blackLotNr = 0,
  ): void {
    this.db.run(
      `INSERT INTO tournamentgames (tournament, round, boardnr, whiteplayer, blackplayer, resulttype, whitescore, blackscore, whiteplayerlotnr, blackplayerlotnr)
       VALUES (?, ?, ?, ?, ?, 0, 0.0, 0.0, ?, ?)`,
      [tournamentId, roundNr, boardNr, whitePlayerId, blackPlayerId, whiteLotNr, blackLotNr],
    )
  }

  deleteGame(tournamentId: number, roundNr: number, boardNr: number): void {
    this.deleteGames(tournamentId, roundNr, [boardNr])
  }

  deleteGames(tournamentId: number, roundNr: number, boardNrs: number[]): void {
    if (boardNrs.length === 0) return
    this.assertNoRoundGap(tournamentId, roundNr, boardNrs)
    for (const boardNr of boardNrs) {
      this.db.run(
        'DELETE FROM tournamentgames WHERE tournament = ? AND round = ? AND boardnr = ?',
        [tournamentId, roundNr, boardNr],
      )
    }
  }

  /**
   * Rounds are numbered from the count of existing rounds, so emptying round N
   * while a later round exists would make the next pairing reuse a round number
   * (UNIQUE failure). Refuse before touching anything; emptying the latest round
   * is fine.
   */
  private assertNoRoundGap(tournamentId: number, roundNr: number, boardNrs: number[]): void {
    const later = this.db.exec(
      'SELECT 1 FROM tournamentgames WHERE tournament = ? AND round > ? LIMIT 1',
      [tournamentId, roundNr],
    )
    if (later.length === 0 || later[0].values.length === 0) return
    const placeholders = boardNrs.map(() => '?').join(', ')
    const remaining = this.db.exec(
      `SELECT COUNT(*) FROM tournamentgames
       WHERE tournament = ? AND round = ? AND boardnr NOT IN (${placeholders})`,
      [tournamentId, roundNr, ...boardNrs],
    )
    if (((remaining[0]?.values[0][0] as number) ?? 0) === 0) {
      throw new Error(
        `Det går inte att ta bort det sista bordet i rond ${roundNr} eftersom senare ronder finns. Ångra lottningen av de senare ronderna först.`,
      )
    }
  }

  updateGame(
    tournamentId: number,
    roundNr: number,
    boardNr: number,
    whitePlayerId: number | null,
    blackPlayerId: number | null,
    options?: UpdateBoardOptions,
  ): void {
    const game = this.getRound(tournamentId, roundNr)?.games.find((g) => g.boardNr === boardNr)
    if (!game) throw new Error('Bordet finns inte längre.')

    const currentWhite = game.whitePlayer?.id ?? null
    const currentBlack = game.blackPlayer?.id ?? null
    const expected = options?.expected
    if (
      expected &&
      (expected.whitePlayerId !== currentWhite ||
        expected.blackPlayerId !== currentBlack ||
        expected.resultType !== game.resultType ||
        expected.whiteScore !== game.whiteScore ||
        expected.blackScore !== game.blackScore)
    ) {
      throw new Error('Bordet har ändrats. Kontrollera de aktuella spelarna och resultatet.')
    }
    if (whitePlayerId === currentWhite && blackPlayerId === currentBlack) return

    const swap =
      currentWhite !== null &&
      currentBlack !== null &&
      whitePlayerId === currentBlack &&
      blackPlayerId === currentWhite
    const scored = game.resultType !== 'NO_RESULT' || game.whiteScore !== 0 || game.blackScore !== 0
    const preserve = options?.result === 'preserve' && swap
    if (scored && !preserve && options?.result !== 'reset') {
      throw new Error('Bekräfta hur resultatet ska hanteras innan du ändrar spelarna.')
    }

    const lotNr = (id: number | null) => {
      if (id === null) return 0
      if (id === game.whitePlayer?.id) return game.whitePlayer.lotNr
      if (id === game.blackPlayer?.id) return game.blackPlayer.lotNr
      return this.findPlayerLotNr(tournamentId, roundNr, id)
    }
    const reversedResults: Partial<Record<ResultType, ResultType>> = {
      WHITE_WIN: 'BLACK_WIN',
      BLACK_WIN: 'WHITE_WIN',
      WHITE_WIN_WO: 'BLACK_WIN_WO',
      BLACK_WIN_WO: 'WHITE_WIN_WO',
    }
    const result = preserve ? (reversedResults[game.resultType] ?? game.resultType) : 'NO_RESULT'
    this.db.run(
      `UPDATE tournamentgames SET whiteplayer = ?, blackplayer = ?,
         whiteplayerlotnr = ?, blackplayerlotnr = ?, resulttype = ?, whitescore = ?, blackscore = ?
       WHERE tournament = ? AND round = ? AND boardnr = ?`,
      [
        whitePlayerId,
        blackPlayerId,
        lotNr(whitePlayerId),
        lotNr(blackPlayerId),
        RESULT_TYPES.indexOf(result),
        preserve ? game.blackScore : 0,
        preserve ? game.whiteScore : 0,
        tournamentId,
        roundNr,
        boardNr,
      ],
    )
  }

  private findPlayerLotNr(tournamentId: number, roundNr: number, playerId: number): number {
    const result = this.db.exec(
      `SELECT CASE WHEN whiteplayer = ? THEN whiteplayerlotnr ELSE blackplayerlotnr END AS lotnr
       FROM tournamentgames
       WHERE tournament = ? AND (whiteplayer = ? OR blackplayer = ?)
         AND lotnr > 0
       ORDER BY round > ?, ABS(round - ?), boardnr
       LIMIT 1`,
      [playerId, tournamentId, playerId, playerId, roundNr, roundNr],
    )
    // Match the unassigned lot number used by the tournament roster.
    return (result[0]?.values[0][0] as number | undefined) ?? 2147483647
  }

  getNextBoardNr(tournamentId: number, roundNr: number): number {
    const result = this.db.exec(
      'SELECT COALESCE(MAX(boardnr), 0) + 1 FROM tournamentgames WHERE tournament = ? AND round = ?',
      [tournamentId, roundNr],
    )
    return result[0].values[0][0] as number
  }

  setLotNumbers(
    tournamentId: number,
    roundNr: number,
    boardNr: number,
    whiteLotNr: number,
    blackLotNr: number,
  ): void {
    this.db.run(
      `UPDATE tournamentgames SET whiteplayerlotnr = ?, blackplayerlotnr = ?
       WHERE tournament = ? AND round = ? AND boardnr = ?`,
      [whiteLotNr, blackLotNr, tournamentId, roundNr, boardNr],
    )
  }

  unpairRound(tournamentId: number, roundNr: number): void {
    this.db.run('DELETE FROM tournamentgames WHERE tournament = ? AND round = ?', [
      tournamentId,
      roundNr,
    ])
  }

  /**
   * Build a SQL expression that resolves the effective player rating based on
   * the tournament's ratingChoice setting.  Uses placeholder prefix "P." which
   * callers replace with the actual table alias (e.g. "wp." or "bp.").
   */
  private ratingExpression(tournamentId: number): string {
    const rc = this.db.exec('SELECT ratingchoice FROM tournaments WHERE "index" = ?', [
      tournamentId,
    ])
    const ratingChoice = normaliseRatingChoice(
      rc.length > 0 ? (rc[0].values[0][0] as string) : null,
    )

    switch (ratingChoice) {
      case 'ELO':
        return 'P.ratingi'
      case 'QUICK':
        return 'P.ratingq'
      case 'BLITZ':
        return 'P.ratingb'
      case 'QUICK_THEN_ELO':
        return 'CASE WHEN P.ratingq > 0 THEN P.ratingq ELSE P.ratingi END'
      case 'BLITZ_THEN_ELO':
        return 'CASE WHEN P.ratingb > 0 THEN P.ratingb ELSE P.ratingi END'
      default:
        return 'P.ratingn'
    }
  }
}
