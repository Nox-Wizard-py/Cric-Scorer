export {};
declare const require: any;

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { DatabaseSync } = require('node:sqlite');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cric-scorer-phase3-'));
const dbFilePath = path.join(tempDir, 'test_phase3_tournament.db');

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
const { addPlayerToTeam, createTeam } = require('./teamRepository');
const {
    createQuickMatch,
    setMatchLifecycleState,
    startScheduledMatch,
} = require('./matchRepository');
const {
    createTournamentWithFixtures,
    generateAndPersistTournamentFixtures,
    getRegisteredTournamentTeams,
    getTournamentById,
    getTournamentFixtures,
    getTournamentOverview,
    listTournamentsWithProgress,
    registerTournamentTeams,
    updateTournamentPointsConfig,
} = require('./tournamentRepository');
const {
    deleteMatchRecord,
    fetchMatchesByArchiveState,
    setMatchArchived,
} = require('./matchLedger');

const assert = {
    equal: (a: unknown, b: unknown, msg?: string) => {
        if (a !== b) throw new Error(`${msg || 'Assertion failed'}: expected ${String(b)}, got ${String(a)}`);
    },
    ok: (cond: unknown, msg?: string) => {
        if (!cond) throw new Error(msg || 'Expected truthy value');
    },
    closeTo: (a: number, b: number, eps = 1e-6, msg?: string) => {
        if (Math.abs(a - b) > eps) throw new Error(`${msg || 'Float mismatch'}: ${a} vs ${b}`);
    },
};

function seedSquad(teamId: number, prefix: string) {
    const ids: number[] = [];
    for (let i = 1; i <= 11; i++) {
        ids.push(addPlayerToTeam(teamId, `${prefix}${i}`).data.id);
    }
    return ids;
}

function recordQuickInnings(
    matchId: number,
    inning: 1 | 2,
    batPlayers: number[],
    bowlPlayers: number[],
    balls: number,
    runsOnLastBall: number,
    allOutLastTenBalls: boolean
) {
    let strikerIdx = 0;
    let nonStrikerIdx = 1;
    let nextIncoming = 2;

    for (let i = 0; i < balls; i++) {
        const overNo = Math.floor(i / 6);
        const ballNo = (i % 6) + 1;
        const bowlerId = bowlPlayers[overNo % 2];
        const runs = i === balls - 1 ? runsOnLastBall : 0;

        let isWicket = 0;
        let wicketType: string | null = null;
        let playerOutId: number | null = null;
        let nextBatsmanId: number | null = null;

        if (allOutLastTenBalls && i >= balls - 10) {
            isWicket = 1;
            wicketType = 'Bowled';
            playerOutId = batPlayers[strikerIdx];
            if (nextIncoming < batPlayers.length) {
                nextBatsmanId = batPlayers[nextIncoming];
                strikerIdx = nextIncoming;
                nextIncoming += 1;
            }
        }

        db.runSync(
            `INSERT INTO Deliveries (
                match_id, inning, over_number, ball_number, batsman_id, non_striker_id, bowler_id,
                runs, extras_type, extras_runs, is_wicket, wicket_type, player_out_id, fielder_id, next_batsman_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?, NULL, ?)`,
            matchId,
            inning,
            overNo,
            ballNo,
            batPlayers[strikerIdx],
            batPlayers[nonStrikerIdx],
            bowlerId,
            runs,
            isWicket,
            wicketType,
            playerOutId,
            nextBatsmanId
        );
    }
}

try {
    initDatabase();

    // Seed 3 teams with full squads
    const t1 = createTeam('Titans', '#162B40').data;
    const t2 = createTeam('Warriors', '#00B48A').data;
    const t3 = createTeam('Falcons', '#2563EB').data;
    const tOther = createTeam('Outsiders', '#7C3AED').data;

    const p1 = seedSquad(t1.id, 'T1_');
    const p2 = seedSquad(t2.id, 'W2_');
    const p3 = seedSquad(t3.id, 'F3_');
    seedSquad(tOther.id, 'O4_');

    // 1. Atomic rollback when creation validation / FK lookup fails
    const tourneyCountBefore = db.getFirstSync('SELECT COUNT(*) as cnt FROM Tournaments').cnt;
    const ttCountBefore = db.getFirstSync('SELECT COUNT(*) as cnt FROM TournamentTeams').cnt;
    const matchCountBefore = db.getFirstSync('SELECT COUNT(*) as cnt FROM Matches').cnt;

    const failedCreate = createTournamentWithFixtures({
        name: 'Broken League',
        format: 'SINGLE_ROUND_ROBIN',
        oversPerInnings: 20,
        teamIds: [t1.id, 999999], // non-existent team triggers rollback
    });
    assert.equal(failedCreate.ok, false);
    assert.equal(db.getFirstSync('SELECT COUNT(*) as cnt FROM Tournaments').cnt, tourneyCountBefore);
    assert.equal(db.getFirstSync('SELECT COUNT(*) as cnt FROM TournamentTeams').cnt, ttCountBefore);
    assert.equal(db.getFirstSync('SELECT COUNT(*) as cnt FROM Matches').cnt, matchCountBefore);

    // 2. Atomic creation without fixtures first -> manual registration -> safe fixture generation
    const manualCreate = createTournamentWithFixtures({
        name: 'Double Cup',
        format: 'DOUBLE_ROUND_ROBIN',
        oversPerInnings: 10,
        teamIds: [t1.id, t2.id],
        generateFixtures: false,
    });
    assert.equal(manualCreate.ok, true);
    const tDoubleId = manualCreate.data.tournament.id;
    assert.equal(getTournamentFixtures(tDoubleId).length, 0);

    // Register 3rd team before generation
    const regOk = registerTournamentTeams(tDoubleId, [t3.id]);
    assert.equal(regOk.ok, true);
    assert.equal(regOk.data.length, 3);
    assert.equal(registerTournamentTeams(tDoubleId, [t3.id]).reason, 'conflict');

    // Generate Double RR fixtures (N=3 -> 6 scheduled matches)
    const genOk = generateAndPersistTournamentFixtures(tDoubleId);
    assert.equal(genOk.ok, true);
    assert.equal(genOk.data.length, 6);
    assert.ok(genOk.data.every((m: any) => m.status === 'SCHEDULED' && m.toss_winner_id === null));

    // Reject duplicate regeneration & post-fixture team registration
    const regenBlocked = generateAndPersistTournamentFixtures(tDoubleId);
    assert.equal(regenBlocked.ok, false);
    assert.equal(regenBlocked.reason, 'conflict');
    assert.equal(getTournamentFixtures(tDoubleId).length, 6);
    assert.equal(registerTournamentTeams(tDoubleId, [tOther.id]).reason, 'conflict');

    // 3. Atomic 3-team Single Round Robin tournament (with worked 20-over NRR scenario)
    const srrCreate = createTournamentWithFixtures({
        name: 'Workday Twenty20',
        format: 'SINGLE_ROUND_ROBIN',
        oversPerInnings: 20,
        pointsWin: 2,
        pointsLoss: 0,
        pointsTie: 1,
        pointsNoResult: 1,
        teamIds: [t1.id, t2.id, t3.id],
    });
    assert.equal(srrCreate.ok, true);
    const srrId = srrCreate.data.tournament.id;
    const srrFixtures = srrCreate.data.fixtures;
    assert.equal(srrFixtures.length, 3, '3-team Single RR has 3 scheduled fixtures');
    assert.equal(getRegisteredTournamentTeams(srrId).length, 3);

    // Add a friendly Quick Match + match in tDoubleId that must NEVER leak into srrId standings!
    const friendly = createQuickMatch({
        hostTeam: { existingTeamId: t1.id, name: t1.name },
        visitorTeam: { existingTeamId: tOther.id, name: tOther.name },
        tossWinner: 'Host',
        optTo: 'Bat',
        overs: 5,
        striker: { existingPlayerId: p1[0], name: 'T1_1' },
        nonStriker: { existingPlayerId: p1[1], name: 'T1_2' },
        bowler: { name: 'O4_1' },
    }).data.matchId;
    setMatchLifecycleState(friendly, 'COMPLETED');

    const getSquadByTeamId = (tid: number) =>
        tid === t1.id ? p1 : tid === t2.id ? p2 : p3;

    // Score Fixture #0: home bats first 100 all out in 12.3 ov (75 balls), away chases 101/2 in 12.3 ov (75 balls)
    const f0 = srrFixtures[0];
    const f0HomePlayers = getSquadByTeamId(f0.home_team_id);
    const f0AwayPlayers = getSquadByTeamId(f0.away_team_id);

    startScheduledMatch({
        matchId: f0.id,
        tossWinnerTeamId: f0.home_team_id,
        optTo: 'Bat',
        striker: { existingPlayerId: f0HomePlayers[0], name: 'S' },
        nonStriker: { existingPlayerId: f0HomePlayers[1], name: 'NS' },
        bowler: { existingPlayerId: f0AwayPlayers[0], name: 'B' },
    });
    recordQuickInnings(f0.id, 1, f0HomePlayers, f0AwayPlayers, 75, 100, true);
    db.runSync(
        'UPDATE Matches SET inning1_completed = 1, inning2_striker_id = ?, inning2_non_striker_id = ?, inning2_bowler_id = ? WHERE id = ?',
        f0AwayPlayers[0],
        f0AwayPlayers[1],
        f0HomePlayers[0],
        f0.id
    );
    recordQuickInnings(f0.id, 2, f0AwayPlayers, f0HomePlayers, 75, 101, false);
    setMatchLifecycleState(f0.id, 'COMPLETED');

    let ov = getTournamentOverview(srrId)!;
    assert.equal(ov.progress.resolvedFixtures, 1);
    assert.equal(ov.progress.allFixturesResolved, false);
    assert.equal(ov.tournament.status, 'Ongoing');

    const f0WinnerStanding = ov.standings.find((s: any) => s.teamId === f0.away_team_id)!;
    const f0LoserStanding = ov.standings.find((s: any) => s.teamId === f0.home_team_id)!;
    assert.equal(f0WinnerStanding.wins, 1);
    assert.closeTo(f0WinnerStanding.netRunRate, +3.08, 1e-6);
    assert.closeTo(f0LoserStanding.netRunRate, -3.08, 1e-6);

    // Archive f0 -> archived match must STILL count!
    db.runSync('UPDATE Matches SET is_archived = 1 WHERE id = ?', f0.id);
    ov = getTournamentOverview(srrId)!;
    assert.equal(
        ov.standings.find((s: any) => s.teamId === f0.away_team_id)!.wins,
        1,
        'Archived tournament match must remain counted'
    );

    // Finish remaining two fixtures (f1 win by away, f2 No-Result) -> Tournament becomes Completed
    const f1 = srrFixtures[1];
    const f1HomeP = getSquadByTeamId(f1.home_team_id);
    const f1AwayP = getSquadByTeamId(f1.away_team_id);
    startScheduledMatch({
        matchId: f1.id,
        tossWinnerTeamId: f1.home_team_id,
        optTo: 'Bat',
        striker: { existingPlayerId: f1HomeP[0], name: 'S' },
        nonStriker: { existingPlayerId: f1HomeP[1], name: 'NS' },
        bowler: { existingPlayerId: f1AwayP[0], name: 'B' },
    });
    recordQuickInnings(f1.id, 1, f1HomeP, f1AwayP, 120, 140, false);
    db.runSync(
        'UPDATE Matches SET inning1_completed = 1, inning2_striker_id = ?, inning2_non_striker_id = ?, inning2_bowler_id = ? WHERE id = ?',
        f1AwayP[0],
        f1AwayP[1],
        f1HomeP[0],
        f1.id
    );
    recordQuickInnings(f1.id, 2, f1AwayP, f1HomeP, 120, 150, false);
    setMatchLifecycleState(f1.id, 'COMPLETED');

    const f2 = srrFixtures[2];
    setMatchLifecycleState(f2.id, 'NO_RESULT');

    ov = getTournamentOverview(srrId)!;
    assert.equal(ov.progress.allFixturesResolved, true);
    assert.equal(ov.progress.progressPercent, 100);
    assert.equal(ov.tournament.status, 'Completed', 'Conclusive tournament status syncs to Completed');
    assert.ok(ov.progress.winnerTeamId !== null);

    // Custom points config change recalculates dynamically without modifying matches
    updateTournamentPointsConfig(srrId, { win: 3, noResult: 2 });
    const reweighted = getTournamentOverview(srrId)!;
    const f2TeamPts = reweighted.standings.find((s: any) => s.noResults === 1)!;
    assert.ok(f2TeamPts.points >= 2, 'Custom NR points must apply immediately on reload');

    // Undo final winning delivery & reopen f1 -> tournament reverts to Ongoing & loses winner!
    db.runSync(
        'DELETE FROM Deliveries WHERE id = (SELECT id FROM Deliveries WHERE match_id = ? ORDER BY inning DESC, id DESC LIMIT 1)',
        f1.id
    );
    setMatchLifecycleState(f1.id, 'LIVE');
    const reopenedTourney = getTournamentById(srrId)!;
    assert.equal(reopenedTourney.status, 'Ongoing', 'Reopening a match reverts Completed -> Ongoing');
    const reopenedOv = getTournamentOverview(srrId)!;
    assert.equal(reopenedOv.progress.allFixturesResolved, false);
    assert.equal(reopenedOv.progress.winnerTeamId, null);
    assert.equal(reopenedOv.progress.resolvedFixtures, 2);

    // Reverse f1 outcome (score final ball as 0 -> home wins 140 vs 0, standings & winner recalculate)
    recordQuickInnings(f1.id, 2, f1AwayP, f1HomeP, 1, 0, false);
    setMatchLifecycleState(f1.id, 'COMPLETED');
    const reversedOv = getTournamentOverview(srrId)!;
    assert.equal(reversedOv.tournament.status, 'Completed');
    assert.equal(reversedOv.standings.find((s: any) => s.teamId === f1.home_team_id)!.wins >= 1, true);

    // Reopen f1 again to verify LIVE state persists cleanly across DB close/reopen
    db.runSync(
        'DELETE FROM Deliveries WHERE id = (SELECT id FROM Deliveries WHERE match_id = ? ORDER BY inning DESC, id DESC LIMIT 1)',
        f1.id
    );
    setMatchLifecycleState(f1.id, 'LIVE');

    // Persistence across DB close & reopen
    activeSqlite.close();
    activeSqlite = new DatabaseSync(dbFilePath);

    const summaries = listTournamentsWithProgress();
    assert.ok(summaries.some((s: any) => s.tournament.id === srrId && s.teamCount === 3));
    const afterReopen = getTournamentOverview(srrId)!;
    assert.equal(afterReopen.fixtures.length, 3);
    assert.equal(afterReopen.progress.liveFixtures, 1);

    // 4-team Single Round Robin (6 fixtures) & 4-team Double Round Robin (12 fixtures)
    const fourSrr = createTournamentWithFixtures({
        name: 'Four Team Single',
        format: 'SINGLE_ROUND_ROBIN',
        oversPerInnings: 12,
        teamIds: [t1.id, t2.id, t3.id, tOther.id],
    });
    assert.equal(fourSrr.ok, true);
    assert.equal(fourSrr.data.fixtures.length, 6);

    const fourDrr = createTournamentWithFixtures({
        name: 'Four Team Double',
        format: 'DOUBLE_ROUND_ROBIN',
        oversPerInnings: 12,
        teamIds: [t1.id, t2.id, t3.id, tOther.id],
    });
    assert.equal(fourDrr.ok, true);
    assert.equal(fourDrr.data.fixtures.length, 12);

    // Tournament fixture deletion protection via generic deleteMatchRecord
    const protectedDeliveriesBefore = db.getFirstSync(
        'SELECT COUNT(*) as cnt FROM Deliveries WHERE match_id = ?',
        f0.id
    ).cnt;
    const delBlocked = deleteMatchRecord(f0.id);
    assert.equal(delBlocked.ok, false);
    assert.equal(delBlocked.reason, 'tournament_fixture');
    assert.ok(db.getFirstSync('SELECT id FROM Matches WHERE id = ?', f0.id) !== null);
    assert.equal(
        db.getFirstSync('SELECT COUNT(*) as cnt FROM Deliveries WHERE match_id = ?', f0.id).cnt,
        protectedDeliveriesBefore
    );
    assert.equal(getTournamentOverview(srrId)!.progress.totalFixtures, 3);

    // Archiving & restoring tournament fixtures still works normally without losing record
    setMatchArchived(f0.id, false);
    assert.ok(fetchMatchesByArchiveState(false).some((m: any) => m.id === f0.id));
    setMatchArchived(f0.id, true);
    assert.ok(fetchMatchesByArchiveState(true).some((m: any) => m.id === f0.id));

    // Friendly match deletion still succeeds cleanly
    const delFriendlyOk = deleteMatchRecord(friendly);
    assert.equal(delFriendlyOk.ok, true);
    assert.equal(db.getFirstSync('SELECT id FROM Matches WHERE id = ?', friendly), null);

    // =========================================================================
    // PHASE 4C ADDENDUM: KNOCKOUT BRACKET, BYES, TBD, ADVANCEMENT & UNDO SAFETY
    // =========================================================================
    const koTeam5 = createTeam('Storm Five', '#EF4444').data;
    const koPlayersByTeam = new Map<number, number[]>();
    for (const teamId of [t1.id, t2.id, t3.id, tOther.id, koTeam5.id]) {
        const list: number[] = [];
        for (let k = 1; k <= 3; k++) {
            const p = addPlayerToTeam(teamId, `KO-${teamId}-P${k}`).data;
            list.push(p.id);
        }
        koPlayersByTeam.set(teamId, list);
    }

    // 1. Create 5-team Knockout tournament -> 4 real fixtures, top 3 seeds receive direct R1 byes
    const koCreate = createTournamentWithFixtures({
        name: 'Champions Knockout',
        format: 'KNOCKOUT',
        oversPerInnings: 6,
        teamIds: [t1.id, t2.id, t3.id, tOther.id, koTeam5.id],
    });
    assert.equal(koCreate.ok, true, '5-team Knockout creation must succeed');
    const koId = koCreate.data.tournament.id;
    const koFixtures = koCreate.data.fixtures;
    assert.equal(koFixtures.length, 4, '5 teams must create exactly 4 competitive matches');

    const koR1 = koFixtures.find((m: any) => m.round_number === 1)!;
    const koSfs = koFixtures.filter((m: any) => m.round_number === 2);
    const koFinal = koFixtures.find((m: any) => m.round_number === 3)!;
    assert.equal(koR1.home_team_id, tOther.id, 'Seed 4 is home in R1');
    assert.equal(koR1.away_team_id, koTeam5.id, 'Seed 5 is away in R1');
    assert.equal(koSfs.length, 2);
    assert.equal(koSfs[0].home_team_id, t1.id, 'Seed 1 advances directly to SF-1 home via R1 bye');
    assert.equal(koSfs[0].away_team_id, null, 'SF-1 away is TBD until R1 finishes');
    assert.equal(koSfs[0].feeder_away_match_id, koR1.id);
    assert.equal(koSfs[1].home_team_id, t2.id);
    assert.equal(koSfs[1].away_team_id, t3.id);
    assert.equal(koFinal.home_team_id, null);
    assert.equal(koFinal.away_team_id, null);
    assert.equal(koFinal.stage, 'FINAL');

    // History/Archive fetch with TBD null team IDs never crashes
    assert.ok(Array.isArray(fetchMatchesByArchiveState(false)));
    assert.ok(Array.isArray(fetchMatchesByArchiveState(true)));

    // Starting a TBD fixture before participants resolve is safely rejected
    const tbdStartAttempt = startScheduledMatch({
        matchId: koFinal.id,
        tossWinnerTeamId: t1.id,
        optTo: 'Bat',
        striker: { existingPlayerId: koPlayersByTeam.get(t1.id)![0], name: 'P1' },
        nonStriker: { existingPlayerId: koPlayersByTeam.get(t1.id)![1], name: 'P2' },
        bowler: { existingPlayerId: koPlayersByTeam.get(t2.id)![0], name: 'P3' },
    });
    assert.equal(tbdStartAttempt.ok, false, 'Cannot start TBD knockout match');

    // Complete R1 with Seed 4 (tOther) beating Seed 5 (koTeam5) -> Seed 4 auto-advances into SF-1
    const r1HomeP = koPlayersByTeam.get(tOther.id)!;
    const r1AwayP = koPlayersByTeam.get(koTeam5.id)!;
    startScheduledMatch({
        matchId: koR1.id,
        tossWinnerTeamId: tOther.id,
        optTo: 'Bat',
        striker: { existingPlayerId: r1HomeP[0], name: 'KO1' },
        nonStriker: { existingPlayerId: r1HomeP[1], name: 'KO2' },
        bowler: { existingPlayerId: r1AwayP[0], name: 'KO3' },
    });
    recordQuickInnings(koR1.id, 1, r1HomeP, r1AwayP, 4, 2, false);
    recordQuickInnings(koR1.id, 2, r1AwayP, r1HomeP, 4, 1, false);
    setMatchLifecycleState(koR1.id, 'COMPLETED');

    const afterR1 = getTournamentOverview(koId)!;
    const updatedSf1 = afterR1.fixtures.find((m: any) => m.id === koSfs[0].id)!;
    assert.equal(updatedSf1.home_team_id, t1.id, 'Bye seed 1 remains intact');
    assert.equal(updatedSf1.away_team_id, tOther.id, 'R1 winner auto-populates SF-1 away slot');

    // Undo R1 while SF-1 has 0 deliveries -> SF-1 reverts to TBD without losing Seed 1 bye
    db.runSync(
        'DELETE FROM Deliveries WHERE id = (SELECT id FROM Deliveries WHERE match_id = ? ORDER BY inning DESC, id DESC LIMIT 1)',
        koR1.id
    );
    setMatchLifecycleState(koR1.id, 'LIVE');
    const afterUndoR1 = getTournamentOverview(koId)!;
    const revertedSf1 = afterUndoR1.fixtures.find((m: any) => m.id === koSfs[0].id)!;
    assert.equal(revertedSf1.home_team_id, t1.id, 'Bye seed 1 preserved after feeder undo');
    assert.equal(revertedSf1.away_team_id, null, 'Downstream TBD slot clears when feeder is undone');

    // Re-complete R1 with outcome reversed (Seed 5 beats Seed 4 -> Seed 5 takes SF-1 slot)
    recordQuickInnings(koR1.id, 2, r1AwayP, r1HomeP, 6, 4, false);
    setMatchLifecycleState(koR1.id, 'COMPLETED');
    const afterReversedR1 = getTournamentOverview(koId)!;
    const flippedSf1 = afterReversedR1.fixtures.find((m: any) => m.id === koSfs[0].id)!;
    assert.equal(flippedSf1.away_team_id, koTeam5.id, 'Outcome reversal updates unstarted downstream slot');

    // Archived Knockout fixture still contributes winner advancement into SF-1
    setMatchArchived(koR1.id, true);
    assert.equal(
        getTournamentOverview(koId)!.fixtures.find((m: any) => m.id === koSfs[0].id)!.away_team_id,
        koTeam5.id
    );

    // Start SF-1 (LIVE, ZERO deliveries recorded!) -> then reopen R1 -> SF-1 MUST remain protected!
    const sf1HomeP = koPlayersByTeam.get(t1.id)!;
    const sf1AwayP = koPlayersByTeam.get(koTeam5.id)!;
    const sf1Start = startScheduledMatch({
        matchId: flippedSf1.id,
        tossWinnerTeamId: t1.id,
        optTo: 'Bat',
        striker: { existingPlayerId: sf1HomeP[0], name: 'SFH1' },
        nonStriker: { existingPlayerId: sf1HomeP[1], name: 'SFH2' },
        bowler: { existingPlayerId: sf1AwayP[0], name: 'SFA1' },
    });
    assert.equal(sf1Start.ok, true);

    db.runSync(
        'DELETE FROM Deliveries WHERE id = (SELECT id FROM Deliveries WHERE match_id = ? ORDER BY inning DESC, id DESC LIMIT 1)',
        koR1.id
    );
    setMatchLifecycleState(koR1.id, 'LIVE');
    const zeroDeliveryGuardOv = getTournamentOverview(koId)!;
    const zeroDeliverySf1 = zeroDeliveryGuardOv.fixtures.find((m: any) => m.id === flippedSf1.id)!;
    assert.equal(
        zeroDeliverySf1.away_team_id,
        koTeam5.id,
        'Started LIVE downstream match with zero deliveries must NOT lose its participants'
    );
    assert.equal(zeroDeliverySf1.status, 'LIVE');
    assert.equal(zeroDeliverySf1.toss_winner_id, t1.id);
    assert.equal(zeroDeliverySf1.inning1_striker_id, sf1HomeP[0]);
    assert.equal(zeroDeliveryGuardOv.progress.hasProgressionConflict, true);
    assert.equal(zeroDeliveryGuardOv.progress.isConclusive, false);
    assert.equal(zeroDeliveryGuardOv.progress.winnerTeamId, null);

    // Also record a delivery in SF-1 & verify delivery-bearing downstream protection holds too
    recordQuickInnings(flippedSf1.id, 1, sf1HomeP, sf1AwayP, 1, 4, false);
    const guardOv = getTournamentOverview(koId)!;
    const guardedSf1 = guardOv.fixtures.find((m: any) => m.id === flippedSf1.id)!;
    assert.equal(
        guardedSf1.away_team_id,
        koTeam5.id,
        'Started downstream match with recorded deliveries must never be overwritten'
    );
    assert.equal(guardOv.progress.hasProgressionConflict, true);
    assert.equal(guardOv.progress.winnerTeamId, null);

    // 2. Finish 4-team Knockout & verify Tie/NR pause + Champion crowning + DB reopen
    const ko4Create = createTournamentWithFixtures({
        name: 'Summer Super 4',
        format: 'KNOCKOUT',
        oversPerInnings: 6,
        teamIds: [t1.id, t2.id, t3.id, tOther.id],
    });
    assert.equal(ko4Create.ok, true);
    const ko4Id = ko4Create.data.tournament.id;
    const [k4Sf1, k4Sf2, k4Final] = ko4Create.data.fixtures;

    // Make SF-1 end in NO_RESULT -> progression blocked, Final stays TBD
    setMatchLifecycleState(k4Sf1.id, 'NO_RESULT');
    const nrOv = getTournamentOverview(ko4Id)!;
    assert.equal(nrOv.progress.requiresWinnerResolution, true);
    assert.equal(nrOv.progress.isConclusive, false);
    assert.equal(nrOv.fixtures.find((m: any) => m.id === k4Final.id)!.home_team_id, null);

    // Reopen SF-1 cleanly (from NO_RESULT back to SCHEDULED), then play & complete SF-1 (t1 wins) and SF-2 (t2 wins)
    db.runSync("UPDATE Matches SET status = 'SCHEDULED', is_completed = 0 WHERE id = ?", k4Sf1.id);
    const k4P1 = koPlayersByTeam.get(k4Sf1.home_team_id!)!;
    const k4P4 = koPlayersByTeam.get(k4Sf1.away_team_id!)!;
    const sf1StartRes = startScheduledMatch({
        matchId: k4Sf1.id,
        tossWinnerTeamId: k4Sf1.home_team_id!,
        optTo: 'Bat',
        striker: { existingPlayerId: k4P1[0], name: 'A' },
        nonStriker: { existingPlayerId: k4P1[1], name: 'B' },
        bowler: { existingPlayerId: k4P4[0], name: 'C' },
    });
    assert.equal(sf1StartRes.ok, true);
    recordQuickInnings(k4Sf1.id, 1, k4P1, k4P4, 3, 4, false);
    recordQuickInnings(k4Sf1.id, 2, k4P4, k4P1, 3, 1, false);
    setMatchLifecycleState(k4Sf1.id, 'COMPLETED');

    const k4P2 = koPlayersByTeam.get(k4Sf2.home_team_id!)!;
    const k4P3 = koPlayersByTeam.get(k4Sf2.away_team_id!)!;
    const sf2StartRes = startScheduledMatch({
        matchId: k4Sf2.id,
        tossWinnerTeamId: k4Sf2.home_team_id!,
        optTo: 'Bat',
        striker: { existingPlayerId: k4P2[0], name: 'D' },
        nonStriker: { existingPlayerId: k4P2[1], name: 'E' },
        bowler: { existingPlayerId: k4P3[0], name: 'F' },
    });
    assert.equal(sf2StartRes.ok, true);
    recordQuickInnings(k4Sf2.id, 1, k4P2, k4P3, 3, 4, false);
    recordQuickInnings(k4Sf2.id, 2, k4P3, k4P2, 3, 1, false);
    setMatchLifecycleState(k4Sf2.id, 'COMPLETED');

    const readyFinalOv = getTournamentOverview(ko4Id)!;
    const populatedFinal = readyFinalOv.fixtures.find((m: any) => m.id === k4Final.id)!;
    assert.equal(populatedFinal.home_team_id, k4Sf1.home_team_id);
    assert.equal(populatedFinal.away_team_id, k4Sf2.home_team_id);

    // Play Final: k4Sf2.home_team_id chases & wins Champion
    const fHomeP = koPlayersByTeam.get(populatedFinal.home_team_id!)!;
    const fAwayP = koPlayersByTeam.get(populatedFinal.away_team_id!)!;
    startScheduledMatch({
        matchId: populatedFinal.id,
        tossWinnerTeamId: populatedFinal.home_team_id!,
        optTo: 'Bat',
        striker: { existingPlayerId: fHomeP[0], name: 'FH1' },
        nonStriker: { existingPlayerId: fHomeP[1], name: 'FH2' },
        bowler: { existingPlayerId: fAwayP[0], name: 'FA1' },
    });
    recordQuickInnings(populatedFinal.id, 1, fHomeP, fAwayP, 3, 2, false);
    recordQuickInnings(populatedFinal.id, 2, fAwayP, fHomeP, 3, 4, false);
    setMatchLifecycleState(populatedFinal.id, 'COMPLETED');

    const crownedOv = getTournamentOverview(ko4Id)!;
    assert.equal(crownedOv.tournament.status, 'Completed');
    assert.equal(crownedOv.progress.isConclusive, true);
    assert.equal(crownedOv.progress.winnerTeamId, populatedFinal.away_team_id);
    assert.equal(crownedOv.knockoutStatuses[0].status, 'CHAMPION');
    assert.equal(crownedOv.knockoutStatuses[1].status, 'RUNNER_UP');

    // Persistence check across DB close & reopen for Knockout bracket
    activeSqlite.close();
    activeSqlite = new DatabaseSync(dbFilePath);
    const koReopened = getTournamentOverview(ko4Id)!;
    assert.equal(koReopened.progress.winnerTeamId, populatedFinal.away_team_id);
    assert.equal(koReopened.fixtures.length, 3);

    // =========================================================================
    // PHASE 4D: PRE-KNOCKOUT (PHASE 4B) POPULATED DATABASE MIGRATION REGRESSION
    // =========================================================================
    const { deriveMatchState } = require('../engine/scoringEngine');
    const { getTeamRosterOverview } = require('./teamRepository');
    activeSqlite.close();
    const preKoDbPath = path.join(tempDir, 'test_pre_knockout_migration.db');
    activeSqlite = new DatabaseSync(preKoDbPath);

    db.execSync(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE Tournaments (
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
      CREATE TABLE Teams (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        logo_color TEXT NOT NULL
      );
      CREATE TABLE TournamentTeams (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tournament_id INTEGER NOT NULL,
        team_id INTEGER NOT NULL,
        group_name TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(tournament_id, team_id),
        FOREIGN KEY (tournament_id) REFERENCES Tournaments (id),
        FOREIGN KEY (team_id) REFERENCES Teams (id)
      );
      CREATE TABLE Players (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        team_id INTEGER NOT NULL,
        sort_order INTEGER,
        FOREIGN KEY (team_id) REFERENCES Teams (id)
      );
      CREATE TABLE Matches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tournament_id INTEGER,
        home_team_id INTEGER NOT NULL,
        away_team_id INTEGER NOT NULL,
        toss_winner_id INTEGER,
        opt_to TEXT CHECK(opt_to IN ('Bat', 'Bowl')),
        overs INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'LIVE',
        stage TEXT,
        round_number INTEGER,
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
      );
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

      INSERT INTO Tournaments (id, name, status, format, overs_per_innings, created_at)
      VALUES (10, 'Pre-KO League', 'Ongoing', 'SINGLE_ROUND_ROBIN', 4, '2026-06-01');
      INSERT INTO Teams (id, name, logo_color) VALUES (101, 'Pre Alpha', '#162B40');
      INSERT INTO Teams (id, name, logo_color) VALUES (102, 'Pre Beta', '#00B48A');
      INSERT INTO TournamentTeams (tournament_id, team_id) VALUES (10, 101), (10, 102);

      INSERT INTO Players (id, name, team_id, sort_order) VALUES
        (1001, 'PA1', 101, 1), (1002, 'PA2', 101, 2), (1003, 'PA3', 101, 3),
        (1004, 'PB1', 102, 1), (1005, 'PB2', 102, 2), (1006, 'PB3', 102, 3);

      -- Completed & archived friendly match (#777)
      INSERT INTO Matches (
        id, tournament_id, home_team_id, away_team_id, toss_winner_id, opt_to, overs,
        status, is_completed, is_archived, inning1_completed,
        inning1_striker_id, inning1_non_striker_id, inning1_bowler_id,
        inning2_striker_id, inning2_non_striker_id, inning2_bowler_id
      ) VALUES (
        777, NULL, 101, 102, 101, 'Bat', 4,
        'COMPLETED', 1, 1, 1,
        1002, 1003, 1006, 1004, 1005, 1001
      );
      INSERT INTO Deliveries (id, match_id, inning, over_number, ball_number, batsman_id, non_striker_id, bowler_id, runs)
      VALUES
        (9001, 777, 1, 0, 1, 1002, 1003, 1006, 6),
        (9002, 777, 2, 0, 1, 1004, 1005, 1001, 2);

      -- Completed Round Robin fixture (#778)
      INSERT INTO Matches (
        id, tournament_id, home_team_id, away_team_id, toss_winner_id, opt_to, overs,
        status, stage, round_number, is_completed, is_archived, inning1_completed,
        inning1_striker_id, inning1_non_striker_id, inning1_bowler_id,
        inning2_striker_id, inning2_non_striker_id, inning2_bowler_id
      ) VALUES (
        778, 10, 101, 102, 101, 'Bat', 4,
        'COMPLETED', 'LEAGUE', 1, 1, 0, 1,
        1001, 1002, 1004, 1004, 1005, 1001
      );
      INSERT INTO Deliveries (id, match_id, inning, over_number, ball_number, batsman_id, non_striker_id, bowler_id, runs)
      VALUES
        (9003, 778, 1, 0, 1, 1001, 1002, 1004, 4),
        (9004, 778, 2, 0, 1, 1004, 1005, 1001, 1);
    `);

    const loadFriendlyDerived = () =>
        deriveMatchState({
            match: db.getFirstSync('SELECT * FROM Matches WHERE id = 777'),
            homeTeam: db.getFirstSync('SELECT * FROM Teams WHERE id = 101'),
            awayTeam: db.getFirstSync('SELECT * FROM Teams WHERE id = 102'),
            players: db.getAllSync('SELECT * FROM Players ORDER BY id ASC'),
            deliveries: db.getAllSync('SELECT * FROM Deliveries WHERE match_id = 777 ORDER BY inning ASC, id ASC'),
        });

    const preMigrationFriendly = loadFriendlyDerived();

    // Run initDatabase twice to verify nullable Matches copy-migration + idempotency
    initDatabase();
    initDatabase();

    assert.equal(db.getAllSync('PRAGMA foreign_key_check;').length, 0, 'FK check must pass after Phase 4C/4D migration');
    const colsAfter = db.getAllSync('PRAGMA table_info(Matches)');
    assert.equal(colsAfter.find((c: any) => c.name === 'home_team_id').notnull, 0);
    assert.equal(colsAfter.find((c: any) => c.name === 'away_team_id').notnull, 0);
    assert.ok(colsAfter.some((c: any) => c.name === 'bracket_position'));
    assert.ok(colsAfter.some((c: any) => c.name === 'feeder_home_match_id'));

    const postMigrationFriendly = loadFriendlyDerived();
    assert.equal(postMigrationFriendly.result?.winnerTeamId, preMigrationFriendly.result?.winnerTeamId);
    assert.equal(postMigrationFriendly.result?.margin, preMigrationFriendly.result?.margin);
    assert.equal(postMigrationFriendly.inning1.totalRuns, preMigrationFriendly.inning1.totalRuns);
    assert.equal(postMigrationFriendly.match.is_archived, 1);
    assert.equal(postMigrationFriendly.match.inning1_striker_id, 1002);

    const migTourneyOv = getTournamentOverview(10)!;
    assert.equal(migTourneyOv.fixtures.length, 1);
    assert.equal(migTourneyOv.progress.winnerTeamId, 101);
    assert.equal(getTeamRosterOverview(101)!.winCount, 2);
    assert.ok(fetchMatchesByArchiveState(true).some((m: any) => m.id === 777));
    assert.ok(fetchMatchesByArchiveState(false).some((m: any) => m.id === 778));

    console.log('ALL_TOURNAMENT_REPOSITORY_CHECKS_PASSED');
} finally {
    try {
        activeSqlite.close();
    } catch {}
    fs.rmSync(tempDir, { recursive: true, force: true });
}
