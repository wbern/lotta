import type { RoundDto } from '../types/api'

export interface PairingProposal {
  tournamentId: number
  roundNr: number
  reason: string
  boards: { white: string; black: string; previous?: number }[]
  approve: () => Promise<RoundDto>
}

export class PairingAlternative extends Error {
  proposal: PairingProposal
  constructor(message: string, proposal: PairingProposal) {
    super(message)
    this.proposal = proposal
  }
}
