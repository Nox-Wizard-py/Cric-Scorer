import { db } from './db';
import { Player } from './types';

export interface PlayerIdentityDb {
    getFirstSync: (sql: string, ...params: any[]) => any;
    runSync: (sql: string, ...params: any[]) => { lastInsertRowId: number };
}

export const normalizePlayerName = (name: string): string => name.trim().toLowerCase();

/**
 * Resolves or creates a team-scoped player record by normalized name (`trim().toLowerCase()`).
 * Newly created players are appended to the bottom of their team's squad (`MAX(sort_order) + 1`).
 */
export function getOrCreatePlayer(
    teamId: number,
    rawName: string,
    sqlite: PlayerIdentityDb = db
): Player {
    const cleanName = rawName.trim();
    const normalized = normalizePlayerName(cleanName);
    if (!cleanName) {
        throw new Error('Player name cannot be empty');
    }

    const existing = sqlite.getFirstSync(
        'SELECT id, name, team_id, sort_order FROM Players WHERE team_id = ? AND LOWER(TRIM(name)) = ? LIMIT 1',
        teamId,
        normalized
    ) as Player | null;

    if (existing) {
        return existing;
    }

    const maxRow = sqlite.getFirstSync(
        'SELECT COALESCE(MAX(sort_order), 0) as maxOrder FROM Players WHERE team_id = ?',
        teamId
    ) as { maxOrder: number } | null;
    const nextOrder = (maxRow?.maxOrder ?? 0) + 1;

    const res = sqlite.runSync(
        'INSERT INTO Players (name, team_id, sort_order) VALUES (?, ?, ?)',
        cleanName,
        teamId,
        nextOrder
    );
    return {
        id: res.lastInsertRowId,
        name: cleanName,
        team_id: teamId,
        sort_order: nextOrder,
    };
}
