import { db } from './db';
import { getOrCreatePlayer, normalizePlayerName } from './playerIdentity';
import { Delivery, Match, Player, Team } from './types';
import { deriveMatchState } from '../engine/scoringEngine';

export interface SqliteAdapter {
    getAllSync: (sql: string, ...params: any[]) => any[];
    getFirstSync: (sql: string, ...params: any[]) => any;
    runSync: (sql: string, ...params: any[]) => { lastInsertRowId: number; changes?: number };
    execSync: (sql: string) => void;
    withTransactionSync?: (fn: () => void) => void;
}

export const TEAM_COLOR_SWATCHES = [
    '#162B40',
    '#00B48A',
    '#2563EB',
    '#D97706',
    '#C92A2A',
    '#7C3AED',
    '#0F766E',
    '#334155',
] as const;

export interface TeamWithStats extends Team {
    playerCount: number;
    matchCount: number;
}

export interface TeamRosterOverview {
    team: Team;
    players: Player[];
    matchCount: number;
    winCount: number;
}

export type RepoResult<T> =
    | { ok: true; data: T }
    | { ok: false; reason: 'invalid' | 'duplicate' | 'blocked' | 'not_found'; message: string; existingTeam?: Team };

export const normalizeTeamName = (name: string): string => name.trim().toLowerCase();

export function deriveTeamInitials(name: string): string {
    const clean = name.trim();
    if (!clean) return 'TM';
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length === 1) {
        const w = words[0];
        if (w.length <= 3) return w.toUpperCase();
        return w.slice(0, 2).toUpperCase();
    }
    return words
        .slice(0, 3)
        .map((w) => w[0])
        .join('')
        .toUpperCase();
}

export function derivePlayerInitials(name: string): string {
    const clean = name.trim();
    if (!clean) return 'PL';
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length === 1) {
        return words[0].slice(0, 2).toUpperCase();
    }
    return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
}

const txDepth = new WeakMap<object, number>();

export function runInTransaction(sqlite: SqliteAdapter, fn: () => void): void {
    const depth = txDepth.get(sqlite) ?? 0;
    if (depth > 0) {
        const sp = `sp_${depth}`;
        sqlite.execSync(`SAVEPOINT ${sp}`);
        txDepth.set(sqlite, depth + 1);
        try {
            fn();
            sqlite.execSync(`RELEASE SAVEPOINT ${sp}`);
        } catch (e) {
            try {
                sqlite.execSync(`ROLLBACK TO SAVEPOINT ${sp}`);
                sqlite.execSync(`RELEASE SAVEPOINT ${sp}`);
            } catch {}
            throw e;
        } finally {
            txDepth.set(sqlite, depth);
        }
        return;
    }

    txDepth.set(sqlite, 1);
    try {
        if (sqlite.withTransactionSync) {
            sqlite.withTransactionSync(fn);
            return;
        }
        sqlite.execSync('BEGIN');
        try {
            fn();
            sqlite.execSync('COMMIT');
        } catch (e) {
            sqlite.execSync('ROLLBACK');
            throw e;
        }
    } finally {
        txDepth.set(sqlite, 0);
    }
}

export function getTeamsWithStats(sqlite: SqliteAdapter = db): TeamWithStats[] {
    return sqlite.getAllSync(`
        SELECT
            t.id,
            t.name,
            t.logo_color,
            (SELECT COUNT(*) FROM Players p WHERE p.team_id = t.id) as playerCount,
            (SELECT COUNT(*) FROM Matches m WHERE m.home_team_id = t.id OR m.away_team_id = t.id) as matchCount
        FROM Teams t
        ORDER BY t.id DESC
    `) as TeamWithStats[];
}

export function searchTeamsByName(teams: TeamWithStats[], query: string): TeamWithStats[] {
    const norm = normalizeTeamName(query);
    if (!norm) return teams;
    return teams.filter((t) => normalizeTeamName(t.name).includes(norm));
}

export function findTeamByNormalizedName(
    rawName: string,
    excludeTeamId?: number,
    sqlite: SqliteAdapter = db
): Team | null {
    const norm = normalizeTeamName(rawName);
    if (!norm) return null;
    if (excludeTeamId !== undefined) {
        return sqlite.getFirstSync(
            'SELECT id, name, logo_color FROM Teams WHERE LOWER(TRIM(name)) = ? AND id != ? LIMIT 1',
            norm,
            excludeTeamId
        ) as Team | null;
    }
    return sqlite.getFirstSync(
        'SELECT id, name, logo_color FROM Teams WHERE LOWER(TRIM(name)) = ? LIMIT 1',
        norm
    ) as Team | null;
}

export function createTeam(
    rawName: string,
    logoColor: string = TEAM_COLOR_SWATCHES[0],
    sqlite: SqliteAdapter = db
): RepoResult<Team> {
    const cleanName = rawName.trim();
    if (!cleanName) {
        return { ok: false, reason: 'invalid', message: 'Enter a valid team name.' };
    }

    let result!: RepoResult<Team>;
    runInTransaction(sqlite, () => {
        const existing = findTeamByNormalizedName(cleanName, undefined, sqlite);
        if (existing) {
            result = {
                ok: false,
                reason: 'duplicate',
                message: `Team "${existing.name}" already exists.`,
                existingTeam: existing,
            };
            return;
        }

        const color = logoColor || TEAM_COLOR_SWATCHES[0];
        const res = sqlite.runSync('INSERT INTO Teams (name, logo_color) VALUES (?, ?)', cleanName, color);
        result = {
            ok: true,
            data: {
                id: res.lastInsertRowId,
                name: cleanName,
                logo_color: color,
            },
        };
    });
    return result;
}

export function renameTeam(
    teamId: number,
    rawName: string,
    sqlite: SqliteAdapter = db
): RepoResult<Team> {
    const cleanName = rawName.trim();
    if (!cleanName) {
        return { ok: false, reason: 'invalid', message: 'Team name cannot be empty.' };
    }

    let result!: RepoResult<Team>;
    runInTransaction(sqlite, () => {
        const existing = sqlite.getFirstSync(
            'SELECT id, name, logo_color FROM Teams WHERE id = ?',
            teamId
        ) as Team | null;
        if (!existing) {
            result = { ok: false, reason: 'not_found', message: 'Team not found.' };
            return;
        }
        const duplicate = findTeamByNormalizedName(cleanName, teamId, sqlite);
        if (duplicate) {
            result = {
                ok: false,
                reason: 'duplicate',
                message: `Another team named "${duplicate.name}" already exists.`,
                existingTeam: duplicate,
            };
            return;
        }

        sqlite.runSync('UPDATE Teams SET name = ? WHERE id = ?', cleanName, teamId);
        result = {
            ok: true,
            data: { ...existing, name: cleanName },
        };
    });
    return result;
}

export function updateTeamColor(
    teamId: number,
    color: string,
    sqlite: SqliteAdapter = db
): RepoResult<Team> {
    const existing = sqlite.getFirstSync(
        'SELECT id, name, logo_color FROM Teams WHERE id = ?',
        teamId
    ) as Team | null;
    if (!existing) {
        return { ok: false, reason: 'not_found', message: 'Team not found.' };
    }
    sqlite.runSync('UPDATE Teams SET logo_color = ? WHERE id = ?', color, teamId);
    return { ok: true, data: { ...existing, logo_color: color } };
}

export function isPlayerReferencedInHistory(
    playerId: number,
    sqlite: SqliteAdapter = db
): boolean {
    const delRef = sqlite.getFirstSync(
        `SELECT id FROM Deliveries
         WHERE batsman_id = ? OR non_striker_id = ? OR bowler_id = ?
            OR player_out_id = ? OR fielder_id = ? OR next_batsman_id = ?
         LIMIT 1`,
        playerId,
        playerId,
        playerId,
        playerId,
        playerId,
        playerId
    );
    if (delRef) return true;

    const matchRef = sqlite.getFirstSync(
        `SELECT id FROM Matches
         WHERE inning1_striker_id = ? OR inning1_non_striker_id = ? OR inning1_bowler_id = ?
            OR inning2_striker_id = ? OR inning2_non_striker_id = ? OR inning2_bowler_id = ?
         LIMIT 1`,
        playerId,
        playerId,
        playerId,
        playerId,
        playerId,
        playerId
    );
    return Boolean(matchRef);
}

export function deleteTeamIfSafe(
    teamId: number,
    sqlite: SqliteAdapter = db
): RepoResult<{ deletedId: number }> {
    const existing = sqlite.getFirstSync('SELECT id, name FROM Teams WHERE id = ?', teamId) as Team | null;
    if (!existing) {
        return { ok: false, reason: 'not_found', message: 'Team not found.' };
    }

    const tournamentRef = sqlite.getFirstSync(
        'SELECT COUNT(*) as cnt FROM TournamentTeams WHERE team_id = ?',
        teamId
    ) as { cnt: number } | null;
    const tCount = tournamentRef?.cnt ?? 0;
    if (tCount > 0) {
        return {
            ok: false,
            reason: 'blocked',
            message: `Cannot delete "${existing.name}" because it is registered in ${tCount} tournament${
                tCount === 1 ? '' : 's'
            }.`,
        };
    }

    const matchRef = sqlite.getFirstSync(
        `SELECT COUNT(*) as cnt FROM Matches
         WHERE home_team_id = ? OR away_team_id = ? OR toss_winner_id = ?`,
        teamId,
        teamId,
        teamId
    ) as { cnt: number } | null;

    const count = matchRef?.cnt ?? 0;
    if (count > 0) {
        return {
            ok: false,
            reason: 'blocked',
            message: `Cannot delete "${existing.name}" because it is linked to ${count} recorded match${
                count === 1 ? '' : 'es'
            }.`,
        };
    }

    const roster = sqlite.getAllSync(
        'SELECT id FROM Players WHERE team_id = ?',
        teamId
    ) as Array<{ id: number }>;
    for (const p of roster) {
        if (isPlayerReferencedInHistory(p.id, sqlite)) {
            return {
                ok: false,
                reason: 'blocked',
                message: `Cannot delete "${existing.name}" because one or more players appear in recorded match deliveries.`,
            };
        }
    }

    runInTransaction(sqlite, () => {
        sqlite.runSync('DELETE FROM Players WHERE team_id = ?', teamId);
        sqlite.runSync('DELETE FROM Teams WHERE id = ?', teamId);
    });

    return { ok: true, data: { deletedId: teamId } };
}

export function getTeamRoster(teamId: number, sqlite: SqliteAdapter = db): Player[] {
    return sqlite.getAllSync(
        `SELECT id, name, team_id, sort_order
         FROM Players
         WHERE team_id = ?
         ORDER BY COALESCE(sort_order, id) ASC, id ASC`,
        teamId
    ) as Player[];
}

export function getTeamRosterOverview(
    teamId: number,
    sqlite: SqliteAdapter = db
): TeamRosterOverview | null {
    const team = sqlite.getFirstSync(
        'SELECT id, name, logo_color FROM Teams WHERE id = ?',
        teamId
    ) as Team | null;
    if (!team) return null;

    const players = getTeamRoster(teamId, sqlite);
    const teamMatches = sqlite.getAllSync(
        'SELECT * FROM Matches WHERE home_team_id = ? OR away_team_id = ? ORDER BY id DESC',
        teamId,
        teamId
    ) as Match[];

    let winCount = 0;
    for (const m of teamMatches) {
        if (!m.is_completed || m.status === 'NO_RESULT' || m.status === 'SCHEDULED') continue;
        if (m.home_team_id === null || m.away_team_id === null) continue;
        const homeTeam = sqlite.getFirstSync('SELECT * FROM Teams WHERE id = ?', m.home_team_id) as Team | null;
        const awayTeam = sqlite.getFirstSync('SELECT * FROM Teams WHERE id = ?', m.away_team_id) as Team | null;
        if (!homeTeam || !awayTeam) continue;

        const matchPlayers = sqlite.getAllSync(
            'SELECT * FROM Players WHERE team_id IN (?, ?) ORDER BY id ASC',
            homeTeam.id,
            awayTeam.id
        ) as Player[];
        const deliveries = sqlite.getAllSync(
            'SELECT * FROM Deliveries WHERE match_id = ? ORDER BY inning ASC, id ASC',
            m.id
        ) as Delivery[];

        const derived = deriveMatchState({
            match: m,
            homeTeam,
            awayTeam,
            players: matchPlayers,
            deliveries,
        });

        if (derived.result && derived.result.winnerTeamId === teamId) {
            winCount += 1;
        }
    }

    return {
        team,
        players,
        matchCount: teamMatches.length,
        winCount,
    };
}

export function addPlayerToTeam(
    teamId: number,
    rawName: string,
    sqlite: SqliteAdapter = db
): RepoResult<Player> {
    const cleanName = rawName.trim();
    if (!cleanName) {
        return { ok: false, reason: 'invalid', message: 'Enter a valid player name.' };
    }
    const normalized = normalizePlayerName(cleanName);

    let result!: RepoResult<Player>;
    runInTransaction(sqlite, () => {
        const existing = sqlite.getFirstSync(
            'SELECT id, name, team_id, sort_order FROM Players WHERE team_id = ? AND LOWER(TRIM(name)) = ? LIMIT 1',
            teamId,
            normalized
        ) as Player | null;
        if (existing) {
            result = {
                ok: false,
                reason: 'duplicate',
                message: `"${existing.name}" is already in this squad.`,
            };
            return;
        }

        const created = getOrCreatePlayer(teamId, cleanName, sqlite);
        result = { ok: true, data: created };
    });
    return result;
}

export function renamePlayerInTeam(
    teamId: number,
    playerId: number,
    rawName: string,
    sqlite: SqliteAdapter = db
): RepoResult<Player> {
    const cleanName = rawName.trim();
    if (!cleanName) {
        return { ok: false, reason: 'invalid', message: 'Player name cannot be empty.' };
    }

    let result!: RepoResult<Player>;
    runInTransaction(sqlite, () => {
        const existing = sqlite.getFirstSync(
            'SELECT id, name, team_id, sort_order FROM Players WHERE id = ? AND team_id = ?',
            playerId,
            teamId
        ) as Player | null;
        if (!existing) {
            result = { ok: false, reason: 'not_found', message: 'Player not found in this squad.' };
            return;
        }

        const normalized = normalizePlayerName(cleanName);
        const duplicate = sqlite.getFirstSync(
            'SELECT id, name FROM Players WHERE team_id = ? AND LOWER(TRIM(name)) = ? AND id != ? LIMIT 1',
            teamId,
            normalized,
            playerId
        ) as { id: number; name: string } | null;
        if (duplicate) {
            result = {
                ok: false,
                reason: 'duplicate',
                message: `Another player named "${duplicate.name}" is already in this squad.`,
            };
            return;
        }

        sqlite.runSync('UPDATE Players SET name = ? WHERE id = ? AND team_id = ?', cleanName, playerId, teamId);
        result = { ok: true, data: { ...existing, name: cleanName } };
    });
    return result;
}

export function removePlayerIfSafe(
    teamId: number,
    playerId: number,
    sqlite: SqliteAdapter = db
): RepoResult<{ deletedId: number }> {
    const existing = sqlite.getFirstSync(
        'SELECT id, name FROM Players WHERE id = ? AND team_id = ?',
        playerId,
        teamId
    ) as Player | null;
    if (!existing) {
        return { ok: false, reason: 'not_found', message: 'Player not found.' };
    }

    if (isPlayerReferencedInHistory(playerId, sqlite)) {
        return {
            ok: false,
            reason: 'blocked',
            message: `Cannot remove "${existing.name}" because they are referenced in historical match deliveries or lineups.`,
        };
    }

    runInTransaction(sqlite, () => {
        sqlite.runSync('DELETE FROM Players WHERE id = ? AND team_id = ?', playerId, teamId);
        const remaining = sqlite.getAllSync(
            'SELECT id FROM Players WHERE team_id = ? ORDER BY COALESCE(sort_order, id) ASC, id ASC',
            teamId
        ) as Array<{ id: number }>;
        remaining.forEach((p, idx) => {
            sqlite.runSync(
                'UPDATE Players SET sort_order = ? WHERE id = ? AND team_id = ?',
                idx + 1,
                p.id,
                teamId
            );
        });
    });

    return { ok: true, data: { deletedId: playerId } };
}

export function reorderTeamPlayers(
    teamId: number,
    orderedPlayerIds: number[],
    sqlite: SqliteAdapter = db
): RepoResult<Player[]> {
    const current = getTeamRoster(teamId, sqlite);
    const currentIds = new Set(current.map((p) => p.id));
    if (
        orderedPlayerIds.length !== current.length ||
        orderedPlayerIds.some((id) => !currentIds.has(id))
    ) {
        return { ok: false, reason: 'invalid', message: 'Player order mismatch.' };
    }

    runInTransaction(sqlite, () => {
        orderedPlayerIds.forEach((id, idx) => {
            sqlite.runSync(
                'UPDATE Players SET sort_order = ? WHERE id = ? AND team_id = ?',
                idx + 1,
                id,
                teamId
            );
        });
    });

    return { ok: true, data: getTeamRoster(teamId, sqlite) };
}
