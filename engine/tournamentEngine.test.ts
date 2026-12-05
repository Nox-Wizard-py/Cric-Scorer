import {
    calculateAggregateNetRunRate,
    deriveKnockoutTeamStatuses,
    deriveTournamentProgress,
    deriveTournamentStandings,
    describeKnockoutFeederSlot,
    detectKnockoutProgressionConflicts,
    formatMatchStageLabel,
    formatNetRunRate,
    formatTournamentFormatLabel,
    generateKnockoutBracketPlan,
    generateRoundRobinFixtures,
    validateTournamentCreationDraft,
} from './tournamentEngine';
import { resolveTournamentMatchTarget } from '../utils/tournamentMatchNavigation';
import { MatchDerivedState, deriveMatchState } from './scoringEngine';
import { Delivery, Match, Player, Team, Tournament } from '../database/types';

const assert = {
    equal: (a: unknown, b: unknown, msg?: string) => {
        if (a !== b) throw new Error(`${msg || 'Assertion failed'}: expected ${String(b)}, got ${String(a)}`);
    },
    ok: (cond: unknown, msg?: string) => {
        if (!cond) throw new Error(msg || 'Expected truthy value');
    },
    closeTo: (a: number, b: number, eps = 1e-6, msg?: string) => {
        if (Math.abs(a - b) > eps) {
            throw new Error(`${msg || 'Float assertion failed'}: expected ${b} +/- ${eps}, got ${a}`);
        }
    },
    deepEqual: (a: unknown, b: unknown, msg?: string) => {
        if (JSON.stringify(a) !== JSON.stringify(b)) {
            throw new Error(`${msg || 'DeepEqual failed'}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
        }
    },
    throws: (fn: () => void, msg?: string) => {
        let threw = false;
        try {
            fn();
        } catch {
            threw = true;
        }
        if (!threw) throw new Error(msg || 'Expected function to throw');
    },
};

function makeTeam(id: number, name: string): Team {
    return { id, name, logo_color: '#162B40' };
}

function makePlayersForTeams(teams: Team[]): Player[] {
    const all: Player[] = [];
    teams.forEach((t) => {
        for (let slot = 1; slot <= 11; slot++) {
            all.push({
                id: t.id * 100 + slot,
                name: `${t.name} P${slot}`,
                team_id: t.id,
                sort_order: slot,
            });
        }
    });
    return all;
}

function makeTournament(partial?: Partial<Tournament>): Tournament {
    return {
        id: 1,
        name: 'Premier Cup',
        status: 'Ongoing',
        format: 'SINGLE_ROUND_ROBIN',
        overs_per_innings: 20,
        points_win: 2,
        points_loss: 0,
        points_tie: 1,
        points_no_result: 1,
        created_at: '2026-12-01',
        ...partial,
    };
}

function buildDelivery(
    id: number,
    matchId: number,
    inning: 1 | 2,
    overNumber: number,
    ballNumber: number,
    batTeamId: number,
    bowlTeamId: number,
    batsmanSlot: number,
    nonStrikerSlot: number,
    bowlerSlot: number,
    runs: number,
    wicket?: { outSlot: number; nextSlot: number | null; kind?: string }
): Delivery {
    return {
        id,
        match_id: matchId,
        inning,
        over_number: overNumber,
        ball_number: ballNumber,
        batsman_id: batTeamId * 100 + batsmanSlot,
        non_striker_id: batTeamId * 100 + nonStrikerSlot,
        bowler_id: bowlTeamId * 100 + bowlerSlot,
        runs,
        extras_type: null,
        extras_runs: 0,
        is_wicket: wicket ? 1 : 0,
        wicket_type: wicket ? wicket.kind || 'Bowled' : null,
        player_out_id: wicket ? batTeamId * 100 + wicket.outSlot : null,
        fielder_id: null,
        next_batsman_id: wicket && wicket.nextSlot !== null ? batTeamId * 100 + wicket.nextSlot : null,
    };
}

function makeLegalDeliveries(
    matchId: number,
    inning: 1 | 2,
    batTeamId: number,
    bowlTeamId: number,
    balls: number,
    totalRuns: number,
    allOut: boolean,
    startId = 1
): Delivery[] {
    const out: Delivery[] = [];
    let nextId = startId;
    let remainingRuns = totalRuns;
    let currentStriker = 1;
    let currentNonStriker = 2;
    let wicketsLeft = allOut ? 10 : 2;
    let nextBatter = 3;

    for (let i = 0; i < balls; i++) {
        const overNo = Math.floor(i / 6);
        const ballNo = (i % 6) + 1;
        const bowlerSlot = (overNo % 2) + 1;
        const isLast = i === balls - 1;
        const runForBall = isLast ? remainingRuns : 0;
        remainingRuns -= runForBall;

        // Place wickets near the end of the innings
        let wicketCfg: { outSlot: number; nextSlot: number | null } | undefined;
        if (allOut && i >= balls - 10 && wicketsLeft > 0) {
            const outSlot = currentStriker;
            const incoming = wicketsLeft > 1 ? nextBatter++ : null;
            wicketCfg = { outSlot, nextSlot: incoming };
            wicketsLeft -= 1;
            if (incoming) currentStriker = incoming;
        } else if (!allOut && wicketsLeft > 0 && i < 2) {
            const outSlot = currentStriker;
            const incoming = nextBatter++;
            wicketCfg = { outSlot, nextSlot: incoming };
            wicketsLeft -= 1;
            if (incoming) currentStriker = incoming;
        }

        out.push(
            buildDelivery(
                nextId++,
                matchId,
                inning,
                overNo,
                ballNo,
                batTeamId,
                bowlTeamId,
                currentStriker,
                currentNonStriker,
                bowlerSlot,
                runForBall,
                wicketCfg
            )
        );
    }
    return out;
}

function buildDerivedFixture(params: {
    matchId: number;
    tournamentId?: number | null;
    home: Team;
    away: Team;
    overs: number;
    status: 'SCHEDULED' | 'LIVE' | 'COMPLETED' | 'NO_RESULT';
    isArchived?: number;
    inn1Runs?: number;
    inn1Balls?: number;
    inn1AllOut?: boolean;
    inn2Runs?: number;
    inn2Balls?: number;
    inn2AllOut?: boolean;
}): MatchDerivedState {
    const {
        matchId,
        tournamentId = 1,
        home,
        away,
        overs,
        status,
        isArchived = 0,
        inn1Runs = 0,
        inn1Balls = overs * 6,
        inn1AllOut = false,
        inn2Runs = 0,
        inn2Balls = overs * 6,
        inn2AllOut = false,
    } = params;

    const allPlayers = makePlayersForTeams([home, away]);
    const isSched = status === 'SCHEDULED';
    const isCompleted = status === 'COMPLETED' || status === 'NO_RESULT';

    const match: Match = {
        id: matchId,
        tournament_id: tournamentId,
        home_team_id: home.id,
        away_team_id: away.id,
        toss_winner_id: isSched ? null : home.id,
        opt_to: isSched ? null : 'Bat',
        overs,
        status,
        stage: 'LEAGUE',
        round_number: 1,
        is_completed: isCompleted ? 1 : 0,
        is_archived: isArchived,
        inning1_completed: status === 'COMPLETED' ? 1 : 0,
        inning1_striker_id: isSched ? null : home.id * 100 + 1,
        inning1_non_striker_id: isSched ? null : home.id * 100 + 2,
        inning1_bowler_id: isSched ? null : away.id * 100 + 1,
        inning2_striker_id: status === 'COMPLETED' ? away.id * 100 + 1 : null,
        inning2_non_striker_id: status === 'COMPLETED' ? away.id * 100 + 2 : null,
        inning2_bowler_id: status === 'COMPLETED' ? home.id * 100 + 1 : null,
        created_at: '2026-12-01',
    };

    const deliveries: Delivery[] = [];
    if (status === 'COMPLETED' || (status === 'NO_RESULT' && inn1Balls > 0)) {
        deliveries.push(
            ...makeLegalDeliveries(
                matchId,
                1,
                home.id,
                away.id,
                inn1Balls,
                inn1Runs,
                inn1AllOut,
                1
            )
        );
        if (status === 'COMPLETED') {
            deliveries.push(
                ...makeLegalDeliveries(
                    matchId,
                    2,
                    away.id,
                    home.id,
                    inn2Balls,
                    inn2Runs,
                    inn2AllOut,
                    1000
                )
            );
        }
    } else if (status === 'LIVE' && inn1Balls > 0) {
        deliveries.push(
            ...makeLegalDeliveries(matchId, 1, home.id, away.id, inn1Balls, inn1Runs, false, 1)
        );
    }

    return deriveMatchState({ match, homeTeam: home, awayTeam: away, players: allPlayers, deliveries });
}

// =========================================================================
// 1. ROUND ROBIN FIXTURE GENERATION TESTS
// =========================================================================
function verifyRoundRobinSchedule(
    teamIds: number[],
    format: 'SINGLE_ROUND_ROBIN' | 'DOUBLE_ROUND_ROBIN',
    expectedCount: number
) {
    const plan = generateRoundRobinFixtures(teamIds, format);
    assert.equal(plan.fixtures.length, expectedCount, `${format} count for N=${teamIds.length}`);

    // Deterministic output on second call
    const plan2 = generateRoundRobinFixtures(teamIds, format);
    assert.deepEqual(plan, plan2, 'Fixture generation must be deterministic');

    const pairCounts = new Map<string, number>();
    const orderedPairCounts = new Map<string, number>();

    for (const round of plan.rounds) {
        const appeared = new Set<number>();
        for (const f of round.fixtures) {
            assert.ok(f.homeTeamId !== f.awayTeamId, 'No self-match allowed');
            assert.ok(!appeared.has(f.homeTeamId), 'Team cannot play twice in same round');
            assert.ok(!appeared.has(f.awayTeamId), 'Team cannot play twice in same round');
            appeared.add(f.homeTeamId);
            appeared.add(f.awayTeamId);

            const minId = Math.min(f.homeTeamId, f.awayTeamId);
            const maxId = Math.max(f.homeTeamId, f.awayTeamId);
            const key = `${minId}-${maxId}`;
            pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);

            const dirKey = `${f.homeTeamId}->${f.awayTeamId}`;
            orderedPairCounts.set(dirKey, (orderedPairCounts.get(dirKey) ?? 0) + 1);
        }
        if (teamIds.length % 2 === 1) {
            assert.ok(round.byeTeamId !== null, 'Odd team round must record genuine bye team');
            assert.ok(!appeared.has(round.byeTeamId!), 'Bye team must not play in that round');
        } else {
            assert.equal(round.byeTeamId, null, 'Even team round has no bye');
        }
    }

    const expectedPerPair = format === 'SINGLE_ROUND_ROBIN' ? 1 : 2;
    for (let i = 0; i < teamIds.length; i++) {
        for (let j = i + 1; j < teamIds.length; j++) {
            const a = Math.min(teamIds[i], teamIds[j]);
            const b = Math.max(teamIds[i], teamIds[j]);
            assert.equal(
                pairCounts.get(`${a}-${b}`),
                expectedPerPair,
                `Pair (${a},${b}) meeting count`
            );
            if (format === 'DOUBLE_ROUND_ROBIN') {
                assert.equal(
                    orderedPairCounts.get(`${a}->${b}`),
                    1,
                    `Double RR must include ${a} hosting ${b} once`
                );
                assert.equal(
                    orderedPairCounts.get(`${b}->${a}`),
                    1,
                    `Double RR must include ${b} hosting ${a} once`
                );
            }
        }
    }
}

verifyRoundRobinSchedule([1, 2], 'SINGLE_ROUND_ROBIN', 1);
verifyRoundRobinSchedule([1, 2, 3], 'SINGLE_ROUND_ROBIN', 3);
verifyRoundRobinSchedule([1, 2, 3, 4], 'SINGLE_ROUND_ROBIN', 6);
verifyRoundRobinSchedule([1, 2, 3, 4, 5], 'SINGLE_ROUND_ROBIN', 10);
verifyRoundRobinSchedule([1, 2, 3, 4, 5, 6], 'SINGLE_ROUND_ROBIN', 15);
verifyRoundRobinSchedule([1, 2, 3, 4, 5, 6], 'DOUBLE_ROUND_ROBIN', 30);

assert.throws(() => generateRoundRobinFixtures([], 'SINGLE_ROUND_ROBIN'));
assert.throws(() => generateRoundRobinFixtures([1], 'SINGLE_ROUND_ROBIN'));
assert.throws(() => generateRoundRobinFixtures([1, 1, 2], 'SINGLE_ROUND_ROBIN'));
assert.throws(() => generateRoundRobinFixtures([1, 2, 3], 'KNOCKOUT'));
assert.throws(() => generateRoundRobinFixtures([1, -2], 'SINGLE_ROUND_ROBIN'));

// =========================================================================
// 2. WORKED NRR SCENARIO & EDGE CASES
// =========================================================================
const tA = makeTeam(1, 'Team A');
const tB = makeTeam(2, 'Team B');
const tC = makeTeam(3, 'Team C');
const nrrTourney = makeTournament({ overs_per_innings: 20 });

// Worked prompt scenario:
// Team A: 100 all out in 12.3 overs (75 balls) of a 20-over match -> effective 20 overs (120 balls), 5.00 rpo
// Team B: 101/2 in 12.3 overs (75 balls) -> effective 12.5 overs (75 balls), 8.08 rpo
// Expected NRR: Team A = -3.08, Team B = +3.08
const workedMatch = buildDerivedFixture({
    matchId: 100,
    home: tA,
    away: tB,
    overs: 20,
    status: 'COMPLETED',
    inn1Runs: 100,
    inn1Balls: 75,
    inn1AllOut: true,
    inn2Runs: 101,
    inn2Balls: 75,
    inn2AllOut: false,
});

const workedStandings = deriveTournamentStandings(nrrTourney, [tA, tB, tC], [workedMatch]);
const rowA = workedStandings.find((r) => r.teamId === tA.id)!;
const rowB = workedStandings.find((r) => r.teamId === tB.id)!;
const rowC = workedStandings.find((r) => r.teamId === tC.id)!;

assert.equal(rowA.effectiveBallsFaced, 120, 'Team A bowled out in 20ov -> 120 effective balls');
assert.equal(rowB.effectiveBallsFaced, 75, 'Team B chased cleanly in 12.3ov -> 75 effective balls');
assert.closeTo(rowA.netRunRate, -3.08, 1e-6, 'Team A NRR must be -3.08');
assert.closeTo(rowB.netRunRate, +3.08, 1e-6, 'Team B NRR must be +3.08');
assert.equal(formatNetRunRate(rowA.netRunRate), '-3.080');
assert.equal(formatNetRunRate(rowB.netRunRate), '+3.080');
assert.equal(rowC.matchesPlayed, 0, 'Team C with 0 matches remains in standings');
assert.equal(rowC.netRunRate, 0, 'Zero-denominator NRR must be 0 safely');

// Aggregate NRR across matches of DIFFERENT overs lengths differs from average match NRR!
// Match 1 (10 overs): C scores 120/2 (10ov = 60 balls), A scores 100 all out in 8ov (allOut -> 60 balls)
// Match 2 (20 overs): C scores 100/2 (20ov = 120 balls), A scores 100 all out in 20ov -> 120 balls (tie)
// C aggregate: 220 runs in (60+120)=180 balls = 30 ov -> 7.333...; conceded 200 in 30 ov -> 6.666... => NRR +0.6666...
// Whereas match NRRs were (+2.0) and (0.0) whose naive average would be +1.0!
const diffLen1 = buildDerivedFixture({
    matchId: 101,
    home: tC,
    away: tA,
    overs: 10,
    status: 'COMPLETED',
    inn1Runs: 120,
    inn1Balls: 60,
    inn1AllOut: false,
    inn2Runs: 100,
    inn2Balls: 48,
    inn2AllOut: true,
});
const diffLen2 = buildDerivedFixture({
    matchId: 102,
    home: tC,
    away: tA,
    overs: 20,
    status: 'COMPLETED',
    inn1Runs: 100,
    inn1Balls: 120,
    inn1AllOut: false,
    inn2Runs: 100,
    inn2Balls: 120,
    inn2AllOut: false,
});
const aggStandings = deriveTournamentStandings(nrrTourney, [tC, tA], [diffLen1, diffLen2]);
const aggC = aggStandings.find((r) => r.teamId === tC.id)!;
assert.equal(aggC.wins, 1);
assert.equal(aggC.ties, 1);
assert.equal(aggC.points, 3);
assert.closeTo(aggC.netRunRate, 220 / 30 - 200 / 30, 1e-9, 'Aggregate NRR must pool balls/runs rather than averaging match NRRs');
assert.equal(calculateAggregateNetRunRate(0, 0, 0, 0), 0, 'Zero denominator never yields NaN/Infinity');

// Full-precision ranking check (distinguishes 5.001 vs 5.0004 before display rounding)
assert.ok(
    calculateAggregateNetRunRate(100, 119, 100, 120) >
        calculateAggregateNetRunRate(100, 120, 100, 120),
    'Internal NRR preserves full float precision'
);

// =========================================================================
// 3. STANDINGS ISOLATION, ARCHIVED, NO-RESULT, CUSTOM POINTS & SAME NAMES
// =========================================================================
const dupNameA = makeTeam(10, 'Eagles');
const dupNameB = makeTeam(20, 'Eagles');
const tourneyCustom = makeTournament({
    id: 7,
    points_win: 4,
    points_loss: 1,
    points_tie: 2,
    points_no_result: 2,
});

const archivedWin = buildDerivedFixture({
    matchId: 201,
    tournamentId: 7,
    home: dupNameA,
    away: dupNameB,
    overs: 10,
    status: 'COMPLETED',
    isArchived: 1,
    inn1Runs: 50,
    inn1Balls: 60,
    inn2Runs: 52,
    inn2Balls: 30,
});
const noResultFx = buildDerivedFixture({
    matchId: 202,
    tournamentId: 7,
    home: dupNameA,
    away: dupNameB,
    overs: 10,
    status: 'NO_RESULT',
    inn1Runs: 20,
    inn1Balls: 12,
});
const friendlyIgnored = buildDerivedFixture({
    matchId: 203,
    tournamentId: null,
    home: dupNameA,
    away: dupNameB,
    overs: 10,
    status: 'COMPLETED',
    inn1Runs: 99,
    inn1Balls: 60,
    inn2Runs: 10,
    inn2Balls: 60,
});
const otherTourneyIgnored = buildDerivedFixture({
    matchId: 204,
    tournamentId: 999,
    home: dupNameA,
    away: dupNameB,
    overs: 10,
    status: 'COMPLETED',
    inn1Runs: 99,
    inn1Balls: 60,
    inn2Runs: 10,
    inn2Balls: 60,
});
const scheduledIgnored = buildDerivedFixture({
    matchId: 205,
    tournamentId: 7,
    home: dupNameA,
    away: dupNameB,
    overs: 10,
    status: 'SCHEDULED',
});
const liveIgnored = buildDerivedFixture({
    matchId: 206,
    tournamentId: 7,
    home: dupNameA,
    away: dupNameB,
    overs: 10,
    status: 'LIVE',
    inn1Runs: 45,
    inn1Balls: 24,
});

const dupStandings = deriveTournamentStandings(
    tourneyCustom,
    [dupNameA, dupNameB],
    [archivedWin, noResultFx, friendlyIgnored, otherTourneyIgnored, scheduledIgnored, liveIgnored]
);
const eagles10 = dupStandings.find((r) => r.teamId === 10)!;
const eagles20 = dupStandings.find((r) => r.teamId === 20)!;
assert.equal(eagles20.wins, 1, 'Archived win counts toward winning Eagles #20 by ID');
assert.equal(eagles20.noResults, 1);
assert.equal(eagles20.points, 6, '4 win + 2 NR = 6 pts');
assert.equal(eagles10.losses, 1);
assert.equal(eagles10.noResults, 1);
assert.equal(eagles10.points, 3, '1 loss + 2 NR = 3 pts');
// NRR uses only archivedWin (not NR, not friendly, not live, not scheduled)
assert.closeTo(eagles20.netRunRate, 52 / 5 - 50 / 10, 1e-6);

// =========================================================================
// 4. PROGRESS, REOPENING & SPORTING TIE WINNER RESOLUTION TESTS
// =========================================================================
const pTourney = makeTournament({ id: 5 });
const progressIncomplete = deriveTournamentProgress(
    pTourney,
    [
        buildDerivedFixture({
            matchId: 301,
            tournamentId: 5,
            home: tA,
            away: tB,
            overs: 6,
            status: 'COMPLETED',
            inn1Runs: 40,
            inn1Balls: 36,
            inn2Runs: 30,
            inn2Balls: 36,
        }),
        buildDerivedFixture({
            matchId: 302,
            tournamentId: 5,
            home: tA,
            away: tC,
            overs: 6,
            status: 'LIVE',
            inn1Runs: 10,
            inn1Balls: 6,
        }),
    ],
    deriveTournamentStandings(pTourney, [tA, tB, tC], [
        buildDerivedFixture({
            matchId: 301,
            tournamentId: 5,
            home: tA,
            away: tB,
            overs: 6,
            status: 'COMPLETED',
            inn1Runs: 40,
            inn1Balls: 36,
            inn2Runs: 30,
            inn2Balls: 36,
        }),
        buildDerivedFixture({
            matchId: 302,
            tournamentId: 5,
            home: tA,
            away: tC,
            overs: 6,
            status: 'LIVE',
            inn1Runs: 10,
            inn1Balls: 6,
        }),
    ])
);
assert.equal(progressIncomplete.totalFixtures, 2);
assert.equal(progressIncomplete.resolvedFixtures, 1);
assert.equal(progressIncomplete.progressPercent, 50);
assert.equal(progressIncomplete.allFixturesResolved, false);
assert.equal(progressIncomplete.winnerTeamId, null, 'No winner before all fixtures finish');
assert.equal(progressIncomplete.leadingTeamId, tA.id);

// Sporting tie when all fixtures finish with identical points, wins, and NRR
const tiedFx1 = buildDerivedFixture({
    matchId: 303,
    tournamentId: 5,
    home: tA,
    away: tB,
    overs: 6,
    status: 'COMPLETED',
    inn1Runs: 40,
    inn1Balls: 36,
    inn2Runs: 40,
    inn2Balls: 36,
});
const tieStandings = deriveTournamentStandings(pTourney, [tA, tB], [tiedFx1]);
assert.equal(tieStandings[1].tiedWithAboveOnSportingCriteria, true);
const tieProgress = deriveTournamentProgress(pTourney, [tiedFx1], tieStandings);
assert.equal(tieProgress.allFixturesResolved, true);
assert.equal(tieProgress.requiresWinnerResolution, true);
assert.equal(tieProgress.winnerTeamId, null, 'Sporting tie must not choose arbitrary teamId as winner');
assert.deepEqual(tieProgress.tiedTopTeamIds, [tA.id, tB.id]);

// =========================================================================
// 5. PHASE 4A CREATION DRAFT VALIDATION & FORMAT LABELS
// =========================================================================
assert.equal(formatTournamentFormatLabel('SINGLE_ROUND_ROBIN'), 'Single Round Robin');
assert.equal(formatTournamentFormatLabel('DOUBLE_ROUND_ROBIN'), 'Double Round Robin');
assert.equal(formatTournamentFormatLabel('KNOCKOUT'), 'Knockout');
assert.equal(formatMatchStageLabel('FINAL', 3), 'Final');
assert.equal(formatMatchStageLabel('SEMI_FINAL', 2), 'Semi-Final');
assert.equal(formatMatchStageLabel('QUARTER_FINAL', 1), 'Quarter-Final');

const baseDraft = {
    name: '  Monsoon Cup ',
    format: 'SINGLE_ROUND_ROBIN' as const,
    oversText: '20',
    pointsWinText: '2',
    pointsLossText: '0',
    pointsTieText: '1',
    pointsNoResultText: '1',
    teamIds: [1, 2, 3],
};
const validDraft = validateTournamentCreationDraft(baseDraft);
assert.equal(validDraft.ok, true);
if (validDraft.ok) {
    assert.equal(validDraft.data.name, 'Monsoon Cup');
    assert.equal(validDraft.data.oversPerInnings, 20);
}
assert.equal(validateTournamentCreationDraft({ ...baseDraft, name: '   ' }).ok, false);
assert.equal(validateTournamentCreationDraft({ ...baseDraft, teamIds: [1] }).ok, false);
assert.equal(validateTournamentCreationDraft({ ...baseDraft, oversText: '0' }).ok, false);
assert.equal(validateTournamentCreationDraft({ ...baseDraft, oversText: '-5' }).ok, false);
assert.equal(validateTournamentCreationDraft({ ...baseDraft, oversText: '12.5' }).ok, false);
assert.equal(validateTournamentCreationDraft({ ...baseDraft, pointsWinText: '-1' }).ok, false);
assert.equal(validateTournamentCreationDraft({ ...baseDraft, pointsTieText: 'abc' }).ok, false);
assert.equal(validateTournamentCreationDraft({ ...baseDraft, format: 'KNOCKOUT' }).ok, true);
assert.equal(validateTournamentCreationDraft({ ...baseDraft, format: 'LEAGUE_PLAYOFFS' }).ok, false);

// =========================================================================
// 6. KNOCKOUT BRACKET GENERATION, BYES & PROGRESS DERIVATION (2..16 TEAMS)
// =========================================================================
for (const count of [2, 3, 4, 5, 6, 7, 8, 12, 16]) {
    const ids = Array.from({ length: count }, (_, idx) => (idx + 1) * 10);
    const plan = generateKnockoutBracketPlan(ids);
    assert.equal(
        plan.nodes.length,
        count - 1,
        `Knockout with ${count} teams must generate exact N-1 (${count - 1}) competitive matches`
    );
    const pow2 = Math.pow(2, Math.ceil(Math.log2(count)));
    assert.equal(plan.bracketSize, pow2);
    assert.equal(plan.byeCount, pow2 - count);
    assert.equal(plan.rounds[0].byeTeamIds.length, pow2 - count);

    // Every generated fixture uses distinct teams (never self-match, never fake bye)
    for (const node of plan.nodes) {
        if (node.homeTeamId !== null && node.awayTeamId !== null) {
            assert.ok(node.homeTeamId !== node.awayTeamId, 'Teams cannot play themselves');
        }
    }

    // Final assertions: Seed 1 bypasses Round 1 for N=3; both finalists are TBD for N>=4
    const finalNode = plan.rounds[plan.totalRounds - 1].nodes[0];
    assert.equal(finalNode.stage, 'FINAL');
    if (count === 3) {
        assert.equal(finalNode.homeTeamId, 10, 'N=3 awards Seed 1 direct bye into Final');
        assert.equal(finalNode.awayTeamId, null);
    } else if (count >= 4) {
        assert.equal(finalNode.homeTeamId, null);
        assert.equal(finalNode.awayTeamId, null);
    }
}

// Verify 5-team bracket structure specifically (3 byes: top 3 seeds, 1 R1 match: 4v5)
const ko5 = generateKnockoutBracketPlan([1, 2, 3, 4, 5]);
assert.equal(ko5.totalRounds, 3);
assert.equal(ko5.rounds[0].nodes.length, 1);
assert.equal(ko5.rounds[0].nodes[0].homeTeamId, 4);
assert.equal(ko5.rounds[0].nodes[0].awayTeamId, 5);
assert.equal(ko5.rounds[1].stage, 'SEMI_FINAL');
assert.equal(ko5.rounds[1].nodes.length, 2);
assert.equal(ko5.rounds[1].nodes[0].homeTeamId, 1);
assert.equal(ko5.rounds[1].nodes[0].homeOriginBye, true);
assert.equal(ko5.rounds[1].nodes[0].awayTeamId, null);
assert.equal(ko5.rounds[1].nodes[0].feederAwayTempId, ko5.rounds[0].nodes[0].tempId);
assert.equal(ko5.rounds[1].nodes[1].homeTeamId, 2);
assert.equal(ko5.rounds[1].nodes[1].awayTeamId, 3);

// Knockout status & progress checks
const koTeams = [tA, tB, tC, makeTeam(4, 'Tuskers')];
const koTourney = makeTournament({ id: 99, format: 'KNOCKOUT' });
const sf1 = buildDerivedFixture({
    matchId: 901,
    tournamentId: 99,
    home: koTeams[0],
    away: koTeams[3],
    overs: 10,
    status: 'COMPLETED',
    inn1Runs: 90,
    inn1Balls: 60,
    inn2Runs: 70,
    inn2Balls: 60,
});
sf1.match.stage = 'SEMI_FINAL';
sf1.match.round_number = 1;
const sf2 = buildDerivedFixture({
    matchId: 902,
    tournamentId: 99,
    home: koTeams[1],
    away: koTeams[2],
    overs: 10,
    status: 'COMPLETED',
    inn1Runs: 60,
    inn1Balls: 60,
    inn2Runs: 60,
    inn2Balls: 60,
});
sf2.match.stage = 'SEMI_FINAL';
sf2.match.round_number = 1;

const blockedProgress = deriveTournamentProgress(koTourney, [sf1, sf2], []);
assert.equal(blockedProgress.isConclusive, false);
assert.equal(blockedProgress.requiresWinnerResolution, true, 'Tied SF blocks knockout progression');

const koStatuses = deriveKnockoutTeamStatuses(koTeams, [sf1, sf2]);
assert.equal(koStatuses.find((r) => r.teamId === koTeams[1].id)?.status, 'BLOCKED');
assert.equal(koStatuses.find((r) => r.teamId === koTeams[3].id)?.status, 'ELIMINATED');

// Feeder descriptions & progression conflict detection
const finalNodeMock = buildDerivedFixture({
    matchId: 903,
    tournamentId: 99,
    home: koTeams[1],
    away: koTeams[2],
    overs: 10,
    status: 'COMPLETED',
    inn1Runs: 80,
    inn1Balls: 60,
    inn2Runs: 50,
    inn2Balls: 60,
});
finalNodeMock.match.stage = 'FINAL';
finalNodeMock.match.round_number = 2;
finalNodeMock.match.feeder_home_match_id = sf1.match.id;
finalNodeMock.match.feeder_away_match_id = sf2.match.id;
sf1.match.bracket_position = 1;
sf2.match.bracket_position = 2;

assert.equal(
    describeKnockoutFeederSlot(sf1.match.id, [sf1.match, sf2.match, finalNodeMock.match]),
    'Winner of Semi-Final 1'
);
assert.deepEqual(
    detectKnockoutProgressionConflicts([sf1, sf2, finalNodeMock]),
    [903],
    'Final populated by incorrect/tied feeder teams flags progression conflict'
);
const conflictedProgress = deriveTournamentProgress(koTourney, [sf1, sf2, finalNodeMock], []);
assert.equal(conflictedProgress.hasProgressionConflict, true);
assert.equal(conflictedProgress.isConclusive, false, 'Conflicted bracket must not conclude tournament');
assert.equal(conflictedProgress.winnerTeamId, null, 'Conflicted bracket must not crown a champion');

// Shared lifecycle navigation resolver assertions
assert.equal(resolveTournamentMatchTarget(sf1).kind, 'SCORECARD');
assert.equal(resolveTournamentMatchTarget({ match: { ...sf1.match, home_team_id: null, away_team_id: 2 }, lifecycleStatus: 'SCHEDULED' }).kind, 'UNRESOLVED_INFO');
assert.equal(resolveTournamentMatchTarget({ match: sf1.match, lifecycleStatus: 'SCHEDULED' }).kind, 'SCHEDULED_PREVIEW');
assert.equal(resolveTournamentMatchTarget({ match: sf1.match, lifecycleStatus: 'LIVE' }).kind, 'LIVE_SCORING');
assert.equal(resolveTournamentMatchTarget({ match: sf1.match, lifecycleStatus: 'NO_RESULT' }).actionLabel, 'View Match Summary');

console.log('ALL_TOURNAMENT_ENGINE_CHECKS_PASSED');
