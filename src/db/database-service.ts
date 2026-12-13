import type { Database } from 'sql.js'
import { emitDataChanged } from '../lib/data-changed-bus.ts'
import { emitSaveError } from '../lib/save-error-bus.ts'
import { initDatabase } from './db.ts'
import { loadDatabase, saveDatabase } from './persistence.ts'
import { AvailablePlayerRepository } from './repositories/available-players.ts'
import { ClubRepository } from './repositories/clubs.ts'
import { GameRepository } from './repositories/games.ts'
import { SettingsRepository } from './repositories/settings.ts'
import { TournamentPlayerRepository } from './repositories/tournament-players.ts'
import { TournamentRepository } from './repositories/tournaments.ts'
import { createSchema, migrateSchema, validateBackupSchema } from './schema.ts'

export class DatabaseService {
  private db: Database
  private repositories

  private constructor(db: Database) {
    this.db = db
    this.repositories = {
      clubs: new ClubRepository(db),
      tournaments: new TournamentRepository(db),
      settings: new SettingsRepository(db),
      availablePlayers: new AvailablePlayerRepository(db),
      tournamentPlayers: new TournamentPlayerRepository(db),
      games: new GameRepository(db),
    }
  }

  get clubs(): ClubRepository {
    return this.repositories.clubs
  }

  get tournaments(): TournamentRepository {
    return this.repositories.tournaments
  }

  get settings(): SettingsRepository {
    return this.repositories.settings
  }

  get availablePlayers(): AvailablePlayerRepository {
    return this.repositories.availablePlayers
  }

  get tournamentPlayers(): TournamentPlayerRepository {
    return this.repositories.tournamentPlayers
  }

  get games(): GameRepository {
    return this.repositories.games
  }

  static async create(): Promise<DatabaseService> {
    const saved = await loadDatabase()
    if (saved) {
      const db = await initDatabase(saved)
      migrateSchema(db)
      return new DatabaseService(db)
    }
    const db = await initDatabase()
    createSchema(db)
    return new DatabaseService(db)
  }

  static async createFromData(data: Uint8Array): Promise<DatabaseService> {
    const db = await initDatabase(data)
    migrateSchema(db)
    return new DatabaseService(db)
  }

  static async createFromBackup(data: Uint8Array): Promise<DatabaseService> {
    let db: Database | undefined
    try {
      const signature = new TextDecoder().decode(data.subarray(0, 16))
      if (data.length < 100 || signature !== 'SQLite format 3\0') {
        throw new Error('Invalid SQLite header')
      }

      db = await initDatabase(data)
      const integrity = db.exec('PRAGMA integrity_check')[0]?.values
      if (integrity?.length !== 1 || integrity[0][0] !== 'ok') {
        throw new Error('SQLite integrity check failed')
      }
      migrateSchema(db)
      const reference = await initDatabase()
      try {
        createSchema(reference)
        validateBackupSchema(db, reference)
      } finally {
        reference.close()
      }
      if (db.exec('PRAGMA foreign_key_check').length > 0) {
        throw new Error('SQLite foreign key check failed')
      }
      return new DatabaseService(db)
    } catch (cause) {
      db?.close()
      throw new Error('Filen är inte en giltig säkerhetskopia från Lotta.', { cause })
    }
  }

  /**
   * Persist the in-memory database. Every write path ends here (withSave,
   * restore, undo/redo, Derby import), so this is also where readers are told
   * the data changed (ADR-0007).
   */
  async save(activate?: () => void): Promise<void> {
    const data = this.db.export()
    try {
      await saveDatabase(data)
    } catch (e) {
      // Announce the failure on the shared bus (ADR-0001) so the UI surfaces it,
      // then re-throw so callers still see the rejection for flow control.
      emitSaveError(e)
      throw e
    } finally {
      // Regular writes have already changed the active database. A replacement
      // becomes visible only after its transaction commits.
      if (!activate) emitDataChanged()
    }
    if (activate) {
      activate()
      emitDataChanged()
    }
  }

  /** Stage a compound write so neither row becomes visible before persistence commits. */
  async saveAtomically<T>(write: (staged: DatabaseService) => T): Promise<T> {
    const staged = new DatabaseService(await initDatabase(this.export()))
    try {
      const result = write(staged)
      await staged.save(() => {
        this.db.close()
        this.db = staged.db
        this.repositories = staged.repositories
      })
      return result
    } catch (error) {
      staged.close()
      throw error
    }
  }

  export(): Uint8Array {
    return this.db.export()
  }

  close(): void {
    this.db.close()
  }
}
