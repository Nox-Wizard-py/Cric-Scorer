import React, { useCallback, useMemo, useState } from 'react';
import {
    LayoutChangeEvent,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as ScreenOrientation from 'expo-screen-orientation';
import { db } from '../database/db';
import { Delivery, Match, Player, Team } from '../database/types';
import {
    InningsDerivedState,
    MatchDerivedState,
    OverBreakdown,
    deriveMatchState,
} from '../engine/scoringEngine';
import { ScreenWrapper } from '../components/ScreenWrapper';
import { APP_FONT_FAMILY } from '../constants/colors';
import { useTheme } from '../constants/theme';

const DOT_SIZE = 7;
const DOT_GAP = 3;
const DOT_STACK_BOTTOM_GAP = 4;
const Y_AXIS_COL_WIDTH = 38;
const X_LABEL_HEIGHT = 24;
const Y_AXIS_STEP = 2;
const WICKET_DOT_COLOR = '#EF4444';

const dotStackHeight = (wickets: number): number =>
    wickets > 0 ? wickets * DOT_SIZE + (wickets - 1) * DOT_GAP + DOT_STACK_BOTTOM_GAP : 0;

export default function GraphScreen() {
    const route = useRoute<any>();
    const navigation = useNavigation<any>();
    const insets = useSafeAreaInsets();
    const { theme } = useTheme();
    const { matchId } = route.params || {};

    const [matchState, setMatchState] = useState<MatchDerivedState | null>(null);
    const [selectedInning, setSelectedInning] = useState<1 | 2>(1);
    const [plotAreaSize, setPlotAreaSize] = useState<{ width: number; height: number }>({
        width: 0,
        height: 0,
    });

    // Lock to Landscape while focused; cleanly restore Portrait on blur / back / unmount
    useFocusEffect(
        useCallback(() => {
            ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});

            if (matchId) {
                const match = db.getFirstSync('SELECT * FROM Matches WHERE id = ?', matchId) as Match | null;
                if (match) {
                    const homeTeam = db.getFirstSync(
                        'SELECT * FROM Teams WHERE id = ?',
                        match.home_team_id
                    ) as Team;
                    const awayTeam = db.getFirstSync(
                        'SELECT * FROM Teams WHERE id = ?',
                        match.away_team_id
                    ) as Team;
                    const players = db.getAllSync(
                        'SELECT * FROM Players WHERE team_id IN (?, ?) ORDER BY id ASC',
                        homeTeam.id,
                        awayTeam.id
                    ) as Player[];
                    const deliveries = db.getAllSync(
                        'SELECT * FROM Deliveries WHERE match_id = ? ORDER BY inning ASC, id ASC',
                        matchId
                    ) as Delivery[];

                    const derived = deriveMatchState({ match, homeTeam, awayTeam, players, deliveries });
                    setMatchState(derived);
                    setSelectedInning(derived.activeInning);
                }
            }

            const unsubBeforeRemove = navigation.addListener('beforeRemove', () => {
                ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(
                    () => {}
                );
            });

            return () => {
                unsubBeforeRemove();
                ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(
                    () => {}
                );
            };
        }, [matchId, navigation])
    );

    const handleBack = () => {
        ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
        navigation.goBack();
    };

    const selectedInnings: InningsDerivedState | null = useMemo(() => {
        if (!matchState) return null;
        return selectedInning === 2 ? matchState.inning2 : matchState.inning1;
    }, [matchState, selectedInning]);

    const selectedTeamName = useMemo(() => {
        if (!matchState) return selectedInning === 2 ? 'Team B' : 'Team A';
        return selectedInning === 2 ? matchState.firstBowlTeam.name : matchState.firstBatTeam.name;
    }, [matchState, selectedInning]);

    const handlePlotLayout = (e: LayoutChangeEvent) => {
        const { width, height } = e.nativeEvent.layout;
        if (width > 0 && height > 0) {
            setPlotAreaSize({ width, height });
        }
    };

    const chartMetrics = useMemo(() => {
        const overs = selectedInnings?.oversHistory ?? [];
        const maxOvers = matchState?.match.overs || 16;
        const totalSlots = Math.max(maxOvers, overs.length);
        const oversByNum = new Map<number, OverBreakdown>();
        for (const ov of overs) {
            oversByNum.set(ov.overNumber, ov);
        }

        const maxOverRuns = overs.reduce((acc, ov) => Math.max(acc, ov.runs), 0);
        const step = Y_AXIS_STEP;
        let yMax = Math.max(step * 4, Math.ceil((maxOverRuns + 2) / step) * step);

        const usablePlotHeight = Math.max(80, plotAreaSize.height - X_LABEL_HEIGHT - 8);
        // Ensure bars + stacked wicket dots never clip above plotHeight
        for (let guard = 0; guard < 20; guard++) {
            const fitsAll = overs.every((ov) => {
                const barPx = (ov.runs / yMax) * usablePlotHeight;
                return barPx + dotStackHeight(ov.wickets) <= usablePlotHeight - 2;
            });
            if (fitsAll) break;
            yMax += step;
        }

        const ticks: number[] = [];
        for (let t = 0; t <= yMax; t += step) {
            ticks.push(t);
        }

        const availableWidth = Math.max(240, plotAreaSize.width);
        const needsScroll = totalSlots > 20;
        const columnWidth = needsScroll
            ? Math.max(26, availableWidth / 20)
            : availableWidth / Math.max(1, totalSlots);

        return {
            totalSlots,
            oversByNum,
            yMax,
            ticks,
            usablePlotHeight,
            needsScroll,
            columnWidth,
            contentWidth: needsScroll ? columnWidth * totalSlots : availableWidth,
        };
    }, [selectedInnings, matchState, plotAreaSize]);

    const inningsNotStarted =
        selectedInning === 2 &&
        (!selectedInnings || (matchState?.inning2?.oversHistory.length ?? 0) === 0);

    return (
        <ScreenWrapper noPadding edges={['top']}>
            {/* Compact Landscape Header */}
            <View
                style={[
                    styles.headerBar,
                    {
                        backgroundColor: theme.headerBg,
                        borderBottomColor: theme.primary,
                        paddingLeft: Math.max(insets.left, 12),
                        paddingRight: Math.max(insets.right, 12),
                    },
                ]}
            >
                <TouchableOpacity
                    onPress={handleBack}
                    style={styles.backBtn}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel="Go back"
                >
                    <MaterialCommunityIcons name="arrow-left" size={22} color={theme.headerText} />
                </TouchableOpacity>

                <Text style={[styles.headerTitle, { color: theme.headerText }]} numberOfLines={1}>
                    Manhattan Graph
                </Text>

                {/* Team 1 / Team 2 Segmented Toggle */}
                <View style={[styles.teamToggle, { backgroundColor: theme.headerSubtle }]}>
                    {([1, 2] as const).map((inn) => {
                        const label = matchState
                            ? inn === 1
                                ? matchState.firstBatTeam.name
                                : matchState.firstBowlTeam.name
                            : inn === 1
                            ? 'Team A'
                            : 'Team B';
                        const active = selectedInning === inn;
                        return (
                            <TouchableOpacity
                                key={inn}
                                onPress={() => setSelectedInning(inn)}
                                style={[
                                    styles.teamToggleBtn,
                                    { backgroundColor: active ? theme.primary : 'transparent' },
                                ]}
                                activeOpacity={0.8}
                                accessibilityRole="tab"
                                accessibilityState={{ selected: active }}
                            >
                                <Text
                                    style={[
                                        styles.teamToggleText,
                                        { color: active ? theme.onPrimary : theme.headerMuted },
                                    ]}
                                    numberOfLines={1}
                                >
                                    {label}
                                </Text>
                            </TouchableOpacity>
                        );
                    })}
                </View>
            </View>

            {/* Team Summary Strip */}
            <View
                style={[
                    styles.summaryStrip,
                    {
                        backgroundColor: theme.surface,
                        borderBottomColor: theme.border,
                        paddingLeft: Math.max(insets.left, 14),
                        paddingRight: Math.max(insets.right, 14),
                    },
                ]}
            >
                <View style={styles.summaryLeft}>
                    <View style={[styles.battingBadge, { backgroundColor: theme.primaryContainer }]}>
                        <Text style={[styles.battingBadgeText, { color: theme.onPrimaryContainer }]}>
                            {selectedTeamName} BATTING
                        </Text>
                    </View>

                    <View style={styles.legendRow}>
                        <View style={styles.legendItem}>
                            <View style={[styles.legendBarSwatch, { backgroundColor: theme.primary }]} />
                            <Text style={[styles.legendText, { color: theme.textSecondary }]}>Runs</Text>
                        </View>
                        <View style={styles.legendItem}>
                            <View style={[styles.legendDotSwatch, { backgroundColor: WICKET_DOT_COLOR }]} />
                            <Text style={[styles.legendText, { color: theme.textSecondary }]}>Wicket</Text>
                        </View>
                    </View>
                </View>

                <View style={[styles.scorePill, { backgroundColor: theme.scoreboxBg }]}>
                    <Text style={[styles.scorePillText, styles.tabularNum, { color: theme.scoreboxText }]}>
                        {selectedInnings
                            ? `${selectedInnings.totalRuns} / ${selectedInnings.wickets}`
                            : '0 / 0'}{' '}
                        <Text style={{ color: theme.scoreAccent }}>
                            · {selectedInnings?.oversDisplay ?? '0.0'} OV
                        </Text>
                    </Text>
                </View>
            </View>

            {/* Runs-per-Over Chart Canvas */}
            <View
                style={[
                    styles.chartOuter,
                    {
                        backgroundColor: theme.background,
                        paddingLeft: Math.max(insets.left, 12),
                        paddingRight: Math.max(insets.right, 12),
                        paddingBottom: Math.max(insets.bottom, 8),
                    },
                ]}
            >
                <View
                    style={[
                        styles.chartCard,
                        { backgroundColor: theme.surface, borderColor: theme.border },
                    ]}
                >
                    {inningsNotStarted ? (
                        <View style={styles.emptyWrap}>
                            <MaterialCommunityIcons
                                name="chart-bar"
                                size={36}
                                color={theme.textPlaceholder}
                            />
                            <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
                                Innings not started yet
                            </Text>
                            <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
                                {selectedTeamName}&apos;s overs will appear here once the 2nd innings begins.
                            </Text>
                        </View>
                    ) : (
                        <View style={styles.chartInner}>
                            {/* Top-left Y-Axis title */}
                            <View style={styles.axisTopRow}>
                                <Text style={[styles.axisTitle, { color: theme.textSecondary }]}>Runs</Text>
                            </View>

                            {/* Y-axis ticks + scrollable/fit Bars area */}
                            <View style={styles.chartBodyRow}>
                                {/* Y-Axis Column */}
                                <View style={[styles.yAxisCol, { width: Y_AXIS_COL_WIDTH }]}>
                                    <View
                                        style={[
                                            styles.yTicksContainer,
                                            { height: chartMetrics.usablePlotHeight },
                                        ]}
                                    >
                                        {chartMetrics.ticks.map((tick) => {
                                            const bottomPx =
                                                (tick / chartMetrics.yMax) * chartMetrics.usablePlotHeight;
                                            return (
                                                <Text
                                                    key={tick}
                                                    style={[
                                                        styles.yTickLabel,
                                                        styles.tabularNum,
                                                        {
                                                            color: theme.textSecondary,
                                                            bottom: bottomPx - 6,
                                                            fontSize: chartMetrics.ticks.length > 13 ? 9 : 10,
                                                        },
                                                    ]}
                                                >
                                                    {tick}
                                                </Text>
                                            );
                                        })}
                                    </View>
                                    <View style={styles.xCornerLabel}>
                                        <Text style={[styles.axisTitle, { color: theme.textSecondary }]}>
                                            Overs
                                        </Text>
                                    </View>
                                </View>

                                {/* Plot + X-Axis Column */}
                                <View style={styles.plotFlexCol} onLayout={handlePlotLayout}>
                                    {plotAreaSize.height > 0 && (
                                        <ScrollView
                                            horizontal
                                            scrollEnabled={chartMetrics.needsScroll}
                                            showsHorizontalScrollIndicator={chartMetrics.needsScroll}
                                            contentContainerStyle={{
                                                width: chartMetrics.contentWidth,
                                            }}
                                        >
                                            <View style={{ width: chartMetrics.contentWidth }}>
                                                {/* Horizontal Gridlines & Vertical Bars */}
                                                <View
                                                    style={[
                                                        styles.plotStage,
                                                        {
                                                            height: chartMetrics.usablePlotHeight,
                                                            borderBottomColor: theme.border,
                                                            borderLeftColor: theme.border,
                                                        },
                                                    ]}
                                                >
                                                    {/* Gridlines */}
                                                    {chartMetrics.ticks.map((tick) => {
                                                        if (tick === 0) return null;
                                                        const bottomPx =
                                                            (tick / chartMetrics.yMax) *
                                                            chartMetrics.usablePlotHeight;
                                                        return (
                                                            <View
                                                                key={tick}
                                                                pointerEvents="none"
                                                                style={[
                                                                    styles.gridLine,
                                                                    {
                                                                        bottom: bottomPx,
                                                                        borderBottomColor: theme.borderSubtle,
                                                                    },
                                                                ]}
                                                            />
                                                        );
                                                    })}

                                                    {/* Over Columns */}
                                                    <View style={styles.barsRow}>
                                                        {Array.from(
                                                            { length: chartMetrics.totalSlots },
                                                            (_, idx) => {
                                                                const ovNum = idx + 1;
                                                                const ov = chartMetrics.oversByNum.get(ovNum);
                                                                const runs = ov?.runs ?? 0;
                                                                const wickets = ov?.wickets ?? 0;
                                                                const barHeight =
                                                                    runs > 0
                                                                        ? Math.max(
                                                                              3,
                                                                              (runs / chartMetrics.yMax) *
                                                                                  chartMetrics.usablePlotHeight
                                                                          )
                                                                        : 0;
                                                                const barWidth = Math.min(
                                                                    22,
                                                                    Math.max(8, chartMetrics.columnWidth * 0.56)
                                                                );

                                                                return (
                                                                    <View
                                                                        key={ovNum}
                                                                        style={[
                                                                            styles.barSlot,
                                                                            { width: chartMetrics.columnWidth },
                                                                        ]}
                                                                    >
                                                                        {wickets > 0 && (
                                                                            <View
                                                                                style={[
                                                                                    styles.wicketDotStack,
                                                                                    {
                                                                                        marginBottom:
                                                                                            DOT_STACK_BOTTOM_GAP,
                                                                                    },
                                                                                ]}
                                                                            >
                                                                                {Array.from(
                                                                                    { length: wickets },
                                                                                    (__, wIdx) => (
                                                                                        <View
                                                                                            key={wIdx}
                                                                                            style={styles.wicketDot}
                                                                                        />
                                                                                    )
                                                                                )}
                                                                            </View>
                                                                        )}
                                                                        {barHeight > 0 && (
                                                                            <View
                                                                                style={[
                                                                                    styles.barFill,
                                                                                    {
                                                                                        width: barWidth,
                                                                                        height: barHeight,
                                                                                        backgroundColor:
                                                                                            theme.primary,
                                                                                    },
                                                                                ]}
                                                                            />
                                                                        )}
                                                                    </View>
                                                                );
                                                            }
                                                        )}
                                                    </View>
                                                </View>

                                                {/* X-Axis Over Numbers */}
                                                <View style={[styles.xAxisRow, { height: X_LABEL_HEIGHT }]}>
                                                    {Array.from(
                                                        { length: chartMetrics.totalSlots },
                                                        (_, idx) => {
                                                            const ovNum = idx + 1;
                                                            return (
                                                                <Text
                                                                    key={ovNum}
                                                                    style={[
                                                                        styles.xTickLabel,
                                                                        styles.tabularNum,
                                                                        {
                                                                            width: chartMetrics.columnWidth,
                                                                            color: theme.textSecondary,
                                                                        },
                                                                    ]}
                                                                >
                                                                    {ovNum}
                                                                </Text>
                                                            );
                                                        }
                                                    )}
                                                </View>
                                            </View>
                                        </ScrollView>
                                    )}
                                </View>
                            </View>
                        </View>
                    )}
                </View>
            </View>
        </ScreenWrapper>
    );
}

const styles = StyleSheet.create({
    tabularNum: {
        fontVariant: ['tabular-nums'],
    },
    headerBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 6,
        borderBottomWidth: 3,
        gap: 12,
    },
    backBtn: {
        width: 44,
        height: 44,
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 17,
        fontWeight: '800',
        letterSpacing: -0.2,
    },
    teamToggle: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: 3,
        borderRadius: 999,
        gap: 4,
        marginLeft: 'auto',
        maxWidth: '55%',
    },
    teamToggleBtn: {
        minHeight: 34,
        paddingHorizontal: 14,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
    },
    teamToggleText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
    },
    summaryStrip: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 7,
        borderBottomWidth: 1,
        gap: 10,
    },
    summaryLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        flex: 1,
    },
    battingBadge: {
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 6,
    },
    battingBadgeText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 0.4,
        textTransform: 'uppercase',
    },
    legendRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    legendItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
    },
    legendBarSwatch: {
        width: 10,
        height: 10,
        borderRadius: 2,
    },
    legendDotSwatch: {
        width: 8,
        height: 8,
        borderRadius: 4,
    },
    legendText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '700',
    },
    scorePill: {
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: 8,
    },
    scorePillText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '800',
    },
    chartOuter: {
        flex: 1,
        paddingTop: 8,
    },
    chartCard: {
        flex: 1,
        borderRadius: 12,
        borderWidth: 1,
        paddingHorizontal: 12,
        paddingTop: 8,
        paddingBottom: 6,
    },
    emptyWrap: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
    },
    emptyTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 16,
        fontWeight: '800',
    },
    emptySub: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '600',
    },
    chartInner: {
        flex: 1,
    },
    axisTopRow: {
        marginBottom: 4,
    },
    axisTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 0.3,
    },
    chartBodyRow: {
        flex: 1,
        flexDirection: 'row',
    },
    yAxisCol: {
        paddingRight: 6,
    },
    yTicksContainer: {
        position: 'relative',
    },
    yTickLabel: {
        position: 'absolute',
        right: 4,
        fontFamily: APP_FONT_FAMILY,
        fontSize: 10,
        fontWeight: '700',
    },
    xCornerLabel: {
        height: X_LABEL_HEIGHT,
        justifyContent: 'center',
    },
    plotFlexCol: {
        flex: 1,
    },
    plotStage: {
        position: 'relative',
        borderLeftWidth: 1,
        borderBottomWidth: 1,
        justifyContent: 'flex-end',
    },
    gridLine: {
        position: 'absolute',
        left: 0,
        right: 0,
        borderBottomWidth: 1,
    },
    barsRow: {
        flexDirection: 'row',
        alignItems: 'flex-end',
        height: '100%',
    },
    barSlot: {
        height: '100%',
        alignItems: 'center',
        justifyContent: 'flex-end',
    },
    wicketDotStack: {
        alignItems: 'center',
        gap: DOT_GAP,
    },
    wicketDot: {
        width: DOT_SIZE,
        height: DOT_SIZE,
        borderRadius: DOT_SIZE / 2,
        backgroundColor: WICKET_DOT_COLOR,
    },
    barFill: {
        borderTopLeftRadius: 3,
        borderTopRightRadius: 3,
    },
    xAxisRow: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    xTickLabel: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 10,
        fontWeight: '700',
        textAlign: 'center',
    },
});
