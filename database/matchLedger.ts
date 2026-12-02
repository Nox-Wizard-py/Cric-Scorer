import { db } from './db';
import { SqliteAdapter, runInTransaction } from './teamRepository';
import { MatchLifecycleStatus } from './types';

export interface MatchRow {
    id: number;
    homeName: string;
    awayName: string;
    overs: number;
    is_completed: number;
    status?: MatchLifecycleStatus | null;
    tournament_id?: number | null;
}

export type DeleteMatchResult =
    | { ok: true; deletedId: number }
    | { ok: false; reason: 'not_found' | 'tournament_fixture'; message: string };

export function fetchMatchesByArchiveState(
    archived: boolean,
    sqlite: SqliteAdapter = db
): MatchRow[] {
    return sqlite.getAllSync(
        `
        SELECT m.id, COALESCE(h.name, 'TBD') as homeName, COALESCE(a.name, 'TBD') as awayName, m.overs, m.is_completed, m.status, m.tournament_id
        FROM Matches m
        LEFT JOIN Teams h ON h.id = m.home_team_id
        LEFT JOIN Teams a ON a.id = m.away_team_id
        WHERE COALESCE(m.is_archived, 0) = ?
        ORDER BY m.id DESC
    `,
        archived ? 1 : 0
    ) as MatchRow[];
}

export function setMatchArchived(
    matchId: number,
    archived: boolean,
    sqlite: SqliteAdapter = db
): void {
    sqlite.runSync('UPDATE Matches SET is_archived = ? WHERE id = ?', archived ? 1 : 0, matchId);
}

export function deleteMatchRecord(
    matchId: number,
    sqlite: SqliteAdapter = db
): DeleteMatchResult {
    const existing = sqlite.getFirstSync(
        'SELECT id, tournament_id FROM Matches WHERE id = ?',
        matchId
    ) as { id: number; tournament_id: number | null } | null;

    if (!existing) {
        return {
            ok: false,
            reason: 'not_found',
            message: 'Match record could not be found.',
        };
    }

    if (existing.tournament_id !== null && existing.tournament_id !== undefined) {
        return {
            ok: false,
            reason: 'tournament_fixture',
            message:
                'Tournament fixtures cannot be permanently deleted from History or Archive. You can archive or restore them instead.',
        };
    }

    runInTransaction(sqlite, () => {
        sqlite.runSync('DELETE FROM Deliveries WHERE match_id = ?', matchId);
        sqlite.runSync('DELETE FROM Matches WHERE id = ?', matchId);
    });

    return { ok: true, deletedId: matchId };
}
