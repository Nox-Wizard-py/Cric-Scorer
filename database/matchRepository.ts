import { db } from './db';
import { getOrCreatePlayer, normalizePlayerName } from './playerIdentity';
import {
    SqliteAdapter,
    TEAM_COLOR_SWATCHES,
    createTeam,
    getTeamRoster,
    runInTransaction,
} from './teamRepository';
import { Delivery, Match, MatchLifecycleStatus, Player, Team, Tournament } from './types';
import { MAX_PLAYERS_PER_TEAM } from '../engine/scoringEngine';
import {
    buildTournamentMatchDerivedList,
    deriveTournamentProgress,
    deriveTournamentStandings,
} from '../engine/tournamentEngine';

export interface TeamSelectionInput {
    existingTeamId?: number | null;
    name: string;
}

export interface PlayerSelectionInput {
    existingPlayerId?: number | null;
    name: string;
}

export interface CreateQuickMatchInput {
    hostTeam: TeamSelectionInput;
    visitorTeam: TeamSelectionInput;
    tossWinner: 'Host' | 'Visitor';
    optTo: 'Bat' | 'Bowl';
    overs: number;
    striker: PlayerSelectionInput;
    nonStriker: PlayerSelectionInput;
    bowler: PlayerSelectionInput;
    fallbackTeamColor?: string;
}

export interface CreateScheduledMatchInput {
    tournamentId?: number | null;
    homeTeamId: number | null;
    awayTeamId: number | null;
    overs: number;
    stage?: string | null;
    roundNumber?: number | null;
    bracketPosition?: number | null;
    feederHomeMatchId?: number | null;
    feederAwayMatchId?: number | null;
}

export interface StartScheduledMatchInput {
    matchId: number;
    tossWinnerTeamId: number;
    optTo: 'Bat' | 'Bowl';
    striker: PlayerSelectionInput;
    nonStriker: PlayerSelectionInput;
    bowler: PlayerSelectionInput;
}

export interface MatchSetupContext {
    match: Match;
    homeTeam: Team;
    awayTeam: Team;
    homeRoster: Player[];
    awayRoster: Player[];
    tournamentName?: string | null;
}

export type MatchRepoResult<T> =
    | { ok: true; data: T }
    | { ok: false; message: string };

function resolveOrCreateTeamInTx(
    input: TeamSelectionInput,
    fallbackColor: string,
    sqlite: SqliteAdapter
): MatchRepoResult<Team> {
    if (input.existingTeamId) {
        const existing = sqlite.getFirstSync(
            'SELECT id, name, logo_color FROM Teams WHERE id = ?',
            input.existingTeamId
        ) as Team | null;
        if (!existing) {
            return { ok: false, message: 'Selected team record could not be found.' };
        }
        return { ok: true, data: existing };
    }

    const res = createTeam(input.name, fallbackColor, sqlite);
    if (!res.ok) {
        if (res.reason === 'duplicate' && res.existingTeam) {
            return {
                ok: false,
                message: `Team "${res.existingTeam.name}" already exists. Select or reuse the existing team instead.`,
            };
        }
        return { ok: false, message: res.message };
    }
    return { ok: true, data: res.data };
}

function resolveOpeningPlayersForSides(
    batTeamId: number,
    bowlTeamId: number,
    strikerInput: PlayerSelectionInput,
    nonStrikerInput: PlayerSelectionInput,
    bowlerInput: PlayerSelectionInput,
    sqlite: SqliteAdapter
): MatchRepoResult<{ striker: Player; nonStriker: Player; bowler: Player }> {
    const resolveTeamPlayer = (
        teamId: number,
        input: PlayerSelectionInput,
        roleLabel: string
    ): MatchRepoResult<Player> => {
        if (input.existingPlayerId) {
            const byId = sqlite.getFirstSync(
                'SELECT id, name, team_id, sort_order FROM Players WHERE id = ?',
                input.existingPlayerId
            ) as Player | null;
            if (!byId || byId.team_id !== teamId) {
                return {
                    ok: false,
                    message: `${roleLabel} must belong to the assigned team.`,
                };
            }
            return { ok: true, data: byId };
        }

        const clean = input.name.trim();
        if (!clean) {
            return { ok: false, message: `Enter or select a valid ${roleLabel.toLowerCase()}.` };
        }
        const norm = normalizePlayerName(clean);
        const existingByName = sqlite.getFirstSync(
            'SELECT id, name, team_id, sort_order FROM Players WHERE team_id = ? AND LOWER(TRIM(name)) = ? LIMIT 1',
            teamId,
            norm
        ) as Player | null;
        if (existingByName) {
            return { ok: true, data: existingByName };
        }

        const countRow = sqlite.getFirstSync(
            'SELECT COUNT(*) as cnt FROM Players WHERE team_id = ?',
            teamId
        ) as { cnt: number } | null;
        if ((countRow?.cnt ?? 0) >= MAX_PLAYERS_PER_TEAM) {
            return {
                ok: false,
                message: `Maximum ${MAX_PLAYERS_PER_TEAM} players allowed per team.`,
            };
        }

        const created = getOrCreatePlayer(teamId, clean, sqlite);
        return { ok: true, data: created };
    };

    const sNorm = normalizePlayerName(strikerInput.name);
    const nsNorm = normalizePlayerName(nonStrikerInput.name);
    if (
        (strikerInput.existingPlayerId &&
            nonStrikerInput.existingPlayerId &&
            strikerInput.existingPlayerId === nonStrikerInput.existingPlayerId) ||
        (!strikerInput.existingPlayerId && !nonStrikerInput.existingPlayerId && sNorm && sNorm === nsNorm)
    ) {
        return { ok: false, message: 'Striker and Non-Striker must be different players.' };
    }

    const strikerRes = resolveTeamPlayer(batTeamId, strikerInput, 'Striker');
    if (!strikerRes.ok) return strikerRes;

    const nonStrikerRes = resolveTeamPlayer(batTeamId, nonStrikerInput, 'Non-Striker');
    if (!nonStrikerRes.ok) return nonStrikerRes;

    if (strikerRes.data.id === nonStrikerRes.data.id) {
        return { ok: false, message: 'Striker and Non-Striker must be different players.' };
    }

    const bowlerRes = resolveTeamPlayer(bowlTeamId, bowlerInput, 'Opening Bowler');
    if (!bowlerRes.ok) return bowlerRes;

    return {
        ok: true,
        data: {
            striker: strikerRes.data,
            nonStriker: nonStrikerRes.data,
            bowler: bowlerRes.data,
        },
    };
}

export function createQuickMatch(
    input: CreateQuickMatchInput,
    sqlite: SqliteAdapter = db
): MatchRepoResult<{ matchId: number; homeTeamId: number; awayTeamId: number }> {
    const overs = Number(input.overs);
    if (!Number.isInteger(overs) || overs <= 0) {
        return { ok: false, message: 'Enter a valid number of overs.' };
    }
    if (
        input.hostTeam.existingTeamId &&
        input.visitorTeam.existingTeamId &&
        input.hostTeam.existingTeamId === input.visitorTeam.existingTeamId
    ) {
        return { ok: false, message: 'Host and Visitor cannot be the same team.' };
    }
    if (
        !input.hostTeam.existingTeamId &&
        !input.visitorTeam.existingTeamId &&
        input.hostTeam.name.trim().toLowerCase() === input.visitorTeam.name.trim().toLowerCase()
    ) {
        return { ok: false, message: 'Host and Visitor must be different teams.' };
    }

    const fallbackColor = input.fallbackTeamColor || TEAM_COLOR_SWATCHES[0];

    let outcome!: MatchRepoResult<{ matchId: number; homeTeamId: number; awayTeamId: number }>;
    try {
        runInTransaction(sqlite, () => {
            const hostRes = resolveOrCreateTeamInTx(input.hostTeam, fallbackColor, sqlite);
            if (!hostRes.ok) {
                outcome = hostRes;
                throw new Error('__ABORT_MATCH_TX__');
            }
            const visitorRes = resolveOrCreateTeamInTx(input.visitorTeam, fallbackColor, sqlite);
            if (!visitorRes.ok) {
                outcome = visitorRes;
                throw new Error('__ABORT_MATCH_TX__');
            }
            if (hostRes.data.id === visitorRes.data.id) {
                outcome = { ok: false, message: 'Host and Visitor cannot be the same team.' };
                throw new Error('__ABORT_MATCH_TX__');
            }

            const tossWinnerId = input.tossWinner === 'Host' ? hostRes.data.id : visitorRes.data.id;
            const batTeamId =
                input.optTo === 'Bat'
                    ? tossWinnerId
                    : tossWinnerId === hostRes.data.id
                    ? visitorRes.data.id
                    : hostRes.data.id;
            const bowlTeamId = batTeamId === hostRes.data.id ? visitorRes.data.id : hostRes.data.id;

            const playersRes = resolveOpeningPlayersForSides(
                batTeamId,
                bowlTeamId,
                input.striker,
                input.nonStriker,
                input.bowler,
                sqlite
            );
            if (!playersRes.ok) {
                outcome = playersRes;
                throw new Error('__ABORT_MATCH_TX__');
            }

            const insertRes = sqlite.runSync(
                `INSERT INTO Matches (
                    tournament_id, home_team_id, away_team_id, toss_winner_id, opt_to, overs,
                    status, is_completed, inning1_completed,
                    inning1_striker_id, inning1_non_striker_id, inning1_bowler_id
                ) VALUES (NULL, ?, ?, ?, ?, ?, 'LIVE', 0, 0, ?, ?, ?)`,
                hostRes.data.id,
                visitorRes.data.id,
                tossWinnerId,
                input.optTo,
                overs,
                playersRes.data.striker.id,
                playersRes.data.nonStriker.id,
                playersRes.data.bowler.id
            );

            outcome = {
                ok: true,
                data: {
                    matchId: insertRes.lastInsertRowId,
                    homeTeamId: hostRes.data.id,
                    awayTeamId: visitorRes.data.id,
                },
            };
        });
    } catch (e: any) {
        if (e?.message !== '__ABORT_MATCH_TX__') {
            throw e;
        }
    }

    return outcome;
}

export function createScheduledMatch(
    input: CreateScheduledMatchInput,
    sqlite: SqliteAdapter = db
): MatchRepoResult<Match> {
    if (
        input.homeTeamId !== null &&
        input.awayTeamId !== null &&
        input.homeTeamId === input.awayTeamId
    ) {
        return { ok: false, message: 'A scheduled fixture requires two different teams.' };
    }
    const overs = Number(input.overs);
    if (!Number.isInteger(overs) || overs <= 0) {
        return { ok: false, message: 'Enter a valid number of overs.' };
    }

    if (input.homeTeamId !== null) {
        const homeTeam = sqlite.getFirstSync('SELECT id FROM Teams WHERE id = ?', input.homeTeamId);
        if (!homeTeam) {
            return { ok: false, message: 'Home participating team does not exist.' };
        }
    }
    if (input.awayTeamId !== null) {
        const awayTeam = sqlite.getFirstSync('SELECT id FROM Teams WHERE id = ?', input.awayTeamId);
        if (!awayTeam) {
            return { ok: false, message: 'Away participating team does not exist.' };
        }
    }

    const res = sqlite.runSync(
        `INSERT INTO Matches (
            tournament_id, home_team_id, away_team_id, toss_winner_id, opt_to, overs,
            status, stage, round_number, bracket_position, feeder_home_match_id, feeder_away_match_id,
            is_completed, inning1_completed
        ) VALUES (?, ?, ?, NULL, NULL, ?, 'SCHEDULED', ?, ?, ?, ?, ?, 0, 0)`,
        input.tournamentId ?? null,
        input.homeTeamId,
        input.awayTeamId,
        overs,
        input.stage ?? null,
        input.roundNumber ?? null,
        input.bracketPosition ?? null,
        input.feederHomeMatchId ?? null,
        input.feederAwayMatchId ?? null
    );

    const created = sqlite.getFirstSync(
        'SELECT * FROM Matches WHERE id = ?',
        res.lastInsertRowId
    ) as Match;
    return { ok: true, data: created };
}

export function getMatchSetupContext(
    matchId: number,
    sqlite: SqliteAdapter = db
): MatchSetupContext | null {
    const match = sqlite.getFirstSync('SELECT * FROM Matches WHERE id = ?', matchId) as Match | null;
    if (!match || match.home_team_id === null || match.away_team_id === null) return null;

    const homeTeam = sqlite.getFirstSync(
        'SELECT * FROM Teams WHERE id = ?',
        match.home_team_id
    ) as Team | null;
    const awayTeam = sqlite.getFirstSync(
        'SELECT * FROM Teams WHERE id = ?',
        match.away_team_id
    ) as Team | null;
    if (!homeTeam || !awayTeam) return null;

    const tournamentRow = match.tournament_id
        ? (sqlite.getFirstSync(
              'SELECT name FROM Tournaments WHERE id = ?',
              match.tournament_id
          ) as { name: string } | null)
        : null;

    return {
        match,
        homeTeam,
        awayTeam,
        homeRoster: getTeamRoster(homeTeam.id, sqlite),
        awayRoster: getTeamRoster(awayTeam.id, sqlite),
        tournamentName: tournamentRow?.name ?? null,
    };
}

export function startScheduledMatch(
    input: StartScheduledMatchInput,
    sqlite: SqliteAdapter = db
): MatchRepoResult<Match> {
    let outcome!: MatchRepoResult<Match>;

    try {
        runInTransaction(sqlite, () => {
            const match = sqlite.getFirstSync(
                'SELECT * FROM Matches WHERE id = ?',
                input.matchId
            ) as Match | null;
            if (!match) {
                outcome = { ok: false, message: 'Scheduled match not found.' };
                throw new Error('__ABORT_SETUP_TX__');
            }

            if (match.home_team_id === null || match.away_team_id === null) {
                outcome = {
                    ok: false,
                    message: 'Participants for this fixture are not decided yet (TBD).',
                };
                throw new Error('__ABORT_SETUP_TX__');
            }

            if (match.status === 'COMPLETED' || match.status === 'NO_RESULT' || Boolean(match.is_completed)) {
                outcome = { ok: false, message: 'This match is already completed.' };
                throw new Error('__ABORT_SETUP_TX__');
            }

            if (match.status === 'LIVE' || match.toss_winner_id !== null) {
                outcome = {
                    ok: false,
                    message: 'This match has already started. Resume scoring instead.',
                };
                throw new Error('__ABORT_SETUP_TX__');
            }

            if (
                input.tossWinnerTeamId !== match.home_team_id &&
                input.tossWinnerTeamId !== match.away_team_id
            ) {
                outcome = { ok: false, message: 'Toss winner must be one of the participating teams.' };
                throw new Error('__ABORT_SETUP_TX__');
            }

            const batTeamId =
                input.optTo === 'Bat'
                    ? input.tossWinnerTeamId
                    : input.tossWinnerTeamId === match.home_team_id
                    ? match.away_team_id
                    : match.home_team_id;
            const bowlTeamId =
                batTeamId === match.home_team_id ? match.away_team_id : match.home_team_id;

            const playersRes = resolveOpeningPlayersForSides(
                batTeamId,
                bowlTeamId,
                input.striker,
                input.nonStriker,
                input.bowler,
                sqlite
            );
            if (!playersRes.ok) {
                outcome = playersRes;
                throw new Error('__ABORT_SETUP_TX__');
            }

            sqlite.runSync(
                `UPDATE Matches
                 SET toss_winner_id = ?,
                     opt_to = ?,
                     status = 'LIVE',
                     is_completed = 0,
                     inning1_striker_id = ?,
                     inning1_non_striker_id = ?,
                     inning1_bowler_id = ?
                 WHERE id = ?`,
                input.tossWinnerTeamId,
                input.optTo,
                playersRes.data.striker.id,
                playersRes.data.nonStriker.id,
                playersRes.data.bowler.id,
                input.matchId
            );

            const updated = sqlite.getFirstSync(
                'SELECT * FROM Matches WHERE id = ?',
                input.matchId
            ) as Match;
            if (updated?.tournament_id) {
                syncTournamentStatus(updated.tournament_id, sqlite);
            }
            outcome = { ok: true, data: updated };
        });
    } catch (e: any) {
        if (e?.message !== '__ABORT_SETUP_TX__') {
            throw e;
        }
    }

    return outcome;
}

export function syncTournamentStatus(
    tournamentId: number,
    sqlite: SqliteAdapter = db
): 'Ongoing' | 'Completed' | null {
    const tournament = sqlite.getFirstSync(
        'SELECT * FROM Tournaments WHERE id = ?',
        tournamentId
    ) as Tournament | null;
    if (!tournament) return null;

    const registeredTeams = sqlite.getAllSync(
        `SELECT t.id, t.name, t.logo_color
         FROM TournamentTeams tt
         JOIN Teams t ON t.id = tt.team_id
         WHERE tt.tournament_id = ?
         ORDER BY tt.id ASC`,
        tournamentId
    ) as Team[];

    let matches = sqlite.getAllSync(
        'SELECT * FROM Matches WHERE tournament_id = ? ORDER BY COALESCE(round_number, 0) ASC, COALESCE(bracket_position, 0) ASC, id ASC',
        tournamentId
    ) as Match[];

    const teamIds = new Set<number>(registeredTeams.map((t) => t.id));
    for (const m of matches) {
        if (m.home_team_id !== null) teamIds.add(m.home_team_id);
        if (m.away_team_id !== null) teamIds.add(m.away_team_id);
    }

    const teamsById = new Map<number, Team>();
    if (teamIds.size > 0) {
        const placeholders = Array.from(teamIds).map(() => '?').join(', ');
        const teamRows = sqlite.getAllSync(
            `SELECT id, name, logo_color FROM Teams WHERE id IN (${placeholders})`,
            ...Array.from(teamIds)
        ) as Team[];
        for (const t of teamRows) {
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
    if (matches.length > 0) {
        const matchPlaceholders = matches.map(() => '?').join(', ');
        const allDeliveries = sqlite.getAllSync(
            `SELECT * FROM Deliveries WHERE match_id IN (${matchPlaceholders}) ORDER BY match_id ASC, inning ASC, id ASC`,
            ...matches.map((m) => m.id)
        ) as Delivery[];
        for (const d of allDeliveries) {
            const list = deliveriesByMatch.get(d.match_id) ?? [];
            list.push(d);
            deliveriesByMatch.set(d.match_id, list);
        }
    }

    if (tournament.format === 'KNOCKOUT' && matches.length > 0) {
        matches = reconcileKnockoutMatchesInMemoryAndDb(
            matches,
            teamsById,
            players,
            deliveriesByMatch,
            sqlite
        );
    }

    const derivedMatches = buildTournamentMatchDerivedList(
        matches,
        teamsById,
        players,
        deliveriesByMatch
    );
    const standings = deriveTournamentStandings(tournament, registeredTeams, derivedMatches);
    const progress = deriveTournamentProgress(tournament, derivedMatches, standings);
    const nextStatus: 'Ongoing' | 'Completed' = progress.isConclusive ? 'Completed' : 'Ongoing';

    if (tournament.status !== nextStatus) {
        sqlite.runSync('UPDATE Tournaments SET status = ? WHERE id = ?', nextStatus, tournamentId);
    }
    return nextStatus;
}

export function reconcileKnockoutProgression(
    tournamentId: number,
    sqlite: SqliteAdapter = db
): Match[] {
    const matches = sqlite.getAllSync(
        'SELECT * FROM Matches WHERE tournament_id = ? ORDER BY COALESCE(round_number, 0) ASC, COALESCE(bracket_position, 0) ASC, id ASC',
        tournamentId
    ) as Match[];
    if (matches.length === 0) return matches;

    const teamIds = new Set<number>();
    for (const m of matches) {
        if (m.home_team_id !== null) teamIds.add(m.home_team_id);
        if (m.away_team_id !== null) teamIds.add(m.away_team_id);
    }

    const teamsById = new Map<number, Team>();
    if (teamIds.size > 0) {
        const placeholders = Array.from(teamIds).map(() => '?').join(', ');
        const teamRows = sqlite.getAllSync(
            `SELECT id, name, logo_color FROM Teams WHERE id IN (${placeholders})`,
            ...Array.from(teamIds)
        ) as Team[];
        for (const t of teamRows) {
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
    const matchPlaceholders = matches.map(() => '?').join(', ');
    const allDeliveries = sqlite.getAllSync(
        `SELECT * FROM Deliveries WHERE match_id IN (${matchPlaceholders}) ORDER BY match_id ASC, inning ASC, id ASC`,
        ...matches.map((m) => m.id)
    ) as Delivery[];
    for (const d of allDeliveries) {
        const list = deliveriesByMatch.get(d.match_id) ?? [];
        list.push(d);
        deliveriesByMatch.set(d.match_id, list);
    }

    return reconcileKnockoutMatchesInMemoryAndDb(
        matches,
        teamsById,
        players,
        deliveriesByMatch,
        sqlite
    );
}

function reconcileKnockoutMatchesInMemoryAndDb(
    matches: Match[],
    teamsById: Map<number, Team>,
    players: Player[],
    deliveriesByMatch: Map<number, Delivery[]>,
    sqlite: SqliteAdapter
): Match[] {
    const ordered = [...matches].sort((a, b) => {
        const rDiff = (a.round_number ?? 0) - (b.round_number ?? 0);
        if (rDiff !== 0) return rDiff;
        const pDiff = (a.bracket_position ?? 0) - (b.bracket_position ?? 0);
        if (pDiff !== 0) return pDiff;
        return a.id - b.id;
    });

    const winnerByMatchId = new Map<number, number | null>();
    const reconciled: Match[] = [];

    for (const current of ordered) {
        let updated = current;
        const feederHomeId = current.feeder_home_match_id ?? null;
        const feederAwayId = current.feeder_away_match_id ?? null;

        if (feederHomeId !== null || feederAwayId !== null) {
            const expectedHome =
                feederHomeId !== null
                    ? (winnerByMatchId.get(feederHomeId) ?? null)
                    : current.home_team_id;
            const expectedAway =
                feederAwayId !== null
                    ? (winnerByMatchId.get(feederAwayId) ?? null)
                    : current.away_team_id;

            const hasSlotDiff =
                current.home_team_id !== expectedHome || current.away_team_id !== expectedAway;
            const deliveryCount = (deliveriesByMatch.get(current.id) ?? []).length;
            const isDownstreamProtected =
                deliveryCount > 0 ||
                current.status === 'LIVE' ||
                current.status === 'COMPLETED' ||
                current.status === 'NO_RESULT' ||
                Boolean(current.is_completed) ||
                current.toss_winner_id !== null;

            // Only update unstarted SCHEDULED downstream slots; started LIVE (even 0 deliveries) & finished matches stay untouched.
            if (hasSlotDiff && !isDownstreamProtected) {
                sqlite.runSync(
                    `UPDATE Matches
                     SET home_team_id = ?, away_team_id = ?,
                         toss_winner_id = NULL, opt_to = NULL, status = 'SCHEDULED',
                         is_completed = 0, inning1_completed = 0,
                         inning1_striker_id = NULL, inning1_non_striker_id = NULL, inning1_bowler_id = NULL,
                         inning2_striker_id = NULL, inning2_non_striker_id = NULL, inning2_bowler_id = NULL
                     WHERE id = ?`,
                    expectedHome,
                    expectedAway,
                    current.id
                );
                updated = {
                    ...current,
                    home_team_id: expectedHome,
                    away_team_id: expectedAway,
                    toss_winner_id: null,
                    opt_to: null,
                    status: 'SCHEDULED',
                    is_completed: 0,
                    inning1_completed: 0,
                    inning1_striker_id: null,
                    inning1_non_striker_id: null,
                    inning1_bowler_id: null,
                    inning2_striker_id: null,
                    inning2_non_striker_id: null,
                    inning2_bowler_id: null,
                };
            }
        }

        reconciled.push(updated);

        const derived = buildTournamentMatchDerivedList(
            [updated],
            teamsById,
            players,
            deliveriesByMatch
        )[0];

        const advancedWinner =
            derived &&
            derived.lifecycleStatus === 'COMPLETED' &&
            derived.result?.outcome === 'WIN' &&
            derived.result.winnerTeamId !== null
                ? derived.result.winnerTeamId
                : null;
        winnerByMatchId.set(updated.id, advancedWinner);
    }

    return reconciled;
}

export function syncTournamentStatusForMatch(
    matchId: number,
    sqlite: SqliteAdapter = db
): void {
    const row = sqlite.getFirstSync(
        'SELECT tournament_id FROM Matches WHERE id = ?',
        matchId
    ) as { tournament_id: number | null } | null;
    if (row?.tournament_id) {
        syncTournamentStatus(row.tournament_id, sqlite);
    }
}

export function setMatchLifecycleState(
    matchId: number,
    status: Exclude<MatchLifecycleStatus, 'SCHEDULED'>,
    sqlite: SqliteAdapter = db
): Match | null {
    const completedFlag = status === 'COMPLETED' || status === 'NO_RESULT' ? 1 : 0;
    sqlite.runSync(
        'UPDATE Matches SET status = ?, is_completed = ? WHERE id = ?',
        status,
        completedFlag,
        matchId
    );
    const updated = sqlite.getFirstSync('SELECT * FROM Matches WHERE id = ?', matchId) as Match | null;
    if (updated?.tournament_id) {
        syncTournamentStatus(updated.tournament_id, sqlite);
    }
    return updated;
}
