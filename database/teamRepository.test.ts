export {};
declare const require: any;

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { DatabaseSync } = require('node:sqlite');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cric-scorer-phase1-'));
const dbFilePath = path.join(tempDir, 'test_cricket_scorer.db');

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

// Hook expo-sqlite strictly inside this test runner so production db.ts, playerIdentity.ts,
// and teamRepository.ts execute unmodified against real SQLite on disk.
const origLoad = (Module as any)._load;
(Module as any)._load = function (request: string, parent: any, isMain: boolean) {
    if (request === 'expo-sqlite') {
        return makeExpoSqliteFacade();
    }
    return origLoad.apply(this, arguments);
};

const { initDatabase, db } = require('./db');
const { getOrCreatePlayer } = require('./playerIdentity');
const {
    addPlayerToTeam,
    createTeam,
    deleteTeamIfSafe,
    derivePlayerInitials,
    deriveTeamInitials,
    findTeamByNormalizedName,
    getTeamRoster,
    getTeamRosterOverview,
    getTeamsWithStats,
    removePlayerIfSafe,
    renamePlayerInTeam,
    renameTeam,
    reorderTeamPlayers,
    searchTeamsByName,
    updateTeamColor,
} = require('./teamRepository');
const { fetchMatchesByArchiveState, setMatchArchived } = require('./matchLedger');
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

try {
    // 1. Seed legacy schema WITHOUT sort_order first to test migration & deterministic backfill
    db.execSync(`
      CREATE TABLE Teams (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, logo_color TEXT NOT NULL);
      CREATE TABLE Players (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, team_id INTEGER NOT NULL);
      INSERT INTO Teams (name, logo_color) VALUES ('Legacy Tigers', '#162B40');
      INSERT INTO Teams (name, logo_color) VALUES ('Legacy Lions', '#2563EB');
      INSERT INTO Players (name, team_id) VALUES ('Rohit', 1);
      INSERT INTO Players (name, team_id) VALUES ('Gill', 1);
      INSERT INTO Players (name, team_id) VALUES ('Starc', 2);
    `);

    initDatabase();

    // Verify sort_order migration backfilled deterministic initial order
    const migratedTigers = getTeamRoster(1);
    assert.deepEqual(
        migratedTigers.map((p: any) => [p.id, p.name, p.sort_order]),
        [
            [1, 'Rohit', 1],
            [2, 'Gill', 2],
        ],
        'Existing players should backfill deterministic sort_order'
    );

    // 2. Team tests
    assert.equal(deriveTeamInitials('Chennai Super Kings'), 'CSK');
    assert.equal(deriveTeamInitials('Tigers'), 'TI');
    assert.equal(derivePlayerInitials('MS Dhoni'), 'MD');

    const cskRes = createTeam('  Chennai Super Kings  ', '#D97706');
    assert.equal(cskRes.ok, true);
    const csk = cskRes.data;
    assert.equal(csk.name, 'Chennai Super Kings');
    assert.equal(csk.logo_color, '#D97706');

    const emptyTeam = createTeam('   ');
    assert.equal(emptyTeam.ok, false);
    assert.equal(emptyTeam.reason, 'invalid');

    const dupTeam = createTeam('  chennai super kings ');
    assert.equal(dupTeam.ok, false);
    assert.equal(dupTeam.reason, 'duplicate');
    assert.equal(dupTeam.existingTeam.id, csk.id);
    assert.equal(findTeamByNormalizedName('CHENNAI SUPER KINGS')?.id, csk.id);

    const renameRes = renameTeam(csk.id, 'Super Kings');
    assert.equal(renameRes.ok, true);
    assert.equal(renameRes.data.id, csk.id, 'Rename must preserve team ID');
    assert.equal(renameRes.data.name, 'Super Kings');

    const renameDup = renameTeam(csk.id, 'legacy tigers');
    assert.equal(renameDup.ok, false);
    assert.equal(renameDup.reason, 'duplicate');

    const colorRes = updateTeamColor(csk.id, '#00B48A');
    assert.equal(colorRes.ok, true);
    assert.equal(colorRes.data.logo_color, '#00B48A');

    const allTeams = getTeamsWithStats();
    assert.equal(searchTeamsByName(allTeams, 'super').length, 1);
    assert.equal(searchTeamsByName(allTeams, 'xyz').length, 0);

    // 3. Player tests & priority tests
    const p1 = addPlayerToTeam(csk.id, 'Dhoni');
    const p2 = addPlayerToTeam(csk.id, 'Jadeja');
    const p3 = addPlayerToTeam(csk.id, 'Ruturaj');
    const p4 = addPlayerToTeam(csk.id, 'Pathirana');
    assert.ok(p1.ok && p2.ok && p3.ok && p4.ok);

    // Duplicate & case/whitespace rejection
    assert.equal(addPlayerToTeam(csk.id, 'dhoni').reason, 'duplicate');
    assert.equal(addPlayerToTeam(csk.id, '  JADEJA  ').reason, 'duplicate');
    assert.equal(addPlayerToTeam(csk.id, '   ').reason, 'invalid');

    // Bottom-to-top drag reorder (Pathirana from 4th -> 1st)
    const r1 = reorderTeamPlayers(csk.id, [p4.data.id, p1.data.id, p2.data.id, p3.data.id]);
    assert.equal(r1.ok, true);
    assert.deepEqual(
        r1.data.map((p: any) => [p.id, p.sort_order]),
        [
            [p4.data.id, 1],
            [p1.data.id, 2],
            [p2.data.id, 3],
            [p3.data.id, 4],
        ]
    );

    // Top-to-bottom reorder (Pathirana back down -> 3rd) + consecutive reorder
    const r2 = reorderTeamPlayers(csk.id, [p1.data.id, p2.data.id, p4.data.id, p3.data.id]);
    assert.equal(r2.ok, true);
    const r3 = reorderTeamPlayers(csk.id, [p3.data.id, p1.data.id, p4.data.id, p2.data.id]);
    assert.equal(r3.ok, true);

    // Simulate app restart by closing SQLite handle and reopening dbFilePath
    activeSqlite.close();
    activeSqlite = new DatabaseSync(dbFilePath);

    const afterRestart = getTeamRoster(csk.id);
    assert.deepEqual(
        afterRestart.map((p: any) => [p.name, p.sort_order]),
        [
            ['Ruturaj', 1],
            ['Dhoni', 2],
            ['Pathirana', 3],
            ['Jadeja', 4],
        ],
        'Persisted sort_order must survive app restart'
    );

    // Adding a new player appends at the bottom (sort_order = 5)
    const p5 = addPlayerToTeam(csk.id, 'Dube');
    assert.equal(p5.ok, true);
    assert.equal(p5.data.sort_order, 5);

    // Renaming a player preserves ID and sort_order, blocks duplicate target name
    const renamePlayerDup = renamePlayerInTeam(csk.id, p1.data.id, '  ruturaj  ');
    assert.equal(renamePlayerDup.ok, false);
    assert.equal(renamePlayerDup.reason, 'duplicate');

    const renamePlayerOk = renamePlayerInTeam(csk.id, p1.data.id, 'MS Dhoni');
    assert.equal(renamePlayerOk.ok, true);
    assert.equal(renamePlayerOk.data.id, p1.data.id);
    assert.equal(renamePlayerOk.data.sort_order, 2);

    // Removing unreferenced player preserves relative order of remaining players
    const rmDube = removePlayerIfSafe(csk.id, p5.data.id);
    assert.equal(rmDube.ok, true);
    assert.deepEqual(
        getTeamRoster(csk.id).map((p: any) => [p.name, p.sort_order]),
        [
            ['Ruturaj', 1],
            ['MS Dhoni', 2],
            ['Pathirana', 3],
            ['Jadeja', 4],
        ]
    );

    // 4. Historical data protection & regression checks
    const matchInsert = db.runSync(
        `INSERT INTO Matches (
            tournament_id, home_team_id, away_team_id, toss_winner_id, opt_to, overs,
            is_completed, inning1_completed, inning2_striker_id, inning2_non_striker_id, inning2_bowler_id
        ) VALUES (NULL, ?, ?, ?, 'Bat', 2, 1, 1, 3, 3, ?)`,
        csk.id,
        2,
        csk.id,
        p4.data.id
    );
    const matchId = matchInsert.lastInsertRowId;

    // Record 1 delivery per innings so MS Dhoni bats/wins cleanly
    db.runSync(
        `INSERT INTO Deliveries (
            match_id, inning, over_number, ball_number, batsman_id, non_striker_id, bowler_id, runs
        ) VALUES (?, 1, 0, 1, ?, ?, 3, 6)`,
        matchId,
        p1.data.id,
        p2.data.id
    );
    db.runSync(
        `INSERT INTO Deliveries (
            match_id, inning, over_number, ball_number, batsman_id, non_striker_id, bowler_id, runs,
            is_wicket, wicket_type, player_out_id, fielder_id
        ) VALUES (?, 2, 0, 1, 3, 3, ?, 4, 0, NULL, NULL, ?)`,
        matchId,
        p4.data.id,
        p3.data.id
    );

    // Deleting team with historical match must be blocked
    const delBlockedTeam = deleteTeamIfSafe(csk.id);
    assert.equal(delBlockedTeam.ok, false);
    assert.equal(delBlockedTeam.reason, 'blocked');

    // Deleting referenced batter, non-striker, bowler, or fielder must be blocked
    assert.equal(removePlayerIfSafe(csk.id, p1.data.id).reason, 'blocked');
    assert.equal(removePlayerIfSafe(csk.id, p2.data.id).reason, 'blocked');
    assert.equal(removePlayerIfSafe(csk.id, p4.data.id).reason, 'blocked');
    assert.equal(removePlayerIfSafe(csk.id, p3.data.id).reason, 'blocked');

    // Team overview derives real matchCount & winCount via deriveMatchState
    const overviewBeforeReorder = getTeamRosterOverview(csk.id);
    assert.ok(overviewBeforeReorder !== null);
    assert.equal(overviewBeforeReorder.matchCount, 1);
    assert.equal(overviewBeforeReorder.winCount, 1);

    // Unrelated unreferenced team deletes safely
    const tempTeamRes = createTeam('Temp Challengers', '#7C3AED');
    assert.equal(tempTeamRes.ok, true);
    getOrCreatePlayer(tempTeamRes.data.id, 'Tester One');
    const delTempRes = deleteTeamIfSafe(tempTeamRes.data.id);
    assert.equal(delTempRes.ok, true);

    // Archive regression check & scoring derivation stability check
    setMatchArchived(matchId, true);
    assert.equal(fetchMatchesByArchiveState(true).length, 1);
    assert.equal(fetchMatchesByArchiveState(false).length, 0);

    const matchRow = db.getFirstSync('SELECT * FROM Matches WHERE id = ?', matchId);
    const homeTeam = db.getFirstSync('SELECT * FROM Teams WHERE id = ?', matchRow.home_team_id);
    const awayTeam = db.getFirstSync('SELECT * FROM Teams WHERE id = ?', matchRow.away_team_id);
    const matchPlayers = db.getAllSync(
        'SELECT * FROM Players WHERE team_id IN (?, ?) ORDER BY id ASC',
        homeTeam.id,
        awayTeam.id
    );
    const deliveries = db.getAllSync(
        'SELECT * FROM Deliveries WHERE match_id = ? ORDER BY inning ASC, id ASC',
        matchId
    );
    const derived = deriveMatchState({
        match: matchRow,
        homeTeam,
        awayTeam,
        players: matchPlayers,
        deliveries,
    });
    assert.equal(derived.inning1.totalRuns, 6);
    assert.equal(derived.inning1.batterStats[p1.data.id].name, 'MS Dhoni');
    assert.equal(derived.inning2.totalRuns, 4);
    assert.equal(derived.result.winner, 'Super Kings');

    console.log('ALL_TEAM_REPOSITORY_CHECKS_PASSED');
} finally {
    try {
        activeSqlite.close();
    } catch {}
    fs.rmSync(tempDir, { recursive: true, force: true });
}
