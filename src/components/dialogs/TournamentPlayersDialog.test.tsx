// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { initDatabase } from '../../db/db'
import { TournamentPlayerRepository } from '../../db/repositories/tournament-players'
import { createSchema } from '../../db/schema'
import { emitSaveError } from '../../lib/save-error-bus'
import { mockPlayer } from '../../test/mock-player'
import type { PlayerDto } from '../../types/api'
import { ToastProvider } from '../toast/ToastProvider'
import { TournamentPlayersDialog } from './TournamentPlayersDialog'

const poolPlayer = mockPlayer({
  id: 100,
  firstName: 'Anna',
  lastName: 'Svensson',
  club: 'SK Alfa',
  clubIndex: 1,
  ratingI: 1500,
})
const poolPlayer2 = mockPlayer({
  id: 101,
  firstName: 'Karl',
  lastName: 'Nilsson',
  club: 'SK Beta',
  clubIndex: 2,
  ratingI: 1700,
})
const tournamentPlayer = mockPlayer({
  id: 200,
  firstName: 'Erik',
  lastName: 'Johansson',
  club: 'SK Alfa',
  clubIndex: 1,
  ratingI: 1500,
})
const tournamentPlayer2 = mockPlayer({
  id: 201,
  firstName: 'Lisa',
  lastName: 'Persson',
  club: 'SK Alfa',
  clubIndex: 1,
  ratingI: 1600,
})
const withdrawnPlayer = mockPlayer({
  id: 202,
  firstName: 'Siv',
  lastName: 'Åberg',
  club: 'SK Gamma',
  clubIndex: 3,
  ratingI: 1400,
  withdrawnFromRound: 2,
})
const lateAddedPlayer = mockPlayer({
  id: 203,
  firstName: 'Late',
  lastName: 'Joiner',
  club: 'SK Alfa',
  clubIndex: 1,
  ratingI: 1200,
  addedAtRound: 1,
  protectFromByeInDebut: true,
})

const mockMutate = vi.fn()
const mockMutation = { mutate: mockMutate, mutateAsync: vi.fn() }
const mockBatchMutate = vi.fn()
const mockBatchMutation = { mutate: mockBatchMutate, mutateAsync: vi.fn() }

const mockBatchRemoveMutate = vi.fn()
const mockBatchRemoveMutation = { mutate: mockBatchRemoveMutate, mutateAsync: vi.fn() }

// Module-level mutable flag — flipped by `mockUpdateMutate` and read by the
// `useUpdateTournamentPlayer` mock factory on each render. Reset in afterEach.
let updateMutationIsSuccess = false
let updateMutationShouldFail = false
const mockUpdateMutate = vi.fn(
  (_args: unknown, opts?: { onSuccess?: () => void; onError?: (e: Error) => void }) => {
    if (updateMutationShouldFail) {
      opts?.onError?.(new Error('mock failure'))
      return
    }
    updateMutationIsSuccess = true
    opts?.onSuccess?.()
  },
)

vi.mock('../../hooks/useTournamentPlayers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useTournamentPlayers')>()),
  useGroupAssignments: () => ({ multiple: false, assignedTo: () => '' }),
  useTournamentPlayers: () => ({
    data: [tournamentPlayer, tournamentPlayer2, withdrawnPlayer, lateAddedPlayer],
  }),
  useAddTournamentPlayer: () => mockMutation,
  useAddTournamentPlayers: () => mockBatchMutation,
  useUpdateTournamentPlayer: () => ({
    mutate: mockUpdateMutate,
    mutateAsync: vi.fn(),
    isSuccess: updateMutationIsSuccess,
  }),
  useRemoveTournamentPlayers: () => mockBatchRemoveMutation,
}))

vi.mock('../../hooks/usePlayers', () => ({
  usePoolPlayers: () => ({ data: [poolPlayer, poolPlayer2] }),
}))

vi.mock('../../hooks/useClubs', () => ({
  useClubs: () => ({ data: [] }),
  useAddClub: () => mockMutation,
  useRenameClub: () => mockMutation,
  useDeleteClub: () => mockMutation,
}))

// Module-level mutable state — relies on Vitest running tests within a file
// serially. Do NOT switch this file to `describe.concurrent` / `it.concurrent`
// without first migrating to `vi.mocked().mockReturnValueOnce()` per test.
let phaseMode: 'draft' | 'seeded' | 'in_progress' | 'finalized' | 'loading' = 'draft'
let pairingSystemMode: 'Monrad' | 'Berger' = 'Monrad'
const mockRounds = vi.hoisted(() => ({
  value: [] as { roundNr: number; hasAllResults: boolean }[],
}))
vi.mock('../../hooks/useRounds', () => ({
  useRounds: () => ({ data: mockRounds.value }),
}))

vi.mock('../../hooks/useTournaments', () => ({
  useTournament: () => {
    if (phaseMode === 'loading') return { data: undefined }
    return {
      data: {
        id: 1,
        pairingSystem: pairingSystemMode,
        nrOfRounds: 7,
        roundsPlayed: phaseMode === 'draft' ? 0 : phaseMode === 'finalized' ? 7 : 1,
        hasRecordedResults: phaseMode === 'in_progress',
      },
    }
  },
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  phaseMode = 'draft'
  pairingSystemMode = 'Monrad'
  updateMutationIsSuccess = false
  updateMutationShouldFail = false
})

function renderDialog() {
  render(
    <ToastProvider>
      <TournamentPlayersDialog open tournamentId={1} tournamentName="Test" onClose={vi.fn()} />
    </ToastProvider>,
  )
}

describe('TournamentPlayersDialog default sort', () => {
  it('sorts pool players by first name, not last name', () => {
    renderDialog()
    fireEvent.click(screen.getByText('Spelarpool'))

    const rows = screen.getByTestId('data-table').querySelectorAll('tbody tr')
    expect(rows[0].textContent).toContain('Anna Svensson')
    expect(rows[1].textContent).toContain('Karl Nilsson')
  })
})

describe('TournamentPlayersDialog reset button', () => {
  it('shows "Rensa formulär (ny spelarinmatning)" button label instead of "Ny spelare"', () => {
    renderDialog()
    fireEvent.click(screen.getByText('Skapa eller editera spelare'))

    expect(screen.getByText('Rensa formulär (ny spelarinmatning)')).toBeTruthy()
    expect(screen.queryByText('Ny spelare')).toBeNull()
  })
})

describe('TournamentPlayersDialog discard-changes confirm', () => {
  it('shows a confirm dialog when double-clicking a tournament player while the form has unsaved input', () => {
    renderDialog()

    fireEvent.click(screen.getByText('Skapa eller editera spelare'))
    fireEvent.change(screen.getByTestId('first-name-input'), { target: { value: 'Pending' } })
    fireEvent.click(screen.getByText('Turneringsspelare'))

    fireEvent.doubleClick(screen.getByText('Erik Johansson'))

    expect(screen.getByText('Osparade ändringar')).toBeTruthy()
  })

  it('discards the pending changes and loads the chosen player when confirming', () => {
    renderDialog()

    fireEvent.click(screen.getByText('Skapa eller editera spelare'))
    fireEvent.change(screen.getByTestId('first-name-input'), { target: { value: 'Pending' } })
    fireEvent.click(screen.getByText('Turneringsspelare'))
    fireEvent.doubleClick(screen.getByText('Erik Johansson'))

    fireEvent.click(screen.getByText('OK'))

    expect(screen.queryByText('Osparade ändringar')).toBeNull()
    expect((screen.getByTestId('first-name-input') as HTMLInputElement).value).toBe('Erik')
  })

  it('keeps the in-progress form when cancelling', () => {
    renderDialog()

    fireEvent.click(screen.getByText('Skapa eller editera spelare'))
    fireEvent.change(screen.getByTestId('first-name-input'), { target: { value: 'Pending' } })
    fireEvent.click(screen.getByText('Turneringsspelare'))
    fireEvent.doubleClick(screen.getByText('Erik Johansson'))

    fireEvent.click(screen.getByText('Avbryt'))

    expect(screen.queryByText('Osparade ändringar')).toBeNull()
    fireEvent.click(screen.getByText('Skapa eller editera spelare'))
    expect((screen.getByTestId('first-name-input') as HTMLInputElement).value).toBe('Pending')
  })

  it('does not prompt when the form is clean (double-click loads immediately)', () => {
    renderDialog()

    fireEvent.doubleClick(screen.getByText('Erik Johansson'))

    expect(screen.queryByText('Osparade ändringar')).toBeNull()
    expect((screen.getByTestId('first-name-input') as HTMLInputElement).value).toBe('Erik')
  })

  it('does not prompt when reverting edits back to the loaded player', () => {
    renderDialog()

    fireEvent.click(screen.getByText('Erik Johansson'))
    fireEvent.click(screen.getByText('Skapa eller editera spelare'))
    fireEvent.change(screen.getByTestId('first-name-input'), { target: { value: 'Erik2' } })
    fireEvent.change(screen.getByTestId('first-name-input'), { target: { value: 'Erik' } })

    fireEvent.click(screen.getByText('Turneringsspelare'))
    fireEvent.doubleClick(screen.getByText('Lisa Persson'))

    expect(screen.queryByText('Osparade ändringar')).toBeNull()
  })

  it('does not prompt after single-click loading a different player', () => {
    renderDialog()

    fireEvent.click(screen.getByText('Skapa eller editera spelare'))
    fireEvent.change(screen.getByTestId('first-name-input'), { target: { value: 'Pending' } })
    fireEvent.click(screen.getByText('Turneringsspelare'))
    fireEvent.click(screen.getByText('Erik Johansson'))

    fireEvent.doubleClick(screen.getByText('Lisa Persson'))

    expect(screen.queryByText('Osparade ändringar')).toBeNull()
  })
})

describe('TournamentPlayersDialog reset on reopen', () => {
  it('returns to a fresh form on the tournament tab when the dialog is reopened after editing a player', () => {
    const { rerender } = render(
      <ToastProvider>
        <TournamentPlayersDialog open tournamentId={1} tournamentName="Test" onClose={vi.fn()} />
      </ToastProvider>,
    )

    fireEvent.click(screen.getByText('Erik Johansson'))
    fireEvent.click(screen.getByText('Skapa eller editera spelare'))
    expect((screen.getByTestId('first-name-input') as HTMLInputElement).value).toBe('Erik')

    rerender(
      <ToastProvider>
        <TournamentPlayersDialog
          open={false}
          tournamentId={1}
          tournamentName="Test"
          onClose={vi.fn()}
        />
      </ToastProvider>,
    )
    rerender(
      <ToastProvider>
        <TournamentPlayersDialog open tournamentId={1} tournamentName="Test" onClose={vi.fn()} />
      </ToastProvider>,
    )

    expect(screen.queryByTestId('first-name-input')).toBeNull()
    expect(screen.getByTestId('data-table')).toBeTruthy()
    const rows = screen.getByTestId('data-table').querySelectorAll('tbody tr')
    for (const row of rows) {
      expect(row.className).not.toContain('selected')
    }
  })
})

describe('TournamentPlayersDialog update validation', () => {
  it('shows error when updating player with empty names', () => {
    renderDialog()

    // Select the tournament player
    fireEvent.click(screen.getByText('Erik Johansson'))

    // Switch to edit tab
    fireEvent.click(screen.getByText('Skapa eller editera spelare'))

    // Clear both name fields
    fireEvent.change(screen.getByTestId('first-name-input'), { target: { value: '' } })
    fireEvent.change(screen.getByTestId('last-name-input'), { target: { value: '' } })

    // Click update button
    fireEvent.click(screen.getByTestId('update-player'))

    expect(screen.getByTestId('name-error')).toBeTruthy()
    expect(mockUpdateMutate).not.toHaveBeenCalled()
  })
})

describe('TournamentPlayersDialog update success feedback', () => {
  it('disables Uppdatera-uppgifter and reveals the "Sparat" label after a successful update', () => {
    renderDialog()

    fireEvent.click(screen.getByText('Erik Johansson'))
    fireEvent.click(screen.getByText('Skapa eller editera spelare'))
    fireEvent.change(screen.getByTestId('first-name-input'), { target: { value: 'Erika' } })

    fireEvent.click(screen.getByTestId('update-player'))

    expect(mockUpdateMutate).toHaveBeenCalledTimes(1)
    const updateBtn = screen.getByTestId('update-player') as HTMLButtonElement
    expect(updateBtn.disabled).toBe(true)
    // Both labels are always in the DOM (grid-stacked to avoid layout shift);
    // the visible one is the span without aria-hidden.
    const savedSpan = updateBtn.querySelector(`span[aria-hidden="false"]`)
    expect(savedSpan?.textContent).toMatch(/sparat/i)
  })

  it('surfaces the failure via the global toast system, not an inline error', () => {
    updateMutationShouldFail = true
    render(
      <ToastProvider>
        <TournamentPlayersDialog open tournamentId={1} tournamentName="Test" onClose={vi.fn()} />
      </ToastProvider>,
    )

    fireEvent.click(screen.getByText('Erik Johansson'))
    fireEvent.click(screen.getByText('Skapa eller editera spelare'))
    fireEvent.change(screen.getByTestId('first-name-input'), { target: { value: 'Erika' } })

    fireEvent.click(screen.getByTestId('update-player'))

    expect(mockUpdateMutate).toHaveBeenCalledTimes(1)
    const toast = screen.getByTestId('toast')
    expect(toast.textContent).toMatch(/kunde inte spara/i)
    expect(toast.className).toContain('toast--error')
    // The dialog must not render its own inline error toast anymore.
    expect(screen.queryByTestId('error-toast')).toBeNull()
  })
})

describe('TournamentPlayersDialog pool tab', () => {
  it('shows add-to-tournament button with descriptive label', () => {
    renderDialog()
    fireEvent.click(screen.getByText('Spelarpool'))

    const addButton = screen.getByTestId('add-from-pool')
    expect(addButton.textContent).toBe('Lägg till i turneringen')
  })

  it('disables add-from-pool button when no pool player is selected', () => {
    renderDialog()
    fireEvent.click(screen.getByText('Spelarpool'))

    const addButton = screen.getByTestId('add-from-pool') as HTMLButtonElement
    expect(addButton.disabled).toBe(true)
  })
})

describe('TournamentPlayersDialog pool multi-select', () => {
  it('plain click selects only that pool player', () => {
    renderDialog()
    fireEvent.click(screen.getByText('Spelarpool'))

    const rowA = screen.getByText('Anna Svensson').closest('tr')!
    const rowB = screen.getByText('Karl Nilsson').closest('tr')!

    fireEvent.click(rowA)
    expect(rowA.className).toContain('selected')
    expect(rowB.className).not.toContain('selected')

    // Plain click on B replaces selection
    fireEvent.click(rowB)
    expect(rowA.className).not.toContain('selected')
    expect(rowB.className).toContain('selected')
  })

  it('calls batch mutate with all selected pool players', () => {
    renderDialog()
    fireEvent.click(screen.getByText('Spelarpool'))

    fireEvent.click(screen.getByText('Anna Svensson'))
    fireEvent.click(screen.getByText('Karl Nilsson'), { shiftKey: true })
    fireEvent.click(screen.getByTestId('add-from-pool'))

    expect(mockBatchMutate).toHaveBeenCalledTimes(1)
    const [players] = mockBatchMutate.mock.calls[0]
    expect(players).toHaveLength(2)
    expect(players.map((p: { lastName: string }) => p.lastName).sort()).toEqual([
      'Nilsson',
      'Svensson',
    ])
  })
})

describe('TournamentPlayersDialog withdrawn players', () => {
  it('shows (utgått rN) marker next to withdrawn player in tournament tab', () => {
    renderDialog()

    expect(screen.getByText('Siv Åberg (utgått r2)')).toBeTruthy()
  })
})

describe('TournamentPlayersDialog clearing "utgår från rond"', () => {
  it('given a withdrawn player, when the arbiter clears the round field and saves, then the stored player is not withdrawn', async () => {
    renderDialog()
    fireEvent.doubleClick(screen.getByText('Siv Åberg (utgått r2)'))
    fireEvent.change(screen.getByTestId('withdrawn-round-input'), { target: { value: '' } })
    fireEvent.click(screen.getByTestId('update-player'))

    const args = mockUpdateMutate.mock.calls.at(-1)?.[0] as { dto: Partial<PlayerDto> }
    // Persist what the dialog sent (Number('') === 0) through the real repository.
    const db = await initDatabase()
    createSchema(db)
    db.run(
      `INSERT INTO tournaments (tournament, tournamentgroup, pairingsystem, initialpairing, rounds, barredpairing, compensateweakplayerpp, chess4, pointspergame, ratingchoice, showelo, showgroup)
       VALUES ('Test', 'A', 'Monrad', 'Slumpad', 7, 'false', 'false', 'false', 1, 'ELO', 'true', 'true')`,
    )
    const repo = new TournamentPlayerRepository(db)
    const stored = repo.add(1, { lastName: 'Åberg', firstName: 'Siv', withdrawnFromRound: 2 })
    // Only the withdrawn field is relevant here (the mock's club does not exist in this DB).
    const saved = repo.update(stored.id, { withdrawnFromRound: args.dto.withdrawnFromRound })
    expect(saved.withdrawnFromRound).toBe(-1)
    db.close()
  })
})

describe('TournamentPlayersDialog tournament multi-select', () => {
  it('plain click selects only that tournament player', () => {
    renderDialog()

    const rowA = screen.getByText('Erik Johansson').closest('tr')!
    const rowB = screen.getByText('Lisa Persson').closest('tr')!

    fireEvent.click(rowA)
    expect(rowA.className).toContain('selected')

    // Plain click on B replaces selection
    fireEvent.click(rowB)
    expect(rowA.className).not.toContain('selected')
    expect(rowB.className).toContain('selected')
  })

  it('calls batch remove with all selected tournament players', () => {
    renderDialog()

    fireEvent.click(screen.getByText('Erik Johansson'))
    fireEvent.click(screen.getByText('Lisa Persson'), { shiftKey: true })
    fireEvent.click(screen.getByTestId('remove-player'))

    expect(mockBatchRemoveMutate).toHaveBeenCalledTimes(1)
    const [ids] = mockBatchRemoveMutate.mock.calls[0]
    // Sort order: "Erik, Johansson", "Late, Joiner", "Lisa, Persson" — the
    // shift-range from Erik to Lisa now spans Late as well.
    expect(ids.sort()).toEqual([200, 201, 203])
  })
})

describe('TournamentPlayersDialog phase gating', () => {
  it('enables remove button in draft phase when a player is selected', () => {
    // phaseMode default is 'draft' — verify the gate does NOT engage there.
    renderDialog()

    fireEvent.click(screen.getByText('Erik Johansson'))

    const removeButton = screen.getByTestId('remove-player') as HTMLButtonElement
    expect(removeButton.disabled).toBe(false)
  })

  it('disables remove button when tournament is in_progress, with the Swedish withdraw tooltip', () => {
    phaseMode = 'in_progress'
    renderDialog()

    fireEvent.click(screen.getByText('Erik Johansson'))

    const removeButton = screen.getByTestId('remove-player') as HTMLButtonElement
    expect(removeButton.disabled).toBe(true)
    expect(removeButton.title).toBe(
      'Du kan inte ta bort en spelare som är inlottad i turneringen — använd "utgår från rond" istället.',
    )
  })

  it('disables remove button when tournament is seeded (round 1 lottad, no results yet)', () => {
    phaseMode = 'seeded'
    renderDialog()

    fireEvent.click(screen.getByText('Erik Johansson'))

    const removeButton = screen.getByTestId('remove-player') as HTMLButtonElement
    expect(removeButton.disabled).toBe(true)
  })

  it('disables remove button when tournament is finalized', () => {
    phaseMode = 'finalized'
    renderDialog()

    fireEvent.click(screen.getByText('Erik Johansson'))

    const removeButton = screen.getByTestId('remove-player') as HTMLButtonElement
    expect(removeButton.disabled).toBe(true)
  })

  it('keeps remove button disabled when tournament data is unavailable', () => {
    // Covers both the brief loading window and any error state where
    // `useTournament` hands back `{ data: undefined }`.
    phaseMode = 'loading'
    renderDialog()

    fireEvent.click(screen.getByText('Erik Johansson'))

    const removeButton = screen.getByTestId('remove-player') as HTMLButtonElement
    expect(removeButton.disabled).toBe(true)
  })
})

describe('TournamentPlayersDialog bye-protection on late-add', () => {
  function openEditTab() {
    fireEvent.click(screen.getByText('Skapa eller editera spelare'))
  }

  it('renders the protect-from-bye checkbox checked by default in the edit tab past draft', () => {
    phaseMode = 'seeded'
    renderDialog()
    openEditTab()
    const checkbox = screen.getByTestId('protect-from-bye-checkbox') as HTMLInputElement
    expect(checkbox.checked).toBe(true)
  })

  it('does not render the protect-from-bye checkbox in the draft phase', () => {
    phaseMode = 'draft'
    renderDialog()
    openEditTab()
    expect(screen.queryByTestId('protect-from-bye-checkbox')).toBeNull()
  })

  it('passes protectFromByeInDebut=false to the add mutation when unchecked', () => {
    phaseMode = 'seeded'
    renderDialog()
    openEditTab()
    fireEvent.change(screen.getByTestId('first-name-input'), { target: { value: 'Late' } })
    fireEvent.change(screen.getByTestId('last-name-input'), { target: { value: 'Joiner' } })
    fireEvent.click(screen.getByTestId('protect-from-bye-checkbox'))
    fireEvent.click(screen.getByTestId('add-player'))
    const dto = mockMutate.mock.calls[0]?.[0] as { protectFromByeInDebut?: boolean }
    expect(dto.protectFromByeInDebut).toBe(false)
  })

  it('passes protectFromByeInDebut=true when the checkbox is left at its default', () => {
    phaseMode = 'seeded'
    renderDialog()
    openEditTab()
    fireEvent.change(screen.getByTestId('first-name-input'), { target: { value: 'Late' } })
    fireEvent.change(screen.getByTestId('last-name-input'), { target: { value: 'Joiner' } })
    fireEvent.click(screen.getByTestId('add-player'))
    const dto = mockMutate.mock.calls[0]?.[0] as { protectFromByeInDebut?: boolean }
    expect(dto.protectFromByeInDebut).toBe(true)
  })

  it('shows the protect checkbox in edit mode for a late-added player whose debut has not yet been paired', () => {
    // Tournament is past draft (seeded → roundsPlayed=1). lateAddedPlayer has
    // addedAtRound=1, so their debut round = 2 has not yet been paired.
    phaseMode = 'seeded'
    renderDialog()
    fireEvent.doubleClick(screen.getByText('Late Joiner'))
    const checkbox = screen.getByTestId('protect-from-bye-checkbox') as HTMLInputElement
    expect(checkbox.checked).toBe(true)
  })

  it('does NOT show the protect checkbox in edit mode for an original (addedAtRound=0) player', () => {
    phaseMode = 'seeded'
    renderDialog()
    fireEvent.doubleClick(screen.getByText('Erik Johansson'))
    expect(screen.queryByTestId('protect-from-bye-checkbox')).toBeNull()
  })

  it('does NOT show the protect checkbox once the late player’s debut round has been paired', () => {
    // Finalized phase: roundsPlayed=7. The lateAddedPlayer has addedAtRound=1
    // (debut R2), so their debut has long since been paired and the
    // protection no longer applies — the checkbox should be hidden.
    phaseMode = 'finalized'
    renderDialog()
    fireEvent.doubleClick(screen.getByText('Late Joiner'))
    expect(screen.queryByTestId('protect-from-bye-checkbox')).toBeNull()
  })

  it('passes protectFromByeInDebut=false through the update mutation when toggled in edit mode', () => {
    phaseMode = 'seeded'
    renderDialog()
    fireEvent.doubleClick(screen.getByText('Late Joiner'))
    fireEvent.click(screen.getByTestId('protect-from-bye-checkbox'))
    fireEvent.click(screen.getByTestId('update-player'))
    const lastCall = mockUpdateMutate.mock.calls.at(-1)
    const args = lastCall?.[0] as { dto: { protectFromByeInDebut?: boolean } }
    expect(args.dto.protectFromByeInDebut).toBe(false)
  })
})

describe('TournamentPlayersDialog Berger add gating', () => {
  const BERGER_ADD_BLOCKED_TEXT =
    'I en Berger-turnering måste alla spelare läggas till innan lottning. Ångra lottning för att lägga till spelare.'

  it('given a Berger tournament with round 1 paired, when the add buttons are shown, then both are disabled with the Berger explanation', async () => {
    const user = userEvent.setup()
    pairingSystemMode = 'Berger'
    phaseMode = 'seeded'
    renderDialog()

    await user.click(screen.getByText('Skapa eller editera spelare'))
    await user.type(screen.getByTestId('first-name-input'), 'Ny')
    await user.type(screen.getByTestId('last-name-input'), 'Spelare')
    const addPlayerButton = screen.getByTestId('add-player') as HTMLButtonElement
    expect(addPlayerButton.disabled).toBe(true)
    expect(addPlayerButton.title).toBe(BERGER_ADD_BLOCKED_TEXT)
    await user.click(addPlayerButton)
    expect(mockMutate).not.toHaveBeenCalled()

    await user.click(screen.getByText('Spelarpool'))
    await user.click(screen.getByText('Anna Svensson'))
    const addFromPool = screen.getByTestId('add-from-pool') as HTMLButtonElement
    expect(addFromPool.disabled).toBe(true)
    expect(addFromPool.title).toBe(BERGER_ADD_BLOCKED_TEXT)
    await user.click(addFromPool)
    expect(mockBatchMutate).not.toHaveBeenCalled()
  })

  it('given a Berger tournament still in draft, when a player is added, then the add mutation runs', async () => {
    const user = userEvent.setup()
    pairingSystemMode = 'Berger'
    phaseMode = 'draft'
    renderDialog()

    await user.click(screen.getByText('Skapa eller editera spelare'))
    await user.type(screen.getByTestId('first-name-input'), 'Ny')
    await user.type(screen.getByTestId('last-name-input'), 'Spelare')
    const addPlayerButton = screen.getByTestId('add-player') as HTMLButtonElement
    expect(addPlayerButton.title).toBe('')
    await user.click(addPlayerButton)
    expect(mockMutate).toHaveBeenCalledTimes(1)
  })

  it('given a Monrad tournament with round 1 paired, when players are added, then both add buttons work', async () => {
    const user = userEvent.setup()
    pairingSystemMode = 'Monrad'
    phaseMode = 'seeded'
    renderDialog()

    await user.click(screen.getByText('Skapa eller editera spelare'))
    await user.type(screen.getByTestId('first-name-input'), 'Ny')
    await user.type(screen.getByTestId('last-name-input'), 'Spelare')
    const addPlayerButton = screen.getByTestId('add-player') as HTMLButtonElement
    expect(addPlayerButton.disabled).toBe(false)
    expect(addPlayerButton.title).toBe('')
    await user.click(addPlayerButton)
    expect(mockMutate).toHaveBeenCalledTimes(1)

    await user.click(screen.getByText('Spelarpool'))
    await user.click(screen.getByText('Anna Svensson'))
    const addFromPool = screen.getByTestId('add-from-pool') as HTMLButtonElement
    expect(addFromPool.disabled).toBe(false)
    expect(addFromPool.title).toBe('')
    await user.click(addFromPool)
    expect(mockBatchMutate).toHaveBeenCalledTimes(1)
  })

  it('given adding a player is rejected, when Lägg till is clicked, then an error toast shows the reason', async () => {
    const user = userEvent.setup()
    mockMutate.mockImplementationOnce(
      (_dto: unknown, opts?: { onError?: (e: Error, ...rest: unknown[]) => void }) => {
        opts?.onError?.(new Error('Spelaren kunde inte läggas till.'))
      },
    )
    renderDialog()

    await user.click(screen.getByText('Skapa eller editera spelare'))
    await user.type(screen.getByTestId('first-name-input'), 'Ny')
    await user.type(screen.getByTestId('last-name-input'), 'Spelare')
    await user.click(screen.getByTestId('add-player'))

    const toast = screen.getByTestId('toast')
    expect(toast.textContent).toContain('Spelaren kunde inte läggas till.')
    expect(toast.className).toContain('toast--error')
  })

  it('given adding pool players is rejected, when Lägg till i turneringen is clicked, then an error toast shows the reason', async () => {
    const user = userEvent.setup()
    mockBatchMutate.mockImplementationOnce(
      (_players: unknown, opts?: { onError?: (e: Error, ...rest: unknown[]) => void }) => {
        opts?.onError?.(new Error(BERGER_ADD_BLOCKED_TEXT))
      },
    )
    renderDialog()

    await user.click(screen.getByText('Spelarpool'))
    await user.click(screen.getByText('Anna Svensson'))
    await user.click(screen.getByTestId('add-from-pool'))

    const toast = screen.getByTestId('toast')
    expect(toast.textContent).toContain(BERGER_ADD_BLOCKED_TEXT)
    expect(toast.className).toContain('toast--error')
  })

  it('given adding a player fails because storage is unavailable, when Lägg till is clicked, then no extra toast duplicates the shared save-failure toast', async () => {
    const user = userEvent.setup()
    const storageError = new Error('QuotaExceededError')
    emitSaveError(storageError)
    mockMutate.mockImplementationOnce(
      (_dto: unknown, opts?: { onError?: (e: Error, ...rest: unknown[]) => void }) => {
        opts?.onError?.(storageError)
      },
    )
    renderDialog()

    await user.click(screen.getByText('Skapa eller editera spelare'))
    await user.type(screen.getByTestId('first-name-input'), 'Ny')
    await user.type(screen.getByTestId('last-name-input'), 'Spelare')
    await user.click(screen.getByTestId('add-player'))

    expect(screen.queryByTestId('toast')).toBeNull()
  })
})

describe('TournamentPlayersDialog withdrawal default', () => {
  afterEach(() => {
    phaseMode = 'draft'
    pairingSystemMode = 'Monrad'
    mockRounds.value = []
  })

  // Berger pairs every round up front, so "next round to pair" would be past the
  // end. The current Berger round (Java Lotta) is the first without all results.
  it('given a Berger tournament with rounds 1-3 reported out of 5, when the arbiter ticks "Utgå från rond", then the round field shows 4', async () => {
    phaseMode = 'in_progress'
    pairingSystemMode = 'Berger'
    mockRounds.value = [1, 2, 3, 4, 5].map((roundNr) => ({ roundNr, hasAllResults: roundNr <= 3 }))
    const user = userEvent.setup()
    renderDialog()
    await user.click(screen.getByText('Skapa eller editera spelare'))

    await user.click(screen.getByTestId('withdrawn-checkbox'))

    expect((screen.getByTestId('withdrawn-round-input') as HTMLInputElement).value).toBe('4')
  })

  it('given a Berger tournament with every round reported, when "Utgå från rond" is ticked, then the round field shows the last round', async () => {
    phaseMode = 'in_progress'
    pairingSystemMode = 'Berger'
    mockRounds.value = [1, 2, 3, 4, 5, 6, 7].map((roundNr) => ({ roundNr, hasAllResults: true }))
    const user = userEvent.setup()
    renderDialog()
    await user.click(screen.getByText('Skapa eller editera spelare'))

    await user.click(screen.getByTestId('withdrawn-checkbox'))

    // nrOfRounds is 7 in this file's tournament mock
    expect((screen.getByTestId('withdrawn-round-input') as HTMLInputElement).value).toBe('7')
  })

  it('given a Monrad tournament with round 1 paired but not reported, when "Utgå från rond" is ticked, then it still shows 2 (next round to pair)', async () => {
    phaseMode = 'in_progress'
    mockRounds.value = [{ roundNr: 1, hasAllResults: false }]
    const user = userEvent.setup()
    renderDialog()
    await user.click(screen.getByText('Skapa eller editera spelare'))

    await user.click(screen.getByTestId('withdrawn-checkbox'))

    expect((screen.getByTestId('withdrawn-round-input') as HTMLInputElement).value).toBe('2')
  })

  it('given round 1 has been paired, when the arbiter ticks "Utgå från rond", then the round field shows 2 (the next round to pair)', async () => {
    phaseMode = 'in_progress'
    const user = userEvent.setup()
    renderDialog()
    await user.click(screen.getByText('Skapa eller editera spelare'))

    await user.click(screen.getByTestId('withdrawn-checkbox'))

    expect((screen.getByTestId('withdrawn-round-input') as HTMLInputElement).value).toBe('2')
  })
})
