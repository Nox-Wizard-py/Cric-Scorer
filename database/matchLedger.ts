import { db } from './db';

export interface MatchRow {
    id: number;
    homeName: string;
    awayName: string;
    overs: number;
    is_completed: number;
}

export function fetchMatchesByArchiveState(archived: boolean): MatchRow[] {
    return db.getAllSync(
        `
        SELECT m.id, h.name as homeName, a.name as awayName, m.overs, m.is_completed
        FROM Matches m
        JOIN Teams h ON h.id = m.home_team_id
        JOIN Teams a ON a.id = m.away_team_id
        WHERE COALESCE(m.is_archived, 0) = ?
        ORDER BY m.id DESC
    `,
        archived ? 1 : 0
    ) as MatchRow[];
}

export function setMatchArchived(matchId: number, archived: boolean): void {
    db.runSync('UPDATE Matches SET is_archived = ? WHERE id = ?', archived ? 1 : 0, matchId);
}

export function deleteMatchRecord(matchId: number): void {
    db.runSync('DELETE FROM Deliveries WHERE match_id = ?', matchId);
    db.runSync('DELETE FROM Matches WHERE id = ?', matchId);
}
