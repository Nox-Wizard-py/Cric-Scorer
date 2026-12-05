import { Delivery, Match, Player, Team, Tournament } from '../database/types';
import { InningsDerivedState, MatchDerivedState, deriveMatchState } from './scoringEngine';

export type SupportedRoundRobinFormat = 'SINGLE_ROUND_ROBIN' | 'DOUBLE_ROUND_ROBIN';
export type SupportedTournamentFormat = SupportedRoundRobinFormat | 'KNOCKOUT';

export interface TournamentPointsConfig {
    win: number;
    loss: number;
    tie: number;
    noResult: number;
}

export const DEFAULT_TOURNAMENT_POINTS: TournamentPointsConfig = {
    win: 2,
    loss: 0,
    tie: 1,
    noResult: 1,
};

export interface GeneratedFixture {
    fixtureOrder: number;
    roundNumber: number;
    stage: string;
    homeTeamId: number;
    awayTeamId: number;
    leg: 1 | 2;
}

export interface FixtureRoundSummary {
    roundNumber: number;
    leg: 1 | 2;
    byeTeamId: number | null;
    fixtures: GeneratedFixture[];
}

export interface GenerateFixturesResult {
    format: SupportedRoundRobinFormat;
    teamIds: number[];
    totalRounds: number;
    fixtures: GeneratedFixture[];
    rounds: FixtureRoundSummary[];
}

export interface KnockoutBracketNode {
    tempId: string;
    fixtureOrder: number;
    roundNumber: number;
    bracketPosition: number;
    stage: string;
    homeTeamId: number | null;
    awayTeamId: number | null;
    feederHomeTempId: string | null;
    feederAwayTempId: string | null;
    homeOriginBye: boolean;
    awayOriginBye: boolean;
}

export interface KnockoutBracketRoundSummary {
    roundNumber: number;
    stage: string;
    byeTeamIds: number[];
    nodes: KnockoutBracketNode[];
}

export interface GenerateKnockoutBracketResult {
    format: 'KNOCKOUT';
    teamIds: number[];
    bracketSize: number;
    totalRounds: number;
    byeCount: number;
    nodes: KnockoutBracketNode[];
    rounds: KnockoutBracketRoundSummary[];
}

export type KnockoutTeamStandingStatus =
    | 'CHAMPION'
    | 'RUNNER_UP'
    | 'ACTIVE'
    | 'BYE_ADVANCING'
    | 'BLOCKED'
    | 'ELIMINATED';

export interface KnockoutTeamProgressionRow {
    teamId: number;
    teamName: string;
    teamColor: string;
    seed: number;
    status: KnockoutTeamStandingStatus;
    statusLabel: string;
    currentRound: number;
    highestStageLabel: string;
    wins: number;
    matchesPlayed: number;
}

export interface TournamentStandingRow {
    teamId: number;
    teamName: string;
    teamColor: string;
    matchesPlayed: number;
    wins: number;
    losses: number;
    ties: number;
    noResults: number;
    points: number;
    runsScored: number;
    runsConceded: number;
    effectiveBallsFaced: number;
    effectiveBallsBowled: number;
    netRunRate: number;
    netRunRateDisplay: string;
    rank: number;
    /** True when this team shares identical points, wins, and NRR with the row immediately above it. */
    tiedWithAboveOnSportingCriteria: boolean;
}

export interface TournamentProgressSummary {
    totalFixtures: number;
    scheduledFixtures: number;
    liveFixtures: number;
    completedFixtures: number;
    noResultFixtures: number;
    resolvedFixtures: number;
    remainingFixtures: number;
    progressPercent: number;
    allFixturesResolved: boolean;
    requiresWinnerResolution: boolean;
    isConclusive: boolean;
    leadingTeamId: number | null;
    winnerTeamId: number | null;
    winnerTeamName: string | null;
    tiedTopTeamIds: number[];
    hasProgressionConflict?: boolean;
    conflictMatchIds?: number[];
}

const NRR_EPSILON = 1e-12;

export function isSupportedRoundRobinFormat(format: unknown): format is SupportedRoundRobinFormat {
    return format === 'SINGLE_ROUND_ROBIN' || format === 'DOUBLE_ROUND_ROBIN';
}

export function isSupportedTournamentFormat(format: unknown): format is SupportedTournamentFormat {
    return isSupportedRoundRobinFormat(format) || format === 'KNOCKOUT';
}

export function formatTournamentFormatLabel(format?: string | null): string {
    if (format === 'KNOCKOUT') return 'Knockout';
    if (format === 'DOUBLE_ROUND_ROBIN') return 'Double Round Robin';
    if (format === 'SINGLE_ROUND_ROBIN') return 'Single Round Robin';
    return 'Round Robin';
}

export function formatMatchStageLabel(stage?: string | null, roundNumber?: number | null): string {
    if (stage === 'FINAL') return 'Final';
    if (stage === 'SEMI_FINAL') return 'Semi-Final';
    if (stage === 'QUARTER_FINAL') return 'Quarter-Final';
    if (stage === 'ROUND_OF_16') return 'Round of 16';
    if (stage && stage.startsWith('ROUND_OF_')) {
        return `Round of ${stage.replace('ROUND_OF_', '')}`;
    }
    if (stage === 'LEAGUE') {
        return roundNumber && roundNumber > 0 ? `Round ${roundNumber}` : 'League';
    }
    if (roundNumber && roundNumber > 0) return `Round ${roundNumber}`;
    return 'Match';
}

export function describeKnockoutFeederSlot(
    feederMatchId: number | null | undefined,
    allMatches: Match[]
): string | null {
    if (!feederMatchId) return null;
    const feeder = allMatches.find((m) => m.id === feederMatchId);
    if (!feeder) return 'Winner of previous round';
    const stageLabel = formatMatchStageLabel(feeder.stage, feeder.round_number);
    const sameRoundMatches = allMatches.filter(
        (m) => (m.round_number ?? 0) === (feeder.round_number ?? 0)
    );
    const posIndex =
        sameRoundMatches.length > 1
            ? (feeder.bracket_position ?? sameRoundMatches.findIndex((m) => m.id === feeder.id) + 1)
            : null;
    return posIndex ? `Winner of ${stageLabel} ${posIndex}` : `Winner of ${stageLabel}`;
}

export function detectKnockoutProgressionConflicts(
    scopedDerivedMatches: MatchDerivedState[]
): number[] {
    const byId = new Map<number, MatchDerivedState>();
    for (const d of scopedDerivedMatches) {
        byId.set(d.match.id, d);
    }

    const resolveExpectedWinner = (feederId: number | null | undefined): number | null => {
        if (!feederId) return null;
        const feeder = byId.get(feederId);
        if (
            feeder &&
            feeder.lifecycleStatus === 'COMPLETED' &&
            feeder.result?.outcome === 'WIN' &&
            feeder.result.winnerTeamId !== null
        ) {
            return feeder.result.winnerTeamId;
        }
        return null;
    };

    const conflictIds: number[] = [];
    for (const d of scopedDerivedMatches) {
        const fh = d.match.feeder_home_match_id ?? null;
        const fa = d.match.feeder_away_match_id ?? null;
        if (fh === null && fa === null) continue;

        const homeMismatch = fh !== null && d.match.home_team_id !== resolveExpectedWinner(fh);
        const awayMismatch = fa !== null && d.match.away_team_id !== resolveExpectedWinner(fa);

        if (homeMismatch || awayMismatch) {
            conflictIds.push(d.match.id);
        }
    }
    return conflictIds;
}

export interface TournamentCreationDraft {
    name: string;
    format: SupportedTournamentFormat | string;
    oversText: string;
    pointsWinText: string;
    pointsLossText: string;
    pointsTieText: string;
    pointsNoResultText: string;
    teamIds: number[];
}

export interface ValidatedTournamentDraft {
    name: string;
    format: SupportedTournamentFormat;
    oversPerInnings: number;
    pointsWin: number;
    pointsLoss: number;
    pointsTie: number;
    pointsNoResult: number;
    teamIds: number[];
}

const parseStrictInt = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) ? parsed : null;
};

export function validateTournamentCreationDraft(
    draft: TournamentCreationDraft
): { ok: true; data: ValidatedTournamentDraft } | { ok: false; message: string } {
    const name = draft.name.trim();
    if (!name) {
        return { ok: false, message: 'Enter a valid tournament name.' };
    }
    if (!isSupportedTournamentFormat(draft.format)) {
        return {
            ok: false,
            message: 'Select Single Round Robin, Double Round Robin, or Knockout.',
        };
    }
    const overs = parseStrictInt(draft.oversText);
    if (overs === null || overs <= 0) {
        return { ok: false, message: 'Overs per innings must be a positive whole number.' };
    }
    const pointsWin = parseStrictInt(draft.pointsWinText);
    const pointsLoss = parseStrictInt(draft.pointsLossText);
    const pointsTie = parseStrictInt(draft.pointsTieText);
    const pointsNoResult = parseStrictInt(draft.pointsNoResultText);
    if (
        pointsWin === null ||
        pointsLoss === null ||
        pointsTie === null ||
        pointsNoResult === null
    ) {
        return { ok: false, message: 'Points values must be non-negative whole numbers.' };
    }
    const uniqueIds = Array.from(new Set(draft.teamIds.filter((id) => Number.isInteger(id) && id > 0)));
    if (uniqueIds.length !== draft.teamIds.length) {
        return { ok: false, message: 'Participating teams must be valid and distinct.' };
    }
    if (uniqueIds.length < 2) {
        return { ok: false, message: 'Select at least 2 teams for the tournament.' };
    }
    return {
        ok: true,
        data: {
            name,
            format: draft.format,
            oversPerInnings: overs,
            pointsWin,
            pointsLoss,
            pointsTie,
            pointsNoResult,
            teamIds: uniqueIds,
        },
    };
}

export function resolveTournamentPoints(
    tournament: Pick<Tournament, 'points_win' | 'points_loss' | 'points_tie' | 'points_no_result'>
): TournamentPointsConfig {
    return {
        win:
            typeof tournament.points_win === 'number' && Number.isFinite(tournament.points_win)
                ? tournament.points_win
                : DEFAULT_TOURNAMENT_POINTS.win,
        loss:
            typeof tournament.points_loss === 'number' && Number.isFinite(tournament.points_loss)
                ? tournament.points_loss
                : DEFAULT_TOURNAMENT_POINTS.loss,
        tie:
            typeof tournament.points_tie === 'number' && Number.isFinite(tournament.points_tie)
                ? tournament.points_tie
                : DEFAULT_TOURNAMENT_POINTS.tie,
        noResult:
            typeof tournament.points_no_result === 'number' &&
            Number.isFinite(tournament.points_no_result)
                ? tournament.points_no_result
                : DEFAULT_TOURNAMENT_POINTS.noResult,
    };
}

export function formatNetRunRate(nrr: number): string {
    if (!Number.isFinite(nrr) || Math.abs(nrr) < 0.0005) {
        return '0.000';
    }
    const sign = nrr > 0 ? '+' : '-';
    return `${sign}${Math.abs(nrr).toFixed(3)}`;
}

/**
 * Generates deterministic Round Robin pairings using the circle rotation method.
 * Balanced Home/Away assignments use cumulative Leg-1 home balance with parity tie-breaking;
 * Double Round Robin mirrors Leg-1 rounds in Leg 2 with swapped Home and Away teams.
 */
export function generateRoundRobinFixtures(
    teamIds: number[],
    format: SupportedRoundRobinFormat | string
): GenerateFixturesResult {
    if (!isSupportedRoundRobinFormat(format)) {
        throw new Error(`Unsupported tournament format "${String(format)}".`);
    }
    if (!Array.isArray(teamIds) || teamIds.length < 2) {
        throw new Error('At least 2 teams are required to generate Round Robin fixtures.');
    }

    const seen = new Set<number>();
    for (const id of teamIds) {
        if (!Number.isInteger(id) || id <= 0) {
            throw new Error(`Invalid team ID "${String(id)}" in fixture generation.`);
        }
        if (seen.has(id)) {
            throw new Error(`Duplicate team ID "${id}" is not allowed in Round Robin scheduling.`);
        }
        seen.add(id);
    }

    const normalizedIds = [...teamIds];
    const slots: Array<number | null> =
        normalizedIds.length % 2 === 1 ? [...normalizedIds, null] : [...normalizedIds];
    const slotCount = slots.length;
    const roundsPerLeg = slotCount - 1;
    const half = slotCount / 2;

    const homeBalance = new Map<number, number>();
    for (const id of normalizedIds) {
        homeBalance.set(id, 0);
    }

    const leg1Rounds: FixtureRoundSummary[] = [];
    let fixtureOrder = 1;

    const working = [...slots];
    for (let r = 0; r < roundsPerLeg; r++) {
        const roundNumber = r + 1;
        let byeTeamId: number | null = null;
        const roundFixtures: GeneratedFixture[] = [];

        for (let i = 0; i < half; i++) {
            const left = working[i];
            const right = working[slotCount - 1 - i];

            if (left === null && right !== null) {
                byeTeamId = right;
                continue;
            }
            if (right === null && left !== null) {
                byeTeamId = left;
                continue;
            }
            if (left === null || right === null) continue;

            const leftBal = homeBalance.get(left) ?? 0;
            const rightBal = homeBalance.get(right) ?? 0;

            let homeTeamId: number;
            let awayTeamId: number;
            if (leftBal < rightBal) {
                homeTeamId = left;
                awayTeamId = right;
            } else if (rightBal < leftBal) {
                homeTeamId = right;
                awayTeamId = left;
            } else if ((i + r) % 2 === 0) {
                homeTeamId = left;
                awayTeamId = right;
            } else {
                homeTeamId = right;
                awayTeamId = left;
            }

            homeBalance.set(homeTeamId, (homeBalance.get(homeTeamId) ?? 0) + 1);
            homeBalance.set(awayTeamId, (homeBalance.get(awayTeamId) ?? 0) - 1);

            roundFixtures.push({
                fixtureOrder: fixtureOrder++,
                roundNumber,
                stage: 'LEAGUE',
                homeTeamId,
                awayTeamId,
                leg: 1,
            });
        }

        leg1Rounds.push({
            roundNumber,
            leg: 1,
            byeTeamId,
            fixtures: roundFixtures,
        });

        // Circle rotation: keep slot[0] fixed, rotate slots[1..n-1] clockwise
        const last = working[slotCount - 1];
        for (let k = slotCount - 1; k > 1; k--) {
            working[k] = working[k - 1];
        }
        working[1] = last;
    }

    const rounds: FixtureRoundSummary[] = [...leg1Rounds];

    if (format === 'DOUBLE_ROUND_ROBIN') {
        for (const r1 of leg1Rounds) {
            const leg2RoundNumber = r1.roundNumber + roundsPerLeg;
            const leg2Fixtures: GeneratedFixture[] = r1.fixtures.map((f) => ({
                fixtureOrder: fixtureOrder++,
                roundNumber: leg2RoundNumber,
                stage: 'LEAGUE',
                homeTeamId: f.awayTeamId,
                awayTeamId: f.homeTeamId,
                leg: 2,
            }));
            rounds.push({
                roundNumber: leg2RoundNumber,
                leg: 2,
                byeTeamId: r1.byeTeamId,
                fixtures: leg2Fixtures,
            });
        }
    }

    const fixtures = rounds.flatMap((r) => r.fixtures);

    return {
        format,
        teamIds: normalizedIds,
        totalRounds: rounds.length,
        fixtures,
        rounds,
    };
}

function buildStandardBracketSeedOrder(bracketSize: number): number[] {
    let order = [1, 2];
    let currentSize = 2;
    while (currentSize < bracketSize) {
        const nextSize = currentSize * 2;
        const expanded: number[] = [];
        for (const seed of order) {
            expanded.push(seed, nextSize + 1 - seed);
        }
        order = expanded;
        currentSize = nextSize;
    }
    return order;
}

function getKnockoutStageName(roundNumber: number, totalRounds: number): string {
    const roundsFromFinal = totalRounds - roundNumber;
    if (roundsFromFinal <= 0) return 'FINAL';
    if (roundsFromFinal === 1) return 'SEMI_FINAL';
    if (roundsFromFinal === 2) return 'QUARTER_FINAL';
    if (roundsFromFinal === 3) return 'ROUND_OF_16';
    return `ROUND_OF_${Math.pow(2, roundsFromFinal + 1)}`;
}

/**
 * Generates a deterministic Single-Elimination (Knockout) bracket with exactly N - 1
 * competitive matches across all N >= 2 teams.
 * Non-power-of-two participant counts award Round-1 byes cleanly without fake teams or dummy matches,
 * placing top seeds into symmetric half brackets so seeds 1 and 2 can only meet in the Final.
 */
export function generateKnockoutBracketPlan(teamIds: number[]): GenerateKnockoutBracketResult {
    if (!Array.isArray(teamIds) || teamIds.length < 2) {
        throw new Error('At least 2 teams are required to generate a Knockout bracket.');
    }

    const seen = new Set<number>();
    for (const id of teamIds) {
        if (!Number.isInteger(id) || id <= 0) {
            throw new Error(`Invalid team ID "${String(id)}" in Knockout bracket generation.`);
        }
        if (seen.has(id)) {
            throw new Error(`Duplicate team ID "${id}" is not allowed in Knockout brackets.`);
        }
        seen.add(id);
    }

    const normalizedIds = [...teamIds];
    let bracketSize = 2;
    let totalRounds = 1;
    while (bracketSize < normalizedIds.length) {
        bracketSize *= 2;
        totalRounds += 1;
    }

    const byeCount = bracketSize - normalizedIds.length;
    const seedOrder = buildStandardBracketSeedOrder(bracketSize);

    // Slot outcomes from previous round: either an automatically advancing bye team ID or a match tempId
    interface SlotResolution {
        teamId: number | null;
        feederTempId: string | null;
        viaBye: boolean;
    }

    let previousRoundSlots: SlotResolution[] = seedOrder.map((seed) => ({
        teamId: seed <= normalizedIds.length ? normalizedIds[seed - 1] : null,
        feederTempId: null,
        viaBye: false,
    }));

    const rounds: KnockoutBracketRoundSummary[] = [];
    const allNodes: KnockoutBracketNode[] = [];
    let fixtureOrder = 1;

    for (let roundNumber = 1; roundNumber <= totalRounds; roundNumber++) {
        const stage = getKnockoutStageName(roundNumber, totalRounds);
        const pairCount = previousRoundSlots.length / 2;
        const roundNodes: KnockoutBracketNode[] = [];
        const byeTeamIds: number[] = [];
        const nextRoundSlots: SlotResolution[] = [];

        for (let slotIndex = 0; slotIndex < pairCount; slotIndex++) {
            const top = previousRoundSlots[slotIndex * 2];
            const bottom = previousRoundSlots[slotIndex * 2 + 1];

            const topHasEntry = top.teamId !== null || top.feederTempId !== null;
            const bottomHasEntry = bottom.teamId !== null || bottom.feederTempId !== null;

            // Round-1 bye: only one real seed exists in this pair; advance directly without creating a dummy match.
            if (topHasEntry && !bottomHasEntry) {
                if (top.teamId !== null) byeTeamIds.push(top.teamId);
                nextRoundSlots.push({
                    teamId: top.teamId,
                    feederTempId: top.feederTempId,
                    viaBye: true,
                });
                continue;
            }
            if (!topHasEntry && bottomHasEntry) {
                if (bottom.teamId !== null) byeTeamIds.push(bottom.teamId);
                nextRoundSlots.push({
                    teamId: bottom.teamId,
                    feederTempId: bottom.feederTempId,
                    viaBye: true,
                });
                continue;
            }
            if (!topHasEntry && !bottomHasEntry) {
                nextRoundSlots.push({ teamId: null, feederTempId: null, viaBye: false });
                continue;
            }

            const bracketPosition = slotIndex + 1;
            const tempId = `R${roundNumber}_P${bracketPosition}`;
            const node: KnockoutBracketNode = {
                tempId,
                fixtureOrder: fixtureOrder++,
                roundNumber,
                bracketPosition,
                stage,
                homeTeamId: top.teamId,
                awayTeamId: bottom.teamId,
                feederHomeTempId: top.feederTempId,
                feederAwayTempId: bottom.feederTempId,
                homeOriginBye: top.viaBye,
                awayOriginBye: bottom.viaBye,
            };

            roundNodes.push(node);
            allNodes.push(node);
            nextRoundSlots.push({
                teamId: null,
                feederTempId: tempId,
                viaBye: false,
            });
        }

        rounds.push({
            roundNumber,
            stage,
            byeTeamIds,
            nodes: roundNodes,
        });
        previousRoundSlots = nextRoundSlots;
    }

    return {
        format: 'KNOCKOUT',
        teamIds: normalizedIds,
        bracketSize,
        totalRounds,
        byeCount,
        nodes: allNodes,
        rounds,
    };
}

/**
 * Authoritative limited-overs effective balls faced for NRR:
 * - All-out innings count the full allotted innings quota (`overs * 6`).
 * - Otherwise uses actual legal balls bowled in that innings.
 */
export function computeEffectiveBallsForInnings(
    innings: Pick<InningsDerivedState, 'isAllOut' | 'legalBalls'>,
    allottedOvers: number
): number {
    const safeOvers = Number.isFinite(allottedOvers) && allottedOvers > 0 ? allottedOvers : 0;
    const allottedBalls = Math.round(safeOvers * 6);
    if (innings.isAllOut && allottedBalls > 0) {
        return allottedBalls;
    }
    return Math.max(0, innings.legalBalls);
}

export function calculateAggregateNetRunRate(
    runsScored: number,
    effectiveBallsFaced: number,
    runsConceded: number,
    effectiveBallsBowled: number
): number {
    const runRateFor = effectiveBallsFaced > 0 ? runsScored / (effectiveBallsFaced / 6) : 0;
    const runRateAgainst =
        effectiveBallsBowled > 0 ? runsConceded / (effectiveBallsBowled / 6) : 0;
    const nrr = runRateFor - runRateAgainst;
    return Number.isFinite(nrr) ? nrr : 0;
}

export function haveIdenticalSportingCriteria(
    a: Pick<TournamentStandingRow, 'points' | 'wins' | 'netRunRate'>,
    b: Pick<TournamentStandingRow, 'points' | 'wins' | 'netRunRate'>
): boolean {
    return (
        a.points === b.points &&
        a.wins === b.wins &&
        Math.abs(a.netRunRate - b.netRunRate) <= NRR_EPSILON
    );
}

/**
 * Centralized comparator for Round Robin standings ranking:
 * 1. Total points (desc)
 * 2. Wins (desc)
 * 3. Aggregate Net Run Rate (desc, full precision)
 * 4. Stable deterministic teamId (asc) when sporting criteria remain identical.
 */
export function compareTournamentStandings(
    a: TournamentStandingRow,
    b: TournamentStandingRow
): number {
    if (b.points !== a.points) return b.points - a.points;
    if (b.wins !== a.wins) return b.wins - a.wins;
    const nrrDiff = b.netRunRate - a.netRunRate;
    if (Math.abs(nrrDiff) > NRR_EPSILON) return nrrDiff;
    return a.teamId - b.teamId;
}

export function deriveTournamentStandings(
    tournamentConfig: Tournament,
    registeredTeams: Team[],
    derivedMatches: MatchDerivedState[]
): TournamentStandingRow[] {
    const pts = resolveTournamentPoints(tournamentConfig);
    const table = new Map<number, TournamentStandingRow>();

    for (const team of registeredTeams) {
        if (!table.has(team.id)) {
            table.set(team.id, {
                teamId: team.id,
                teamName: team.name,
                teamColor: team.logo_color,
                matchesPlayed: 0,
                wins: 0,
                losses: 0,
                ties: 0,
                noResults: 0,
                points: 0,
                runsScored: 0,
                runsConceded: 0,
                effectiveBallsFaced: 0,
                effectiveBallsBowled: 0,
                netRunRate: 0,
                netRunRateDisplay: '0.000',
                rank: 0,
                tiedWithAboveOnSportingCriteria: false,
            });
        }
    }

    for (const derived of derivedMatches) {
        const { match, lifecycleStatus, result, inning1, inning2, firstBatTeam, firstBowlTeam } =
            derived;

        // Isolate strictly to the selected tournament; exclude scheduled and live matches.
        if (match.tournament_id !== tournamentConfig.id) continue;
        if (lifecycleStatus !== 'COMPLETED' && lifecycleStatus !== 'NO_RESULT') continue;

        const homeEntry = match.home_team_id !== null ? table.get(match.home_team_id) : undefined;
        const awayEntry = match.away_team_id !== null ? table.get(match.away_team_id) : undefined;
        if (!homeEntry && !awayEntry) continue;

        if (lifecycleStatus === 'NO_RESULT' || result?.outcome === 'NO_RESULT') {
            if (homeEntry) {
                homeEntry.matchesPlayed += 1;
                homeEntry.noResults += 1;
                homeEntry.points += pts.noResult;
            }
            if (awayEntry) {
                awayEntry.matchesPlayed += 1;
                awayEntry.noResults += 1;
                awayEntry.points += pts.noResult;
            }
            continue;
        }

        if (!result || !inning2) {
            continue;
        }

        const firstBatEntry = table.get(firstBatTeam.id);
        const firstBowlEntry = table.get(firstBowlTeam.id);

        if (firstBatEntry) firstBatEntry.matchesPlayed += 1;
        if (firstBowlEntry) firstBowlEntry.matchesPlayed += 1;

        if (result.outcome === 'TIE') {
            if (firstBatEntry) {
                firstBatEntry.ties += 1;
                firstBatEntry.points += pts.tie;
            }
            if (firstBowlEntry) {
                firstBowlEntry.ties += 1;
                firstBowlEntry.points += pts.tie;
            }
        } else if (result.outcome === 'WIN' && result.winnerTeamId !== null) {
            const firstBatWon = result.winnerTeamId === firstBatTeam.id;
            if (firstBatEntry) {
                if (firstBatWon) {
                    firstBatEntry.wins += 1;
                    firstBatEntry.points += pts.win;
                } else {
                    firstBatEntry.losses += 1;
                    firstBatEntry.points += pts.loss;
                }
            }
            if (firstBowlEntry) {
                if (!firstBatWon) {
                    firstBowlEntry.wins += 1;
                    firstBowlEntry.points += pts.win;
                } else {
                    firstBowlEntry.losses += 1;
                    firstBowlEntry.points += pts.loss;
                }
            }
        }

        // Accumulate NRR denominators for completed WIN / TIE matches using actual match overs
        const matchOvers = match.overs || tournamentConfig.overs_per_innings || 16;
        const inn1Balls = computeEffectiveBallsForInnings(inning1, matchOvers);
        const inn2Balls = computeEffectiveBallsForInnings(inning2, matchOvers);

        if (firstBatEntry) {
            firstBatEntry.runsScored += inning1.totalRuns;
            firstBatEntry.effectiveBallsFaced += inn1Balls;
            firstBatEntry.runsConceded += inning2.totalRuns;
            firstBatEntry.effectiveBallsBowled += inn2Balls;
        }
        if (firstBowlEntry) {
            firstBowlEntry.runsScored += inning2.totalRuns;
            firstBowlEntry.effectiveBallsFaced += inn2Balls;
            firstBowlEntry.runsConceded += inning1.totalRuns;
            firstBowlEntry.effectiveBallsBowled += inn1Balls;
        }
    }

    const rows = Array.from(table.values()).map((row) => {
        const netRunRate = calculateAggregateNetRunRate(
            row.runsScored,
            row.effectiveBallsFaced,
            row.runsConceded,
            row.effectiveBallsBowled
        );
        return {
            ...row,
            netRunRate,
            netRunRateDisplay: formatNetRunRate(netRunRate),
        };
    });

    rows.sort(compareTournamentStandings);

    return rows.map((row, idx) => {
        const prev = idx > 0 ? rows[idx - 1] : null;
        const tiedWithPrev = prev ? haveIdenticalSportingCriteria(row, prev) : false;
        return {
            ...row,
            rank: idx + 1,
            tiedWithAboveOnSportingCriteria: tiedWithPrev,
        };
    });
}

export function deriveTournamentProgress(
    tournamentConfig: Tournament,
    derivedMatches: MatchDerivedState[],
    standings: TournamentStandingRow[]
): TournamentProgressSummary {
    const scoped = derivedMatches.filter((m) => m.match.tournament_id === tournamentConfig.id);

    let scheduledFixtures = 0;
    let liveFixtures = 0;
    let completedFixtures = 0;
    let noResultFixtures = 0;

    for (const m of scoped) {
        if (m.lifecycleStatus === 'SCHEDULED') scheduledFixtures += 1;
        else if (m.lifecycleStatus === 'LIVE') liveFixtures += 1;
        else if (m.lifecycleStatus === 'COMPLETED') completedFixtures += 1;
        else if (m.lifecycleStatus === 'NO_RESULT') noResultFixtures += 1;
    }

    const totalFixtures = scoped.length;
    const resolvedFixtures = completedFixtures + noResultFixtures;
    const remainingFixtures = scheduledFixtures + liveFixtures;
    const progressPercent =
        totalFixtures > 0 ? Math.round((resolvedFixtures / totalFixtures) * 100) : 0;
    const allFixturesResolved = totalFixtures > 0 && remainingFixtures === 0;

    if (tournamentConfig.format === 'KNOCKOUT') {
        let maxRound = 0;
        let finalDerived: MatchDerivedState | null = null;
        for (const m of scoped) {
            const roundVal = m.match.round_number ?? 0;
            if (m.match.stage === 'FINAL') {
                finalDerived = m;
                break;
            }
            if (roundVal >= maxRound) {
                maxRound = roundVal;
                finalDerived = m;
            }
        }

        const hasBlockedMatch = scoped.some(
            (m) =>
                m.lifecycleStatus === 'NO_RESULT' ||
                (m.lifecycleStatus === 'COMPLETED' && m.result?.outcome === 'TIE')
        );
        const conflictMatchIds = detectKnockoutProgressionConflicts(scoped);
        const hasProgressionConflict = conflictMatchIds.length > 0;

        const finalWinnerId =
            finalDerived &&
            finalDerived.lifecycleStatus === 'COMPLETED' &&
            finalDerived.result?.outcome === 'WIN' &&
            finalDerived.result.winnerTeamId !== null
                ? finalDerived.result.winnerTeamId
                : null;

        const finalWinnerName =
            finalWinnerId !== null && finalDerived
                ? finalDerived.firstBatTeam.id === finalWinnerId
                    ? finalDerived.firstBatTeam.name
                    : finalDerived.firstBowlTeam.id === finalWinnerId
                      ? finalDerived.firstBowlTeam.name
                      : null
                : null;

        const isConclusive =
            finalWinnerId !== null && !hasBlockedMatch && !hasProgressionConflict;
        const requiresWinnerResolution =
            !isConclusive &&
            ((finalDerived !== null &&
                (finalDerived.lifecycleStatus === 'NO_RESULT' ||
                    (finalDerived.lifecycleStatus === 'COMPLETED' &&
                        finalDerived.result?.outcome === 'TIE'))) ||
                hasBlockedMatch ||
                hasProgressionConflict);

        const finalParticipants: number[] = [];
        if (requiresWinnerResolution && finalDerived) {
            if (finalDerived.match.home_team_id !== null) {
                finalParticipants.push(finalDerived.match.home_team_id);
            }
            if (finalDerived.match.away_team_id !== null) {
                finalParticipants.push(finalDerived.match.away_team_id);
            }
        }

        return {
            totalFixtures,
            scheduledFixtures,
            liveFixtures,
            completedFixtures,
            noResultFixtures,
            resolvedFixtures,
            remainingFixtures,
            progressPercent,
            allFixturesResolved,
            requiresWinnerResolution,
            isConclusive,
            leadingTeamId: isConclusive ? finalWinnerId : null,
            winnerTeamId: isConclusive ? finalWinnerId : null,
            winnerTeamName: isConclusive ? finalWinnerName : null,
            tiedTopTeamIds: finalParticipants,
            hasProgressionConflict,
            conflictMatchIds,
        };
    }

    let tiedTopTeamIds: number[] = [];
    if (standings.length > 0 && resolvedFixtures > 0) {
        const leader = standings[0];
        tiedTopTeamIds = standings
            .filter((row) => haveIdenticalSportingCriteria(row, leader))
            .map((row) => row.teamId);
    }

    const hasTopSportingTie = tiedTopTeamIds.length > 1;
    const requiresWinnerResolution = allFixturesResolved && hasTopSportingTie;
    const isConclusive = allFixturesResolved && !requiresWinnerResolution && standings.length > 0;

    const leadingTeamId =
        resolvedFixtures > 0 && standings.length > 0 && !hasTopSportingTie
            ? standings[0].teamId
            : null;

    const winnerRow = isConclusive ? standings[0] : null;

    return {
        totalFixtures,
        scheduledFixtures,
        liveFixtures,
        completedFixtures,
        noResultFixtures,
        resolvedFixtures,
        remainingFixtures,
        progressPercent,
        allFixturesResolved,
        requiresWinnerResolution,
        isConclusive,
        leadingTeamId,
        winnerTeamId: winnerRow ? winnerRow.teamId : null,
        winnerTeamName: winnerRow ? winnerRow.teamName : null,
        tiedTopTeamIds: hasTopSportingTie ? tiedTopTeamIds : [],
    };
}

const TBD_HOME_TEAM: Team = {
    id: -1,
    name: 'TBD',
    logo_color: '#64748B',
};

const TBD_AWAY_TEAM: Team = {
    id: -2,
    name: 'TBD',
    logo_color: '#64748B',
};

export function deriveKnockoutTeamStatuses(
    registeredTeams: Team[],
    derivedMatches: MatchDerivedState[],
    bracketPlan?: GenerateKnockoutBracketResult | null
): KnockoutTeamProgressionRow[] {
    const seedMap = new Map<number, number>();
    registeredTeams.forEach((team, idx) => seedMap.set(team.id, idx + 1));

    const round1ByeTeams = new Set<number>(bracketPlan?.rounds[0]?.byeTeamIds ?? []);

    const rows: KnockoutTeamProgressionRow[] = registeredTeams.map((team) => {
        const teamMatches = derivedMatches
            .filter(
                (m) => m.match.home_team_id === team.id || m.match.away_team_id === team.id
            )
            .sort((a, b) => (a.match.round_number ?? 0) - (b.match.round_number ?? 0));

        let wins = 0;
        let matchesPlayed = 0;
        let status: KnockoutTeamStandingStatus = round1ByeTeams.has(team.id)
            ? 'BYE_ADVANCING'
            : 'ACTIVE';
        let currentRound = round1ByeTeams.has(team.id) ? 2 : 1;
        let highestStageLabel = round1ByeTeams.has(team.id)
            ? 'Bye to Next Round'
            : 'Opening Round';
        let statusLabel = round1ByeTeams.has(team.id) ? 'Round 1 Bye' : 'Scheduled';

        for (const m of teamMatches) {
            const roundNumber = m.match.round_number ?? 1;
            const stageLabel = formatMatchStageLabel(m.match.stage, roundNumber);
            currentRound = Math.max(currentRound, roundNumber);
            highestStageLabel = stageLabel;

            if (m.lifecycleStatus === 'NO_RESULT') {
                matchesPlayed += 1;
                status = 'BLOCKED';
                statusLabel = `No Result (${stageLabel})`;
                continue;
            }

            if (m.lifecycleStatus === 'COMPLETED') {
                matchesPlayed += 1;
                if (m.result?.outcome === 'TIE') {
                    status = 'BLOCKED';
                    statusLabel = `Tied (${stageLabel})`;
                } else if (m.result?.outcome === 'WIN') {
                    if (m.result.winnerTeamId === team.id) {
                        wins += 1;
                        if (m.match.stage === 'FINAL') {
                            status = 'CHAMPION';
                            statusLabel = 'Champion';
                        } else {
                            status = 'ACTIVE';
                            statusLabel = `Won ${stageLabel}`;
                        }
                    } else {
                        if (m.match.stage === 'FINAL') {
                            status = 'RUNNER_UP';
                            statusLabel = 'Runner-Up';
                        } else {
                            status = 'ELIMINATED';
                            statusLabel = `Eliminated (${stageLabel})`;
                        }
                    }
                }
                continue;
            }

            if (m.lifecycleStatus === 'LIVE') {
                status = 'ACTIVE';
                statusLabel = `Live (${stageLabel})`;
            } else if (status !== 'ELIMINATED' && status !== 'CHAMPION' && status !== 'RUNNER_UP') {
                status = 'ACTIVE';
                statusLabel = `In ${stageLabel}`;
            }
        }

        return {
            teamId: team.id,
            teamName: team.name,
            teamColor: team.logo_color,
            seed: seedMap.get(team.id) ?? 999,
            status,
            statusLabel,
            currentRound,
            highestStageLabel,
            wins,
            matchesPlayed,
        };
    });

    const rankWeight: Record<KnockoutTeamStandingStatus, number> = {
        CHAMPION: 0,
        RUNNER_UP: 1,
        ACTIVE: 2,
        BYE_ADVANCING: 2,
        BLOCKED: 3,
        ELIMINATED: 4,
    };

    rows.sort((a, b) => {
        const wDiff = rankWeight[a.status] - rankWeight[b.status];
        if (wDiff !== 0) return wDiff;
        if (b.currentRound !== a.currentRound) return b.currentRound - a.currentRound;
        if (b.wins !== a.wins) return b.wins - a.wins;
        return a.seed - b.seed;
    });

    return rows;
}

/**
 * Pure helper for deriving full MatchDerivedState records from raw rows when working outside SQLite.
 */
export function buildTournamentMatchDerivedList(
    matches: Match[],
    teamsById: Map<number, Team>,
    players: Player[],
    deliveriesByMatchId: Map<number, Delivery[]>
): MatchDerivedState[] {
    const result: MatchDerivedState[] = [];
    for (const match of matches) {
        const homeTeam =
            match.home_team_id !== null
                ? teamsById.get(match.home_team_id) ?? TBD_HOME_TEAM
                : TBD_HOME_TEAM;
        const awayTeam =
            match.away_team_id !== null
                ? teamsById.get(match.away_team_id) ?? TBD_AWAY_TEAM
                : TBD_AWAY_TEAM;

        const matchPlayers = players.filter(
            (p) => p.team_id === homeTeam.id || p.team_id === awayTeam.id
        );
        const deliveries = deliveriesByMatchId.get(match.id) ?? [];

        result.push(
            deriveMatchState({
                match,
                homeTeam,
                awayTeam,
                players: matchPlayers,
                deliveries,
            })
        );
    }
    return result;
}
