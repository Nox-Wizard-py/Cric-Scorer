export {};
declare const require: any;

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { DatabaseSync } = require('node:sqlite');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cric-scorer-phase2-'));
const dbFilePath = path.join(tempDir, 'test_phase2_scorer.db');

let activeSqlite = new DatabaseSync(dbFilePath);

const makeExpoSqliteFacade = () => ({
    openDatabaseSync: () => ({
        execSync: (sql: string) => activeSqlite.exec(sql),
        getAllSync: (sql: string, ...params: any[]) => activeSqlite.prepare(sql).all(...params),
        getFirstSync: (sql: string, ...params: any[]) =>
            activeSqlite.prepare(sql).get(...params) ?? null,
        runSync: (sql: string, ...params: any[]) => {
            const info = activeSqlite.prepare(sql).run(...params);
            return {
                lastInsertRowId: Number(info.lastInsertRowid),
                changes: Number(info.changes),
            };
        },
        withTransactionSync: (fn: () => void) => {
            activeSqlite.exec('BEGIN');
            try {
                fn();
                activeSqlite.exec('COMMIT');
            } catch (e) {
                activeSqlite.exec('ROLLBACK');
                throw e;
            }
        },
    }),
});

const origLoad = (Module as any)._load;
(Module as any)._load = function (request: string) {
    if (request === 'expo-sqlite') {
        return makeExpoSqliteFacade();
    }
    return origLoad.apply(this, arguments);
};

const { initDatabase, db } = require('./db');
const {
    addPlayerToTeam,
    createTeam,
    deleteTeamIfSafe,
    getTeamRoster,
    getTeamRosterOverview,
    removePlayerIfSafe,
    reorderTeamPlayers,
} = require('./teamRepository');
const {
    createQuickMatch,
    createScheduledMatch,
    getMatchSetupContext,
    setMatchLifecycleState,
    startScheduledMatch,
} = require('./matchRepository');
const { deriveMatchState } = require('../engine/scoringEngine');

const assert = {
    equal: (a: unknown, b: unknown, msg?: string) => {
        if (a !== b) {
            throw new Error(`${msg || 'Assertion failed'}: expected ${String(b)}, got ${String(a)}`);
        }
    },
    ok: (cond: unknown, msg?: string) => {
        if (!cond) throw new Error(msg || 'Expected truthy value');
    },
    deepEqual: (a: unknown, b: unknown, msg?: string) => {
        if (JSON.stringify(a) !== JSON.stringify(b)) {
            throw new Error(
                `${msg || 'DeepEqual failed'}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`
            );
        }
    },
};

function loadMatchDerived(matchId: number) {
    const match = db.getFirstSync('SELECT * FROM Matches WHERE id = ?', matchId);
    const homeTeam = db.getFirstSync('SELECT * FROM Teams WHERE id = ?', match.home_team_id);
    const awayTeam = db.getFirstSync('SELECT * FROM Teams WHERE id = ?', match.away_team_id);
    const players = db.getAllSync(
        'SELECT * FROM Players WHERE team_id IN (?, ?) ORDER BY id ASC',
        homeTeam.id,
        awayTeam.id
    );
    const deliveries = db.getAllSync(
        'SELECT * FROM Deliveries WHERE match_id = ? ORDER BY inning ASC, id ASC',
        matchId
    );
    return deriveMatchState({ match, homeTeam, awayTeam, players, deliveries });
}

try {
    // 1. LEGACY DATABASE MIGRATION (pre-Phase-2 schema with NOT NULL toss_winner_id/opt_to + populated matches/deliveries)
    db.execSync(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE Tournaments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        status TEXT CHECK(status IN ('Ongoing', 'Completed')) NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE Teams (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        logo_color TEXT NOT NULL
      );
      CREATE TABLE Players (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        team_id INTEGER NOT NULL,
        FOREIGN KEY (team_id) REFERENCES Teams (id)
      );
      CREATE TABLE Matches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tournament_id INTEGER,
        home_team_id INTEGER NOT NULL,
        away_team_id INTEGER NOT NULL,
        toss_winner_id INTEGER NOT NULL,
        opt_to TEXT CHECK(opt_to IN ('Bat', 'Bowl')) NOT NULL,
        overs INTEGER NOT NULL,
        is_completed INTEGER DEFAULT 0,
        is_archived INTEGER DEFAULT 0,
        inning1_completed INTEGER DEFAULT 0,
        inning2_striker_id INTEGER,
        inning2_non_striker_id INTEGER,
        inning2_bowler_id INTEGER,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (tournament_id) REFERENCES Tournaments (id),
        FOREIGN KEY (home_team_id) REFERENCES Teams (id),
        FOREIGN KEY (away_team_id) REFERENCES Teams (id),
        FOREIGN KEY (toss_winner_id) REFERENCES Teams (id)
      );
      CREATE INDEX idx_legacy_matches_comp ON Matches (is_completed, is_archived);
      CREATE TABLE Deliveries (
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

      INSERT INTO Tournaments (id, name, status, created_at) VALUES (1, 'Winter Cup', 'Ongoing', '2026-01-01');
      INSERT INTO Teams (id, name, logo_color) VALUES (1, 'Legacy Alpha', '#162B40');
      INSERT INTO Teams (id, name, logo_color) VALUES (2, 'Legacy Beta', '#2563EB');

      INSERT INTO Players (id, name, team_id) VALUES (10, 'Alpha One', 1);
      INSERT INTO Players (id, name, team_id) VALUES (11, 'Alpha Two', 1);
      INSERT INTO Players (id, name, team_id) VALUES (12, 'Alpha Three', 1);
      INSERT INTO Players (id, name, team_id) VALUES (20, 'Beta One', 2);
      INSERT INTO Players (id, name, team_id) VALUES (21, 'Beta Two', 2);
      INSERT INTO Players (id, name, team_id) VALUES (22, 'Beta Three', 2);

      -- Completed legacy archived match where player 11 & 12 opened against bowler 22 (NOT array index 0!)
      INSERT INTO Matches (
        id, tournament_id, home_team_id, away_team_id, toss_winner_id, opt_to, overs,
        is_completed, is_archived, inning1_completed, inning2_striker_id, inning2_non_striker_id, inning2_bowler_id
      ) VALUES (1, NULL, 1, 2, 1, 'Bat', 2, 1, 1, 1, 20, 21, 10);

      -- Unfinished live legacy match
      INSERT INTO Matches (
        id, tournament_id, home_team_id, away_team_id, toss_winner_id, opt_to, overs,
        is_completed, is_archived, inning1_completed
      ) VALUES (2, 1, 1, 2, 2, 'Bowl', 5, 0, 0, 0);

      INSERT INTO Deliveries (id, match_id, inning, over_number, ball_number, batsman_id, non_striker_id, bowler_id, runs)
      VALUES (1, 1, 1, 0, 1, 11, 12, 22, 6);
      INSERT INTO Deliveries (id, match_id, inning, over_number, ball_number, batsman_id, non_striker_id, bowler_id, runs)
      VALUES (2, 1, 2, 0, 1, 20, 21, 10, 4);
    `);

    // Run initDatabase twice to prove table-copy migration is safe & idempotent
    initDatabase();
    initDatabase();

    assert.deepEqual(db.getAllSync('PRAGMA foreign_key_check;'), [], 'FK integrity must pass cleanly');

    const preservedIdx = db.getFirstSync(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_legacy_matches_comp'"
    );
    assert.ok(preservedIdx, 'Custom Matches index must survive table-copy migration');

    const matchCols = db.getAllSync('PRAGMA table_info(Matches)');
    const tossCol = matchCols.find((c: any) => c.name === 'toss_winner_id');
    const optCol = matchCols.find((c: any) => c.name === 'opt_to');
    assert.equal(tossCol.notnull, 0, 'toss_winner_id must allow NULL after migration');
    assert.equal(optCol.notnull, 0, 'opt_to must allow NULL after migration');

    const ttCols = db.getAllSync('PRAGMA table_info(TournamentTeams)');
    assert.ok(ttCols.length > 0, 'TournamentTeams table must exist');

    const migratedLegacy1 = db.getFirstSync('SELECT * FROM Matches WHERE id = 1');
    const migratedLegacy2 = db.getFirstSync('SELECT * FROM Matches WHERE id = 2');
    assert.equal(migratedLegacy1.status, 'COMPLETED');
    assert.equal(migratedLegacy1.is_archived, 1);
    assert.equal(migratedLegacy2.status, 'LIVE');

    // Verify legacy match 1 reconstructs historical openers from delivery #1 rather than id=10
    const derivedLegacy1 = loadMatchDerived(1);
    assert.equal(derivedLegacy1.inning1.batterStats[11].runs, 6);
    assert.equal(derivedLegacy1.inning1.bowlerStats[22].runsConceded, 6);
    assert.equal(derivedLegacy1.result.winnerTeamId, 1);
    assert.equal(derivedLegacy1.result.winner, 'Legacy Alpha');

    // Reorder Alpha squad priority -> legacy match openers & result must remain untouched
    reorderTeamPlayers(1, [12, 10, 11]);
    const derivedLegacyAfterReorder = loadMatchDerived(1);
    assert.equal(derivedLegacyAfterReorder.inning1.batterStats[11].runs, 6);
    assert.equal(derivedLegacyAfterReorder.result.winnerTeamId, 1);

    // 2. OPENER PERSISTENCE & INDEPENDENT MULTI-MATCH OPENERS
    const teamA = createTeam('Kings XI', '#162B40').data;
    const teamB = createTeam('Royals', '#00B48A').data;
    const a1 = addPlayerToTeam(teamA.id, 'A1').data;
    const a2 = addPlayerToTeam(teamA.id, 'A2').data;
    const a3 = addPlayerToTeam(teamA.id, 'A3').data;
    const a4 = addPlayerToTeam(teamA.id, 'A4').data;
    const b1 = addPlayerToTeam(teamB.id, 'B1').data;
    const b2 = addPlayerToTeam(teamB.id, 'B2').data;
    const b3 = addPlayerToTeam(teamB.id, 'B3').data;

    const qm1 = createQuickMatch({
        hostTeam: { existingTeamId: teamA.id, name: teamA.name },
        visitorTeam: { existingTeamId: teamB.id, name: teamB.name },
        tossWinner: 'Host',
        optTo: 'Bat',
        overs: 6,
        striker: { existingPlayerId: a3.id, name: a3.name },
        nonStriker: { existingPlayerId: a4.id, name: a4.name },
        bowler: { existingPlayerId: b3.id, name: b3.name },
    });
    assert.equal(qm1.ok, true);
    const m1Id = qm1.data.matchId;

    // Verify before delivery 1 that explicitly chosen non-first players are selected
    const preBallState = loadMatchDerived(m1Id);
    assert.equal(preBallState.inning1.strikerId, a3.id);
    assert.equal(preBallState.inning1.nonStrikerId, a4.id);
    assert.equal(preBallState.inning1.currentBowlerId, b3.id);

    // Simulate app restart (close + reopen DB)
    activeSqlite.close();
    activeSqlite = new DatabaseSync(dbFilePath);

    const reopenedState = loadMatchDerived(m1Id);
    assert.equal(reopenedState.inning1.strikerId, a3.id);
    assert.equal(reopenedState.inning1.nonStrikerId, a4.id);
    assert.equal(reopenedState.inning1.currentBowlerId, b3.id);

    // Reorder teamA priority -> historical match 1 openers stay a3, a4, b3
    reorderTeamPlayers(teamA.id, [a1.id, a2.id, a4.id, a3.id]);
    assert.equal(loadMatchDerived(m1Id).inning1.strikerId, a3.id);

    // Second match with same teams using different openers (a1, a2, b2)
    const teamCountBefore = db.getFirstSync('SELECT COUNT(*) as cnt FROM Teams').cnt;
    const qm2 = createQuickMatch({
        hostTeam: { existingTeamId: teamA.id, name: teamA.name },
        visitorTeam: { existingTeamId: teamB.id, name: teamB.name },
        tossWinner: 'Host',
        optTo: 'Bat',
        overs: 6,
        striker: { existingPlayerId: a1.id, name: a1.name },
        nonStriker: { existingPlayerId: a2.id, name: a2.name },
        bowler: { existingPlayerId: b2.id, name: b2.name },
    });
    assert.equal(qm2.ok, true);
    assert.equal(
        db.getFirstSync('SELECT COUNT(*) as cnt FROM Teams').cnt,
        teamCountBefore,
        'Reusing existing teams must not create duplicate Teams rows'
    );
    assert.equal(loadMatchDerived(qm2.data.matchId).inning1.strikerId, a1.id);
    assert.equal(loadMatchDerived(m1Id).inning1.strikerId, a3.id);

    // 3. TEAM REUSE VALIDATION & SAME-TEAM BLOCKING
    const sameSideErr = createQuickMatch({
        hostTeam: { existingTeamId: teamA.id, name: teamA.name },
        visitorTeam: { existingTeamId: teamA.id, name: teamA.name },
        tossWinner: 'Host',
        optTo: 'Bat',
        overs: 6,
        striker: { name: 'X' },
        nonStriker: { name: 'Y' },
        bowler: { name: 'Z' },
    });
    assert.equal(sameSideErr.ok, false, 'Identical host & visitor team IDs must be rejected');

    const dupNameQuick = createQuickMatch({
        hostTeam: { name: '  kings xi ' },
        visitorTeam: { name: 'New Challengers' },
        tossWinner: 'Host',
        optTo: 'Bat',
        overs: 6,
        striker: { name: 'S1' },
        nonStriker: { name: 'S2' },
        bowler: { name: 'B1' },
    });
    assert.equal(dupNameQuick.ok, false, 'Unselected normalized match must prompt reuse instead of silently duplicating');

    const brandNewMatch = createQuickMatch({
        hostTeam: { name: 'Brand New Host' },
        visitorTeam: { name: 'Brand New Visitor' },
        tossWinner: 'Visitor',
        optTo: 'Bowl',
        overs: 4,
        striker: { name: 'Opener 1' },
        nonStriker: { name: 'Opener 2' },
        bowler: { name: 'Bowler 1' },
    });
    assert.equal(brandNewMatch.ok, true, 'Brand new Quick Match teams and players must still create cleanly');

    // 4. SCHEDULED MATCH LIFECYCLE + UNDO + NO RESULT
    const schedRes = createScheduledMatch({
        tournamentId: 1,
        homeTeamId: teamA.id,
        awayTeamId: teamB.id,
        overs: 2,
        stage: 'GROUP',
        roundNumber: 1,
    });
    assert.equal(schedRes.ok, true);
    const schedId = schedRes.data.id;
    assert.equal(schedRes.data.status, 'SCHEDULED');
    assert.equal(schedRes.data.toss_winner_id, null);
    assert.equal(schedRes.data.opt_to, null);

    // Cancelling setup leaves fixture scheduled and unchanged
    const setupCtx = getMatchSetupContext(schedId);
    assert.ok(setupCtx !== null);
    assert.equal(setupCtx.homeRoster[0].id, a1.id, 'Setup context respects saved squad priority');
    assert.equal(loadMatchDerived(schedId).lifecycleStatus, 'SCHEDULED');

    // Confirming setup transitions same matchId -> LIVE with selected openers without creating extra rows
    const matchCountBeforeStart = db.getFirstSync('SELECT COUNT(*) as cnt FROM Matches').cnt;
    const startRes = startScheduledMatch({
        matchId: schedId,
        tossWinnerTeamId: teamB.id,
        optTo: 'Bat',
        striker: { existingPlayerId: b2.id, name: b2.name },
        nonStriker: { existingPlayerId: b1.id, name: b1.name },
        bowler: { existingPlayerId: a2.id, name: a2.name },
    });
    assert.equal(startRes.ok, true);
    assert.equal(startRes.data.id, schedId, 'Starting scheduled match must reuse the same match ID');
    assert.equal(startRes.data.status, 'LIVE');
    assert.equal(
        db.getFirstSync('SELECT COUNT(*) as cnt FROM Matches').cnt,
        matchCountBeforeStart,
        'Starting a scheduled match must never insert a duplicate Matches row'
    );

    // Duplicate startup attempt while LIVE must be safely rejected even with 0 deliveries
    const dupStartRes = startScheduledMatch({
        matchId: schedId,
        tossWinnerTeamId: teamB.id,
        optTo: 'Bat',
        striker: { existingPlayerId: b2.id, name: b2.name },
        nonStriker: { existingPlayerId: b1.id, name: b1.name },
        bowler: { existingPlayerId: a2.id, name: a2.name },
    });
    assert.equal(dupStartRes.ok, false, 'Duplicate startup while match is already LIVE must be rejected');

    // Invalid player selection (bowler belonging to batting team) on a scheduled match is rejected
    const invalidPlayerSched = createScheduledMatch({
        tournamentId: 1,
        homeTeamId: teamA.id,
        awayTeamId: teamB.id,
        overs: 2,
    }).data;
    const stalePlayerRes = startScheduledMatch({
        matchId: invalidPlayerSched.id,
        tossWinnerTeamId: teamA.id,
        optTo: 'Bat',
        striker: { existingPlayerId: a1.id, name: a1.name },
        nonStriker: { existingPlayerId: a2.id, name: a2.name },
        bowler: { existingPlayerId: a3.id, name: a3.name },
    });
    assert.equal(stalePlayerRes.ok, false, 'Bowler from batting team must be rejected');
    assert.equal(loadMatchDerived(invalidPlayerSched.id).lifecycleStatus, 'SCHEDULED');

    const liveSched = loadMatchDerived(schedId);
    assert.equal(liveSched.lifecycleStatus, 'LIVE');
    assert.equal(liveSched.firstBatTeam.id, teamB.id);
    assert.equal(liveSched.inning1.strikerId, b2.id);

    // Record 1 delivery in 1st innings then mark NO_RESULT -> zero deliveries lost, no winner
    db.runSync(
        `INSERT INTO Deliveries (match_id, inning, over_number, ball_number, batsman_id, non_striker_id, bowler_id, runs)
         VALUES (?, 1, 0, 1, ?, ?, ?, 4)`,
        schedId,
        b2.id,
        b1.id,
        a2.id
    );
    setMatchLifecycleState(schedId, 'NO_RESULT');
    const nrState = loadMatchDerived(schedId);
    assert.equal(nrState.lifecycleStatus, 'NO_RESULT');
    assert.equal(nrState.result?.isNoResult, true);
    assert.equal(nrState.result?.winnerTeamId, null);
    assert.equal(nrState.inning1.totalRuns, 4, 'No-result handling must keep existing delivery ledger intact');

    // Undo / reopen No-Result -> returns cleanly to LIVE
    setMatchLifecycleState(schedId, 'LIVE');
    const reopenedNr = loadMatchDerived(schedId);
    assert.equal(reopenedNr.lifecycleStatus, 'LIVE');
    assert.equal(reopenedNr.result, null);

    // Complete -> Undo transition
    setMatchLifecycleState(schedId, 'COMPLETED');
    assert.equal(loadMatchDerived(schedId).lifecycleStatus, 'COMPLETED');
    setMatchLifecycleState(schedId, 'LIVE');
    assert.equal(loadMatchDerived(schedId).lifecycleStatus, 'LIVE');

    // Team win count skips NO_RESULT matches
    setMatchLifecycleState(schedId, 'NO_RESULT');
    const teamBOverview = getTeamRosterOverview(teamB.id);
    assert.equal(teamBOverview?.winCount, 0);

    // 5. HISTORICAL DATA PROTECTION UPDATES
    // m1Id has zero deliveries, only stored inning1 openers (a3, a4, b3)
    assert.equal(
        removePlayerIfSafe(teamA.id, a3.id).reason,
        'blocked',
        'Must block removing inning1_striker_id'
    );
    assert.equal(
        removePlayerIfSafe(teamA.id, a4.id).reason,
        'blocked',
        'Must block removing inning1_non_striker_id'
    );
    assert.equal(
        removePlayerIfSafe(teamB.id, b3.id).reason,
        'blocked',
        'Must block removing inning1_bowler_id'
    );

    // Scheduled-only team & tournament-only team deletion protection
    const tourneyOnly = createTeam('Tourney Side', '#7C3AED').data;
    const schedHome = createTeam('Sched Home', '#0F766E').data;
    const schedAway = createTeam('Sched Away', '#334155').data;
    db.runSync(
        'INSERT INTO TournamentTeams (tournament_id, team_id) VALUES (?, ?)',
        1,
        tourneyOnly.id
    );
    createScheduledMatch({ homeTeamId: schedHome.id, awayTeamId: schedAway.id, overs: 6 });

    assert.equal(
        deleteTeamIfSafe(tourneyOnly.id).reason,
        'blocked',
        'Must block deleting team registered in TournamentTeams'
    );
    assert.equal(
        deleteTeamIfSafe(schedHome.id).reason,
        'blocked',
        'Must block deleting team referenced by scheduled match'
    );

    const unusedTeam = createTeam('Disposable XI', '#D97706').data;
    addPlayerToTeam(unusedTeam.id, 'Bench Player');
    assert.equal(deleteTeamIfSafe(unusedTeam.id).ok, true);

    console.log('ALL_PHASE2_REPOSITORY_CHECKS_PASSED');
} finally {
    try {
        activeSqlite.close();
    } catch {}
    fs.rmSync(tempDir, { recursive: true, force: true });
}
