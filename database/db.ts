import * as SQLite from 'expo-sqlite';

export const db = SQLite.openDatabaseSync('cricket_scorer.db');

const ensureColumn = (table: string, column: string, definition: string) => {
  const cols = db.getAllSync(`PRAGMA table_info(${table})`) as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.execSync(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
};

interface TableColumnInfo {
  name: string;
  notnull: number;
}

const MATCHES_V3_DEFINITION = `
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER,
  home_team_id INTEGER,
  away_team_id INTEGER,
  toss_winner_id INTEGER,
  opt_to TEXT CHECK(opt_to IS NULL OR opt_to IN ('Bat', 'Bowl')),
  overs INTEGER NOT NULL,
  status TEXT CHECK(status IN ('SCHEDULED', 'LIVE', 'COMPLETED', 'NO_RESULT')) NOT NULL DEFAULT 'LIVE',
  stage TEXT,
  round_number INTEGER,
  bracket_position INTEGER,
  feeder_home_match_id INTEGER,
  feeder_away_match_id INTEGER,
  is_completed INTEGER DEFAULT 0,
  is_archived INTEGER DEFAULT 0,
  inning1_completed INTEGER DEFAULT 0,
  inning1_striker_id INTEGER,
  inning1_non_striker_id INTEGER,
  inning1_bowler_id INTEGER,
  inning2_striker_id INTEGER,
  inning2_non_striker_id INTEGER,
  inning2_bowler_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (tournament_id) REFERENCES Tournaments (id),
  FOREIGN KEY (home_team_id) REFERENCES Teams (id),
  FOREIGN KEY (away_team_id) REFERENCES Teams (id),
  FOREIGN KEY (toss_winner_id) REFERENCES Teams (id)
`;

const migrateMatchesTableIfLegacy = () => {
  const cols = db.getAllSync('PRAGMA table_info(Matches)') as TableColumnInfo[];
  const homeCol = cols.find((c) => c.name === 'home_team_id');
  const awayCol = cols.find((c) => c.name === 'away_team_id');
  const tossCol = cols.find((c) => c.name === 'toss_winner_id');
  const optCol = cols.find((c) => c.name === 'opt_to');
  const needsTableCopy = Boolean(
    homeCol?.notnull === 1 || awayCol?.notnull === 1 || tossCol?.notnull === 1 || optCol?.notnull === 1
  );
  if (!needsTableCopy) {
    return;
  }

  const colNames = new Set(cols.map((c) => c.name));
  const preservedObjects = db.getAllSync(
    `SELECT type, name, sql FROM sqlite_master
     WHERE tbl_name = 'Matches' AND type IN ('index', 'trigger') AND sql IS NOT NULL`
  ) as Array<{ type: string; name: string; sql: string }>;

  const optExpr = (name: string, fallbackSql = 'NULL') =>
    colNames.has(name) ? name : fallbackSql;
  const statusSelect = colNames.has('status')
    ? `CASE
         WHEN status IN ('SCHEDULED', 'LIVE', 'COMPLETED', 'NO_RESULT') THEN status
         WHEN COALESCE(is_completed, 0) = 1 THEN 'COMPLETED'
         WHEN toss_winner_id IS NULL OR opt_to IS NULL THEN 'SCHEDULED'
         ELSE 'LIVE'
       END`
    : `CASE
         WHEN COALESCE(is_completed, 0) = 1 THEN 'COMPLETED'
         WHEN toss_winner_id IS NULL OR opt_to IS NULL THEN 'SCHEDULED'
         ELSE 'LIVE'
       END`;

  // SQLite requires foreign_keys = OFF outside the transaction to replace referenced parent tables cleanly.
  db.execSync('PRAGMA foreign_keys = OFF;');
  let migrated = false;
  try {
    db.execSync('BEGIN IMMEDIATE;');
    db.execSync('DROP TABLE IF EXISTS Matches_migrated;');
    db.execSync(`CREATE TABLE Matches_migrated (${MATCHES_V3_DEFINITION});`);
    db.execSync(`
      INSERT INTO Matches_migrated (
        id, tournament_id, home_team_id, away_team_id, toss_winner_id, opt_to, overs,
        status, stage, round_number,
        bracket_position, feeder_home_match_id, feeder_away_match_id,
        is_completed, is_archived, inning1_completed,
        inning1_striker_id, inning1_non_striker_id, inning1_bowler_id,
        inning2_striker_id, inning2_non_striker_id, inning2_bowler_id, created_at
      )
      SELECT
        id,
        tournament_id,
        home_team_id,
        away_team_id,
        toss_winner_id,
        opt_to,
        overs,
        ${statusSelect},
        ${optExpr('stage')},
        ${optExpr('round_number')},
        ${optExpr('bracket_position')},
        ${optExpr('feeder_home_match_id')},
        ${optExpr('feeder_away_match_id')},
        ${optExpr('is_completed', '0')},
        ${optExpr('is_archived', '0')},
        ${optExpr('inning1_completed', '0')},
        ${optExpr('inning1_striker_id')},
        ${optExpr('inning1_non_striker_id')},
        ${optExpr('inning1_bowler_id')},
        ${optExpr('inning2_striker_id')},
        ${optExpr('inning2_non_striker_id')},
        ${optExpr('inning2_bowler_id')},
        ${optExpr('created_at', 'CURRENT_TIMESTAMP')}
      FROM Matches;
    `);
    db.execSync('DROP TABLE Matches;');
    db.execSync('ALTER TABLE Matches_migrated RENAME TO Matches;');

    for (const obj of preservedObjects) {
      db.execSync(obj.sql);
    }

    const fkErrors = db.getAllSync('PRAGMA foreign_key_check;');
    if (fkErrors.length > 0) {
      throw new Error(`Foreign key integrity check failed after Matches migration: ${JSON.stringify(fkErrors)}`);
    }

    db.execSync('COMMIT;');
    migrated = true;
  } catch (err) {
    if (!migrated) {
      try {
        db.execSync('ROLLBACK;');
      } catch {}
    }
    throw err;
  } finally {
    db.execSync('PRAGMA foreign_keys = ON;');
  }
};

export const initDatabase = () => {
  try {
    db.execSync(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS Tournaments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        status TEXT CHECK(status IN ('Ongoing', 'Completed')) NOT NULL,
        format TEXT DEFAULT 'SINGLE_ROUND_ROBIN',
        overs_per_innings INTEGER DEFAULT 16,
        points_win INTEGER DEFAULT 2,
        points_loss INTEGER DEFAULT 0,
        points_tie INTEGER DEFAULT 1,
        points_no_result INTEGER DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS Teams (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        logo_color TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS TournamentTeams (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tournament_id INTEGER NOT NULL,
        team_id INTEGER NOT NULL,
        group_name TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(tournament_id, team_id),
        FOREIGN KEY (tournament_id) REFERENCES Tournaments (id),
        FOREIGN KEY (team_id) REFERENCES Teams (id)
      );

      CREATE TABLE IF NOT EXISTS Players (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        team_id INTEGER NOT NULL,
        sort_order INTEGER,
        FOREIGN KEY (team_id) REFERENCES Teams (id)
      );

      CREATE TABLE IF NOT EXISTS Matches (${MATCHES_V3_DEFINITION});

      CREATE TABLE IF NOT EXISTS Deliveries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id INTEGER NOT NULL,
        inning INTEGER NOT NULL,
        over_number INTEGER NOT NULL,
        ball_number INTEGER NOT NULL,
        batsman_id INTEGER NOT NULL,
        non_striker_id INTEGER NOT NULL,
        bowler_id INTEGER NOT NULL,
        runs INTEGER NOT NULL,
        extras_type TEXT CHECK(extras_type IN ('WD', 'NB', 'LB', 'B')),
        extras_runs INTEGER DEFAULT 0,
        is_wicket INTEGER DEFAULT 0,
        wicket_type TEXT,
        player_out_id INTEGER,
        fielder_id INTEGER,
        next_batsman_id INTEGER,
        FOREIGN KEY (match_id) REFERENCES Matches (id),
        FOREIGN KEY (batsman_id) REFERENCES Players (id),
        FOREIGN KEY (non_striker_id) REFERENCES Players (id),
        FOREIGN KEY (bowler_id) REFERENCES Players (id),
        FOREIGN KEY (player_out_id) REFERENCES Players (id),
        FOREIGN KEY (fielder_id) REFERENCES Players (id),
        FOREIGN KEY (next_batsman_id) REFERENCES Players (id)
      );
    `);

    // Migrate pre-existing local databases safely
    ensureColumn('Players', 'sort_order', 'INTEGER');
    db.execSync('UPDATE Players SET sort_order = id WHERE sort_order IS NULL');

    ensureColumn('Tournaments', 'format', "TEXT DEFAULT 'SINGLE_ROUND_ROBIN'");
    ensureColumn('Tournaments', 'overs_per_innings', 'INTEGER DEFAULT 16');
    ensureColumn('Tournaments', 'points_win', 'INTEGER DEFAULT 2');
    ensureColumn('Tournaments', 'points_loss', 'INTEGER DEFAULT 0');
    ensureColumn('Tournaments', 'points_tie', 'INTEGER DEFAULT 1');
    ensureColumn('Tournaments', 'points_no_result', 'INTEGER DEFAULT 1');

    ensureColumn('Matches', 'is_archived', 'INTEGER DEFAULT 0');
    ensureColumn('Matches', 'inning1_completed', 'INTEGER DEFAULT 0');
    ensureColumn('Matches', 'inning2_striker_id', 'INTEGER');
    ensureColumn('Matches', 'inning2_non_striker_id', 'INTEGER');
    ensureColumn('Matches', 'inning2_bowler_id', 'INTEGER');
    ensureColumn('Deliveries', 'fielder_id', 'INTEGER');
    ensureColumn('Deliveries', 'next_batsman_id', 'INTEGER');

    migrateMatchesTableIfLegacy();

    ensureColumn('Matches', 'status', "TEXT NOT NULL DEFAULT 'LIVE'");
    ensureColumn('Matches', 'stage', 'TEXT');
    ensureColumn('Matches', 'round_number', 'INTEGER');
    ensureColumn('Matches', 'bracket_position', 'INTEGER');
    ensureColumn('Matches', 'feeder_home_match_id', 'INTEGER');
    ensureColumn('Matches', 'feeder_away_match_id', 'INTEGER');
    ensureColumn('Matches', 'inning1_striker_id', 'INTEGER');
    ensureColumn('Matches', 'inning1_non_striker_id', 'INTEGER');
    ensureColumn('Matches', 'inning1_bowler_id', 'INTEGER');

    db.execSync(`
      UPDATE Matches
      SET status = CASE
        WHEN status = 'NO_RESULT' THEN 'NO_RESULT'
        WHEN COALESCE(is_completed, 0) = 1 THEN 'COMPLETED'
        WHEN toss_winner_id IS NULL OR opt_to IS NULL THEN 'SCHEDULED'
        ELSE 'LIVE'
      END
      WHERE status IS NULL
         OR status NOT IN ('SCHEDULED', 'LIVE', 'COMPLETED', 'NO_RESULT')
         OR (status = 'SCHEDULED' AND toss_winner_id IS NOT NULL AND opt_to IS NOT NULL)
         OR (COALESCE(is_completed, 0) = 1 AND status NOT IN ('COMPLETED', 'NO_RESULT'))
         OR (COALESCE(is_completed, 0) = 0 AND status = 'COMPLETED');
    `);

    console.log('Database initialized successfully');
  } catch (error) {
    console.error('Error initializing database:', error);
  }
};
