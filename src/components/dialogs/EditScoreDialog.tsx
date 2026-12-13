import { useState } from 'react'
import { sv } from '../../lib/swedish-text'
import type { GameDto } from '../../types/api'
import { Dialog } from './Dialog'

interface Props {
  open: boolean
  pending?: boolean
  saveError?: string
  game: GameDto | null
  pointsPerGame?: number
  onSave: (whiteScore: number, blackScore: number) => void
  onClose: () => void
}

/** Parses a typed score, accepting a Swedish decimal comma. Empty or non-numeric input ⇒ NaN. */
function parseScore(s: string): number {
  const t = s.trim().replace(',', '.')
  return t === '' ? Number.NaN : Number(t)
}

export function EditScoreDialog(props: Props) {
  const { game, open } = props
  if (!open || !game) return null
  return <ScoreForm key={`${game.roundNr}/${game.boardNr}`} {...props} game={game} />
}

function ScoreForm({
  game,
  pointsPerGame = 1,
  onSave,
  onClose,
  pending,
  saveError,
}: Props & { game: GameDto }) {
  const [whiteScore, setWhiteScore] = useState(String(game.whiteScore))
  const [blackScore, setBlackScore] = useState(String(game.blackScore))
  const [scoreError, setScoreError] = useState('')

  const handleSave = () => {
    const ws = parseScore(whiteScore)
    const bs = parseScore(blackScore)
    if (Number.isNaN(ws) || Number.isNaN(bs)) {
      setScoreError('Ange poängen som tal, t.ex. 1, 0,5 eller 0.')
      return
    }
    if (ws < 0 || bs < 0) {
      setScoreError('Poäng kan inte vara negativa.')
      return
    }
    if (ws + bs > pointsPerGame) {
      setScoreError('Vits och svarts resultat får ej överstiga maxpoängen!')
      return
    }
    setScoreError('')
    onSave(ws, bs)
  }

  return (
    <Dialog
      title="Sätt poängresultat"
      open
      onClose={onClose}
      width={350}
      footer={
        <>
          <button className="btn btn-primary" disabled={pending} onClick={handleSave}>
            {sv.common.save}
          </button>
          <button className="btn" onClick={onClose}>
            {sv.common.cancel}
          </button>
        </>
      }
    >
      {(scoreError || saveError) && (
        <div
          data-testid="score-error"
          style={{
            color: 'var(--color-danger)',
            fontSize: 'var(--font-size-small)',
            marginBottom: 8,
          }}
        >
          {scoreError || saveError}
        </div>
      )}
      {game && (
        <>
          <div className="form-row" style={{ justifyContent: 'center', marginBottom: 8 }}>
            <strong>{game.whitePlayer?.name || 'Vit'}</strong>
            <span style={{ margin: '0 8px' }}>-</span>
            <strong>{game.blackPlayer?.name || 'Svart'}</strong>
          </div>
          <div style={{ textAlign: 'center', marginBottom: 4 }}>Resultat:</div>
          <div className="form-row" style={{ justifyContent: 'center' }}>
            <input
              disabled={pending}
              type="text"
              value={whiteScore}
              onChange={(e) => setWhiteScore(e.target.value)}
              style={{ width: 60, textAlign: 'center' }}
            />
            <span style={{ margin: '0 8px' }}>-</span>
            <input
              disabled={pending}
              type="text"
              value={blackScore}
              onChange={(e) => setBlackScore(e.target.value)}
              style={{ width: 60, textAlign: 'center' }}
            />
          </div>
        </>
      )}
    </Dialog>
  )
}
