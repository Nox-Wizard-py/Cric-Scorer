import {
    computeMatchResult,
    deriveMatchState,
    dismissalCreditsBowler,
    dismissalRequiresFielder,
    formatDismissalText,
    formatStrikeRate,
} from './scoringEngine';
import { Delivery, Match, Player, Team } from '../database/types';

const assert = {
    equal: (a: unknown, b: unknown, msg?: string) => {
        if (a !== b) throw new Error(`${msg || 'Assertion failed'}: expected ${String(b)}, got ${String(a)}`);
    },
    notEqual: (a: unknown, b: unknown, msg?: string) => {
        if (a === b) throw new Error(`${msg || 'Expected values to differ'}: got ${String(a)}`);
    },
    ok: (cond: unknown, msg?: string) => {
        if (!cond) throw new Error(msg || 'Expected truthy value');
    },
    deepEqual: (a: unknown, b: unknown, msg?: string) => {
        if (JSON.stringify(a) !== JSON.stringify(b)) {
            throw new Error(`${msg || 'DeepEqual failed'}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
        }
    },
};

const homeTeam: Team = { id: 1, name: 'Tigers', logo_color: '#162B40' };
const awayTeam: Team = { id: 2, name: 'Lions', logo_color: '#162B40' };

const players: Player[] = [
    { id: 101, name: 'Rohit', team_id: 1 },
    { id: 102, name: 'Gill', team_id: 1 },
    { id: 103, name: 'Virat', team_id: 1 },
    { id: 201, name: 'Starc', team_id: 2 },
    { id: 202, name: 'Cummins', team_id: 2 },
    { id: 203, name: 'Zampa', team_id: 2 },
];

const baseMatch: Match = {
    id: 1,
    tournament_id: null,
    home_team_id: 1,
    away_team_id: 2,
    toss_winner_id: 1,
    opt_to: 'Bat',
    overs: 2,
    is_completed: 0,
    inning1_completed: 0,
    inning2_striker_id: null,
    inning2_non_striker_id: null,
    inning2_bowler_id: null,
    created_at: '2026-11-26',
};

const d = (partial: Partial<Delivery> & { id: number }): Delivery => ({
    match_id: 1,
    inning: 1,
    over_number: 0,
    ball_number: 1,
    batsman_id: 101,
    non_striker_id: 102,
    bowler_id: 201,
    runs: 0,
    extras_type: null,
    extras_runs: 0,
    is_wicket: 0,
    wicket_type: null,
    player_out_id: null,
    fielder_id: null,
    next_batsman_id: null,
    ...partial,
});

// 1. Wide + Byes + Maiden over + Consecutive over block + Strike rotation
const over1Deliveries: Delivery[] = [
    d({ id: 1, ball_number: 1, runs: 0, extras_type: 'B', extras_runs: 1 }), // 1B -> swaps strike (102 on strike)
    d({ id: 2, ball_number: 2, batsman_id: 102, non_striker_id: 101, runs: 0 }),
    d({ id: 3, ball_number: 3, batsman_id: 102, non_striker_id: 101, runs: 0 }),
    d({ id: 4, ball_number: 4, batsman_id: 102, non_striker_id: 101, runs: 0, extras_type: 'LB', extras_runs: 2 }), // LB doesn't break maiden
    d({ id: 5, ball_number: 5, batsman_id: 102, non_striker_id: 101, runs: 0 }),
    d({ id: 6, ball_number: 6, batsman_id: 102, non_striker_id: 101, runs: 0 }), // Over 0 complete -> swaps strike back to 101
];

let state = deriveMatchState({ match: baseMatch, homeTeam, awayTeam, players, deliveries: over1Deliveries });
assert.equal(state.inning1.totalRuns, 3);
assert.equal(state.inning1.oversDisplay, '1.0');
assert.equal(state.inning1.bowlerStats[201].maidens, 1, 'Byes/LB must not break a maiden');
assert.equal(state.inning1.bowlerStats[201].runsConceded, 0);
assert.equal(state.inning1.needsBowlerChange, true);
assert.equal(state.inning1.previousOverBowlerId, 201, 'Previous over bowler must be blocked');
assert.equal(state.inning1.strikerId, 101, 'End of over must rotate strike back to 101');

// Undo over completion (pop ball 6 -> back to 0.5)
state = deriveMatchState({
    match: baseMatch,
    homeTeam,
    awayTeam,
    players,
    deliveries: over1Deliveries.slice(0, 5),
});
assert.equal(state.inning1.oversDisplay, '0.5');
assert.equal(state.inning1.bowlerStats[201].maidens, 0);
assert.equal(state.inning1.needsBowlerChange, false);
assert.equal(state.inning1.previousOverBowlerId, null);
assert.equal(state.inning1.strikerId, 102);

// 2. Wicket + Partnership Transition + Surviving Batter Global Stats + Undo Wicket
const wicketFlow: Delivery[] = [
    d({ id: 1, ball_number: 1, batsman_id: 101, non_striker_id: 102, bowler_id: 201, runs: 4 }),
    d({ id: 2, ball_number: 2, batsman_id: 101, non_striker_id: 102, bowler_id: 201, runs: 1 }), // 102 on strike
    d({
        id: 3,
        ball_number: 3,
        batsman_id: 102,
        non_striker_id: 101,
        bowler_id: 201,
        runs: 0,
        is_wicket: 1,
        wicket_type: 'Caught',
        player_out_id: 102,
        fielder_id: 202,
        next_batsman_id: 103,
    }),
    d({ id: 4, ball_number: 4, batsman_id: 103, non_striker_id: 101, bowler_id: 201, runs: 2 }),
];

state = deriveMatchState({ match: baseMatch, homeTeam, awayTeam, players, deliveries: wicketFlow });
assert.equal(state.inning1.wickets, 1);
assert.equal(state.inning1.partnerships.length, 2);
assert.equal(state.inning1.partnerships[0].status, 'COMPLETED');
assert.equal(state.inning1.partnerships[0].runs, 5);
assert.equal(state.inning1.activePartnership?.batter1Id, 101);
assert.equal(state.inning1.activePartnership?.batter2Id, 103);
assert.notEqual(state.inning1.activePartnership?.batter1Id, state.inning1.activePartnership?.batter2Id);
assert.equal(state.inning1.activePartnership?.runs, 2);
assert.equal(state.inning1.activePartnership?.batter1Runs, 0, 'Surviving batter starts at 0 in new partnership');
assert.equal(state.inning1.batterStats[101].runs, 5, 'Surviving batter preserves global runs');
assert.ok(state.inning1.battedPlayerIds.includes(102), 'Dismissed batter stays blocked from batting twice');
assert.ok(state.inning1.battedPlayerIds.includes(101), 'Active batter stays blocked from batting twice');

// Undo back before wicket (pop balls 4 & 3)
state = deriveMatchState({ match: baseMatch, homeTeam, awayTeam, players, deliveries: wicketFlow.slice(0, 2) });
assert.equal(state.inning1.wickets, 0);
assert.equal(state.inning1.partnerships.length, 1);
assert.equal(state.inning1.activePartnership?.status, 'ACTIVE');
assert.equal(state.inning1.batterStats[103], undefined, 'Incoming batter slot removed on wicket undo');
assert.equal(state.inning1.nonStrikerId, 101);
assert.equal(state.inning1.strikerId, 102);

// 3. Fielder & Bowler wicket credit rules
assert.equal(dismissalRequiresFielder('Bowled'), false);
assert.equal(dismissalRequiresFielder('LBW'), false);
assert.equal(dismissalRequiresFielder('Hit Wicket'), false);
assert.equal(dismissalRequiresFielder('Retired'), false);
assert.equal(dismissalRequiresFielder('Caught'), true);
assert.equal(dismissalRequiresFielder('Stumped'), true);
assert.equal(dismissalRequiresFielder('Run Out'), true);

assert.equal(dismissalCreditsBowler('Bowled'), true);
assert.equal(dismissalCreditsBowler('Caught'), true);
assert.equal(dismissalCreditsBowler('LBW'), true);
assert.equal(dismissalCreditsBowler('Stumped'), true);
assert.equal(dismissalCreditsBowler('Hit Wicket'), true);
assert.equal(dismissalCreditsBowler('Run Out'), false);
assert.equal(dismissalCreditsBowler('Retired'), false);

// 4. Manual Complete Innings -> 2nd Innings Cross-Innings Suggestions & Result Comparison
const manualBreakMatch: Match = {
    ...baseMatch,
    inning1_completed: 1,
    inning2_striker_id: 201,
    inning2_non_striker_id: 202,
    inning2_bowler_id: 101,
};
state = deriveMatchState({ match: manualBreakMatch, homeTeam, awayTeam, players, deliveries: wicketFlow });
assert.equal(state.activeInning, 2);
assert.equal(state.inning2?.target, 8, 'Target = 1st innings total (7) + 1');
assert.ok(state.inning2BowlerSuggestions.some((p) => p.id === 101 && p.team_id === 1));
assert.ok(state.inning2BowlerSuggestions.some((p) => p.id === 102 && p.team_id === 1));
assert.ok(state.inning2BowlerSuggestions.some((p) => p.id === 103 && p.team_id === 1));
assert.ok(!state.inning2BatterSuggestions.some((p) => p.id === 201), '201 already batting in 2nd innings');
assert.ok(!state.inning2BatterSuggestions.some((p) => p.id === 202), '202 already batting in 2nd innings');

assert.deepEqual(computeMatchResult(50, 51, 3, 'Tigers', 'Lions', 1, 2), {
    winner: 'Lions',
    winnerTeamId: 2,
    margin: 'by 7 wickets',
    isTie: false,
    isNoResult: false,
    outcome: 'WIN',
});
assert.deepEqual(computeMatchResult(50, 42, 6, 'Tigers', 'Lions', 1, 2), {
    winner: 'Tigers',
    winnerTeamId: 1,
    margin: 'by 8 runs',
    isTie: false,
    isNoResult: false,
    outcome: 'WIN',
});
assert.deepEqual(computeMatchResult(50, 50, 10, 'Tigers', 'Lions', 1, 2), {
    winner: 'Match Tied',
    winnerTeamId: null,
    margin: '',
    isTie: true,
    isNoResult: false,
    outcome: 'TIE',
});

// 5. Wide + No-Ball + 10-wicket All Out + Automatic 2nd Innings Chase Win
const wideAndNb: Delivery[] = [
    d({ id: 1, ball_number: 1, batsman_id: 101, non_striker_id: 102, bowler_id: 201, runs: 0, extras_type: 'WD', extras_runs: 2 }), // 1wd + 1 extra -> swaps strike to 102, 0 legal balls
    d({ id: 2, ball_number: 1, batsman_id: 102, non_striker_id: 101, bowler_id: 201, runs: 4, extras_type: 'NB', extras_runs: 1 }), // NB + 4 -> 5 runs, 0 legal balls
];
state = deriveMatchState({ match: baseMatch, homeTeam, awayTeam, players, deliveries: wideAndNb });
assert.equal(state.inning1.totalRuns, 7);
assert.equal(state.inning1.legalBalls, 0);
assert.equal(state.inning1.oversDisplay, '0.0');
assert.equal(state.inning1.batterStats[101].balls, 0, 'Wide must not count as ball faced');
assert.equal(state.inning1.batterStats[102].runs, 4);
assert.equal(state.inning1.batterStats[102].balls, 1, 'No ball counts as ball faced');
assert.equal(state.inning1.bowlerStats[201].runsConceded, 7);

// 10 wickets -> All Out triggers inning1 completion
const tenWickets: Delivery[] = Array.from({ length: 10 }, (_, idx) =>
    d({
        id: idx + 1,
        over_number: Math.floor(idx / 6),
        ball_number: (idx % 6) + 1,
        batsman_id: 101,
        non_striker_id: 102,
        bowler_id: Math.floor(idx / 6) % 2 === 0 ? 201 : 202,
        runs: 0,
        is_wicket: 1,
        wicket_type: 'Bowled',
        player_out_id: 101,
        next_batsman_id: idx < 9 ? 103 : null,
    })
);
state = deriveMatchState({ match: baseMatch, homeTeam, awayTeam, players, deliveries: tenWickets });
assert.equal(state.inning1.wickets, 10);
assert.equal(state.inning1.isAllOut, true);
assert.equal(state.inning1.isInningsComplete, true);
assert.equal(state.needsSecondInningsSetup, true);

// Auto chase win in 2nd innings
const chaseWinDeliveries: Delivery[] = [
    d({ id: 1, inning: 1, runs: 6 }),
    d({ id: 2, inning: 2, batsman_id: 201, non_striker_id: 202, bowler_id: 101, runs: 4 }),
    d({ id: 3, inning: 2, batsman_id: 201, non_striker_id: 202, bowler_id: 101, runs: 4 }),
];
state = deriveMatchState({
    match: { ...baseMatch, inning1_completed: 1, inning2_striker_id: 201, inning2_non_striker_id: 202, inning2_bowler_id: 101 },
    homeTeam,
    awayTeam,
    players,
    deliveries: chaseWinDeliveries,
});
assert.equal(state.isMatchComplete, true);
assert.deepEqual(state.result, {
    winner: 'Lions',
    winnerTeamId: 2,
    margin: 'by 10 wickets',
    isTie: false,
    isNoResult: false,
    outcome: 'WIN',
});

// 6. Scorecard dismissals, Strike Rate, Fall of Wickets & Over-by-Over Breakdown
assert.equal(formatStrikeRate(45, 25), '180.00');
assert.equal(formatStrikeRate(0, 0), '0.00');
assert.equal(formatDismissalText('Caught', 'Starc', 'Cummins'), 'c Cummins b Starc');
assert.equal(formatDismissalText('Bowled', 'Starc', null), 'b Starc');
assert.equal(formatDismissalText('LBW', 'Starc', null), 'lbw b Starc');
assert.equal(formatDismissalText('Stumped', 'Zampa', 'Carey'), 'st Carey b Zampa');
assert.equal(formatDismissalText('Run Out', 'Starc', 'Cummins'), 'run out (Cummins)');
assert.equal(formatDismissalText('Hit Wicket', 'Starc', null), 'hit wicket b Starc');
assert.equal(formatDismissalText('Retired', 'Starc', null), 'retired');

const scorecardOverDeliveries: Delivery[] = [
    d({ id: 1, ball_number: 1, batsman_id: 101, non_striker_id: 102, bowler_id: 201, runs: 4 }),
    d({ id: 2, ball_number: 2, batsman_id: 101, non_striker_id: 102, bowler_id: 201, runs: 0, extras_type: 'WD', extras_runs: 1 }),
    d({ id: 3, ball_number: 2, batsman_id: 101, non_striker_id: 102, bowler_id: 201, runs: 0, extras_type: 'B', extras_runs: 6 }),
    d({ id: 4, ball_number: 3, batsman_id: 101, non_striker_id: 102, bowler_id: 201, runs: 0, extras_type: 'LB', extras_runs: 1 }),
    d({
        id: 5,
        ball_number: 4,
        batsman_id: 102,
        non_striker_id: 101,
        bowler_id: 201,
        runs: 0,
        is_wicket: 1,
        wicket_type: 'Caught',
        player_out_id: 102,
        fielder_id: 202,
        next_batsman_id: 103,
    }),
    d({ id: 6, ball_number: 5, batsman_id: 103, non_striker_id: 101, bowler_id: 201, runs: 6 }),
];

state = deriveMatchState({ match: baseMatch, homeTeam, awayTeam, players, deliveries: scorecardOverDeliveries });
assert.equal(state.inning1.batterStats[102].dismissalText, 'c Cummins b Starc');
assert.equal(state.inning1.batterStats[101].dismissalText, 'not out');
assert.equal(state.inning1.fallOfWickets.length, 1);
assert.equal(state.inning1.fallOfWickets[0].batterName, 'Gill');
assert.equal(state.inning1.fallOfWickets[0].scoreDisplay, '12/1');
assert.equal(state.inning1.fallOfWickets[0].overDisplay, '0.4');
assert.equal(state.inning1.oversHistory.length, 1);
assert.equal(state.inning1.oversHistory[0].overNumber, 1);
assert.equal(state.inning1.oversHistory[0].runs, 18);
assert.equal(state.inning1.oversHistory[0].wickets, 1);
assert.deepEqual(state.inning1.oversHistory[0].batterNames, ['Rohit', 'Gill', 'Virat']);
assert.equal(state.inning1.oversHistory[0].deliveries[0].kind, 'boundary');
assert.equal(state.inning1.oversHistory[0].deliveries[1].subLabel, 'WD');
assert.equal(state.inning1.oversHistory[0].deliveries[2].subLabel, '6BYE');
assert.equal(state.inning1.oversHistory[0].deliveries[3].subLabel, '1LB');
assert.equal(state.inning1.oversHistory[0].deliveries[4].circleLabel, 'OUT');
assert.equal(state.inning1.oversHistory[0].deliveries[4].kind, 'wicket');

// Double-wicket 0-run maiden over preserves runs = 0 and wickets = 2
const doubleWicketMaiden: Delivery[] = [
    d({
        id: 1,
        ball_number: 1,
        batsman_id: 101,
        non_striker_id: 102,
        bowler_id: 201,
        runs: 0,
        is_wicket: 1,
        wicket_type: 'Bowled',
        player_out_id: 101,
        next_batsman_id: 103,
    }),
    d({
        id: 2,
        ball_number: 2,
        batsman_id: 103,
        non_striker_id: 102,
        bowler_id: 201,
        runs: 0,
        is_wicket: 1,
        wicket_type: 'LBW',
        player_out_id: 103,
        next_batsman_id: null,
    }),
];
const maidenState = deriveMatchState({
    match: baseMatch,
    homeTeam,
    awayTeam,
    players,
    deliveries: doubleWicketMaiden,
});
assert.equal(maidenState.inning1.oversHistory[0].runs, 0);
assert.equal(maidenState.inning1.oversHistory[0].wickets, 2);

// 7. Phase 2: Explicit 1st-Innings Openers, Legacy Delivery Reconstruction, Same-Name ID Resolution & Lifecycle
const prioritizedPlayers: Player[] = [
    { id: 101, name: 'Rohit', team_id: 1, sort_order: 3 },
    { id: 102, name: 'Gill', team_id: 1, sort_order: 2 },
    { id: 103, name: 'Virat', team_id: 1, sort_order: 1 },
    { id: 201, name: 'Starc', team_id: 2, sort_order: 2 },
    { id: 202, name: 'Cummins', team_id: 2, sort_order: 1 },
];
const explicitOpenersMatch: Match = {
    ...baseMatch,
    status: 'LIVE',
    inning1_striker_id: 102,
    inning1_non_striker_id: 103,
    inning1_bowler_id: 201,
};
const preDeliveryExplicit = deriveMatchState({
    match: explicitOpenersMatch,
    homeTeam,
    awayTeam,
    players: prioritizedPlayers,
    deliveries: [],
});
assert.equal(preDeliveryExplicit.inning1.strikerId, 102);
assert.equal(preDeliveryExplicit.inning1.nonStrikerId, 103);
assert.equal(preDeliveryExplicit.inning1.currentBowlerId, 201);
assert.equal(preDeliveryExplicit.lifecycleStatus, 'LIVE');

// Changing squad priority must not alter historical match openers
const reorderedPlayers = prioritizedPlayers.map((p) =>
    p.id === 101 ? { ...p, sort_order: 1 } : p.id === 103 ? { ...p, sort_order: 3 } : p
);
const afterPriorityShift = deriveMatchState({
    match: explicitOpenersMatch,
    homeTeam,
    awayTeam,
    players: reorderedPlayers,
    deliveries: [],
});
assert.equal(afterPriorityShift.inning1.strikerId, 102);
assert.equal(afterPriorityShift.inning1.nonStrikerId, 103);

// Legacy reconstruction without inning1_*_id reconstructs from delivery 1 reliably
const legacyDeliveryReconstruct = deriveMatchState({
    match: baseMatch,
    homeTeam,
    awayTeam,
    players: reorderedPlayers,
    deliveries: [d({ id: 1, batsman_id: 103, non_striker_id: 102, bowler_id: 202, runs: 4 })],
});
assert.equal(legacyDeliveryReconstruct.inning1.batterStats[103].runs, 4);
assert.equal(legacyDeliveryReconstruct.inning1.bowlerStats[202].runsConceded, 4);

// Identical display team names with distinct IDs resolve winnerTeamId unambiguously
const dupHome: Team = { id: 10, name: 'Tigers', logo_color: '#162B40' };
const dupAway: Team = { id: 20, name: 'Tigers', logo_color: '#2563EB' };
const dupPlayers: Player[] = [
    { id: 1001, name: 'H1', team_id: 10 },
    { id: 1002, name: 'H2', team_id: 10 },
    { id: 2001, name: 'A1', team_id: 20 },
    { id: 2002, name: 'A2', team_id: 20 },
];
const sameNameResult = deriveMatchState({
    match: {
        ...baseMatch,
        home_team_id: 10,
        away_team_id: 20,
        toss_winner_id: 10,
        opt_to: 'Bat',
        is_completed: 1,
        status: 'COMPLETED',
        inning1_completed: 1,
        inning1_striker_id: 1001,
        inning1_non_striker_id: 1002,
        inning1_bowler_id: 2001,
        inning2_striker_id: 2001,
        inning2_non_striker_id: 2002,
        inning2_bowler_id: 1001,
    },
    homeTeam: dupHome,
    awayTeam: dupAway,
    players: dupPlayers,
    deliveries: [
        d({ id: 1, inning: 1, batsman_id: 1001, non_striker_id: 1002, bowler_id: 2001, runs: 2 }),
        d({ id: 2, inning: 2, batsman_id: 2001, non_striker_id: 2002, bowler_id: 1001, runs: 6 }),
    ],
});
assert.equal(sameNameResult.result?.winnerTeamId, 20, 'ID-based winner must pick away team #20 even when names match');
assert.equal(sameNameResult.result?.winner, 'Tigers');
assert.equal(sameNameResult.result?.margin, 'by 10 wickets');

// Scheduled and No-Result states
const scheduledState = deriveMatchState({
    match: {
        ...baseMatch,
        toss_winner_id: null,
        opt_to: null,
        status: 'SCHEDULED',
    },
    homeTeam,
    awayTeam,
    players,
    deliveries: [],
});
assert.equal(scheduledState.isScheduled, true);
assert.equal(scheduledState.lifecycleStatus, 'SCHEDULED');
assert.equal(scheduledState.result, null);

const noResultState = deriveMatchState({
    match: {
        ...baseMatch,
        status: 'NO_RESULT',
        is_completed: 1,
    },
    homeTeam,
    awayTeam,
    players,
    deliveries: [d({ id: 1, runs: 4 })],
});
assert.equal(noResultState.lifecycleStatus, 'NO_RESULT');
assert.equal(noResultState.isMatchComplete, true);
assert.equal(noResultState.result?.isNoResult, true);
assert.equal(noResultState.result?.winnerTeamId, null);
assert.equal(noResultState.canUndo, true);

console.log('ALL_SCORING_ENGINE_CHECKS_PASSED');
