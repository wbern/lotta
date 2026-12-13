import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as persistence from '../db/persistence'
import { AvailablePlayerRepository } from '../db/repositories/available-players'
import { getUndoManager } from '../db/undo-provider'
import { BERGER_ADD_BLOCKED } from '../domain/tournament-lock'
import type { CreateTournamentRequest } from '../types/api'
import type { DataProvider } from './data-provider'
import { PROVIDERS } from './test-providers'

const tournamentRequest: CreateTournamentRequest = {
  name: 'Test',
  group: 'A',
  pairingSystem: 'Monrad',
  initialPairing: 'Slumpad',
  nrOfRounds: 7,
  barredPairing: false,
  compensateWeakPlayerPP: false,
  pointsPerGame: 1,
  chess4: false,
  ratingChoice: 'ELO',
  showELO: true,
  showGroup: true,
}

describe.each(PROVIDERS)('tournament-players API (%s)', (_name, factory) => {
  let provider: DataProvider
  let teardown: () => Promise<void>
  let tournamentId: number

  beforeEach(async () => {
    const setup = await factory()
    provider = setup.provider
    teardown = setup.teardown

    const t = await provider.tournaments.create(tournamentRequest)
    tournamentId = t.id
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await teardown()
  })

  it('adds, updates, and removes a tournament player', async () => {
    const added = await provider.tournamentPlayers.add(tournamentId, {
      lastName: 'Andersson',
      firstName: 'Erik',
    })
    expect(added.lastName).toBe('Andersson')

    const list = await provider.tournamentPlayers.list(tournamentId)
    expect(list).toHaveLength(1)

    const updated = await provider.tournamentPlayers.update(tournamentId, added.id, {
      ratingN: 1900,
    })
    expect(updated.ratingN).toBe(1900)

    await provider.tournamentPlayers.remove(tournamentId, added.id)
    const afterRemove = await provider.tournamentPlayers.list(tournamentId)
    expect(afterRemove).toEqual([])
  })

  it('adds multiple tournament players in batch', async () => {
    const results = await provider.tournamentPlayers.addMany(tournamentId, [
      { lastName: 'Nilsson', firstName: 'Karl' },
      { lastName: 'Lindqvist', firstName: 'Maja' },
    ])

    expect(results).toHaveLength(2)
    expect(results[0].lastName).toBe('Nilsson')
    expect(results[1].lastName).toBe('Lindqvist')

    const afterAdd = await provider.tournamentPlayers.list(tournamentId)
    expect(afterAdd).toHaveLength(2)
  })

  it('saves a tournament and pool player in a single undo entry', async () => {
    const dto = { firstName: 'Anna', lastName: 'Berg', protectFromByeInDebut: false }
    const undoManager = getUndoManager()
    const before = undoManager.getTimeline().length

    const player = await provider.tournamentPlayers.addToBoth(tournamentId, dto)

    expect(await provider.tournamentPlayers.list(tournamentId)).toEqual([player])
    expect(player).toMatchObject(dto)
    expect(await provider.poolPlayers.list()).toMatchObject([
      { firstName: 'Anna', lastName: 'Berg', protectFromByeInDebut: true },
    ])
    expect(undoManager.getTimeline()).toHaveLength(before + 1)

    expect(await provider.undo.perform()).toBe(true)
    expect(await provider.tournamentPlayers.list(tournamentId)).toEqual([])
    expect(await provider.poolPlayers.list()).toEqual([])

    expect(await provider.undo.redo()).toBe(true)
    expect(await provider.tournamentPlayers.list(tournamentId)).toEqual([player])
    expect(await provider.poolPlayers.list()).toHaveLength(1)
  })

  it('rejects a matching pool player without adding to the tournament', async () => {
    const dto = { firstName: 'Anna', lastName: 'Berg', birthdate: '1990-04-04' }
    const poolPlayer = await provider.poolPlayers.add({ ...dto, clubIndex: 0 })

    await expect(
      provider.tournamentPlayers.addToBoth(tournamentId, { ...dto, clubIndex: -1 }),
    ).rejects.toThrow('Spelaren finns redan i spelarpoolen.')
    expect(await provider.tournamentPlayers.list(tournamentId)).toEqual([])
    expect(await provider.poolPlayers.list()).toEqual([poolPlayer])
  })

  it('rejects an SSF ID already registered to the tournament without adding to the pool', async () => {
    const player = await provider.tournamentPlayers.add(tournamentId, {
      firstName: 'Anna',
      lastName: 'Berg',
      ssfId: 123,
    })

    await expect(
      provider.tournamentPlayers.addToBoth(tournamentId, { firstName: 'Ann', ssfId: 123 }),
    ).rejects.toThrow('Spelaren är redan anmäld till turneringen.')
    expect(await provider.tournamentPlayers.list(tournamentId)).toEqual([player])
    expect(await provider.poolPlayers.list()).toEqual([])
  })

  it('rejects adding to both once a Berger tournament has been paired', async () => {
    await provider.tournaments.update(tournamentId, {
      ...tournamentRequest,
      pairingSystem: 'Berger',
    })
    const players = await provider.tournamentPlayers.addMany(tournamentId, [
      { firstName: 'Anna' },
      { firstName: 'Bertil' },
    ])
    await provider.rounds.pairNext(tournamentId)

    await expect(
      provider.tournamentPlayers.addToBoth(tournamentId, { firstName: 'Cecilia' }),
    ).rejects.toThrow(BERGER_ADD_BLOCKED)
    expect(await provider.tournamentPlayers.list(tournamentId)).toHaveLength(players.length)
    expect(await provider.poolPlayers.list()).toEqual([])
  })

  it('rolls back the tournament insert when the pool insert fails', async () => {
    const create = vi
      .spyOn(AvailablePlayerRepository.prototype, 'create')
      .mockImplementationOnce(() => {
        throw new Error('Pool insert failed')
      })

    await expect(
      provider.tournamentPlayers.addToBoth(tournamentId, { firstName: 'Anna' }),
    ).rejects.toThrow('Pool insert failed')
    expect(create).toHaveBeenCalledOnce()
    expect(await provider.tournamentPlayers.list(tournamentId)).toEqual([])
    expect(await provider.poolPlayers.list()).toEqual([])
  })

  it('keeps both rows and the undo entry out of the database when persistence fails', async () => {
    const save = vi
      .spyOn(persistence, 'saveDatabase')
      .mockRejectedValueOnce(new Error('Save failed'))
    const dto = { firstName: 'Anna' }
    const undoManager = getUndoManager()
    const before = undoManager.getTimeline().length

    await expect(provider.tournamentPlayers.addToBoth(tournamentId, dto)).rejects.toThrow(
      'Save failed',
    )
    expect(save).toHaveBeenCalledOnce()
    expect(await provider.tournamentPlayers.list(tournamentId)).toEqual([])
    expect(await provider.poolPlayers.list()).toEqual([])
    expect(undoManager.getTimeline()).toHaveLength(before)

    await expect(provider.tournamentPlayers.addToBoth(tournamentId, dto)).resolves.toMatchObject(
      dto,
    )
    expect(await provider.poolPlayers.list()).toHaveLength(1)
  })

  it('orders a concurrent single add and another dual add after the staged save', async () => {
    let resumeSave: () => void = () => {}
    const paused = new Promise<void>((resolve) => {
      resumeSave = resolve
    })
    const saveDatabase = persistence.saveDatabase
    const save = vi.spyOn(persistence, 'saveDatabase').mockImplementationOnce(async (data) => {
      await paused
      await saveDatabase(data)
    })
    const anna = { firstName: 'Anna' }
    const staged = provider.tournamentPlayers.addToBoth(tournamentId, anna)

    try {
      await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
      const single = provider.poolPlayers.add({ firstName: 'Bo' })
      const duplicate = expect(
        provider.tournamentPlayers.addToBoth(tournamentId, anna),
      ).rejects.toThrow('Spelaren finns redan i spelarpoolen.')

      expect(await provider.poolPlayers.list()).toEqual([])
      expect(await provider.tournamentPlayers.list(tournamentId)).toEqual([])
      resumeSave()
      await Promise.all([staged, single, duplicate])

      expect(await provider.poolPlayers.list()).toMatchObject([
        { firstName: 'Anna' },
        { firstName: 'Bo' },
      ])
      expect(await provider.tournamentPlayers.list(tournamentId)).toMatchObject([anna])
    } finally {
      resumeSave()
    }
  })

  it('round-trips addedAtRound and protectFromByeInDebut over the data-provider wire', async () => {
    // Default add: protectFromByeInDebut defaults to true, addedAtRound to 0.
    const defaultAdd = await provider.tournamentPlayers.add(tournamentId, {
      lastName: 'Default',
      firstName: 'D',
    })
    expect(defaultAdd.addedAtRound).toBe(0)
    expect(defaultAdd.protectFromByeInDebut).toBe(true)

    // Opt-out add: caller explicitly disables protection at insert time.
    const optOut = await provider.tournamentPlayers.add(tournamentId, {
      lastName: 'OptOut',
      firstName: 'O',
      protectFromByeInDebut: false,
    })
    expect(optOut.protectFromByeInDebut).toBe(false)

    // List preserves both fields per row.
    const list = await provider.tournamentPlayers.list(tournamentId)
    const fromList = (id: number) => list.find((p) => p.id === id)
    expect(fromList(defaultAdd.id)?.protectFromByeInDebut).toBe(true)
    expect(fromList(optOut.id)?.protectFromByeInDebut).toBe(false)
    expect(fromList(defaultAdd.id)?.addedAtRound).toBe(0)
    expect(fromList(optOut.id)?.addedAtRound).toBe(0)

    // Update can flip protectFromByeInDebut.
    const flipped = await provider.tournamentPlayers.update(tournamentId, defaultAdd.id, {
      protectFromByeInDebut: false,
    })
    expect(flipped.protectFromByeInDebut).toBe(false)
  })

  it('removes multiple tournament players in batch', async () => {
    const p1 = await provider.tournamentPlayers.add(tournamentId, {
      lastName: 'A',
      firstName: 'X',
    })
    const p2 = await provider.tournamentPlayers.add(tournamentId, {
      lastName: 'B',
      firstName: 'Y',
    })
    await provider.tournamentPlayers.add(tournamentId, { lastName: 'C', firstName: 'Z' })

    await provider.tournamentPlayers.removeMany(tournamentId, [p1.id, p2.id])

    const list = await provider.tournamentPlayers.list(tournamentId)
    expect(list).toHaveLength(1)
    expect(list[0].lastName).toBe('C')
  })

  it('given a withdrawn player, when the arbiter clears "utgår från rond" (saved as 0), then the player is paired in the next round', async () => {
    const players = []
    for (const [lastName, firstName, ratingI] of [
      ['Åberg', 'Siv', 1500],
      ['Berg', 'Bo', 1400],
      ['Carlsson', 'Cilla', 1300],
      ['Dahl', 'Dan', 1200],
    ] as [string, string, number][]) {
      players.push(
        await provider.tournamentPlayers.add(tournamentId, { lastName, firstName, ratingI }),
      )
    }
    const siv = players[0]
    const r1 = await provider.rounds.pairNext(tournamentId)
    for (const g of r1.games) {
      await provider.results.set(tournamentId, 1, g.boardNr, { resultType: 'DRAW' })
    }
    await provider.tournamentPlayers.update(tournamentId, siv.id, { withdrawnFromRound: 2 })

    const cleared = await provider.tournamentPlayers.update(tournamentId, siv.id, {
      withdrawnFromRound: 0,
    })
    expect(cleared.withdrawnFromRound).toBe(-1)

    const r2 = await provider.rounds.pairNext(tournamentId)
    const pairedIds = r2.games.flatMap((g) => [g.whitePlayer?.id, g.blackPlayer?.id])
    expect(pairedIds).toContain(siv.id)
  })

  it('given a player, when withdrawnFromRound is updated to 1.5, then the update is rejected with a Swedish message', async () => {
    const p = await provider.tournamentPlayers.add(tournamentId, {
      lastName: 'Åberg',
      firstName: 'Siv',
    })
    await expect(
      provider.tournamentPlayers.update(tournamentId, p.id, { withdrawnFromRound: 1.5 }),
    ).rejects.toThrow('Utgå från rond måste vara ett heltal.')
  })
})
