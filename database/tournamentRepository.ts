import { db } from './db';
import {
    createScheduledMatch,
    reconcileKnockoutProgression,
    syncTournamentStatus,
    syncTournamentStatusForMatch,
} from './matchRepository';
import { SqliteAdapter, runInTransaction } from './teamRepository';
import { Delivery, Match, Player, Team, Tournament } from './types';
import {
    DEFAULT_TOURNAMENT_POINTS,
    FixtureRoundSummary,
    KnockoutTeamProgressionRow,
    SupportedRoundRobinFormat,
    SupportedTournamentFormat,
    TournamentPointsConfig,
    TournamentProgressSummary,
    TournamentStandingRow,
    buildTournamentMatchDerivedList,
    deriveKnockoutTeamStatuses,
    deriveTournamentProgress,
    deriveTournamentStandings,
    generateKnockoutBracketPlan,
    generateRoundRobinFixtures,
    isSupportedTournamentFormat,
    resolveTournamentPoints,
} from '../engine/tournamentEngine';
import { MatchDerivedState } from '../engine/scoringEngine';

export { syncTournamentStatus, syncTournamentStatusForMatch };

export interface CreateTournamentInput {
    name: string;
    format?: SupportedTournamentFormat | string;
    oversPerInnings: number;
    pointsWin?: number;
    pointsLoss?: number;
    pointsTie?: number;
    pointsNoResult?: number;
    teamIds: number[];
    generateFixtures?: boolean;
    createdAt?: string;
}

export interface TournamentOverview {
    tournament: Tournament;
    teams: Team[];
    fixtures: Match[];
    rounds: FixtureRoundSummary[];
    derivedMatches: MatchDerivedState[];
    standings: TournamentStandingRow[];
    progress: TournamentProgressSummary;
    knockoutStatuses: KnockoutTeamProgressionRow[];
}

export interface TournamentSummaryItem {
    tournament: Tournament;
    teamCount: number;
    progress: TournamentProgressSummary;
}

export type TournamentRepoResult<T> =
    | { ok: true; data: T }
    | { ok: false; reason?: 'invalid' | 'conflict' | 'not_found'; message: string };

const isValidNonNegInt = (val: unknown): val is number =>
    typeof val === 'number' && Number.isInteger(val) && val >= 0;

function persistGeneratedTournamentFixtures(
    tournamentId: number,
    teamIds: number[],
    format: SupportedTournamentFormat,
    oversPerInnings: number,
    sqlite: SqliteAdapter
): Match[] {
    if (format === 'KNOCKOUT') {
        const plan = generateKnockoutBracketPlan(teamIds);
        const tempToPersistedId = new Map<string, number>();
        const created: Match[] = [];

        for (const node of plan.nodes) {
            const feederHomeMatchId = node.feederHomeTempId
                ? (tempToPersistedId.get(node.feederHomeTempId) ?? null)
                : null;
            const feederAwayMatchId = node.feederAwayTempId
                ? (tempToPersistedId.get(node.feederAwayTempId) ?? null)
                : null;

            const res = createScheduledMatch(
                {
                    tournamentId,
                    homeTeamId: node.homeTeamId,
                    awayTeamId: node.awayTeamId,
                    overs: oversPerInnings,
                    stage: node.stage,
                    roundNumber: node.roundNumber,
                    bracketPosition: node.bracketPosition,
                    feederHomeMatchId,
                    feederAwayMatchId,
                },
                sqlite
            );
            if (!res.ok) {
                throw new Error(res.message);
            }
            tempToPersistedId.set(node.tempId, res.data.id);
            created.push(res.data);
        }

        return created;
    }

    const plan = generateRoundRobinFixtures(teamIds, format);
    const created: Match[] = [];
    for (const fx of plan.fixtures) {
        const res = createScheduledMatch(
            {
                tournamentId,
                homeTeamId: fx.homeTeamId,
                awayTeamId: fx.awayTeamId,
                overs: oversPerInnings,
                stage: fx.stage,
                roundNumber: fx.roundNumber,
            },
            sqlite
        );
        if (!res.ok) {
            throw new Error(res.message);
        }
        created.push(res.data);
    }
    return created;
}

export function createTournamentWithFixtures(
    input: CreateTournamentInput,
    sqlite: SqliteAdapter = db
): TournamentRepoResult<{ tournament: Tournament; teams: Team[]; fixtures: Match[] }> {
    const cleanName = (input.name ?? '').trim();
    if (!cleanName) {
        return { ok: false, reason: 'invalid', message: 'Tournament name cannot be empty.' };
    }

    const format = input.format ?? 'SINGLE_ROUND_ROBIN';
    if (!isSupportedTournamentFormat(format)) {
        return {
            ok: false,
            reason: 'invalid',
            message: `Unsupported tournament format "${String(format)}".`,
        };
    }

    const overs = Number(input.oversPerInnings);
    if (!Number.isInteger(overs) || overs <= 0) {
        return {
            ok: false,
            reason: 'invalid',
            message: 'Overs per innings must be a positive whole number.',
        };
    }

    const pointsWin = input.pointsWin ?? DEFAULT_TOURNAMENT_POINTS.win;
    const pointsLoss = input.pointsLoss ?? DEFAULT_TOURNAMENT_POINTS.loss;
    const pointsTie = input.pointsTie ?? DEFAULT_TOURNAMENT_POINTS.tie;
    const pointsNoResult = input.pointsNoResult ?? DEFAULT_TOURNAMENT_POINTS.noResult;
    if (
        !isValidNonNegInt(pointsWin) ||
        !isValidNonNegInt(pointsLoss) ||
        !isValidNonNegInt(pointsTie) ||
        !isValidNonNegInt(pointsNoResult)
    ) {
        return {
            ok: false,
            reason: 'invalid',
            message: 'Points configuration values must be non-negative integers.',
        };
    }

    if (!Array.isArray(input.teamIds) || input.teamIds.length < 2) {
        return {
            ok: false,
            reason: 'invalid',
            message: 'Select at least 2 teams to create a tournament.',
        };
    }

    const seenTeamIds = new Set<number>();
    for (const id of input.teamIds) {
        if (!Number.isInteger(id) || id <= 0) {
            return { ok: false, reason: 'invalid', message: 'Invalid team ID supplied.' };
        }
        if (seenTeamIds.has(id)) {
            return {
                ok: false,
                reason: 'invalid',
                message: 'Duplicate teams cannot be registered in the same tournament.',
            };
        }
        seenTeamIds.add(id);
    }

    let result!: TournamentRepoResult<{ tournament: Tournament; teams: Team[]; fixtures: Match[] }>;

    try {
        runInTransaction(sqlite, () => {
            const registeredTeams: Team[] = [];
            for (const teamId of input.teamIds) {
                const team = sqlite.getFirstSync(
                    'SELECT id, name, logo_color FROM Teams WHERE id = ?',
                    teamId
                ) as Team | null;
                if (!team) {
                    result = {
                        ok: false,
                        reason: 'invalid',
                        message: `Team #${teamId} does not exist.`,
                    };
                    throw new Error('__ABORT_TOURNEY_CREATE__');
                }
                registeredTeams.push(team);
            }

            const createdAt = input.createdAt ?? new Date().toISOString();
            const insertRes = sqlite.runSync(
                `INSERT INTO Tournaments (
                    name, status, format, overs_per_innings,
                    points_win, points_loss, points_tie, points_no_result, created_at
                ) VALUES (?, 'Ongoing', ?, ?, ?, ?, ?, ?, ?)`,
                cleanName,
                format,
                overs,
                pointsWin,
                pointsLoss,
                pointsTie,
                pointsNoResult,
                createdAt
            );
            const tournamentId = insertRes.lastInsertRowId;

            for (const team of registeredTeams) {
                sqlite.runSync(
                    'INSERT INTO TournamentTeams (tournament_id, team_id) VALUES (?, ?)',
                    tournamentId,
                    team.id
                );
            }

            const shouldGenerate = input.generateFixtures !== false;
            const fixtures = shouldGenerate
                ? persistGeneratedTournamentFixtures(
                      tournamentId,
                      registeredTeams.map((t) => t.id),
                      format,
                      overs,
                      sqlite
                  )
                : [];

            const tournament = sqlite.getFirstSync(
                'SELECT * FROM Tournaments WHERE id = ?',
                tournamentId
            ) as Tournament;

            result = {
                ok: true,
                data: {
                    tournament,
                    teams: registeredTeams,
                    fixtures,
                },
            };
        });
    } catch (e: any) {
        if (e?.message !== '__ABORT_TOURNEY_CREATE__') {
            throw e;
        }
    }

    return result;
}

export function getTournamentById(
    tournamentId: number,
    sqlite: SqliteAdapter = db
): Tournament | null {
    return sqlite.getFirstSync(
        'SELECT * FROM Tournaments WHERE id = ?',
        tournamentId
    ) as Tournament | null;
}

export function listTournaments(sqlite: SqliteAdapter = db): Tournament[] {
    return sqlite.getAllSync('SELECT * FROM Tournaments ORDER BY id DESC') as Tournament[];
}

export function getRegisteredTournamentTeams(
    tournamentId: number,
    sqlite: SqliteAdapter = db
): Team[] {
    return sqlite.getAllSync(
        `SELECT t.id, t.name, t.logo_color
         FROM TournamentTeams tt
         JOIN Teams t ON t.id = tt.team_id
         WHERE tt.tournament_id = ?
         ORDER BY tt.id ASC`,
        tournamentId
    ) as Team[];
}

export function registerTournamentTeams(
    tournamentId: number,
    teamIds: number[],
    sqlite: SqliteAdapter = db
): TournamentRepoResult<Team[]> {
    if (!Array.isArray(teamIds) || teamIds.length === 0) {
        return { ok: false, reason: 'invalid', message: 'Provide at least one team to register.' };
    }

    let outcome!: TournamentRepoResult<Team[]>;
    try {
        runInTransaction(sqlite, () => {
            const tournament = getTournamentById(tournamentId, sqlite);
            if (!tournament) {
                outcome = { ok: false, reason: 'not_found', message: 'Tournament not found.' };
                throw new Error('__ABORT_REG__');
            }

            const existingFixtures = sqlite.getFirstSync(
                'SELECT COUNT(*) as cnt FROM Matches WHERE tournament_id = ?',
                tournamentId
            ) as { cnt: number } | null;
            if ((existingFixtures?.cnt ?? 0) > 0) {
                outcome = {
                    ok: false,
                    reason: 'conflict',
                    message: 'Cannot register additional teams after fixtures have been generated.',
                };
                throw new Error('__ABORT_REG__');
            }

            for (const teamId of teamIds) {
                if (!Number.isInteger(teamId) || teamId <= 0) {
                    outcome = { ok: false, reason: 'invalid', message: 'Invalid team ID.' };
                    throw new Error('__ABORT_REG__');
                }
                const teamExists = sqlite.getFirstSync(
                    'SELECT id FROM Teams WHERE id = ?',
                    teamId
                );
                if (!teamExists) {
                    outcome = {
                        ok: false,
                        reason: 'invalid',
                        message: `Team #${teamId} does not exist.`,
                    };
                    throw new Error('__ABORT_REG__');
                }
                const already = sqlite.getFirstSync(
                    'SELECT id FROM TournamentTeams WHERE tournament_id = ? AND team_id = ?',
                    tournamentId,
                    teamId
                );
                if (already) {
                    outcome = {
                        ok: false,
                        reason: 'conflict',
                        message: `Team #${teamId} is already registered in this tournament.`,
                    };
                    throw new Error('__ABORT_REG__');
                }
                sqlite.runSync(
                    'INSERT INTO TournamentTeams (tournament_id, team_id) VALUES (?, ?)',
                    tournamentId,
                    teamId
                );
            }

            outcome = { ok: true, data: getRegisteredTournamentTeams(tournamentId, sqlite) };
        });
    } catch (e: any) {
        if (e?.message !== '__ABORT_REG__') {
            throw e;
        }
    }

    return outcome;
}

export function getTournamentFixtures(
    tournamentId: number,
    sqlite: SqliteAdapter = db
): Match[] {
    return sqlite.getAllSync(
        'SELECT * FROM Matches WHERE tournament_id = ? ORDER BY COALESCE(round_number, 0) ASC, COALESCE(bracket_position, 0) ASC, id ASC',
        tournamentId
    ) as Match[];
}

export function generateAndPersistTournamentFixtures(
    tournamentId: number,
    sqlite: SqliteAdapter = db
): TournamentRepoResult<Match[]> {
    let outcome!: TournamentRepoResult<Match[]>;

    try {
        runInTransaction(sqlite, () => {
            const tournament = getTournamentById(tournamentId, sqlite);
            if (!tournament) {
                outcome = { ok: false, reason: 'not_found', message: 'Tournament not found.' };
                throw new Error('__ABORT_GEN__');
            }

            const format = tournament.format ?? 'SINGLE_ROUND_ROBIN';
            if (!isSupportedTournamentFormat(format)) {
                outcome = {
                    ok: false,
                    reason: 'invalid',
                    message: `Unsupported tournament format "${String(format)}".`,
                };
                throw new Error('__ABORT_GEN__');
            }

            const existing = sqlite.getFirstSync(
                'SELECT COUNT(*) as cnt FROM Matches WHERE tournament_id = ?',
                tournamentId
            ) as { cnt: number } | null;
            if ((existing?.cnt ?? 0) > 0) {
                outcome = {
                    ok: false,
                    reason: 'conflict',
                    message: 'Fixtures already exist for this tournament. Regeneration is blocked.',
                };
                throw new Error('__ABORT_GEN__');
            }

            const teams = getRegisteredTournamentTeams(tournamentId, sqlite);
            if (teams.length < 2) {
                outcome = {
                    ok: false,
                    reason: 'invalid',
                    message: 'At least 2 registered teams are required before generating fixtures.',
                };
                throw new Error('__ABORT_GEN__');
            }

            const overs = tournament.overs_per_innings || 16;
            const created = persistGeneratedTournamentFixtures(
                tournamentId,
                teams.map((t) => t.id),
                format,
                overs,
                sqlite
            );
            outcome = { ok: true, data: created };
        });
    } catch (e: any) {
        if (e?.message !== '__ABORT_GEN__') {
            throw e;
        }
    }

    return outcome;
}

export function updateTournamentPointsConfig(
    tournamentId: number,
    points: Partial<TournamentPointsConfig>,
    sqlite: SqliteAdapter = db
): TournamentRepoResult<Tournament> {
    const existing = getTournamentById(tournamentId, sqlite);
    if (!existing) {
        return { ok: false, reason: 'not_found', message: 'Tournament not found.' };
    }

    const current = resolveTournamentPoints(existing);
    const next: TournamentPointsConfig = {
        win: points.win ?? current.win,
        loss: points.loss ?? current.loss,
        tie: points.tie ?? current.tie,
        noResult: points.noResult ?? current.noResult,
    };

    if (
        !isValidNonNegInt(next.win) ||
        !isValidNonNegInt(next.loss) ||
        !isValidNonNegInt(next.tie) ||
        !isValidNonNegInt(next.noResult)
    ) {
        return {
            ok: false,
            reason: 'invalid',
            message: 'Points values must be non-negative integers.',
        };
    }

    sqlite.runSync(
        `UPDATE Tournaments
         SET points_win = ?, points_loss = ?, points_tie = ?, points_no_result = ?
         WHERE id = ?`,
        next.win,
        next.loss,
        next.tie,
        next.noResult,
        tournamentId
    );

    return { ok: true, data: getTournamentById(tournamentId, sqlite)! };
}

export function loadTournamentDerivedMatches(
    tournamentId: number,
    sqlite: SqliteAdapter = db
): { fixtures: Match[]; derivedMatches: MatchDerivedState[]; teamsById: Map<number, Team> } {
    const fixtures = getTournamentFixtures(tournamentId, sqlite);
    const registered = getRegisteredTournamentTeams(tournamentId, sqlite);

    const teamIds = new Set<number>(registered.map((t) => t.id));
    for (const m of fixtures) {
        if (m.home_team_id !== null) teamIds.add(m.home_team_id);
        if (m.away_team_id !== null) teamIds.add(m.away_team_id);
    }

    const teamsById = new Map<number, Team>();
    if (teamIds.size > 0) {
        const placeholders = Array.from(teamIds).map(() => '?').join(', ');
        const rows = sqlite.getAllSync(
            `SELECT id, name, logo_color FROM Teams WHERE id IN (${placeholders})`,
            ...Array.from(teamIds)
        ) as Team[];
        for (const t of rows) {
            teamsById.set(t.id, t);
        }
    }

    const players: Player[] =
        teamIds.size > 0
            ? (sqlite.getAllSync(
                  `SELECT * FROM Players WHERE team_id IN (${Array.from(teamIds)
                      .map(() => '?')
                      .join(', ')}) ORDER BY id ASC`,
                  ...Array.from(teamIds)
              ) as Player[])
            : [];

    const deliveriesByMatch = new Map<number, Delivery[]>();
    if (fixtures.length > 0) {
        const placeholders = fixtures.map(() => '?').join(', ');
        const deliveries = sqlite.getAllSync(
            `SELECT * FROM Deliveries WHERE match_id IN (${placeholders}) ORDER BY match_id ASC, inning ASC, id ASC`,
            ...fixtures.map((m) => m.id)
        ) as Delivery[];
        for (const d of deliveries) {
            const list = deliveriesByMatch.get(d.match_id) ?? [];
            list.push(d);
            deliveriesByMatch.set(d.match_id, list);
        }
    }

    const derivedMatches = buildTournamentMatchDerivedList(
        fixtures,
        teamsById,
        players,
        deliveriesByMatch
    );

    return { fixtures, derivedMatches, teamsById };
}

function buildRoundsFromPersistedFixtures(
    fixtures: Match[],
    registeredTeams: Team[],
    format?: string | null
): FixtureRoundSummary[] {
    const byRound = new Map<number, Match[]>();
    for (const m of fixtures) {
        const r = m.round_number ?? 1;
        const arr = byRound.get(r) ?? [];
        arr.push(m);
        byRound.set(r, arr);
    }

    const registeredIds = registeredTeams.map((t) => t.id);
    const rounds: FixtureRoundSummary[] = [];
    const sortedRounds = Array.from(byRound.keys()).sort((a, b) => a - b);
    const isDouble = format === 'DOUBLE_ROUND_ROBIN';
    const leg1RoundLimit =
        isDouble && sortedRounds.length > 0 ? Math.ceil(sortedRounds.length / 2) : Infinity;

    let order = 1;
    const isKnockout = format === 'KNOCKOUT';
    for (const roundNumber of sortedRounds) {
        const list = byRound.get(roundNumber) ?? [];
        const playing = new Set<number>();
        list.forEach((m) => {
            if (m.home_team_id !== null) playing.add(m.home_team_id);
            if (m.away_team_id !== null) playing.add(m.away_team_id);
        });
        const byeTeamId = isKnockout
            ? null
            : registeredIds.find((id) => !playing.has(id)) ?? null;
        const leg: 1 | 2 = isDouble && roundNumber > leg1RoundLimit ? 2 : 1;

        rounds.push({
            roundNumber,
            leg,
            byeTeamId: !isKnockout && list.length * 2 < registeredIds.length ? byeTeamId : null,
            fixtures: list.map((m) => ({
                fixtureOrder: order++,
                roundNumber: m.round_number ?? roundNumber,
                stage: m.stage || (isKnockout ? 'FINAL' : 'LEAGUE'),
                homeTeamId: m.home_team_id ?? 0,
                awayTeamId: m.away_team_id ?? 0,
                leg,
            })),
        });
    }
    return rounds;
}

export function getTournamentOverview(
    tournamentId: number,
    sqlite: SqliteAdapter = db
): TournamentOverview | null {
    let tournament = getTournamentById(tournamentId, sqlite);
    if (!tournament) return null;

    const teams = getRegisteredTournamentTeams(tournamentId, sqlite);
    if (tournament.format === 'KNOCKOUT') {
        reconcileKnockoutProgression(tournamentId, sqlite);
    }
    const { fixtures, derivedMatches } = loadTournamentDerivedMatches(tournamentId, sqlite);

    const standings =
        tournament.format === 'KNOCKOUT'
            ? []
            : deriveTournamentStandings(tournament, teams, derivedMatches);
    const progress = deriveTournamentProgress(tournament, derivedMatches, standings);
    const knockoutStatuses =
        tournament.format === 'KNOCKOUT'
            ? deriveKnockoutTeamStatuses(
                  teams,
                  derivedMatches,
                  teams.length >= 2
                      ? generateKnockoutBracketPlan(teams.map((t) => t.id))
                      : null
              )
            : [];

    const syncedStatus: 'Ongoing' | 'Completed' = progress.isConclusive ? 'Completed' : 'Ongoing';
    if (tournament.status !== syncedStatus) {
        sqlite.runSync(
            'UPDATE Tournaments SET status = ? WHERE id = ?',
            syncedStatus,
            tournamentId
        );
        tournament = { ...tournament, status: syncedStatus };
    }

    const rounds = buildRoundsFromPersistedFixtures(fixtures, teams, tournament.format);

    return {
        tournament,
        teams,
        fixtures,
        rounds,
        derivedMatches,
        standings,
        progress,
        knockoutStatuses,
    };
}

export function listTournamentsWithProgress(
    sqlite: SqliteAdapter = db
): TournamentSummaryItem[] {
    const tournaments = listTournaments(sqlite);
    return tournaments.map((t) => {
        const overview = getTournamentOverview(t.id, sqlite);
        return {
            tournament: overview?.tournament ?? t,
            teamCount: overview?.teams.length ?? 0,
            progress:
                overview?.progress ??
                deriveTournamentProgress(t, [], []),
        };
    });
}
