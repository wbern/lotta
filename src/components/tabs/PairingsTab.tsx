import { useCallback, useEffect, useMemo, useState } from 'react'
import { ResultConflictError } from '../../api/result-command'
import {
  calculateScores,
  formatResultLabel,
  getResultKeybinds,
  type KeybindSlot,
  type ResultKeybinds,
} from '../../domain/scoring'
import { useContextMenu } from '../../hooks/useContextMenu'
import { useRound } from '../../hooks/useRounds'
import { useShiftSelect } from '../../hooks/useShiftSelect'
import { useSetResult } from '../../hooks/useStandings'
import { sv } from '../../lib/swedish-text'
import type { GameDto, ResultType, RoundDto } from '../../types/api'
import { EditScoreDialog } from '../dialogs/EditScoreDialog'
import { isAnyModalOpen } from '../dialogs/modal-registry'
import { EmptyState } from '../EmptyState'
import { useToast } from '../toast/useToast'

interface Props {
  roundGuide?: React.ReactNode
  tournamentId: number
  round: number | undefined
  rounds: RoundDto[]
  /** Selected boards of the shown round; owned by AppLayout so the menu acts on the same boards. */
  selectedBoards: Set<number>
  onSelectedBoardsChange: (updater: (prev: Set<number>) => Set<number>) => void
  /** Delete key on a focused row: deletes every selected board (confirm + errors handled by the owner). */
  onDeleteSelected?: () => void
  onEditBoard?: (boardNr: number) => void
  showELO?: boolean
  pointsPerGame?: number
  maxPointsImmediately?: boolean
  chess4?: boolean
  maxPointsForWin?: number
}

function resultTypeFromScores(ws: number, bs: number): ResultType {
  if (ws > bs) return 'WHITE_WIN'
  if (bs > ws) return 'BLACK_WIN'
  if (ws > 0) return 'DRAW'
  return 'NO_RESULT'
}

function matchKeybindSlot(key: string, keybinds: ResultKeybinds): KeybindSlot | null {
  const normalized = key === ' ' ? 'Space' : key.toUpperCase()
  for (const slot of ['whiteWin', 'draw', 'blackWin', 'noResult'] as const) {
    if (keybinds[slot].includes(normalized)) return slot
  }
  return null
}

export function PairingsTab({
  tournamentId,
  round,
  rounds,
  roundGuide,
  selectedBoards,
  onSelectedBoardsChange,
  onDeleteSelected,
  onEditBoard,
  showELO,
  pointsPerGame = 1,
  maxPointsImmediately = false,
  chess4 = false,
  maxPointsForWin,
}: Props) {
  const roundNr = round ?? (rounds.length > 0 ? rounds[rounds.length - 1].roundNr : undefined)
  const { data: roundData } = useRound(tournamentId, roundNr)
  const setResultMutation = useSetResult(tournamentId, roundNr)
  const contextMenu = useContextMenu()
  const [editScoreGame, setEditScoreGame] = useState<
    (GameDto & { tournamentId: typeof tournamentId }) | null
  >(null)
  const [saveError, setSaveError] = useState('')
  if (
    editScoreGame &&
    (editScoreGame.tournamentId !== tournamentId || editScoreGame.roundNr !== roundNr)
  )
    setEditScoreGame(null)

  const conflictError =
    setResultMutation.error instanceof ResultConflictError ? setResultMutation.error : null
  const conflictBoardNr = conflictError
    ? (setResultMutation.variables as { boardNr: number } | undefined)?.boardNr
    : null
  const dismissConflict = setResultMutation.reset
  const { show: showToast } = useToast()

  useEffect(() => {
    if (!conflictError || conflictBoardNr == null || editScoreGame) return
    const message = `Bord ${conflictBoardNr} har redan resultat ${formatResultLabel(
      conflictError.current,
      { chess4, pointsPerGame, maxPointsForWin },
    )}`
    const dismissToast = showToast({
      message,
      variant: 'error',
      onDismiss: dismissConflict,
    })
    return dismissToast
  }, [
    conflictError,
    conflictBoardNr,
    editScoreGame,
    chess4,
    pointsPerGame,
    maxPointsForWin,
    showToast,
    dismissConflict,
  ])

  const allGames = useMemo(() => roundData?.games || [], [roundData?.games])
  const missing = useMemo(() => allGames.filter((g) => g.resultType === 'NO_RESULT'), [allGames])
  const [onlyMissing, setOnlyMissing] = useState(false)
  const games = onlyMissing ? missing : allGames
  // The board menu must never edit or delete a selection hidden by the filter.
  useEffect(() => {
    if (!onlyMissing) return
    if (missing.length === 0) setOnlyMissing(false)
    const visible = new Set(missing.map((g) => g.boardNr))
    if ([...selectedBoards].some((n) => !visible.has(n))) {
      onSelectedBoardsChange((prev) => new Set([...prev].filter((n) => visible.has(n))))
    }
  }, [onlyMissing, missing, selectedBoards, onSelectedBoardsChange])

  // Single selected board for result entry and edit operations
  const singleSelected = selectedBoards.size === 1 ? [...selectedBoards][0] : null

  const getBoardNr = useCallback((g: GameDto) => g.boardNr, [])
  const { handleClick: shiftSelectClick, handleMouseDown: shiftSelectMouseDown } = useShiftSelect(
    games,
    onSelectedBoardsChange,
    getBoardNr,
  )

  const selectBoard = useCallback(
    (boardNr: number) => onSelectedBoardsChange(() => new Set([boardNr])),
    [onSelectedBoardsChange],
  )

  const setResult = useCallback(
    (boardNr: number, resultType: ResultType, whiteScore?: number, blackScore?: number) => {
      const currentGame = games.find((g) => g.boardNr === boardNr)
      const expectedPrior = currentGame?.resultType ?? 'NO_RESULT'
      setResultMutation.mutate({
        boardNr,
        req: { resultType, whiteScore, blackScore, expectedPrior },
      })
    },
    [setResultMutation, games],
  )

  // Effective scoring config for keybinds and score calculation. Non-chess4
  // tournaments with ppg=1 respect maxPointsImmediately as an opt-in to the
  // legacy "scale up scores" behavior, but Schackfyran (chess4) and multi-point
  // presets like Skollags-DM (ppg=2) always use their declared ppg so that
  // pressing `3` or `2` matches the on-screen result labels.
  const effectivePpg = chess4 || pointsPerGame > 1 || maxPointsImmediately ? pointsPerGame : 1
  const scoringConfig = useMemo(
    () => ({ pointsPerGame: effectivePpg, chess4, maxPointsForWin }),
    [effectivePpg, chess4, maxPointsForWin],
  )
  const keybinds = useMemo(() => getResultKeybinds(scoringConfig), [scoringConfig])

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (selectedBoards.size === 0 || !roundNr) return
      // A modal owns the keyboard while open (ADR-0005)
      if (isAnyModalOpen()) return
      // Only handle shortcuts when a pairings row has focus
      const active = document.activeElement
      if (!(active instanceof HTMLElement) || !active.matches('tr[data-board-nr]')) return

      const key = e.key

      // Delete works with any selection size
      if (key === 'Delete' || key === 'Backspace') {
        e.preventDefault()
        onDeleteSelected?.()
        return
      }

      // Result keys only apply with exactly one board selected
      if (singleSelected == null) return
      // A bye ("frirond") has no opponent: no quick key may award, remove or
      // clear its point (Java Lotta refused this too). The result menu still works.
      const selectedGame = games.find((g) => g.boardNr === singleSelected)
      if (!selectedGame || selectedGame.whitePlayer == null || selectedGame.blackPlayer == null) {
        return
      }

      const slot = matchKeybindSlot(key, keybinds)
      if (!slot) return

      if (key === ' ') e.preventDefault()

      const resultType: ResultType =
        slot === 'whiteWin'
          ? 'WHITE_WIN'
          : slot === 'draw'
            ? 'DRAW'
            : slot === 'blackWin'
              ? 'BLACK_WIN'
              : 'NO_RESULT'
      const { whiteScore, blackScore } = calculateScores(resultType, scoringConfig)

      setResult(singleSelected, resultType, whiteScore, blackScore)
      // Auto-advance when result is a completed game
      const isFinished = whiteScore + blackScore === effectivePpg
      if (isFinished) {
        const idx = games.findIndex((g) => g.boardNr === singleSelected)
        if (idx >= 0 && idx < games.length - 1) {
          const nextBoardNr = games[idx + 1].boardNr
          selectBoard(nextBoardNr)
          const nextRow = document.querySelector<HTMLElement>(`tr[data-board-nr="${nextBoardNr}"]`)
          nextRow?.focus()
        }
      }
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [
    selectedBoards,
    singleSelected,
    roundNr,
    games,
    setResult,
    selectBoard,
    onDeleteSelected,
    effectivePpg,
    scoringConfig,
    keybinds,
  ])

  const handleDoubleClick = (game: GameDto) => {
    onEditBoard?.(game.boardNr)
  }

  const handleEditScoreSave = (whiteScore: number, blackScore: number) => {
    if (editScoreGame) {
      const resultType = resultTypeFromScores(whiteScore, blackScore)
      setSaveError('')
      setResultMutation.mutate(
        {
          boardNr: editScoreGame.boardNr,
          req: {
            resultType,
            whiteScore,
            blackScore,
            expectedPrior: editScoreGame.resultType,
            retrySave: Boolean(saveError),
            expectedBoard: {
              whitePlayerId: editScoreGame.whitePlayer?.id ?? null,
              blackPlayerId: editScoreGame.blackPlayer?.id ?? null,
              resultType: editScoreGame.resultType,
              whiteScore: editScoreGame.whiteScore,
              blackScore: editScoreGame.blackScore,
            },
          },
        },
        {
          onSuccess: () =>
            setEditScoreGame((current) => (current === editScoreGame ? null : current)),
          onError: (err) =>
            setSaveError(
              err instanceof ResultConflictError
                ? 'Bordet har ändrats. Stäng och öppna igen för att se aktuellt resultat.'
                : 'Poängen kunde inte sparas. Kontrollera resultatet och försök igen.',
            ),
        },
      )
    }
  }

  const handleContextEditScore = () => {
    if (contextMenu.state) {
      const game = games.find((g) => g.boardNr === contextMenu.state!.boardNr)
      if (game) {
        setSaveError('')
        setEditScoreGame({ ...game, tournamentId })
      }
    }
    contextMenu.close()
  }

  if (!roundNr) {
    return (
      <EmptyState icon="pawn" title={sv.common.noRoundPaired}>
        {roundGuide}
      </EmptyState>
    )
  }

  if (allGames.length === 0) {
    return <EmptyState icon="pawn" title={sv.common.noGamesInRound} />
  }

  return (
    <>
      <div className="pairings-view">
        {missing.length > 0 && (
          <label className="list-filter screen-only">
            <input
              type="checkbox"
              checked={onlyMissing}
              onChange={(e) => setOnlyMissing(e.target.checked)}
            />
            Visa bara bord utan resultat ({missing.length} kvar)
          </label>
        )}
        <div className="table-scroll" data-testid="scroll-container">
          <table className="data-table" data-testid="data-table">
            <thead>
              <tr>
                <th className="col-narrow">{sv.columns.board}</th>
                <th className="col-name">{sv.columns.whitePlayer}</th>
                {showELO && <th className="col-number col-rating">{sv.columns.rating}</th>}
                <th className="col-result result-cell">{sv.columns.result}</th>
                <th className="col-name">{sv.columns.blackPlayer}</th>
                {showELO && <th className="col-number col-rating">{sv.columns.rating}</th>}
              </tr>
            </thead>
            <tbody>
              {allGames.map((game) => (
                <tr
                  key={game.boardNr}
                  data-filtered={(onlyMissing && game.resultType !== 'NO_RESULT') || undefined}
                  data-board-nr={game.boardNr}
                  className={selectedBoards.has(game.boardNr) ? 'selected' : ''}
                  onMouseDown={shiftSelectMouseDown}
                  onClick={(e) => {
                    shiftSelectClick(game.boardNr, e)
                    e.currentTarget.focus()
                  }}
                  onDoubleClick={() => handleDoubleClick(game)}
                  onContextMenu={(e) => contextMenu.open(e, game.boardNr)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      e.preventDefault()
                      const idx = games.findIndex((g) => g.boardNr === game.boardNr)
                      const nextIdx = e.key === 'ArrowDown' ? idx + 1 : idx - 1
                      if (nextIdx < 0 || nextIdx >= games.length) return
                      selectBoard(games[nextIdx].boardNr)
                      e.currentTarget.parentElement
                        ?.querySelector<HTMLElement>(
                          `tr[data-board-nr="${games[nextIdx].boardNr}"]`,
                        )
                        ?.focus()
                    }
                  }}
                  tabIndex={0}
                >
                  <td className="place-cell">{game.boardNr}</td>
                  <td>{game.whitePlayer?.name || 'frirond'}</td>
                  {showELO && (
                    <td className="number-cell col-rating">{game.whitePlayer?.rating || ''}</td>
                  )}
                  <td className="result-cell">
                    <button
                      className="result-dropdown"
                      data-testid={`result-dropdown-${game.boardNr}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        contextMenu.open(e, game.boardNr)
                      }}
                    >
                      {game.resultDisplay} <span className="result-dropdown-arrow">▾</span>
                    </button>
                  </td>
                  <td>{game.blackPlayer?.name || 'frirond'}</td>
                  {showELO && (
                    <td className="number-cell col-rating">{game.blackPlayer?.rating || ''}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {contextMenu.state && (
        <ContextMenuPopup
          x={contextMenu.state.x}
          y={contextMenu.state.y}
          keybinds={keybinds}
          onSelect={(resultType) => {
            const scores = calculateScores(resultType, scoringConfig)
            setResult(contextMenu.state!.boardNr, resultType, scores.whiteScore, scores.blackScore)
            contextMenu.close()
          }}
          onEditScore={handleContextEditScore}
          onClose={contextMenu.close}
        />
      )}

      <EditScoreDialog
        open={editScoreGame != null}
        pending={setResultMutation.isPending}
        saveError={saveError}
        game={editScoreGame}
        pointsPerGame={pointsPerGame}
        onSave={handleEditScoreSave}
        onClose={() => {
          setEditScoreGame(null)
          dismissConflict()
        }}
      />
    </>
  )
}

function ContextMenuPopup({
  x,
  y,
  keybinds,
  onSelect,
  onEditScore,
}: {
  x: number
  y: number
  keybinds: ResultKeybinds
  onSelect: (type: ResultType) => void
  onEditScore: () => void
  onClose: () => void
}) {
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 0
  const flipUp = viewportHeight > 0 && y > viewportHeight / 2
  const positionStyle = flipUp ? { left: x, bottom: viewportHeight - y } : { left: x, top: y }
  const renderHint = (slot: KeybindSlot) => keybinds[slot].join(' / ')
  return (
    <div className="context-menu" style={positionStyle} data-testid="result-context-menu">
      <button onClick={() => onSelect('NO_RESULT')}>
        {sv.contextMenu.notPlayed}
        <span className="context-menu-shortcut" data-testid="shortcut-no-result">
          {renderHint('noResult')}
        </span>
      </button>
      <button onClick={() => onSelect('WHITE_WIN')}>
        {sv.contextMenu.whiteWin}
        <span className="context-menu-shortcut" data-testid="shortcut-white-win">
          {renderHint('whiteWin')}
        </span>
      </button>
      <button onClick={() => onSelect('DRAW')}>
        {sv.contextMenu.draw}
        <span className="context-menu-shortcut" data-testid="shortcut-draw">
          {renderHint('draw')}
        </span>
      </button>
      <button onClick={() => onSelect('BLACK_WIN')}>
        {sv.contextMenu.blackWin}
        <span className="context-menu-shortcut" data-testid="shortcut-black-win">
          {renderHint('blackWin')}
        </span>
      </button>
      <div className="context-submenu" data-testid="result-context-submenu">
        <button>{sv.contextMenu.walkOver} ▸</button>
        <div className="context-submenu-items" data-testid="result-context-submenu-items">
          <button onClick={() => onSelect('WHITE_WIN_WO')}>{sv.contextMenu.whiteWinWO}</button>
          <button onClick={() => onSelect('BLACK_WIN_WO')}>{sv.contextMenu.blackWinWO}</button>
          <button onClick={() => onSelect('DOUBLE_WO')}>{sv.contextMenu.doubleWO}</button>
        </div>
      </div>
      <button onClick={() => onSelect('POSTPONED')}>{sv.contextMenu.postponed}</button>
      <button onClick={() => onSelect('CANCELLED')}>{sv.contextMenu.cancelled}</button>
      <button onClick={onEditScore}>{sv.contextMenu.editScore}</button>
    </div>
  )
}
