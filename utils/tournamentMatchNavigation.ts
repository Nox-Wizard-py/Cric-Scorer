import { MatchDerivedState } from '../engine/scoringEngine';

export type TournamentMatchNavTarget =
    | {
          kind: 'SCHEDULED_PREVIEW';
          screen: 'ScheduledMatchSetup';
          params: { matchId: number; tournamentId: number | null; initialStep: 'preview' };
          actionLabel: string;
      }
    | {
          kind: 'LIVE_SCORING';
          screen: 'Scoring';
          params: { matchId: number; tournamentId: number | null };
          actionLabel: string;
      }
    | {
          kind: 'SCORECARD';
          screen: 'Scorecard';
          params: { matchId: number };
          actionLabel: string;
      }
    | {
          kind: 'UNRESOLVED_INFO';
          screen: null;
          params: null;
          actionLabel: null;
      };

export function resolveTournamentMatchTarget(
    matchState: Pick<MatchDerivedState, 'match' | 'lifecycleStatus'>
): TournamentMatchNavTarget {
    const { match, lifecycleStatus } = matchState;

    if (lifecycleStatus === 'COMPLETED') {
        return {
            kind: 'SCORECARD',
            screen: 'Scorecard',
            params: { matchId: match.id },
            actionLabel: 'View Scorecard',
        };
    }

    if (lifecycleStatus === 'NO_RESULT') {
        return {
            kind: 'SCORECARD',
            screen: 'Scorecard',
            params: { matchId: match.id },
            actionLabel: 'View Match Summary',
        };
    }

    if (lifecycleStatus === 'LIVE') {
        return {
            kind: 'LIVE_SCORING',
            screen: 'Scoring',
            params: { matchId: match.id, tournamentId: match.tournament_id ?? null },
            actionLabel: 'Resume Scoring',
        };
    }

    if (match.home_team_id !== null && match.away_team_id !== null) {
        return {
            kind: 'SCHEDULED_PREVIEW',
            screen: 'ScheduledMatchSetup',
            params: {
                matchId: match.id,
                tournamentId: match.tournament_id ?? null,
                initialStep: 'preview',
            },
            actionLabel: 'View & Start Match',
        };
    }

    return {
        kind: 'UNRESOLVED_INFO',
        screen: null,
        params: null,
        actionLabel: null,
    };
}

export function navigateToTournamentMatch(
    navigation: { navigate: (screen: string, params?: any) => void },
    matchState: MatchDerivedState,
    onUnresolved?: (matchState: MatchDerivedState) => void
): TournamentMatchNavTarget {
    const target = resolveTournamentMatchTarget(matchState);
    if (target.screen === null) {
        onUnresolved?.(matchState);
        return target;
    }
    navigation.navigate(target.screen, target.params);
    return target;
}
