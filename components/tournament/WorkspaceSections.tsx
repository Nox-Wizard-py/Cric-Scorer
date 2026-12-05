import React, { createContext, useContext, useMemo, useState } from 'react';
import {
    ActivityIndicator,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { APP_FONT_FAMILY } from '../../constants/colors';
import { useTheme } from '../../constants/theme';
import { Team } from '../../database/types';
import { deriveTeamInitials } from '../../database/teamRepository';
import { TournamentOverview } from '../../database/tournamentRepository';
import { InningsDerivedState, MatchDerivedState } from '../../engine/scoringEngine';
import {
    describeKnockoutFeederSlot,
    formatMatchStageLabel,
    resolveTournamentPoints,
} from '../../engine/tournamentEngine';
import { navigateToTournamentMatch } from '../../utils/tournamentMatchNavigation';
import { AnimatedSegmentedControl } from '../AnimatedSegmentedControl';
import { FixtureCanvas, RoundRobinDiagramMode } from './FixtureCanvas';
import { FixtureDetailsModal } from './FixtureDetailsModal';

export interface TournamentWorkspaceContextValue {
    overview: TournamentOverview | null;
    loading: boolean;
    error: string | null;
    onRefresh: () => void;
}

export const TournamentWorkspaceContext = createContext<TournamentWorkspaceContextValue>({
    overview: null,
    loading: true,
    error: null,
    onRefresh: () => {},
});

function useWorkspaceStateBlock(): {
    bottomPadding: number;
    overview: TournamentOverview | null;
    fallbackView: React.ReactNode | null;
} {
    const insets = useSafeAreaInsets();
    const { theme } = useTheme();
    const { overview, loading, error, onRefresh } = useContext(TournamentWorkspaceContext);
    const bottomPadding = Math.max(insets.bottom, 8) + 96;

    if (loading) {
        return {
            bottomPadding,
            overview: null,
            fallbackView: (
                <View style={[styles.centerWrap, { backgroundColor: theme.background }]}>
                    <ActivityIndicator size="small" color={theme.primary} />
                    <Text style={[styles.loadingText, { color: theme.textSecondary }]}>
                        Loading tournament workspace...
                    </Text>
                </View>
            ),
        };
    }

    if (error) {
        return {
            bottomPadding,
            overview: null,
            fallbackView: (
                <ScrollView
                    style={{ backgroundColor: theme.background }}
                    contentContainerStyle={[styles.scrollContent, { paddingBottom: bottomPadding }]}
                >
                    <View
                        style={[
                            styles.card,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>
                            Unable to load tournament
                        </Text>
                        <Text style={[styles.bodyText, { color: theme.textSecondary }]}>{error}</Text>
                        <TouchableOpacity
                            style={[styles.retryBtn, { backgroundColor: theme.primary }]}
                            onPress={onRefresh}
                            activeOpacity={0.85}
                        >
                            <Text style={[styles.retryText, { color: theme.onPrimary }]}>Retry</Text>
                        </TouchableOpacity>
                    </View>
                </ScrollView>
            ),
        };
    }

    if (!overview) {
        return {
            bottomPadding,
            overview: null,
            fallbackView: (
                <ScrollView
                    style={{ backgroundColor: theme.background }}
                    contentContainerStyle={[styles.scrollContent, { paddingBottom: bottomPadding }]}
                >
                    <View
                        style={[
                            styles.card,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>
                            Tournament record not found
                        </Text>
                        <Text style={[styles.bodyText, { color: theme.textSecondary }]}>
                            Return to Tournaments and select an active or finished competition.
                        </Text>
                    </View>
                </ScrollView>
            ),
        };
    }

    return { bottomPadding, overview, fallbackView: null };
}

function buildTeamMap(teams: Team[]): Map<number, Team> {
    const map = new Map<number, Team>();
    for (const t of teams) {
        map.set(t.id, t);
    }
    return map;
}

/** Section 1: Interactive Tournament Fixture Visualization (Phase 4C + 4D actions). */
export function TournamentFixturesSection() {
    const navigation = useNavigation<any>();
    const { theme } = useTheme();
    const insets = useSafeAreaInsets();
    const { overview, fallbackView } = useWorkspaceStateBlock();
    const [roundRobinMode, setRoundRobinMode] = useState<RoundRobinDiagramMode>('MATRIX');
    const [selectedMatch, setSelectedMatch] = useState<MatchDerivedState | null>(null);

    if (fallbackView || !overview) return <>{fallbackView}</>;

    const { tournament, teams, fixtures, rounds, derivedMatches, progress } = overview;
    const isKnockout = tournament.format === 'KNOCKOUT';
    const isDoubleRoundRobin = tournament.format === 'DOUBLE_ROUND_ROBIN';
    const canvasBottomPad = Math.max(insets.bottom, 8) + 84;
    const conflictIds = new Set(progress.conflictMatchIds ?? []);

    return (
        <View
            style={[
                styles.screenFill,
                styles.fixturesWorkspace,
                { backgroundColor: theme.background, paddingBottom: canvasBottomPad },
            ]}
        >
            {/* Compact Mode Switch / Format Indicator */}
            <View style={styles.fixturesToolbar}>
                {isKnockout ? (
                    <View
                        style={[
                            styles.knockoutModeHeader,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <View style={styles.knockoutModeTitleRow}>
                            <MaterialCommunityIcons
                                name="tournament"
                                size={17}
                                color={theme.primary}
                            />
                            <Text style={[styles.knockoutModeTitle, { color: theme.textPrimary }]}>
                                Elimination Bracket
                            </Text>
                        </View>
                        <Text
                            style={[
                                styles.knockoutModeMeta,
                                styles.tabularNum,
                                { color: theme.textSecondary },
                            ]}
                        >
                            {progress.totalFixtures} matches · {rounds.length} rounds
                        </Text>
                    </View>
                ) : (
                    <AnimatedSegmentedControl
                        options={[{ label: 'Matrix' }, { label: 'Rounds' }]}
                        selectedIndex={roundRobinMode === 'MATRIX' ? 0 : 1}
                        onChange={(idx) => setRoundRobinMode(idx === 0 ? 'MATRIX' : 'ROUNDS')}
                    />
                )}

                {/* Compact Color + Icon Status Legend */}
                <View style={styles.legendRow}>
                    {[
                        {
                            key: 'done',
                            icon: 'check-circle' as const,
                            label: 'Completed',
                            color: theme.primary,
                        },
                        {
                            key: 'live',
                            icon: 'broadcast' as const,
                            label: 'Live',
                            color: theme.primary,
                        },
                        {
                            key: 'sched',
                            icon: 'calendar-clock' as const,
                            label: 'Scheduled',
                            color: theme.textSecondary,
                        },
                        {
                            key: 'alt',
                            icon: isKnockout ? ('alert-circle-outline' as const) : ('equal-box' as const),
                            label: isKnockout ? 'TBD / Blocked' : 'Tie / N/R',
                            color: isKnockout ? theme.danger : theme.warning,
                        },
                    ].map((item) => (
                        <View
                            key={item.key}
                            style={[
                                styles.legendChip,
                                { backgroundColor: theme.surface, borderColor: theme.borderSubtle },
                            ]}
                        >
                            <MaterialCommunityIcons name={item.icon} size={11} color={item.color} />
                            <Text style={[styles.legendChipText, { color: theme.textSecondary }]}>
                                {item.label}
                            </Text>
                        </View>
                    ))}
                </View>
            </View>

            {/* Interactive Zoomable & Pannable Fixture Diagram */}
            <View style={styles.canvasWrap}>
                <FixtureCanvas
                    tournament={tournament}
                    teams={teams}
                    rounds={rounds}
                    derivedMatches={derivedMatches}
                    roundRobinMode={roundRobinMode}
                    onSelectFixture={(matchState) => setSelectedMatch(matchState)}
                />
            </View>

            <FixtureDetailsModal
                visible={selectedMatch !== null}
                matchState={selectedMatch}
                isKnockout={isKnockout}
                totalRoundRobinRounds={rounds.length}
                isDoubleRoundRobin={isDoubleRoundRobin}
                feederHomeText={
                    selectedMatch && isKnockout
                        ? describeKnockoutFeederSlot(selectedMatch.match.feeder_home_match_id, fixtures)
                        : null
                }
                feederAwayText={
                    selectedMatch && isKnockout
                        ? describeKnockoutFeederSlot(selectedMatch.match.feeder_away_match_id, fixtures)
                        : null
                }
                hasConflict={selectedMatch ? conflictIds.has(selectedMatch.match.id) : false}
                onActionPress={(matchState) => navigateToTournamentMatch(navigation, matchState)}
                onClose={() => setSelectedMatch(null)}
            />
        </View>
    );
}

type MatchFilterKey = 'ALL' | 'LIVE' | 'UPCOMING' | 'COMPLETED';

const MATCH_FILTER_OPTIONS: Array<{ key: MatchFilterKey; label: string }> = [
    { key: 'ALL', label: 'All' },
    { key: 'LIVE', label: 'Live' },
    { key: 'UPCOMING', label: 'Upcoming' },
    { key: 'COMPLETED', label: 'Completed' },
];

/** Section 2: Functional Tournament Matches Management & Lifecycle Navigation (Phase 4D). */
export function TournamentMatchesSection() {
    const navigation = useNavigation<any>();
    const { theme } = useTheme();
    const { bottomPadding, overview, fallbackView } = useWorkspaceStateBlock();
    const [filter, setFilter] = useState<MatchFilterKey>('ALL');
    const [inspectedUnresolvedMatch, setInspectedUnresolvedMatch] =
        useState<MatchDerivedState | null>(null);

    const derivedMatches = overview?.derivedMatches ?? [];
    const fixtures = overview?.fixtures ?? [];
    const teams = overview?.teams ?? [];
    const tournament = overview?.tournament;
    const progress = overview?.progress;
    const rounds = overview?.rounds ?? [];

    const isKnockout = tournament?.format === 'KNOCKOUT';
    const isDoubleRoundRobin = tournament?.format === 'DOUBLE_ROUND_ROBIN';
    const teamsById = useMemo(() => buildTeamMap(teams), [teams]);
    const conflictIds = useMemo(
        () => new Set(progress?.conflictMatchIds ?? []),
        [progress?.conflictMatchIds]
    );

    const matchNumberMap = useMemo(() => {
        const map = new Map<number, number>();
        derivedMatches.forEach((m, idx) => map.set(m.match.id, idx + 1));
        return map;
    }, [derivedMatches]);

    const filteredMatches = useMemo(() => {
        if (filter === 'ALL') return derivedMatches;
        if (filter === 'LIVE') {
            return derivedMatches.filter((m) => m.lifecycleStatus === 'LIVE');
        }
        if (filter === 'UPCOMING') {
            return derivedMatches.filter((m) => m.lifecycleStatus === 'SCHEDULED');
        }
        return derivedMatches.filter(
            (m) => m.lifecycleStatus === 'COMPLETED' || m.lifecycleStatus === 'NO_RESULT'
        );
    }, [derivedMatches, filter]);

    const groupedMatches = useMemo(() => {
        const groups: Array<{
            key: string;
            title: string;
            items: MatchDerivedState[];
        }> = [];
        const groupMap = new Map<string, MatchDerivedState[]>();
        const roundRobinLegThreshold =
            isDoubleRoundRobin && rounds.length > 0 ? Math.ceil(rounds.length / 2) : Infinity;

        for (const item of filteredMatches) {
            const roundVal = item.match.round_number ?? 1;
            const stageVal = item.match.stage ?? null;
            const groupKey = isKnockout ? `ko-${roundVal}-${stageVal ?? 'STAGE'}` : `rr-${roundVal}`;

            let bucket = groupMap.get(groupKey);
            if (!bucket) {
                bucket = [];
                groupMap.set(groupKey, bucket);
                let title = isKnockout
                    ? formatMatchStageLabel(stageVal, roundVal)
                    : `Round ${roundVal}`;
                if (!isKnockout && isDoubleRoundRobin) {
                    const legNum = roundVal > roundRobinLegThreshold ? 2 : 1;
                    title = `${title} · Leg ${legNum}`;
                }
                groups.push({ key: groupKey, title, items: bucket });
            }
            bucket.push(item);
        }
        return groups;
    }, [filteredMatches, isDoubleRoundRobin, isKnockout, rounds.length]);

    if (fallbackView || !overview) return <>{fallbackView}</>;

    const resolveSideInfo = (d: MatchDerivedState, side: 'HOME' | 'AWAY') => {
        const teamId = side === 'HOME' ? d.match.home_team_id : d.match.away_team_id;
        if (teamId === null) {
            const feederId =
                side === 'HOME' ? d.match.feeder_home_match_id : d.match.feeder_away_match_id;
            const feederLabel = isKnockout
                ? describeKnockoutFeederSlot(feederId, fixtures)
                : null;
            return {
                teamId: null as number | null,
                name: feederLabel ? `TBD · ${feederLabel}` : 'TBD · Awaiting opponent',
                initials: '?',
                color: null as string | null,
                isTbd: true,
                innings: null as InningsDerivedState | null,
            };
        }

        const teamObj = teamsById.get(teamId);
        const fallbackTeam =
            d.firstBatTeam.id === teamId ? d.firstBatTeam : d.firstBowlTeam;
        const name = teamObj?.name ?? fallbackTeam.name;
        const color = teamObj?.logo_color ?? fallbackTeam.logo_color;

        let innings: InningsDerivedState | null = null;
        if (d.lifecycleStatus !== 'SCHEDULED') {
            if (d.firstBatTeam.id === teamId) {
                if (
                    d.inning1.legalBalls > 0 ||
                    d.inning1.totalRuns > 0 ||
                    d.inning1.wickets > 0 ||
                    Boolean(d.inning2)
                ) {
                    innings = d.inning1;
                }
            } else if (d.firstBowlTeam.id === teamId && d.inning2) {
                if (
                    d.inning2.legalBalls > 0 ||
                    d.inning2.totalRuns > 0 ||
                    d.inning2.wickets > 0 ||
                    d.lifecycleStatus === 'COMPLETED'
                ) {
                    innings = d.inning2;
                }
            }
        }

        return {
            teamId,
            name,
            initials: deriveTeamInitials(name),
            color,
            isTbd: false,
            innings,
        };
    };

    const getMatchStatusBadge = (d: MatchDerivedState) => {
        const isTie = d.lifecycleStatus === 'COMPLETED' && d.result?.outcome === 'TIE';
        const isNR = d.lifecycleStatus === 'NO_RESULT' || d.result?.outcome === 'NO_RESULT';
        const isUnresolved = d.match.home_team_id === null || d.match.away_team_id === null;

        if (isKnockout && (isTie || isNR)) {
            return {
                label: isTie ? 'TIED · BLOCKED' : 'NO RESULT · BLOCKED',
                icon: 'alert-circle-outline' as const,
                bg: theme.dangerContainer,
                fg: theme.onDangerContainer,
            };
        }
        if (d.lifecycleStatus === 'COMPLETED') {
            return {
                label: isTie ? 'TIED' : 'COMPLETED',
                icon: isTie ? ('equal-box' as const) : ('check-circle' as const),
                bg: isTie ? theme.surfaceSubtle : theme.primaryContainer,
                fg: isTie ? theme.textPrimary : theme.onPrimaryContainer,
            };
        }
        if (isNR) {
            return {
                label: 'NO RESULT',
                icon: 'minus-circle-outline' as const,
                bg: theme.dangerContainer,
                fg: theme.onDangerContainer,
            };
        }
        if (d.lifecycleStatus === 'LIVE') {
            return {
                label: 'LIVE',
                icon: 'broadcast' as const,
                bg: theme.primary,
                fg: theme.onPrimary,
            };
        }
        if (isUnresolved) {
            return {
                label: 'AWAITING',
                icon: 'clock-outline' as const,
                bg: theme.surfaceSubtle,
                fg: theme.textSecondary,
            };
        }
        return {
            label: 'SCHEDULED',
            icon: 'calendar-clock' as const,
            bg: theme.surfaceSubtle,
            fg: theme.textSecondary,
        };
    };

    const getEmptyStateCopy = () => {
        if (filter === 'LIVE') {
            return {
                title: 'No live matches right now',
                body: 'Matches currently being scored will appear here.',
            };
        }
        if (filter === 'UPCOMING') {
            return {
                title: 'No upcoming fixtures',
                body: 'All scheduled fixtures for this tournament have started or finished.',
            };
        }
        if (filter === 'COMPLETED') {
            return {
                title: 'No completed matches yet',
                body: 'Finished and No Result tournament matches will appear here.',
            };
        }
        return {
            title: 'No fixtures recorded',
            body: 'Generated fixtures for this tournament will appear here.',
        };
    };

    const selectedFilterIndex = MATCH_FILTER_OPTIONS.findIndex((opt) => opt.key === filter);

    return (
        <View style={[styles.screenFill, { backgroundColor: theme.background }]}>
            <View style={styles.matchesFilterHeader}>
                <AnimatedSegmentedControl
                    compact
                    options={MATCH_FILTER_OPTIONS.map((o) => ({ label: o.label }))}
                    selectedIndex={selectedFilterIndex >= 0 ? selectedFilterIndex : 0}
                    onChange={(idx) => {
                        const chosen = MATCH_FILTER_OPTIONS[idx];
                        if (chosen) setFilter(chosen.key);
                    }}
                />
            </View>

            <ScrollView
                style={styles.screenFill}
                contentContainerStyle={[
                    styles.scrollContent,
                    styles.matchesScrollPadTop,
                    { paddingBottom: bottomPadding },
                ]}
                showsVerticalScrollIndicator={false}
            >
                {groupedMatches.length === 0 ? (
                    <View
                        style={[
                            styles.card,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>
                            {getEmptyStateCopy().title}
                        </Text>
                        <Text style={[styles.bodyText, { color: theme.textSecondary }]}>
                            {getEmptyStateCopy().body}
                        </Text>
                    </View>
                ) : (
                    groupedMatches.map((group) => (
                        <View key={group.key} style={styles.matchGroupWrap}>
                            <View style={styles.matchGroupHeader}>
                                <Text
                                    style={[styles.matchGroupTitle, { color: theme.textSecondary }]}
                                >
                                    {group.title.toUpperCase()}
                                </Text>
                                <Text
                                    style={[
                                        styles.matchGroupCount,
                                        styles.tabularNum,
                                        { color: theme.textPlaceholder },
                                    ]}
                                >
                                    {group.items.length}{' '}
                                    {group.items.length === 1 ? 'match' : 'matches'}
                                </Text>
                            </View>

                            {group.items.map((d) => {
                                const homeInfo = resolveSideInfo(d, 'HOME');
                                const awayInfo = resolveSideInfo(d, 'AWAY');
                                const badge = getMatchStatusBadge(d);
                                const matchNumber = matchNumberMap.get(d.match.id) ?? d.match.id;
                                const isResolvedWinner =
                                    d.lifecycleStatus === 'COMPLETED' &&
                                    d.result?.outcome === 'WIN' &&
                                    d.result.winnerTeamId !== null;
                                const homeWon =
                                    isResolvedWinner && d.result!.winnerTeamId === homeInfo.teamId;
                                const awayWon =
                                    isResolvedWinner && d.result!.winnerTeamId === awayInfo.teamId;
                                const isLive = d.lifecycleStatus === 'LIVE';
                                const isTie =
                                    d.lifecycleStatus === 'COMPLETED' &&
                                    d.result?.outcome === 'TIE';
                                const isNR =
                                    d.lifecycleStatus === 'NO_RESULT' ||
                                    d.result?.outcome === 'NO_RESULT';
                                const hasConflict = conflictIds.has(d.match.id);
                                const isUnresolved = homeInfo.isTbd || awayInfo.isTbd;

                                const liveSituationText = (() => {
                                    if (!isLive) return null;
                                    if (d.activeInning === 2 && d.inning2 && d.inning2.target !== null) {
                                        const needed = Math.max(0, d.inning2.runsNeeded ?? 0);
                                        return `Target ${d.inning2.target} · Need ${needed} off ${d.inning2.ballsRemaining} balls`;
                                    }
                                    return `1st Innings in progress · CRR ${d.inning1.crr}`;
                                })();

                                return (
                                    <TouchableOpacity
                                        key={d.match.id}
                                        onPress={() =>
                                            navigateToTournamentMatch(navigation, d, (unresolved) =>
                                                setInspectedUnresolvedMatch(unresolved)
                                            )
                                        }
                                        activeOpacity={0.82}
                                        accessibilityRole="button"
                                        accessibilityLabel={`Match ${matchNumber}: ${homeInfo.name} versus ${awayInfo.name}, ${badge.label}`}
                                        style={[
                                            styles.card,
                                            styles.matchCardPad,
                                            {
                                                backgroundColor: theme.surface,
                                                borderColor: hasConflict
                                                    ? theme.danger
                                                    : isLive
                                                      ? theme.primary
                                                      : theme.border,
                                                borderWidth: isLive || hasConflict ? 1.5 : 1,
                                            },
                                        ]}
                                    >
                                        <View style={styles.matchTopRow}>
                                            <Text
                                                style={[
                                                    styles.matchCardMeta,
                                                    styles.tabularNum,
                                                    { color: theme.textSecondary },
                                                ]}
                                                numberOfLines={1}
                                            >
                                                M{matchNumber} ·{' '}
                                                {formatMatchStageLabel(
                                                    d.match.stage,
                                                    d.match.round_number
                                                )}{' '}
                                                · {d.match.overs} ov
                                            </Text>
                                            <View
                                                style={[
                                                    styles.pillBadge,
                                                    styles.pillBadgeIconRow,
                                                    { backgroundColor: badge.bg },
                                                ]}
                                            >
                                                <MaterialCommunityIcons
                                                    name={badge.icon}
                                                    size={11}
                                                    color={badge.fg}
                                                />
                                                <Text
                                                    style={[
                                                        styles.pillBadgeText,
                                                        { color: badge.fg },
                                                    ]}
                                                >
                                                    {badge.label}
                                                </Text>
                                            </View>
                                        </View>

                                        {hasConflict && (
                                            <View
                                                style={[
                                                    styles.conflictStrip,
                                                    { backgroundColor: theme.dangerContainer },
                                                ]}
                                            >
                                                <MaterialCommunityIcons
                                                    name="alert-outline"
                                                    size={13}
                                                    color={theme.onDangerContainer}
                                                />
                                                <Text
                                                    style={[
                                                        styles.conflictStripText,
                                                        { color: theme.onDangerContainer },
                                                    ]}
                                                >
                                                    Upstream progression conflict — review feeder result
                                                </Text>
                                            </View>
                                        )}

                                        {/* Team Score / Matchup Rows */}
                                        <View style={styles.matchSidesBlock}>
                                            {[
                                                { info: homeInfo, won: homeWon },
                                                { info: awayInfo, won: awayWon },
                                            ].map((side, sideIdx) => (
                                                <View key={sideIdx} style={styles.matchSideRow}>
                                                    <View
                                                        style={[
                                                            styles.sideSwatch,
                                                            side.info.isTbd
                                                                ? {
                                                                      backgroundColor:
                                                                          theme.surfaceSubtle,
                                                                      borderWidth: 1,
                                                                      borderStyle: 'dashed',
                                                                      borderColor: theme.border,
                                                                  }
                                                                : {
                                                                      backgroundColor:
                                                                          side.info.color ||
                                                                          theme.scoreboxBg,
                                                                  },
                                                        ]}
                                                    >
                                                        <Text
                                                            style={[
                                                                styles.sideSwatchText,
                                                                {
                                                                    color: side.info.isTbd
                                                                        ? theme.textSecondary
                                                                        : theme.onPrimary,
                                                                },
                                                            ]}
                                                        >
                                                            {side.info.initials}
                                                        </Text>
                                                    </View>

                                                    <Text
                                                        style={[
                                                            styles.sideTeamName,
                                                            {
                                                                color: side.info.isTbd
                                                                    ? theme.textSecondary
                                                                    : side.won
                                                                      ? theme.primary
                                                                      : theme.textPrimary,
                                                                fontWeight: side.won ? '800' : '700',
                                                            },
                                                        ]}
                                                        numberOfLines={1}
                                                    >
                                                        {side.info.name}
                                                    </Text>

                                                    {side.won && (
                                                        <MaterialCommunityIcons
                                                            name="trophy-variant-outline"
                                                            size={14}
                                                            color={theme.primary}
                                                        />
                                                    )}

                                                    {side.info.innings ? (
                                                        <Text
                                                            style={[
                                                                styles.sideScoreText,
                                                                styles.tabularNum,
                                                                {
                                                                    color: side.won
                                                                        ? theme.primary
                                                                        : theme.textPrimary,
                                                                },
                                                            ]}
                                                        >
                                                            {side.info.innings.totalRuns}/
                                                            {side.info.innings.wickets}{' '}
                                                            <Text
                                                                style={{
                                                                    color: theme.textSecondary,
                                                                    fontWeight: '600',
                                                                }}
                                                            >
                                                                ({side.info.innings.oversDisplay})
                                                            </Text>
                                                        </Text>
                                                    ) : (
                                                        <Text
                                                            style={[
                                                                styles.sideEmptyScore,
                                                                { color: theme.textPlaceholder },
                                                            ]}
                                                        >
                                                            {d.lifecycleStatus === 'SCHEDULED'
                                                                ? 'Yet to bat'
                                                                : '—'}
                                                        </Text>
                                                    )}
                                                </View>
                                            ))}
                                        </View>

                                        {/* Footer Situation / Result + Action Hint */}
                                        <View
                                            style={[
                                                styles.matchCardFooter,
                                                { borderTopColor: theme.borderSubtle },
                                            ]}
                                        >
                                            <Text
                                                style={[
                                                    styles.matchFooterText,
                                                    {
                                                        color:
                                                            isKnockout && (isTie || isNR)
                                                                ? theme.danger
                                                                : d.result?.outcome === 'WIN' ||
                                                                    isLive
                                                                  ? theme.primary
                                                                  : theme.textSecondary,
                                                    },
                                                ]}
                                                numberOfLines={2}
                                            >
                                                {isKnockout && isTie
                                                    ? 'Match Tied — winner advancement blocked until resolved'
                                                    : isKnockout && isNR
                                                      ? 'No Result — winner advancement blocked until resolved'
                                                      : d.result?.outcome === 'WIN'
                                                        ? `${d.result.winner} won ${d.result.margin}`
                                                        : isTie
                                                          ? 'Match Tied'
                                                          : isNR
                                                            ? 'No Result'
                                                            : liveSituationText
                                                              ? liveSituationText
                                                              : isUnresolved
                                                                ? 'Awaiting feeder winner · Tap to inspect'
                                                                : 'Tap to preview squads & start match'}
                                            </Text>
                                            <MaterialCommunityIcons
                                                name="chevron-right"
                                                size={18}
                                                color={theme.textPlaceholder}
                                            />
                                        </View>
                                    </TouchableOpacity>
                                );
                            })}
                        </View>
                    ))
                )}
            </ScrollView>

            <FixtureDetailsModal
                visible={inspectedUnresolvedMatch !== null}
                matchState={inspectedUnresolvedMatch}
                isKnockout={Boolean(isKnockout)}
                totalRoundRobinRounds={rounds.length}
                isDoubleRoundRobin={Boolean(isDoubleRoundRobin)}
                feederHomeText={
                    inspectedUnresolvedMatch && isKnockout
                        ? describeKnockoutFeederSlot(
                              inspectedUnresolvedMatch.match.feeder_home_match_id,
                              fixtures
                          )
                        : null
                }
                feederAwayText={
                    inspectedUnresolvedMatch && isKnockout
                        ? describeKnockoutFeederSlot(
                              inspectedUnresolvedMatch.match.feeder_away_match_id,
                              fixtures
                          )
                        : null
                }
                hasConflict={
                    inspectedUnresolvedMatch
                        ? conflictIds.has(inspectedUnresolvedMatch.match.id)
                        : false
                }
                onActionPress={(m) => navigateToTournamentMatch(navigation, m)}
                onClose={() => setInspectedUnresolvedMatch(null)}
            />
        </View>
    );
}

/** Section 3: Standings Preview (Round Robin Table or Knockout Progression Statuses). */
export function TournamentTableSection() {
    const { theme } = useTheme();
    const { bottomPadding, overview, fallbackView } = useWorkspaceStateBlock();
    if (fallbackView || !overview) return <>{fallbackView}</>;

    const { standings, knockoutStatuses, tournament } = overview;

    if (tournament.format === 'KNOCKOUT') {
        return (
            <ScrollView
                style={[styles.screenFill, { backgroundColor: theme.background }]}
                contentContainerStyle={[styles.scrollContent, { paddingBottom: bottomPadding }]}
                showsVerticalScrollIndicator={false}
            >
                <View
                    style={[
                        styles.tableCard,
                        { backgroundColor: theme.surface, borderColor: theme.border },
                    ]}
                >
                    <View
                        style={[
                            styles.tableHeaderRow,
                            { backgroundColor: theme.surfaceSubtle, borderBottomColor: theme.border },
                        ]}
                    >
                        <Text
                            style={[
                                styles.colSeed,
                                styles.headerColText,
                                { color: theme.textSecondary },
                            ]}
                        >
                            SEED
                        </Text>
                        <Text
                            style={[
                                styles.colTeam,
                                styles.headerColText,
                                { color: theme.textSecondary },
                            ]}
                        >
                            TEAM
                        </Text>
                        <Text
                            style={[
                                styles.colKnockoutStatus,
                                styles.headerColText,
                                { color: theme.textSecondary },
                            ]}
                        >
                            PROGRESSION
                        </Text>
                    </View>

                    {knockoutStatuses.map((row, idx) => {
                        const isChamp = row.status === 'CHAMPION';
                        const isBlocked = row.status === 'BLOCKED';
                        const isEliminated = row.status === 'ELIMINATED';
                        const pillBg = isChamp
                            ? theme.primary
                            : isBlocked
                              ? theme.dangerContainer
                              : isEliminated
                                ? theme.surfaceSubtle
                                : theme.primaryContainer;
                        const pillFg = isChamp
                            ? theme.onPrimary
                            : isBlocked
                              ? theme.onDangerContainer
                              : isEliminated
                                ? theme.textSecondary
                                : theme.onPrimaryContainer;

                        return (
                            <View
                                key={row.teamId}
                                style={[
                                    styles.tableDataRow,
                                    idx < knockoutStatuses.length - 1 && {
                                        borderBottomWidth: 1,
                                        borderBottomColor: theme.borderSubtle,
                                    },
                                ]}
                            >
                                <Text
                                    style={[
                                        styles.colSeed,
                                        styles.tabularNum,
                                        styles.cellText,
                                        { color: theme.textSecondary },
                                    ]}
                                >
                                    #{row.seed}
                                </Text>
                                <Text
                                    style={[
                                        styles.colTeam,
                                        styles.teamCellText,
                                        {
                                            color: isEliminated
                                                ? theme.textSecondary
                                                : theme.textPrimary,
                                        },
                                    ]}
                                    numberOfLines={1}
                                >
                                    {row.teamName}
                                </Text>
                                <View style={[styles.knockoutStatusPill, { backgroundColor: pillBg }]}>
                                    <Text
                                        style={[styles.knockoutStatusText, { color: pillFg }]}
                                        numberOfLines={1}
                                    >
                                        {row.statusLabel}
                                    </Text>
                                </View>
                            </View>
                        );
                    })}
                </View>

                <Text style={[styles.pointsFootnote, { color: theme.textSecondary }]}>
                    Knockout rule: Winners advance automatically to the next round. Ties and No Results pause progression until resolved.
                </Text>
            </ScrollView>
        );
    }

    const pts = resolveTournamentPoints(tournament);

    return (
        <ScrollView
            style={[styles.screenFill, { backgroundColor: theme.background }]}
            contentContainerStyle={[styles.scrollContent, { paddingBottom: bottomPadding }]}
            showsVerticalScrollIndicator={false}
        >
            <View
                style={[
                    styles.tableCard,
                    { backgroundColor: theme.surface, borderColor: theme.border },
                ]}
            >
                <View
                    style={[
                        styles.tableHeaderRow,
                        { backgroundColor: theme.surfaceSubtle, borderBottomColor: theme.border },
                    ]}
                >
                    <Text style={[styles.colPos, styles.headerColText, { color: theme.textSecondary }]}>
                        #
                    </Text>
                    <Text style={[styles.colTeam, styles.headerColText, { color: theme.textSecondary }]}>
                        TEAM
                    </Text>
                    <Text style={[styles.colNum, styles.headerColText, { color: theme.textSecondary }]}>
                        P
                    </Text>
                    <Text style={[styles.colNum, styles.headerColText, { color: theme.textSecondary }]}>
                        W
                    </Text>
                    <Text style={[styles.colNum, styles.headerColText, { color: theme.textSecondary }]}>
                        L
                    </Text>
                    <Text style={[styles.colPts, styles.headerColText, { color: theme.textSecondary }]}>
                        PTS
                    </Text>
                    <Text style={[styles.colNrr, styles.headerColText, { color: theme.textSecondary }]}>
                        NRR
                    </Text>
                </View>

                {standings.map((row, idx) => (
                    <View
                        key={row.teamId}
                        style={[
                            styles.tableDataRow,
                            idx < standings.length - 1 && {
                                borderBottomWidth: 1,
                                borderBottomColor: theme.borderSubtle,
                            },
                        ]}
                    >
                        <Text
                            style={[
                                styles.colPos,
                                styles.tabularNum,
                                styles.cellText,
                                { color: theme.textSecondary },
                            ]}
                        >
                            {row.rank}
                        </Text>
                        <Text
                            style={[styles.colTeam, styles.teamCellText, { color: theme.textPrimary }]}
                            numberOfLines={1}
                        >
                            {row.teamName}
                        </Text>
                        <Text
                            style={[
                                styles.colNum,
                                styles.tabularNum,
                                styles.cellText,
                                { color: theme.textSecondary },
                            ]}
                        >
                            {row.matchesPlayed}
                        </Text>
                        <Text
                            style={[
                                styles.colNum,
                                styles.tabularNum,
                                styles.cellText,
                                { color: theme.textPrimary },
                            ]}
                        >
                            {row.wins}
                        </Text>
                        <Text
                            style={[
                                styles.colNum,
                                styles.tabularNum,
                                styles.cellText,
                                { color: theme.textSecondary },
                            ]}
                        >
                            {row.losses}
                        </Text>
                        <Text
                            style={[
                                styles.colPts,
                                styles.tabularNum,
                                styles.ptsCellText,
                                { color: theme.primary },
                            ]}
                        >
                            {row.points}
                        </Text>
                        <Text
                            style={[
                                styles.colNrr,
                                styles.tabularNum,
                                styles.cellText,
                                { color: theme.textPrimary },
                            ]}
                        >
                            {row.netRunRateDisplay}
                        </Text>
                    </View>
                ))}
            </View>

            <Text style={[styles.pointsFootnote, styles.tabularNum, { color: theme.textSecondary }]}>
                Points rule: Win {pts.win} · Loss {pts.loss} · Tie {pts.tie} · No Result {pts.noResult}
            </Text>
        </ScrollView>
    );
}

/** Section 4: Stats Destination (Batting / Bowling structure without fabricated numbers). */
export function TournamentStatsSection() {
    const { theme } = useTheme();
    const { bottomPadding, overview, fallbackView } = useWorkspaceStateBlock();
    const [statCategory, setStatCategory] = useState<'Batting' | 'Bowling'>('Batting');

    if (fallbackView || !overview) return <>{fallbackView}</>;

    return (
        <ScrollView
            style={[styles.screenFill, { backgroundColor: theme.background }]}
            contentContainerStyle={[styles.scrollContent, { paddingBottom: bottomPadding }]}
            showsVerticalScrollIndicator={false}
        >
            <AnimatedSegmentedControl
                options={[{ label: 'Batting' }, { label: 'Bowling' }]}
                selectedIndex={statCategory === 'Batting' ? 0 : 1}
                onChange={(idx) => setStatCategory(idx === 0 ? 'Batting' : 'Bowling')}
            />

            <View
                style={[
                    styles.card,
                    { backgroundColor: theme.surface, borderColor: theme.border },
                ]}
            >
                <View style={[styles.iconBox, { backgroundColor: theme.primaryContainer }]}>
                    <MaterialCommunityIcons name="chart-bar" size={26} color={theme.primary} />
                </View>
                <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>
                    {statCategory === 'Batting'
                        ? 'Tournament Batting Leaderboards'
                        : 'Tournament Bowling Leaderboards'}
                </Text>
                <Text style={[styles.bodyText, { color: theme.textSecondary }]}>
                    {statCategory === 'Batting'
                        ? 'Tournament-wide batting statistics (runs, strike rates, boundaries) are not available yet and will appear here in the Statistics milestone.'
                        : 'Tournament-wide bowling statistics (wickets, economy rates, best spells) are not available yet and will appear here in the Statistics milestone.'}
                </Text>
            </View>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    screenFill: {
        flex: 1,
    },
    tabularNum: {
        fontVariant: ['tabular-nums'],
    },
    centerWrap: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        padding: 20,
    },
    loadingText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '600',
    },
    scrollContent: {
        padding: 16,
        gap: 12,
    },
    card: {
        borderRadius: 12,
        borderWidth: 1,
        padding: 14,
        gap: 10,
    },
    sectionEyebrow: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 0.7,
    },
    cardTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 16,
        fontWeight: '800',
    },
    bodyText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        lineHeight: 19,
        fontWeight: '500',
    },
    retryBtn: {
        marginTop: 4,
        minHeight: 46,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 16,
        alignSelf: 'flex-start',
    },
    retryText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '800',
    },
    metricsRow: {
        flexDirection: 'row',
        gap: 8,
    },
    metricBox: {
        flex: 1,
        borderRadius: 10,
        borderWidth: 1,
        padding: 10,
        gap: 2,
    },
    metricLabel: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 10,
        fontWeight: '800',
        letterSpacing: 0.6,
    },
    metricValue: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 18,
        fontWeight: '900',
    },
    breakdownRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    countChip: {
        borderRadius: 999,
        paddingHorizontal: 10,
        paddingVertical: 5,
    },
    countChipText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
    },
    roundHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    roundTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        fontWeight: '800',
    },
    byeLabel: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '600',
    },
    roundFixturesList: {
        gap: 2,
    },
    fixtureLine: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 7,
        gap: 8,
    },
    fixtureMatchup: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        fontWeight: '700',
        flex: 1,
    },
    fixtureOrderText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '700',
    },
    infoBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 10,
        borderWidth: 1,
        padding: 12,
        gap: 10,
    },
    infoBannerText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        lineHeight: 17,
        fontWeight: '600',
        flex: 1,
    },
    matchTopRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
    },
    matchTitleCol: {
        flex: 1,
        gap: 2,
    },
    matchSubtext: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '600',
    },
    pillBadge: {
        borderRadius: 6,
        paddingHorizontal: 8,
        paddingVertical: 4,
    },
    pillBadgeText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 10,
        fontWeight: '800',
        letterSpacing: 0.4,
    },
    scoreLine: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '600',
    },
    resultLine: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
    },
    tableCard: {
        borderRadius: 12,
        borderWidth: 1,
        overflow: 'hidden',
    },
    tableHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 12,
        paddingVertical: 9,
        borderBottomWidth: 1,
    },
    tableDataRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 12,
        paddingVertical: 11,
    },
    headerColText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 10,
        fontWeight: '800',
        letterSpacing: 0.5,
    },
    colPos: {
        width: 22,
    },
    colTeam: {
        flex: 1,
        paddingRight: 6,
    },
    colNum: {
        width: 28,
        textAlign: 'right',
    },
    colPts: {
        width: 34,
        textAlign: 'right',
    },
    colNrr: {
        width: 56,
        textAlign: 'right',
    },
    cellText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '600',
    },
    teamCellText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '700',
    },
    ptsCellText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '900',
    },
    pointsFootnote: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '600',
        paddingHorizontal: 4,
    },
    iconBox: {
        width: 44,
        height: 44,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    fixturesWorkspace: {
        paddingTop: 10,
        paddingHorizontal: 14,
        gap: 10,
    },
    fixturesToolbar: {
        gap: 8,
    },
    knockoutModeHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        borderRadius: 12,
        borderWidth: 1,
        paddingHorizontal: 12,
        paddingVertical: 10,
        gap: 8,
    },
    knockoutModeTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
    },
    knockoutModeTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13.5,
        fontWeight: '800',
    },
    knockoutModeMeta: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11.5,
        fontWeight: '700',
    },
    legendRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 6,
    },
    legendChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        borderRadius: 999,
        borderWidth: 1,
        paddingHorizontal: 8,
        paddingVertical: 3.5,
    },
    legendChipText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 10.5,
        fontWeight: '700',
    },
    canvasWrap: {
        flex: 1,
    },
    colSeed: {
        width: 42,
    },
    colKnockoutStatus: {
        minWidth: 110,
        textAlign: 'right',
    },
    knockoutStatusPill: {
        borderRadius: 7,
        paddingHorizontal: 9,
        paddingVertical: 4,
        maxWidth: 155,
    },
    knockoutStatusText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
    },
    matchesFilterHeader: {
        paddingHorizontal: 16,
        paddingTop: 12,
        paddingBottom: 6,
    },
    matchesScrollPadTop: {
        paddingTop: 6,
    },
    matchGroupWrap: {
        gap: 8,
    },
    matchGroupHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 2,
        paddingTop: 2,
    },
    matchGroupTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11.5,
        fontWeight: '800',
        letterSpacing: 0.7,
    },
    matchGroupCount: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '700',
    },
    matchCardPad: {
        padding: 13,
        gap: 9,
    },
    matchCardMeta: {
        flex: 1,
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11.5,
        fontWeight: '700',
    },
    pillBadgeIconRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    conflictStrip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        borderRadius: 8,
        paddingHorizontal: 9,
        paddingVertical: 6,
    },
    conflictStripText: {
        flex: 1,
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11.5,
        fontWeight: '700',
    },
    matchSidesBlock: {
        gap: 7,
    },
    matchSideRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    sideSwatch: {
        width: 26,
        height: 26,
        borderRadius: 7,
        alignItems: 'center',
        justifyContent: 'center',
    },
    sideSwatchText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 10,
        fontWeight: '800',
    },
    sideTeamName: {
        flex: 1,
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
    },
    sideScoreText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        fontWeight: '800',
    },
    sideEmptyScore: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11.5,
        fontWeight: '600',
    },
    matchCardFooter: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: 8,
        borderTopWidth: 1,
        gap: 8,
    },
    matchFooterText: {
        flex: 1,
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '700',
    },
});
