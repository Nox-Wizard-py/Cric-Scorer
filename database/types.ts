export type TournamentFormat =
    | 'SINGLE_ROUND_ROBIN'
    | 'DOUBLE_ROUND_ROBIN'
    | 'KNOCKOUT'
    | 'LEAGUE_PLAYOFFS'
    | 'GROUP_KNOCKOUT';

export interface Tournament {
    id: number;
    name: string;
    status: 'Ongoing' | 'Completed';
    format?: string | null;
    overs_per_innings?: number | null;
    points_win?: number | null;
    points_loss?: number | null;
    points_tie?: number | null;
    points_no_result?: number | null;
    created_at: string;
}

export interface TournamentTeam {
    id: number;
    tournament_id: number;
    team_id: number;
    group_name?: string | null;
    created_at?: string;
}

export type MatchLifecycleStatus = 'SCHEDULED' | 'LIVE' | 'COMPLETED' | 'NO_RESULT';

export interface Team {
    id: number;
    name: string;
    logo_color: string;
}

export interface Player {
    id: number;
    name: string;
    team_id: number;
    sort_order?: number | null;
}

export interface Match {
    id: number;
    tournament_id: number | null;
    home_team_id: number | null;
    away_team_id: number | null;
    toss_winner_id: number | null;
    opt_to: 'Bat' | 'Bowl' | null;
    overs: number;
    status?: MatchLifecycleStatus | null;
    stage?: string | null;
    round_number?: number | null;
    bracket_position?: number | null;
    feeder_home_match_id?: number | null;
    feeder_away_match_id?: number | null;
    is_completed: number | boolean;
    is_archived?: number;
    inning1_completed?: number;
    inning1_striker_id?: number | null;
    inning1_non_striker_id?: number | null;
    inning1_bowler_id?: number | null;
    inning2_striker_id?: number | null;
    inning2_non_striker_id?: number | null;
    inning2_bowler_id?: number | null;
    created_at: string;
}

export interface Delivery {
    id: number;
    match_id: number;
    inning: 1 | 2 | number;
    over_number: number;
    ball_number: number;
    batsman_id: number;
    non_striker_id: number;
    bowler_id: number;
    runs: number;
    extras_type: 'WD' | 'NB' | 'LB' | 'B' | null;
    extras_runs: number;
    is_wicket: number | boolean;
    wicket_type: string | null;
    player_out_id: number | null;
    fielder_id?: number | null;
    next_batsman_id?: number | null;
}
