// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockPlayer } from '../../test/mock-player'
import type { GameDto } from '../../types/api'
import { ToastProvider } from '../toast/ToastProvider'
import { EditBoardDialog } from './EditBoardDialog'

const players = [
  mockPlayer({ id: 1, firstName: 'Anna', lastName: 'Svensson', ratingI: 1500 }),
  mockPlayer({ id: 2, firstName: 'Erik', lastName: 'Johansson', ratingI: 1400 }),
  mockPlayer({ id: 3, firstName: 'Ellen', lastName: 'Berg', ratingI: 1300 }),
]

const unplayedGame: GameDto = {
  boardNr: 1,
  roundNr: 1,
  whitePlayer: { id: 1, name: 'Anna Svensson', club: null, rating: 1500, lotNr: 8 },
  blackPlayer: { id: 2, name: 'Erik Johansson', club: null, rating: 1400, lotNr: 3 },
  resultType: 'NO_RESULT',
  resultDisplay: '',
  whiteScore: 0,
  blackScore: 0,
}

const scoredGame: GameDto = {
  ...unplayedGame,
  resultType: 'WHITE_WIN',
  resultDisplay: '1-0',
  whiteScore: 1,
}

let existingGame = unplayedGame

vi.mock('../../hooks/useTournamentPlayers', () => ({
  useTournamentPlayers: () => ({ data: players }),
}))

vi.mock('../../hooks/useRounds', () => ({
  useRound: () => ({ data: { games: [existingGame] } }),
}))

const mockUpdateGame = vi.fn()

vi.mock('../../api/results', () => ({
  addGame: vi.fn(),
  updateGame: (...args: unknown[]) => mockUpdateGame(...args),
}))

function renderDialog(props: Partial<React.ComponentProps<typeof EditBoardDialog>> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <EditBoardDialog
          open
          tournamentId={1}
          roundNr={1}
          mode="edit"
          boardNr={1}
          onClose={vi.fn()}
          {...props}
        />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  mockUpdateGame.mockReset()
  existingGame = unplayedGame
})

describe('EditBoardDialog save error', () => {
  it('surfaces save failure via the global error toast', async () => {
    mockUpdateGame.mockRejectedValue(new Error('DB error'))

    renderDialog()

    await waitFor(() => {
      const okButton = screen.getByText('Ok') as HTMLButtonElement
      expect(okButton.disabled).toBe(false)
    })

    screen.getByText('Ok').click()

    await waitFor(() => {
      expect(mockUpdateGame).toHaveBeenCalled()
    })

    const toast = await screen.findByTestId('toast')
    expect(toast.className).toContain('toast--error')
    expect(toast.textContent).toContain('DB error')
  })
})

describe('EditBoardDialog result handling', () => {
  it.each([
    ['Behåll spelarnas poäng', 'preserve'],
    ['Nollställ resultatet', 'reset'],
  ])('supports %s when the same players swap colors', async (button, result) => {
    existingGame = scoredGame
    const onClose = vi.fn()
    renderDialog({ onClose })

    fireEvent.click(screen.getByRole('button', { name: 'Byt färg' }))
    expect((screen.getByRole('combobox', { name: 'Vit' }) as HTMLSelectElement).value).toBe('2')
    fireEvent.click(screen.getByRole('button', { name: 'Ok' }))
    expect(mockUpdateGame).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: button }))
    await waitFor(() => {
      expect(mockUpdateGame).toHaveBeenCalledWith(1, 1, 1, 2, 1, {
        result,
        expected: {
          whitePlayerId: 1,
          blackPlayerId: 2,
          resultType: 'WHITE_WIN',
          whiteScore: 1,
          blackScore: 0,
        },
      })
      expect(onClose).toHaveBeenCalledOnce()
    })
  })

  it('only offers reset or cancel when replacing a player on a scored board', () => {
    existingGame = scoredGame
    const onClose = vi.fn()
    renderDialog({ onClose })

    fireEvent.change(screen.getByRole('combobox', { name: 'Vit' }), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ok' }))
    expect(screen.queryByRole('button', { name: 'Behåll spelarnas poäng' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Nollställ resultatet' })).toBeDefined()
    expect(mockUpdateGame).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Avbryt' }))
    expect(onClose).toHaveBeenCalledOnce()
    expect(mockUpdateGame).not.toHaveBeenCalled()
  })

  it('saves an unplayed board without an extra confirmation', async () => {
    const onClose = vi.fn()
    renderDialog({ onClose })

    fireEvent.change(screen.getByRole('combobox', { name: 'Vit' }), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ok' }))
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce()
      expect(mockUpdateGame).toHaveBeenCalledWith(
        1,
        1,
        1,
        3,
        2,
        expect.objectContaining({ result: undefined }),
      )
    })
  })
})
