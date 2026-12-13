import type { Database } from 'sql.js'
import { RATING_CHOICE_CODES, RATING_CHOICE_LABELS } from '../domain/ratings.ts'

export const SCHEMA_SQL = `
CREATE TABLE clubs (
  "index" INTEGER PRIMARY KEY AUTOINCREMENT,
  club TEXT NOT NULL UNIQUE,
  chess4members INTEGER
);

CREATE TABLE availableplayers (
  "index" INTEGER PRIMARY KEY AUTOINCREMENT,
  lastname TEXT NOT NULL,
  firstname TEXT,
  ssfid INTEGER,
  clubindex INTEGER,
  ratingn INTEGER,
  ratingi INTEGER,
  ratingq INTEGER,
  ratingb INTEGER,
  ratingk INTEGER,
  ratingkq INTEGER,
  ratingkb INTEGER,
  title TEXT,
  sex TEXT,
  federation TEXT,
  fideid INTEGER,
  birthdate TEXT,
  playergroup TEXT,
  FOREIGN KEY (clubindex) REFERENCES clubs("index")
);

CREATE UNIQUE INDEX availableplayers_idx
  ON availableplayers (lastname, firstname, clubindex);

CREATE TABLE tournaments (
  "index" INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament TEXT NOT NULL,
  tournamentgroup TEXT NOT NULL,
  pairingsystem TEXT NOT NULL,
  initialpairing TEXT NOT NULL,
  rounds INTEGER NOT NULL,
  barredpairing TEXT NOT NULL,
  compensateweakplayerpp TEXT NOT NULL,
  chess4 TEXT NOT NULL,
  pointspergame INTEGER NOT NULL,
  resultspage TEXT,
  standingspage TEXT,
  playerlistpage TEXT,
  roundforroundpage TEXT,
  clubstandingspage TEXT,
  ratingchoice TEXT NOT NULL,
  showlask TEXT,
  showelo TEXT,
  showgroup TEXT,
  city TEXT,
  startdate TEXT,
  enddate TEXT,
  chiefarbiter TEXT,
  deputyarbiter TEXT,
  timecontrol TEXT,
  federation TEXT,
  maxpointsforwin INTEGER
);

CREATE UNIQUE INDEX tournaments_idx
  ON tournaments (tournament, tournamentgroup);

CREATE TABLE tournamentplayers (
  "index" INTEGER PRIMARY KEY AUTOINCREMENT,
  lastname TEXT NOT NULL,
  firstname TEXT,
  ssfid INTEGER,
  clubindex INTEGER,
  ratingn INTEGER,
  ratingi INTEGER,
  ratingq INTEGER,
  ratingb INTEGER,
  ratingk INTEGER,
  ratingkq INTEGER,
  ratingkb INTEGER,
  title TEXT,
  playergroup TEXT,
  sex TEXT,
  federation TEXT,
  fideid INTEGER,
  birthdate TEXT,
  tournamentindex INTEGER NOT NULL,
  withdrawnfromround INTEGER,
  manualtiebreak INTEGER,
  addedatround INTEGER NOT NULL DEFAULT 0,
  protectfrombyeindebut INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (tournamentindex) REFERENCES tournaments("index"),
  FOREIGN KEY (clubindex) REFERENCES clubs("index")
);

CREATE UNIQUE INDEX tournamentplayers_idx
  ON tournamentplayers (lastname, firstname, clubindex, tournamentindex);

CREATE TABLE tournamentgames (
  tournament INTEGER NOT NULL,
  round INTEGER NOT NULL,
  boardnr INTEGER NOT NULL,
  whiteplayer INTEGER,
  blackplayer INTEGER,
  resulttype INTEGER NOT NULL,
  whitescore REAL NOT NULL,
  blackscore REAL NOT NULL,
  whiteplayerlotnr INTEGER,
  blackplayerlotnr INTEGER,
  PRIMARY KEY (tournament, round, boardnr),
  FOREIGN KEY (tournament) REFERENCES tournaments("index"),
  FOREIGN KEY (whiteplayer) REFERENCES tournamentplayers("index"),
  FOREIGN KEY (blackplayer) REFERENCES tournamentplayers("index")
);

CREATE TABLE tournamentrounddates (
  tournament INTEGER NOT NULL,
  round INTEGER NOT NULL,
  rounddate TEXT,
  PRIMARY KEY (tournament, round),
  FOREIGN KEY (tournament) REFERENCES tournaments("index")
);

CREATE TABLE tournamenttiebreaks (
  "index" INTEGER PRIMARY KEY AUTOINCREMENT,
  tiebreak TEXT NOT NULL,
  tournamentindex INTEGER NOT NULL,
  UNIQUE (tiebreak, tournamentindex),
  FOREIGN KEY (tournamentindex) REFERENCES tournaments("index")
);

CREATE TABLE settings (
  setting TEXT NOT NULL PRIMARY KEY,
  value INTEGER
);

CREATE TABLE stringsettings (
  setting TEXT NOT NULL PRIMARY KEY,
  value TEXT
);
`

export function createSchema(db: Database): void {
  db.run(SCHEMA_SQL)
}

export function validateBackupSchema(db: Database, reference: Database): void {
  const tableQuery =
    "SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name NOT GLOB 'sqlite_*'"
  const tables = new Set(db.exec(tableQuery)[0]?.values.map(([table]) => table))
  const expectedTables = reference.exec(tableQuery)[0].values
  for (const [table] of expectedTables) {
    if (!tables.has(table)) throw new Error(`Missing table ${table}`)

    const columnQuery = 'SELECT lower(name), pk FROM pragma_table_info(?)'
    const actualColumns = new Map(
      db.exec(columnQuery, [table])[0]?.values.map(([name, key]) => [name, key]),
    )
    for (const [name, key] of reference.exec(columnQuery, [table])[0].values) {
      if (actualColumns.get(name) !== key) throw new Error(`Invalid column ${table}.${name}`)
    }
  }
}

function columnNames(db: Database, table: string): Set<string> {
  const cols = db.exec(`PRAGMA table_info(${table})`)
  if (!cols[0]) return new Set()
  return new Set(cols[0].values.map((r) => r[1] as string))
}

export function migrateSchema(db: Database): void {
  const tp = columnNames(db, 'tournamentplayers')
  if (tp.size > 0) {
    if (!tp.has('addedatround')) {
      db.run('ALTER TABLE tournamentplayers ADD COLUMN addedatround INTEGER NOT NULL DEFAULT 0')
    }
    if (!tp.has('protectfrombyeindebut')) {
      db.run(
        'ALTER TABLE tournamentplayers ADD COLUMN protectfrombyeindebut INTEGER NOT NULL DEFAULT 1',
      )
    }
  }

  // Scoring decoupled from the chess4 format flag (ADR-0006). NULLable: existing
  // tournaments keep NULL and fall back to the legacy (chess4, pointspergame)
  // scoring at read time, so their behaviour is unchanged.
  const t = columnNames(db, 'tournaments')
  if (t.size > 0 && !t.has('maxpointsforwin')) {
    db.run('ALTER TABLE tournaments ADD COLUMN maxpointsforwin INTEGER')
  }

  // Up to v1.23 the tournament dialog stored the Swedish rating-choice label
  // instead of the code, which made every non-ELO choice read all ratings as 0.
  if (t.size > 0) {
    for (const code of RATING_CHOICE_CODES) {
      if (RATING_CHOICE_LABELS[code] === code) continue
      db.run('UPDATE tournaments SET ratingchoice = ? WHERE ratingchoice = ?', [
        code,
        RATING_CHOICE_LABELS[code],
      ])
    }
  }
}
