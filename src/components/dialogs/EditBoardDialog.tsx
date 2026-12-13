import { useState } from 'react'
import { addGame, updateGame } from '../../api/results'
import { useRound } from '../../hooks/useRounds'
import { useTournamentPlayers } from '../../hooks/useTournamentPlayers'
import { sv } from '../../lib/swedish-text'
import type { GameDto, UpdateBoardOptions } from '../../types/api'
import { useToast } from '../toast/useToast'
import { Dialog } from './Dialog'

interface Props {
  open: boolean
  tournamentId: number
  roundNr: number
  mode: 'add' | 'edit'
  boardNr: number | undefined
  onClose: () => void
}

export function EditBoardDialog(props: Props) {
  if (!props.open) return null
  return (
    <EditBoardForm
      key={`${props.tournamentId}:${props.roundNr}:${props.mode}:${props.boardNr}`}
      {...props}
    />
  )
}

interface BoardDraft {
  game: GameDto | undefined
  whiteId: number | ''
  blackId: number | ''
}

function EditBoardForm({ tournamentId, roundNr, mode, boardNr, onClose }: Props) {
  const { data: players } = useTournamentPlayers(tournamentId)
  const { data: roundData } = useRound(tournamentId, roundNr)
  const [draft, setDraft] = useState<BoardDraft>()
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const { show: showToast } = useToast()

  const currentGame =
    mode === 'edit' ? roundData?.games.find((g) => g.boardNr === boardNr) : undefined
  const { game, whiteId, blackId } = draft ?? {
    game: currentGame,
    whiteId: currentGame?.whitePlayer?.id ?? '',
    blackId: currentGame?.blackPlayer?.id ?? '',
  }
  const currentWhite = game?.whitePlayer?.id ?? ''
  const currentBlack = game?.blackPlayer?.id ?? ''
  const changed = whiteId !== currentWhite || blackId !== currentBlack
  const canSwap = currentWhite !== '' && currentBlack !== ''
  const swap = canSwap && whiteId === currentBlack && blackId === currentWhite
  const scored =
    game && (game.resultType !== 'NO_RESULT' || game.whiteScore !== 0 || game.blackScore !== 0)

  // Get players already paired in this round
  const pairedPlayerIds = new Set<number>()
  if (roundData?.games) {
    for (const game of roundData.games) {
      if (mode === 'edit' && game.boardNr === boardNr) continue // Skip current game when editing
      if (game.whitePlayer) pairedPlayerIds.add(game.whitePlayer.id)
      if (game.blackPlayer) pairedPlayerIds.add(game.blackPlayer.id)
    }
  }

  // Available players = tournament players not already paired
  const availablePlayers = (players || []).filter((p) => !pairedPlayerIds.has(p.id))

  const handleSave = async (result?: UpdateBoardOptions['result']) => {
    if (saving || (whiteId === '' && blackId === '')) return
    if (scored && changed && !result) {
      setConfirming(true)
      return
    }

    const whitePlayerId = whiteId || null
    const blackPlayerId = blackId || null

    setSaving(true)
    try {
      if (mode === 'add') {
        await addGame(tournamentId, roundNr, whitePlayerId, blackPlayerId)
      } else if (boardNr != null && game) {
        await updateGame(tournamentId, roundNr, boardNr, whitePlayerId, blackPlayerId, {
          result,
          expected: {
            whitePlayerId: currentWhite || null,
            blackPlayerId: currentBlack || null,
            resultType: game.resultType,
            whiteScore: game.whiteScore,
            blackScore: game.blackScore,
          },
        })
      }
      onClose()
    } catch (e) {
      showToast({
        message: 'Fel: ' + (e instanceof Error ? e.message : String(e)),
        variant: 'error',
      })
    } finally {
      setSaving(false)
    }
  }

  const title = mode === 'add' ? sv.menu.addBoard : `Bord nr ${boardNr}`

  return (
    <Dialog
      title={title}
      open
      onClose={onClose}
      isDirty={saving}
      width={550}
      footer={
        <>
          {confirming ? (
            <>
              {swap && (
                <button
                  className="btn btn-primary"
                  onClick={() => handleSave('preserve')}
                  disabled={saving}
                >
                  Behåll spelarnas poäng
                </button>
              )}
              <button className="btn" onClick={() => handleSave('reset')} disabled={saving}>
                Nollställ resultatet
              </button>
            </>
          ) : (
            <button
              className="btn btn-primary"
              onClick={() => handleSave()}
              disabled={saving || (whiteId === '' && blackId === '')}
            >
              Ok
            </button>
          )}
          <button className="btn" onClick={onClose} disabled={saving}>
            {sv.common.cancel}
          </button>
        </>
      }
    >
      {confirming ? (
        <p>
          {swap
            ? 'Spelarna byter färg. Ska poängen följa med spelarna?'
            : 'När du byter spelare nollställs resultatet. Vill du fortsätta?'}
        </p>
      ) : (
        <>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'auto 1fr 1fr',
              gap: '8px 12px',
              alignItems: 'center',
            }}
          >
            {/* Column headers */}
            <div />
            <div style={{ fontWeight: 600, textAlign: 'center' }}>Vit</div>
            <div style={{ fontWeight: 600, textAlign: 'center' }}>Svart</div>

            {/* Player dropdowns row */}
            <div>Namn</div>
            <select
              aria-label="Vit"
              disabled={saving}
              value={whiteId}
              onChange={(e) => {
                const v = e.target.value
                setDraft({ game, whiteId: v ? Number(v) : '', blackId })
              }}
            >
              <option value="">(frirond)</option>
              {availablePlayers
                .filter((p) => p.id !== blackId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.firstName} {p.lastName}
                  </option>
                ))}
            </select>
            <select
              aria-label="Svart"
              disabled={saving}
              value={blackId}
              onChange={(e) => {
                const v = e.target.value
                setDraft({ game, whiteId, blackId: v ? Number(v) : '' })
              }}
            >
              <option value="">(frirond)</option>
              {availablePlayers
                .filter((p) => p.id !== whiteId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.firstName} {p.lastName}
                  </option>
                ))}
            </select>
          </div>
          {scored && canSwap && (
            <button
              className="btn"
              type="button"
              onClick={() => setDraft({ game, whiteId: blackId, blackId: whiteId })}
              disabled={saving}
            >
              Byt färg
            </button>
          )}
        </>
      )}
    </Dialog>
  )
}
