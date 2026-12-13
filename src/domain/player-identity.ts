import type { PlayerDto } from '../types/api'

export function rosterKey(player: Partial<PlayerDto>): string {
  return (player.ssfId ?? 0) > 0
    ? `ssf:${player.ssfId}`
    : `${player.lastName ?? ''}\0${player.firstName ?? ''}\0${player.clubIndex ?? 0}\0${player.birthdate ?? ''}`
}
