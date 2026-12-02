import React, { createContext, useContext, useState } from 'react';
import {
    ActivityIndicator,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { APP_FONT_FAMILY } from '../../constants/colors';
import { useTheme } from '../../constants/theme';
import { Team } from '../../database/types';
import { TournamentOverview } from '../../database/tournamentRepository';
import { MatchDerivedState } from '../../engine/scoringEngine';
import {
    formatMatchStageLabel,
    resolveTournamentPoints,
} from '../../engine/tournamentEngine';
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

/** Section 1: Interactive Tournament Fixture Visualization (Phase 4C). */
export function TournamentFixturesSection() {
    const { theme } = useTheme();
    const insets = useSafeAreaInsets();
    const { overview, fallbackView } = useWorkspaceStateBlock();
    const [roundRobinMode, setRoundRobinMode] = useState<RoundRobinDiagramMode>('MATRIX');
    const [selectedMatch, setSelectedMatch] = useState<MatchDerivedState | null>(null);

    if (fallbackView || !overview) return <>{fallbackView}</>;

    const { tournament, teams, rounds, derivedMatches, progress } = overview;
    const isKnockout = tournament.format === 'KNOCKOUT';
    const isDoubleRoundRobin = tournament.format === 'DOUBLE_ROUND_ROBIN';
    const canvasBottomPad = Math.max(insets.bottom, 8) + 84;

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
                onClose={() => setSelectedMatch(null)}
            />
        </View>
    );
}

/** Section 2: Matches Overview (Phase 4B read-only summary; full cards/routing in Phase 4D). */
export function TournamentMatchesSection() {
    const { theme } = useTheme();
    const { bottomPadding, overview, fallbackView } = useWorkspaceStateBlock();
    if (fallbackView || !overview) return <>{fallbackView}</>;

    const { derivedMatches, teams } = overview;
    const teamsById = buildTeamMap(teams);

    const statusBadge = (status: string) => {
        if (status === 'COMPLETED') {
            return {
                label: 'FINAL',
                bg: theme.primaryContainer,
                fg: theme.onPrimaryContainer,
            };
        }
        if (status === 'NO_RESULT') {
            return {
                label: 'NO RESULT',
                bg: theme.dangerContainer,
                fg: theme.onDangerContainer,
            };
        }
        if (status === 'LIVE') {
            return {
                label: 'LIVE',
                bg: theme.primaryContainer,
                fg: theme.primary,
            };
        }
        return {
            label: 'SCHEDULED',
            bg: theme.surfaceSubtle,
            fg: theme.textSecondary,
        };
    };

    return (
        <ScrollView
            style={[styles.screenFill, { backgroundColor: theme.background }]}
            contentContainerStyle={[styles.scrollContent, { paddingBottom: bottomPadding }]}
            showsVerticalScrollIndicator={false}
        >
            {derivedMatches.length === 0 ? (
                <View
                    style={[
                        styles.card,
                        { backgroundColor: theme.surface, borderColor: theme.border },
                    ]}
                >
                    <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>
                        No fixtures recorded
                    </Text>
                    <Text style={[styles.bodyText, { color: theme.textSecondary }]}>
                        Generated fixtures for this tournament will appear here.
                    </Text>
                </View>
            ) : (
                derivedMatches.map((d) => {
                    const home =
                        d.match.home_team_id !== null
                            ? teamsById.get(d.match.home_team_id)?.name ??
                              (d.firstBatTeam.id === d.match.home_team_id
                                  ? d.firstBatTeam.name
                                  : d.firstBowlTeam.name)
                            : 'TBD';
                    const away =
                        d.match.away_team_id !== null
                            ? teamsById.get(d.match.away_team_id)?.name ??
                              (d.firstBatTeam.id === d.match.away_team_id
                                  ? d.firstBatTeam.name
                                  : d.firstBowlTeam.name)
                            : 'TBD';
                    const badge = statusBadge(d.lifecycleStatus);
                    const hasScore =
                        d.lifecycleStatus !== 'SCHEDULED' &&
                        (d.inning1.legalBalls > 0 ||
                            d.inning1.totalRuns > 0 ||
                            Boolean(d.inning2));

                    return (
                        <View
                            key={d.match.id}
                            style={[
                                styles.card,
                                { backgroundColor: theme.surface, borderColor: theme.border },
                            ]}
                        >
                            <View style={styles.matchTopRow}>
                                <View style={styles.matchTitleCol}>
                                    <Text
                                        style={[styles.fixtureMatchup, { color: theme.textPrimary }]}
                                        numberOfLines={1}
                                    >
                                        {home} vs {away}
                                    </Text>
                                    <Text
                                        style={[
                                            styles.matchSubtext,
                                            styles.tabularNum,
                                            { color: theme.textSecondary },
                                        ]}
                                    >
                                        {formatMatchStageLabel(d.match.stage, d.match.round_number)} ·{' '}
                                        {d.match.overs} ov
                                    </Text>
                                </View>
                                <View style={[styles.pillBadge, { backgroundColor: badge.bg }]}>
                                    <Text style={[styles.pillBadgeText, { color: badge.fg }]}>
                                        {badge.label}
                                    </Text>
                                </View>
                            </View>

                            {hasScore && (
                                <Text
                                    style={[
                                        styles.scoreLine,
                                        styles.tabularNum,
                                        { color: theme.textSecondary },
                                    ]}
                                >
                                    {d.firstBatTeam.name}: {d.inning1.totalRuns}/{d.inning1.wickets} (
                                    {d.inning1.oversDisplay})
                                    {d.inning2
                                        ? `  ·  ${d.firstBowlTeam.name}: ${d.inning2.totalRuns}/${d.inning2.wickets} (${d.inning2.oversDisplay})`
                                        : ''}
                                </Text>
                            )}

                            {d.result && (
                                <Text style={[styles.resultLine, { color: theme.primary }]}>
                                    {d.result.isNoResult
                                        ? 'No Result'
                                        : d.result.isTie
                                        ? 'Match Tied'
                                        : `${d.result.winner} won ${d.result.margin}`}
                                </Text>
                            )}
                        </View>
                    );
                })
            )}
        </ScrollView>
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
});
