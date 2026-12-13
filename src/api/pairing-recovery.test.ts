import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PairingAlternative } from '../domain/pairing-proposal'
import type { DataProvider } from './data-provider'
import { createLocalProvider } from './local-data-provider'

describe('round recovery', () => {
  let provider: DataProvider
  let teardown: () => Promise<void>
  beforeEach(async () => {
    ;({ provider, teardown } = await createLocalProvider())
  })
  afterEach(async () => {
    await teardown()
  })
  async function setup(n: number, pairingSystem = 'Nordisk Schweizer', nrOfRounds = 9) {
    const t = await provider.tournaments.create({
      name: 'Test',
      group: 'B',
      pairingSystem,
      initialPairing: 'Rating',
      nrOfRounds,
      barredPairing: false,
      compensateWeakPlayerPP: false,
      pointsPerGame: 1,
      chess4: false,
      ratingChoice: 'ELO',
      showELO: true,
      showGroup: false,
    })
    for (let i = 1; i <= n; i++)
      await provider.tournamentPlayers.add(t.id, {
        lastName: String(i),
        firstName: 'Test',
        ratingI: 1800 - 50 * i,
      })
    return t.id
  }
  async function play(id: number, results: string[]) {
    for (const scores of results) {
      const round = await provider.rounds.pairNext(id)
      for (const game of round.games)
        if (game.blackPlayer)
          await provider.results.set(id, round.roundNr, game.boardNr, {
            resultType: scores[game.boardNr - 1] === 'B' ? 'BLACK_WIN' : 'DRAW',
          })
    }
  }
  async function preview(id: number) {
    try {
      await provider.rounds.pairNext(id)
    } catch (e) {
      if (e instanceof PairingAlternative) return e.proposal
      throw e
    }
    throw new Error('Expected review before saving')
  }
  it('minimises repeats, swaps the colours and rejects stale or duplicate approvals', async () => {
    const id = await setup(6)
    await play(id, ['DDD', 'DDD', 'DDD'])
    const first = await preview(id)
    expect(first.reason).toBe('1 returmöte')
    expect(await provider.rounds.list(id)).toHaveLength(3)
    await provider.results.set(id, 3, 1, { resultType: 'WHITE_WIN' })
    await expect(first.approve()).rejects.toThrow('ändrats')
    await provider.results.set(id, 3, 1, { resultType: 'DRAW' })
    const plan = await preview(id)
    const saved = await plan.approve()
    const index = plan.boards.findIndex((b) => b.previous)
    const previous = await provider.rounds.get(id, plan.boards[index].previous!)
    const game = saved.games[index]
    expect(
      previous.games.some(
        (g) =>
          g.whitePlayer?.id === game.blackPlayer?.id && g.blackPlayer?.id === game.whitePlayer?.id,
      ),
    ).toBe(true)
    await expect(plan.approve()).rejects.toThrow('ändrats')
    await provider.rounds.unpairLast(id)
    expect(await provider.rounds.list(id)).toHaveLength(3)
  })
  it('tries another eligible bye before changing system', async () => {
    const id = await setup(5)
    await play(id, ['DD', 'BD'])
    const plan = await preview(id)
    expect(plan.reason).toBe('Annan frirond')
    const next = await plan.approve()
    expect(next.games.at(-1)?.whitePlayer?.id).toBe(3)
    expect(next.games.at(-1)?.resultType).toBe('WHITE_WIN_WO')
  })
  it('offers Monrad once without changing the configured system', async () => {
    const id = await setup(8)
    await play(id, Array(6).fill('DDDD'))
    const plan = await preview(id)
    expect(plan.reason).toBe('Monrad')
    expect(plan.boards.every((b) => !b.previous)).toBe(true)
    expect((await plan.approve()).roundNr).toBe(7)
    expect((await provider.tournaments.get(id))?.pairingSystem).toBe('Nordisk Schweizer')
  })
  it('records a WO for every Berger bye, including even rounds', async () => {
    const id = await setup(5, 'Berger', 5)
    await provider.rounds.pairNext(id)
    const byes = (await provider.rounds.list(id)).map((r) =>
      r.games.find((g) => !g.blackPlayer || !g.whitePlayer),
    )
    expect(new Set(byes.map((g) => g?.whitePlayer?.id ?? g?.blackPlayer?.id)).size).toBe(5)
    for (const game of byes) {
      expect(game?.resultType).toBe(game?.whitePlayer ? 'WHITE_WIN_WO' : 'BLACK_WIN_WO')
      expect(game?.whitePlayer ? game.whiteScore : game?.blackScore).toBe(1)
    }
  })
})
