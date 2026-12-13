import { useId, useRef, useState } from 'react'
import {
  bergerRoundCounts,
  bergerScheduleWarning,
  hasBergerClubConflict,
  isBergerPlayerActive,
} from '../domain/pairing-berger'
import { useTournamentPlayers } from '../hooks/useTournamentPlayers'
import { useUpdateTournament } from '../hooks/useTournaments'
import type { TournamentDto } from '../types/api'

interface Props {
  tournament: TournamentDto
  onEdit?: () => void
}

function rounds(n: number) {
  return n === 1 ? '1 rond' : n + ' ronder'
}

export function RoundGuide({ tournament, onEdit }: Props) {
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const { data: players } = useTournamentPlayers(tournament.id)
  const count = players?.filter(isBergerPlayerActive).length ?? 0
  if (count < 2 || tournament.roundsPlayed > 0) return null
  const { full: limit } = bergerRoundCounts(count)
  const planned = tournament.nrOfRounds
  const warning =
    tournament.pairingSystem === 'Berger'
      ? planned !== limit || hasBergerClubConflict(tournament)
      : planned >= limit
  const label = 'Max ' + rounds(limit)
  const incomplete =
    tournament.pairingSystem === 'Berger' && planned !== limit
      ? ' ' + bergerScheduleWarning(planned, limit)
      : ''
  const close = () => panel.current?.hidePopover()
  return (
    <>
      <button
        type="button"
        className={warning ? 'round-guide warning' : 'round-guide'}
        aria-label={label + ' utan returmöten'}
        title={label + ' utan returmöten.' + incomplete}
        popoverTarget={id}
      >
        <span>{label}</span>
      </button>
      <div
        ref={panel}
        popover="auto"
        id={id}
        className="round-guide-panel"
        role="group"
        aria-label="Lottningssystem"
        onToggle={(e) => setOpen(e.newState === 'open')}
      >
        {open && (
          <RoundChoices
            key={[tournament.id, tournament.pairingSystem, planned, count].join('-')}
            tournament={tournament}
            count={count}
            limit={limit}
            close={close}
            onEdit={onEdit}
          />
        )}
      </div>
    </>
  )
}

function RoundChoices({
  tournament,
  count,
  limit,
  close,
  onEdit,
}: Props & { count: number; limit: number; close: () => void }) {
  const current =
    tournament.pairingSystem === 'Nordic Schweizer' ? 'Nordisk Schweizer' : tournament.pairingSystem
  const [system, setSystem] = useState(current)
  const update = useUpdateTournament()
  const name = useId()
  const planned = tournament.nrOfRounds
  const nrOfRounds = system === 'Berger' ? limit : Math.min(planned, limit)
  const clubConflict = hasBergerClubConflict({ ...tournament, pairingSystem: system })
  const systems = tournament.chess4 ? [current] : ['Nordisk Schweizer', 'Monrad', 'Berger']
  async function save() {
    try {
      await update.mutateAsync({
        id: tournament.id,
        req: {
          ...tournament,
          startDate: tournament.startDate ?? undefined,
          endDate: tournament.endDate ?? undefined,
          pairingSystem: system,
          nrOfRounds,
        },
      })
    } catch {
      // The mutation error is displayed inline.
      return
    }
    close()
  }
  return (
    <>
      <strong>
        {count} spelare, {rounds(planned)} {planned === 1 ? 'planerad' : 'planerade'}
      </strong>
      {current === 'Berger' && planned !== limit && <p>{bergerScheduleWarning(planned, limit)}</p>}
      <fieldset disabled={update.isPending}>
        <legend>Utan returmöten</legend>
        {systems.map((option) => (
          <label key={option}>
            <input
              type="radio"
              name={name}
              value={option}
              checked={system === option}
              onChange={() => setSystem(option)}
              disabled={option === 'Berger' && tournament.barredPairing}
            />
            {option}
            <span>{option === 'Berger' ? rounds(limit) : 'Högst ' + rounds(limit)}</span>
          </label>
        ))}
      </fieldset>
      {system === 'Berger' && !clubConflict && (
        <p>
          {current !== 'Berger' || planned === limit ? 'Alla möter alla en gång. ' : ''}Hela schemat
          lottas direkt.
        </p>
      )}
      {system !== 'Berger' && <p>Lottningen kan ta stopp tidigare.</p>}
      {tournament.barredPairing && !tournament.chess4 && (
        <p>Stäng av klubbspärren i turneringsinställningarna för att använda Berger.</p>
      )}
      {update.error && <p role="alert">{update.error.message}</p>}
      <div className="round-guide-actions">
        {onEdit && (
          <button
            type="button"
            className="btn"
            disabled={update.isPending}
            onClick={() => {
              close()
              onEdit()
            }}
          >
            Inställningar
          </button>
        )}
        <button type="button" className="btn" onClick={close}>
          Stäng
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={
            update.isPending || clubConflict || (system === current && nrOfRounds === planned)
          }
          onClick={save}
        >
          Spara {rounds(nrOfRounds)}
        </button>
      </div>
    </>
  )
}
