import { useMutation, useQueries, useQuery } from '@tanstack/react-query'
import * as api from '../api/tournament-players'
import { rosterKey } from '../domain/player-identity'
import type { PlayerDto } from '../types/api'
import { useTournaments } from './useTournaments'

const tournamentPlayerKeys = {
  list: (tournamentId: number) => ['tournaments', tournamentId, 'players'] as const,
}

export function useTournamentPlayers(tournamentId: number | undefined) {
  return useQuery({
    queryKey: tournamentPlayerKeys.list(tournamentId!),
    queryFn: () => api.listTournamentPlayers(tournamentId!),
    enabled: tournamentId != null,
  })
}

export function useGroupAssignments(tournamentId: number | undefined, enabled: boolean) {
  const { data: tournaments } = useTournaments()
  const current = tournaments?.find((t) => t.id === tournamentId)
  const siblings = current
    ? (tournaments?.filter((t) => t.name === current.name && t.id !== tournamentId) ?? [])
    : []
  const rosters = useQueries({
    queries: enabled
      ? siblings.map(({ id }) => ({
          queryKey: tournamentPlayerKeys.list(id),
          queryFn: () => api.listTournamentPlayers(id),
        }))
      : [],
  })
  const assignments = new Map<string, Set<string>>()
  for (const [index, roster] of rosters.entries()) {
    for (const player of roster.data ?? []) {
      const key = rosterKey(player)
      const groups = assignments.get(key) ?? new Set<string>()
      groups.add(siblings[index].group || 'Utan gruppnamn')
      assignments.set(key, groups)
    }
  }
  return {
    multiple: siblings.length > 0,
    loading: rosters.some((r) => r.isPending),
    error: rosters.some((r) => r.isError),
    assignedTo: (player: Partial<PlayerDto>) =>
      [...(assignments.get(rosterKey(player)) ?? [])].join(', '),
  }
}

export function useAddTournamentPlayer(tournamentId: number, saveToPool = false) {
  return useMutation({
    mutationFn: (dto: Partial<PlayerDto>) =>
      saveToPool
        ? api.addPlayerToBoth(tournamentId, dto)
        : api.addTournamentPlayer(tournamentId, dto),
  })
}

export function useAddTournamentPlayers(tournamentId: number) {
  return useMutation({
    mutationFn: (dtos: Partial<PlayerDto>[]) => api.addTournamentPlayers(tournamentId, dtos),
  })
}

export function useUpdateTournamentPlayer(tournamentId: number) {
  return useMutation({
    mutationFn: ({ playerId, dto }: { playerId: number; dto: Partial<PlayerDto> }) =>
      api.updateTournamentPlayer(tournamentId, playerId, dto),
  })
}

export function useRemoveTournamentPlayers(tournamentId: number) {
  return useMutation({
    mutationFn: (playerIds: number[]) => api.removeTournamentPlayers(tournamentId, playerIds),
  })
}
