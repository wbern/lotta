import { useId, useMemo } from 'react'
import type { RoundDto, TournamentListItemDto } from '../../types/api'

function groupOption(group: TournamentListItemDto) {
  const name = group.group || 'Utan gruppnamn'
  if (!group.progress) return group.roundsPlayed ? name : `${name}, ej lottad`
  const { roundNr, remaining } = group.progress
  const status = remaining ? `${remaining} resultat kvar` : 'alla resultat klara'
  return `${name}, rond ${roundNr}/${group.nrOfRounds}, ${status}`
}

interface Props {
  tournaments: TournamentListItemDto[]
  selectedTournamentId: number | undefined
  onSelectTournament: (id: number | undefined) => void
  rounds: RoundDto[]
  selectedRound: number | undefined
  onSelectRound: (round: number | undefined) => void
}

export function TournamentSelector({
  tournaments,
  selectedTournamentId,
  onSelectTournament,
  rounds,
  selectedRound,
  onSelectRound,
}: Props) {
  const fieldId = useId()
  // Derive unique tournament names
  const tournamentNames = useMemo(() => {
    const names = new Set(tournaments.map((t) => t.name))
    return Array.from(names).sort()
  }, [tournaments])

  // Get selected tournament's name for group filtering
  const selectedTournament = tournaments.find((t) => t.id === selectedTournamentId)
  const selectedName = selectedTournament?.name

  // Derive groups for selected tournament name
  const groups = useMemo(() => {
    if (!selectedName) return []
    return tournaments.filter((t) => t.name === selectedName)
  }, [tournaments, selectedName])

  const handleNameChange = (name: string) => {
    if (!name) {
      onSelectTournament(undefined)
      return
    }
    // Auto-select first group for this name
    const first = tournaments.find((t) => t.name === name)
    if (first) onSelectTournament(first.id)
  }

  const handleGroupChange = (id: string) => {
    onSelectTournament(id ? Number(id) : undefined)
  }

  const handleRoundChange = (round: string) => {
    onSelectRound(round ? Number(round) : undefined)
  }

  return (
    <fieldset className="tournament-selector" data-testid="tournament-selector">
      <legend>Aktiv turnering</legend>
      <span className="selector-field">
        <label htmlFor={`${fieldId}-tournament`}>Turnering:</label>
        <select
          id={`${fieldId}-tournament`}
          value={selectedName || ''}
          onChange={(e) => handleNameChange(e.target.value)}
        >
          <option value="">
            {tournamentNames.length > 0 ? `(${tournamentNames.length} turneringar)` : '---'}
          </option>
          {tournamentNames.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </span>

      <span className="selector-field">
        <label htmlFor={`${fieldId}-group`}>Grupp:</label>
        <select
          id={`${fieldId}-group`}
          value={selectedTournamentId ?? ''}
          onChange={(e) => handleGroupChange(e.target.value)}
          disabled={!selectedName}
        >
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {groups.length > 1 &&
              (g.id !== selectedTournamentId || g.progress?.roundNr === selectedRound)
                ? groupOption(g)
                : g.group}
            </option>
          ))}
        </select>
      </span>

      <span className="selector-field">
        <label htmlFor={`${fieldId}-round`}>Rond:</label>
        <select
          id={`${fieldId}-round`}
          value={selectedRound ?? ''}
          onChange={(e) => handleRoundChange(e.target.value)}
          disabled={rounds.length === 0}
        >
          {rounds.map((r) => (
            <option key={r.roundNr} value={r.roundNr}>
              Rond {r.roundNr}
            </option>
          ))}
        </select>
      </span>
    </fieldset>
  )
}
