import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Animated,
    GestureResponderEvent,
    LayoutChangeEvent,
    PanResponder,
    Pressable,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { APP_FONT_FAMILY, ThemePalette } from '../../constants/colors';
import { useTheme } from '../../constants/theme';
import { deriveTeamInitials } from '../../database/teamRepository';
import { Team, Tournament } from '../../database/types';
import { MatchDerivedState } from '../../engine/scoringEngine';
import {
    FixtureRoundSummary,
    formatMatchStageLabel,
    generateKnockoutBracketPlan,
} from '../../engine/tournamentEngine';

export type RoundRobinDiagramMode = 'MATRIX' | 'ROUNDS';

interface FixtureCanvasProps {
    tournament: Tournament;
    teams: Team[];
    rounds: FixtureRoundSummary[];
    derivedMatches: MatchDerivedState[];
    roundRobinMode: RoundRobinDiagramMode;
    onSelectFixture: (matchState: MatchDerivedState) => void;
}

interface CanvasDimensions {
    width: number;
    height: number;
}

interface FixtureVisualMeta {
    statusLabel: string;
    shortBadge: string;
    icon: keyof typeof MaterialCommunityIcons.glyphMap;
    borderColor: string;
    cardBg: string;
    badgeBg: string;
    badgeText: string;
    accentText: string;
}

function getFixtureVisualMeta(
    matchState: MatchDerivedState,
    isKnockout: boolean,
    theme: ThemePalette
): FixtureVisualMeta {
    const { lifecycleStatus, result, match } = matchState;
    const isTie = lifecycleStatus === 'COMPLETED' && result?.outcome === 'TIE';
    const isNoResult = lifecycleStatus === 'NO_RESULT' || result?.outcome === 'NO_RESULT';
    const isTbd = match.home_team_id === null || match.away_team_id === null;

    if (isKnockout && (isTie || isNoResult)) {
        return {
            statusLabel: isTie ? 'Tie · Blocked' : 'No Result · Blocked',
            shortBadge: isTie ? 'TIE!' : 'NR!',
            icon: 'alert-circle-outline',
            borderColor: theme.danger,
            cardBg: theme.surface,
            badgeBg: theme.dangerContainer,
            badgeText: theme.onDangerContainer,
            accentText: theme.danger,
        };
    }

    if (lifecycleStatus === 'COMPLETED' && result?.outcome === 'WIN') {
        return {
            statusLabel: 'Completed',
            shortBadge: 'WON',
            icon: 'check-circle',
            borderColor: theme.primary,
            cardBg: theme.surface,
            badgeBg: theme.primaryContainer,
            badgeText: theme.onPrimaryContainer,
            accentText: theme.primary,
        };
    }

    if (isTie) {
        return {
            statusLabel: 'Tied',
            shortBadge: 'TIE',
            icon: 'equal-box',
            borderColor: theme.warning,
            cardBg: theme.surface,
            badgeBg: theme.surfaceSubtle,
            badgeText: theme.textPrimary,
            accentText: theme.warning,
        };
    }

    if (isNoResult) {
        return {
            statusLabel: 'No Result',
            shortBadge: 'N/R',
            icon: 'minus-circle-outline',
            borderColor: theme.danger,
            cardBg: theme.surface,
            badgeBg: theme.dangerContainer,
            badgeText: theme.onDangerContainer,
            accentText: theme.danger,
        };
    }

    if (lifecycleStatus === 'LIVE') {
        return {
            statusLabel: 'Live',
            shortBadge: 'LIVE',
            icon: 'broadcast',
            borderColor: theme.primary,
            cardBg: theme.surface,
            badgeBg: theme.primary,
            badgeText: theme.onPrimary,
            accentText: theme.primary,
        };
    }

    if (isTbd) {
        return {
            statusLabel: 'TBD',
            shortBadge: 'TBD',
            icon: 'clock-outline',
            borderColor: theme.border,
            cardBg: theme.surfaceSubtle,
            badgeBg: theme.surface,
            badgeText: theme.textSecondary,
            accentText: theme.textSecondary,
        };
    }

    return {
        statusLabel: 'Scheduled',
        shortBadge: `${match.overs}ov`,
        icon: 'calendar-clock',
        borderColor: theme.border,
        cardBg: theme.surface,
        badgeBg: theme.surfaceSubtle,
        badgeText: theme.textSecondary,
        accentText: theme.textSecondary,
    };
}

function formatCompactScore(d: MatchDerivedState): string {
    if (d.lifecycleStatus === 'SCHEDULED') return `${d.match.overs} ov`;
    const s1 = `${d.inning1.totalRuns}/${d.inning1.wickets}`;
    if (d.inning2) {
        return `${s1} · ${d.inning2.totalRuns}/${d.inning2.wickets}`;
    }
    return `${s1} (${d.inning1.oversDisplay})`;
}

// ---------- Round Robin Matrix Diagram Constants & Subview ----------
const MATRIX_PAD = 18;
const MATRIX_ROW_HDR_W = 134;
const MATRIX_COL_W = 104;
const MATRIX_HDR_H = 54;
const MATRIX_CELL_H = 66;
const MATRIX_GAP = 4;

interface MatrixDiagramProps {
    teams: Team[];
    derivedMatches: MatchDerivedState[];
    isDoubleRoundRobin: boolean;
    theme: ThemePalette;
    onPressMatch: (m: MatchDerivedState) => void;
}

const RoundRobinMatrixDiagram: React.FC<MatrixDiagramProps> = React.memo(
    ({ teams, derivedMatches, isDoubleRoundRobin, theme, onPressMatch }) => {
        const directedMap = useMemo(() => {
            const map = new Map<string, MatchDerivedState>();
            for (const m of derivedMatches) {
                if (m.match.home_team_id !== null && m.match.away_team_id !== null) {
                    map.set(`${m.match.home_team_id}-${m.match.away_team_id}`, m);
                }
            }
            return map;
        }, [derivedMatches]);

        const undirectedMap = useMemo(() => {
            const map = new Map<string, MatchDerivedState>();
            for (const m of derivedMatches) {
                if (m.match.home_team_id !== null && m.match.away_team_id !== null) {
                    const a = Math.min(m.match.home_team_id, m.match.away_team_id);
                    const b = Math.max(m.match.home_team_id, m.match.away_team_id);
                    if (!map.has(`${a}-${b}`)) {
                        map.set(`${a}-${b}`, m);
                    }
                }
            }
            return map;
        }, [derivedMatches]);

        return (
            <View style={{ padding: MATRIX_PAD, gap: MATRIX_GAP }}>
                {/* Column Header Row */}
                <View style={{ flexDirection: 'row', gap: MATRIX_GAP }}>
                    <View
                        style={[
                            styles.matrixCornerCell,
                            {
                                width: MATRIX_ROW_HDR_W,
                                height: MATRIX_HDR_H,
                                backgroundColor: theme.scoreboxBg,
                            },
                        ]}
                    >
                        <Text style={[styles.matrixCornerLabel, { color: theme.scoreAccent }]}>
                            {isDoubleRoundRobin ? 'DOUBLE RR' : 'SINGLE RR'}
                        </Text>
                        <Text style={[styles.matrixCornerSub, { color: theme.scoreboxMuted }]}>
                            {isDoubleRoundRobin ? 'Home ↓ · Away →' : 'Unique pairings'}
                        </Text>
                    </View>

                    {teams.map((colTeam, colIdx) => (
                        <View
                            key={`col-${colTeam.id}`}
                            style={[
                                styles.matrixColHeader,
                                {
                                    width: MATRIX_COL_W,
                                    height: MATRIX_HDR_H,
                                    backgroundColor: theme.surface,
                                    borderColor: theme.border,
                                },
                            ]}
                        >
                            <View
                                style={[
                                    styles.miniBadge,
                                    { backgroundColor: colTeam.logo_color || theme.scoreboxBg },
                                ]}
                            >
                                <Text style={[styles.miniBadgeText, { color: theme.onPrimary }]}>
                                    {deriveTeamInitials(colTeam.name)}
                                </Text>
                            </View>
                            <Text
                                style={[styles.matrixHeaderName, { color: theme.textPrimary }]}
                                numberOfLines={1}
                            >
                                {colTeam.name}
                            </Text>
                            <Text style={[styles.matrixHeaderSeed, { color: theme.textSecondary }]}>
                                T{colIdx + 1}
                            </Text>
                        </View>
                    ))}
                </View>

                {/* Matrix Rows */}
                {teams.map((rowTeam, rowIdx) => (
                    <View key={`row-${rowTeam.id}`} style={{ flexDirection: 'row', gap: MATRIX_GAP }}>
                        <View
                            style={[
                                styles.matrixRowHeader,
                                {
                                    width: MATRIX_ROW_HDR_W,
                                    height: MATRIX_CELL_H,
                                    backgroundColor: theme.surface,
                                    borderColor: theme.border,
                                },
                            ]}
                        >
                            <View
                                style={[
                                    styles.miniBadge,
                                    { backgroundColor: rowTeam.logo_color || theme.scoreboxBg },
                                ]}
                            >
                                <Text style={[styles.miniBadgeText, { color: theme.onPrimary }]}>
                                    {deriveTeamInitials(rowTeam.name)}
                                </Text>
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text
                                    style={[styles.matrixRowName, { color: theme.textPrimary }]}
                                    numberOfLines={2}
                                >
                                    {rowTeam.name}
                                </Text>
                            </View>
                        </View>

                        {teams.map((colTeam, colIdx) => {
                            if (rowIdx === colIdx) {
                                return (
                                    <View
                                        key={`cell-${rowTeam.id}-${colTeam.id}`}
                                        style={[
                                            styles.matrixEmptyCell,
                                            {
                                                width: MATRIX_COL_W,
                                                height: MATRIX_CELL_H,
                                                backgroundColor: theme.surfaceSubtle,
                                                borderColor: theme.borderSubtle,
                                            },
                                        ]}
                                    >
                                        <Text
                                            style={[
                                                styles.matrixSelfDash,
                                                { color: theme.textPlaceholder },
                                            ]}
                                        >
                                            —
                                        </Text>
                                    </View>
                                );
                            }

                            if (!isDoubleRoundRobin && colIdx < rowIdx) {
                                return (
                                    <View
                                        key={`cell-${rowTeam.id}-${colTeam.id}`}
                                        style={[
                                            styles.matrixEmptyCell,
                                            {
                                                width: MATRIX_COL_W,
                                                height: MATRIX_CELL_H,
                                                backgroundColor: theme.background,
                                                borderColor: theme.borderSubtle,
                                            },
                                        ]}
                                    />
                                );
                            }

                            const matchState = isDoubleRoundRobin
                                ? directedMap.get(`${rowTeam.id}-${colTeam.id}`)
                                : undirectedMap.get(
                                      `${Math.min(rowTeam.id, colTeam.id)}-${Math.max(
                                          rowTeam.id,
                                          colTeam.id
                                      )}`
                                  );

                            if (!matchState) {
                                return (
                                    <View
                                        key={`cell-${rowTeam.id}-${colTeam.id}`}
                                        style={[
                                            styles.matrixEmptyCell,
                                            {
                                                width: MATRIX_COL_W,
                                                height: MATRIX_CELL_H,
                                                backgroundColor: theme.surfaceSubtle,
                                                borderColor: theme.borderSubtle,
                                            },
                                        ]}
                                    >
                                        <Text
                                            style={[
                                                styles.matrixSelfDash,
                                                { color: theme.textPlaceholder },
                                            ]}
                                        >
                                            —
                                        </Text>
                                    </View>
                                );
                            }

                            const meta = getFixtureVisualMeta(matchState, false, theme);
                            const winnerName =
                                matchState.result?.outcome === 'WIN'
                                    ? matchState.result.winner
                                    : null;
                            const cellPrimaryText = winnerName
                                ? deriveTeamInitials(winnerName)
                                : matchState.lifecycleStatus === 'LIVE'
                                  ? formatCompactScore(matchState)
                                  : matchState.result?.isTie
                                    ? 'Tie'
                                    : matchState.result?.isNoResult
                                      ? 'No Result'
                                      : `Round ${matchState.match.round_number ?? 1}`;

                            const cellSecondaryText = winnerName
                                ? formatCompactScore(matchState)
                                : matchState.lifecycleStatus === 'SCHEDULED'
                                  ? `${matchState.match.overs} ov`
                                  : meta.statusLabel;

                            return (
                                <Pressable
                                    key={`cell-${rowTeam.id}-${colTeam.id}`}
                                    onPress={() => onPressMatch(matchState)}
                                    accessibilityRole="button"
                                    accessibilityLabel={`${rowTeam.name} versus ${colTeam.name}, ${meta.statusLabel}`}
                                    style={({ pressed }) => [
                                        styles.matrixFixtureCell,
                                        {
                                            width: MATRIX_COL_W,
                                            height: MATRIX_CELL_H,
                                            backgroundColor: pressed
                                                ? theme.surfaceAlt
                                                : matchState.lifecycleStatus === 'COMPLETED' &&
                                                    matchState.result?.outcome === 'WIN'
                                                  ? theme.primaryContainer
                                                  : meta.cardBg,
                                            borderColor: meta.borderColor,
                                        },
                                    ]}
                                >
                                    <View style={styles.matrixCellTopRow}>
                                        <Text
                                            style={[
                                                styles.matrixRoundMicro,
                                                styles.tabularNum,
                                                { color: theme.textSecondary },
                                            ]}
                                        >
                                            R{matchState.match.round_number ?? 1}
                                        </Text>
                                        <View
                                            style={[
                                                styles.matrixStatusPill,
                                                { backgroundColor: meta.badgeBg },
                                            ]}
                                        >
                                            <MaterialCommunityIcons
                                                name={meta.icon}
                                                size={10}
                                                color={meta.badgeText}
                                            />
                                            <Text
                                                style={[
                                                    styles.matrixStatusText,
                                                    { color: meta.badgeText },
                                                ]}
                                            >
                                                {meta.shortBadge}
                                            </Text>
                                        </View>
                                    </View>

                                    <Text
                                        style={[
                                            styles.matrixPrimaryVal,
                                            styles.tabularNum,
                                            {
                                                color: winnerName
                                                    ? theme.onPrimaryContainer
                                                    : theme.textPrimary,
                                            },
                                        ]}
                                        numberOfLines={1}
                                    >
                                        {winnerName ? `Won: ${cellPrimaryText}` : cellPrimaryText}
                                    </Text>
                                    <Text
                                        style={[
                                            styles.matrixSecondaryVal,
                                            styles.tabularNum,
                                            {
                                                color: winnerName
                                                    ? theme.onPrimaryContainer
                                                    : theme.textSecondary,
                                            },
                                        ]}
                                        numberOfLines={1}
                                    >
                                        {cellSecondaryText}
                                    </Text>
                                </Pressable>
                            );
                        })}
                    </View>
                ))}
            </View>
        );
    }
);

// ---------- Shared Fixture Card Node (Rounds & Knockout Tree) ----------
interface FixtureNodeCardProps {
    matchState: MatchDerivedState;
    isKnockout: boolean;
    width: number;
    height: number;
    theme: ThemePalette;
    headerLabel: string;
    onPress: (m: MatchDerivedState) => void;
}

const FixtureNodeCard: React.FC<FixtureNodeCardProps> = React.memo(
    ({ matchState, isKnockout, width, height, theme, headerLabel, onPress }) => {
        const meta = getFixtureVisualMeta(matchState, isKnockout, theme);
        const { match, lifecycleStatus, result, inning1, inning2, firstBatTeam, firstBowlTeam } =
            matchState;

        const homeTeam =
            match.home_team_id === null
                ? { id: -1, name: 'TBD', logo_color: '#64748B' }
                : firstBatTeam.id === match.home_team_id
                  ? firstBatTeam
                  : firstBowlTeam;
        const awayTeam =
            match.away_team_id === null
                ? { id: -2, name: 'TBD', logo_color: '#64748B' }
                : firstBatTeam.id === match.away_team_id
                  ? firstBatTeam
                  : firstBowlTeam;

        const isHomeTbd = match.home_team_id === null || homeTeam.id < 0;
        const isAwayTbd = match.away_team_id === null || awayTeam.id < 0;

        const homeWon =
            lifecycleStatus === 'COMPLETED' &&
            result?.outcome === 'WIN' &&
            result.winnerTeamId !== null &&
            result.winnerTeamId === homeTeam.id;
        const awayWon =
            lifecycleStatus === 'COMPLETED' &&
            result?.outcome === 'WIN' &&
            result.winnerTeamId !== null &&
            result.winnerTeamId === awayTeam.id;

        const loserLost = isKnockout && (homeWon || awayWon);

        const getTeamScoreText = (teamId: number): string | null => {
            if (lifecycleStatus === 'SCHEDULED' || teamId < 0) return null;
            if (firstBatTeam.id === teamId) {
                return `${inning1.totalRuns}/${inning1.wickets}`;
            }
            if (firstBowlTeam.id === teamId && inning2) {
                return `${inning2.totalRuns}/${inning2.wickets}`;
            }
            return null;
        };

        const homeScore = getTeamScoreText(homeTeam.id);
        const awayScore = getTeamScoreText(awayTeam.id);

        return (
            <Pressable
                onPress={() => onPress(matchState)}
                accessibilityRole="button"
                accessibilityLabel={`${headerLabel}: ${isHomeTbd ? 'TBD' : homeTeam.name} versus ${
                    isAwayTbd ? 'TBD' : awayTeam.name
                }, ${meta.statusLabel}`}
                style={({ pressed }) => [
                    styles.nodeCard,
                    {
                        width,
                        height,
                        backgroundColor: pressed ? theme.surfaceAlt : meta.cardBg,
                        borderColor: meta.borderColor,
                        borderWidth: lifecycleStatus === 'LIVE' || homeWon || awayWon ? 1.5 : 1,
                    },
                ]}
            >
                <View
                    style={[
                        styles.nodeHeader,
                        {
                            backgroundColor:
                                homeWon || awayWon ? theme.primaryContainer : theme.surfaceSubtle,
                            borderBottomColor: theme.borderSubtle,
                        },
                    ]}
                >
                    <Text
                        style={[
                            styles.nodeHeaderStage,
                            {
                                color:
                                    homeWon || awayWon
                                        ? theme.onPrimaryContainer
                                        : theme.textSecondary,
                            },
                        ]}
                        numberOfLines={1}
                    >
                        {headerLabel}
                    </Text>
                    <View style={[styles.nodeBadge, { backgroundColor: meta.badgeBg }]}>
                        <MaterialCommunityIcons name={meta.icon} size={10} color={meta.badgeText} />
                        <Text style={[styles.nodeBadgeText, { color: meta.badgeText }]}>
                            {meta.shortBadge}
                        </Text>
                    </View>
                </View>

                <View style={styles.nodeBody}>
                    {[
                        {
                            key: 'home',
                            team: homeTeam,
                            isTbd: isHomeTbd,
                            won: homeWon,
                            eliminated: loserLost && !homeWon,
                            score: homeScore,
                        },
                        {
                            key: 'away',
                            team: awayTeam,
                            isTbd: isAwayTbd,
                            won: awayWon,
                            eliminated: loserLost && !awayWon,
                            score: awayScore,
                        },
                    ].map((row) => (
                        <View key={row.key} style={styles.nodeTeamRow}>
                            <View
                                style={[
                                    styles.nodeTeamDot,
                                    row.isTbd
                                        ? {
                                              backgroundColor: 'transparent',
                                              borderWidth: 1,
                                              borderStyle: 'dashed',
                                              borderColor: theme.textPlaceholder,
                                          }
                                        : {
                                              backgroundColor:
                                                  row.team.logo_color || theme.scoreboxBg,
                                              opacity: row.eliminated ? 0.45 : 1,
                                          },
                                ]}
                            />
                            <Text
                                style={[
                                    styles.nodeTeamName,
                                    {
                                        color: row.isTbd
                                            ? theme.textSecondary
                                            : row.won
                                              ? theme.onPrimaryContainer
                                              : row.eliminated
                                                ? theme.textPlaceholder
                                                : theme.textPrimary,
                                        fontWeight: row.won ? '800' : '700',
                                    },
                                ]}
                                numberOfLines={1}
                            >
                                {row.isTbd ? 'TBD' : row.team.name}
                            </Text>
                            {row.score !== null ? (
                                <Text
                                    style={[
                                        styles.nodeTeamScore,
                                        styles.tabularNum,
                                        {
                                            color: row.won
                                                ? theme.primary
                                                : row.eliminated
                                                  ? theme.textPlaceholder
                                                  : theme.textPrimary,
                                        },
                                    ]}
                                >
                                    {row.score}
                                </Text>
                            ) : row.won ? (
                                <MaterialCommunityIcons
                                    name="check-circle"
                                    size={13}
                                    color={theme.primary}
                                />
                            ) : null}
                        </View>
                    ))}
                </View>
            </Pressable>
        );
    }
);

// ---------- Round Robin Rounds Diagram ----------
const RR_COL_W = 212;
const RR_COL_GAP = 18;
const RR_PAD = 18;
const RR_CARD_H = 100;
const RR_CARD_GAP = 10;
const RR_HDR_H = 38;
const RR_BYE_H = 38;

interface RoundRobinRoundsDiagramProps {
    rounds: FixtureRoundSummary[];
    teamsById: Map<number, Team>;
    derivedMatches: MatchDerivedState[];
    isDoubleRoundRobin: boolean;
    theme: ThemePalette;
    onPressMatch: (m: MatchDerivedState) => void;
}

const RoundRobinRoundsDiagram: React.FC<RoundRobinRoundsDiagramProps> = React.memo(
    ({ rounds, teamsById, derivedMatches, isDoubleRoundRobin, theme, onPressMatch }) => {
        const derivedByKey = useMemo(() => {
            const map = new Map<string, MatchDerivedState>();
            for (const d of derivedMatches) {
                const key = `${d.match.round_number ?? 1}-${d.match.home_team_id ?? 0}-${
                    d.match.away_team_id ?? 0
                }`;
                map.set(key, d);
            }
            return map;
        }, [derivedMatches]);

        return (
            <View style={{ padding: RR_PAD, flexDirection: 'row', gap: RR_COL_GAP, alignItems: 'flex-start' }}>
                {rounds.map((round) => {
                    const byeTeam = round.byeTeamId ? teamsById.get(round.byeTeamId) : null;
                    return (
                        <View key={`rr-round-${round.roundNumber}`} style={{ width: RR_COL_W, gap: RR_CARD_GAP }}>
                            <View
                                style={[
                                    styles.roundDiagramHeader,
                                    {
                                        height: RR_HDR_H,
                                        backgroundColor: theme.scoreboxBg,
                                    },
                                ]}
                            >
                                <Text style={[styles.roundDiagramTitle, { color: theme.scoreboxText }]}>
                                    Round {round.roundNumber}
                                </Text>
                                {isDoubleRoundRobin && (
                                    <View
                                        style={[
                                            styles.legTag,
                                            { backgroundColor: theme.headerSubtle },
                                        ]}
                                    >
                                        <Text style={[styles.legTagText, { color: theme.scoreAccent }]}>
                                            LEG {round.leg}
                                        </Text>
                                    </View>
                                )}
                            </View>

                            {round.fixtures.map((fx) => {
                                const d = derivedByKey.get(
                                    `${fx.roundNumber}-${fx.homeTeamId}-${fx.awayTeamId}`
                                );
                                if (!d) return null;
                                return (
                                    <FixtureNodeCard
                                        key={`rr-card-${d.match.id}`}
                                        matchState={d}
                                        isKnockout={false}
                                        width={RR_COL_W}
                                        height={RR_CARD_H}
                                        theme={theme}
                                        headerLabel={`Fixture #${fx.fixtureOrder}`}
                                        onPress={onPressMatch}
                                    />
                                );
                            })}

                            {byeTeam && (
                                <View
                                    style={[
                                        styles.byePillNode,
                                        {
                                            height: RR_BYE_H,
                                            backgroundColor: theme.surfaceSubtle,
                                            borderColor: theme.border,
                                        },
                                    ]}
                                >
                                    <Text
                                        style={[styles.byePillText, { color: theme.textSecondary }]}
                                        numberOfLines={1}
                                    >
                                        Rest Bye: {byeTeam.name}
                                    </Text>
                                </View>
                            )}
                        </View>
                    );
                })}
            </View>
        );
    }
);

// ---------- Knockout Binary Tree Bracket Diagram ----------
const KO_PAD_X = 22;
const KO_PAD_Y = 20;
const KO_HDR_H = 34;
const KO_CARD_W = 206;
const KO_CARD_H = 100;
const KO_SLOT_STEP = 124;
const KO_COL_GAP = 48;
const KO_CHAMP_W = 180;
const KO_CHAMP_H = 100;
const KO_BYE_H = 56;

interface KnockoutBracketDiagramProps {
    teams: Team[];
    derivedMatches: MatchDerivedState[];
    theme: ThemePalette;
    onPressMatch: (m: MatchDerivedState) => void;
}

function getKnockoutSlotCenterY(roundNumber: number, bracketPosition: number): number {
    const span = Math.pow(2, roundNumber - 1);
    const baseIndex = (bracketPosition - 0.5) * span - 0.5;
    return KO_PAD_Y + KO_HDR_H + 14 + baseIndex * KO_SLOT_STEP + KO_CARD_H / 2;
}

const KnockoutBracketDiagram: React.FC<KnockoutBracketDiagramProps> = React.memo(
    ({ teams, derivedMatches, theme, onPressMatch }) => {
        const plan = useMemo(
            () => (teams.length >= 2 ? generateKnockoutBracketPlan(teams.map((t) => t.id)) : null),
            [teams]
        );

        const teamsById = useMemo(() => {
            const map = new Map<number, Team>();
            teams.forEach((t) => map.set(t.id, t));
            return map;
        }, [teams]);

        const derivedBySlotKey = useMemo(() => {
            const map = new Map<string, MatchDerivedState>();
            for (const m of derivedMatches) {
                const r = m.match.round_number ?? 1;
                const p = m.match.bracket_position ?? 1;
                map.set(`${r}-${p}`, m);
            }
            return map;
        }, [derivedMatches]);

        const derivedById = useMemo(() => {
            const map = new Map<number, MatchDerivedState>();
            for (const m of derivedMatches) {
                map.set(m.match.id, m);
            }
            return map;
        }, [derivedMatches]);

        if (!plan) return null;

        const leafPairs = plan.bracketSize / 2;
        const totalHeight =
            KO_PAD_Y * 2 + KO_HDR_H + 14 + (leafPairs - 1) * KO_SLOT_STEP + KO_CARD_H;
        const totalWidth =
            KO_PAD_X * 2 +
            plan.totalRounds * KO_CARD_W +
            plan.totalRounds * KO_COL_GAP +
            KO_CHAMP_W;

        const getConnectorColor = (feederMatch?: MatchDerivedState, isByeFeeder?: boolean): string => {
            if (isByeFeeder) return theme.primary;
            if (!feederMatch) return theme.border;
            if (feederMatch.lifecycleStatus === 'NO_RESULT' || feederMatch.result?.outcome === 'TIE') {
                return theme.danger;
            }
            if (
                feederMatch.lifecycleStatus === 'COMPLETED' &&
                feederMatch.result?.outcome === 'WIN'
            ) {
                return theme.primary;
            }
            return theme.border;
        };

        const connectors: React.ReactNode[] = [];
        for (let r = 2; r <= plan.totalRounds; r++) {
            const roundCount = plan.bracketSize / Math.pow(2, r);
            const parentLeftX = KO_PAD_X + (r - 1) * (KO_CARD_W + KO_COL_GAP);
            const feederRightX = parentLeftX - KO_COL_GAP;
            const elbowX = feederRightX + KO_COL_GAP / 2;

            for (let p = 1; p <= roundCount; p++) {
                const parentCenterY = getKnockoutSlotCenterY(r, p);
                const parentDerived = derivedBySlotKey.get(`${r}-${p}`);

                const topFeederPos = (p - 1) * 2 + 1;
                const bottomFeederPos = (p - 1) * 2 + 2;

                const topFeederDerived =
                    parentDerived?.match.feeder_home_match_id
                        ? derivedById.get(parentDerived.match.feeder_home_match_id)
                        : derivedBySlotKey.get(`${r - 1}-${topFeederPos}`);
                const bottomFeederDerived =
                    parentDerived?.match.feeder_away_match_id
                        ? derivedById.get(parentDerived.match.feeder_away_match_id)
                        : derivedBySlotKey.get(`${r - 1}-${bottomFeederPos}`);

                const topIsBye = r === 2 && !topFeederDerived && Boolean(parentDerived?.match.home_team_id);
                const bottomIsBye =
                    r === 2 && !bottomFeederDerived && Boolean(parentDerived?.match.away_team_id);

                [
                    {
                        slotKey: `${r}-${p}-top`,
                        feederPos: topFeederPos,
                        color: getConnectorColor(topFeederDerived, topIsBye),
                    },
                    {
                        slotKey: `${r}-${p}-bot`,
                        feederPos: bottomFeederPos,
                        color: getConnectorColor(bottomFeederDerived, bottomIsBye),
                    },
                ].forEach((branch) => {
                    const y1 = getKnockoutSlotCenterY(r - 1, branch.feederPos);
                    const y2 = parentCenterY;
                    const minY = Math.min(y1, y2);
                    const vHeight = Math.abs(y2 - y1) + 2;

                    connectors.push(
                        <View
                            key={`conn-h1-${branch.slotKey}`}
                            pointerEvents="none"
                            style={{
                                position: 'absolute',
                                left: feederRightX,
                                top: y1 - 1,
                                width: KO_COL_GAP / 2,
                                height: 2,
                                backgroundColor: branch.color,
                            }}
                        />,
                        <View
                            key={`conn-v-${branch.slotKey}`}
                            pointerEvents="none"
                            style={{
                                position: 'absolute',
                                left: elbowX - 1,
                                top: minY - 1,
                                width: 2,
                                height: vHeight,
                                backgroundColor: branch.color,
                            }}
                        />,
                        <View
                            key={`conn-h2-${branch.slotKey}`}
                            pointerEvents="none"
                            style={{
                                position: 'absolute',
                                left: elbowX,
                                top: y2 - 1,
                                width: KO_COL_GAP / 2,
                                height: 2,
                                backgroundColor: branch.color,
                            }}
                        />
                    );
                });
            }
        }

        // Final -> Champion straight line
        const finalDerived = derivedBySlotKey.get(`${plan.totalRounds}-1`);
        const finalCenterY = getKnockoutSlotCenterY(plan.totalRounds, 1);
        const champLineX = KO_PAD_X + (plan.totalRounds - 1) * (KO_CARD_W + KO_COL_GAP) + KO_CARD_W;
        const finalWinnerId =
            finalDerived?.lifecycleStatus === 'COMPLETED' &&
            finalDerived.result?.outcome === 'WIN'
                ? finalDerived.result.winnerTeamId
                : null;
        const championTeam = finalWinnerId ? teamsById.get(finalWinnerId) ?? null : null;

        // Round 1 Bye leaves placement lookup so each Round 1 Bye renders cleanly in its leaf slot
        const round1ByeBySlot = new Map<number, Team>();
        if (plan.totalRounds >= 2) {
            const round2Nodes = plan.rounds[1]?.nodes ?? [];
            for (const r2Node of round2Nodes) {
                if (r2Node.homeOriginBye && r2Node.homeTeamId) {
                    const team = teamsById.get(r2Node.homeTeamId);
                    if (team) round1ByeBySlot.set((r2Node.bracketPosition - 1) * 2 + 1, team);
                }
                if (r2Node.awayOriginBye && r2Node.awayTeamId) {
                    const team = teamsById.get(r2Node.awayTeamId);
                    if (team) round1ByeBySlot.set((r2Node.bracketPosition - 1) * 2 + 2, team);
                }
            }
        }

        return (
            <View style={{ width: totalWidth, height: totalHeight, position: 'relative' }}>
                {connectors}

                {/* Final -> Champion connector */}
                <View
                    pointerEvents="none"
                    style={{
                        position: 'absolute',
                        left: champLineX,
                        top: finalCenterY - 1,
                        width: KO_COL_GAP,
                        height: 2,
                        backgroundColor: championTeam ? theme.primary : theme.border,
                    }}
                />

                {/* Round Column Headers */}
                {plan.rounds.map((round) => {
                    const colX = KO_PAD_X + (round.roundNumber - 1) * (KO_CARD_W + KO_COL_GAP);
                    return (
                        <View
                            key={`ko-hdr-${round.roundNumber}`}
                            style={[
                                styles.roundDiagramHeader,
                                {
                                    position: 'absolute',
                                    left: colX,
                                    top: KO_PAD_Y,
                                    width: KO_CARD_W,
                                    height: KO_HDR_H,
                                    backgroundColor: theme.scoreboxBg,
                                },
                            ]}
                        >
                            <Text style={[styles.roundDiagramTitle, { color: theme.scoreboxText }]}>
                                {formatMatchStageLabel(round.stage, round.roundNumber)}
                            </Text>
                        </View>
                    );
                })}

                {/* Champion Column Header */}
                <View
                    style={[
                        styles.roundDiagramHeader,
                        {
                            position: 'absolute',
                            left: champLineX + KO_COL_GAP,
                            top: KO_PAD_Y,
                            width: KO_CHAMP_W,
                            height: KO_HDR_H,
                            backgroundColor: championTeam ? theme.primary : theme.scoreboxBg,
                        },
                    ]}
                >
                    <Text
                        style={[
                            styles.roundDiagramTitle,
                            { color: championTeam ? theme.onPrimary : theme.scoreAccent },
                        ]}
                    >
                        Champion
                    </Text>
                </View>

                {/* Competitive Match Cards */}
                {plan.nodes.map((node) => {
                    const m = derivedBySlotKey.get(`${node.roundNumber}-${node.bracketPosition}`);
                    if (!m) return null;
                    const left = KO_PAD_X + (node.roundNumber - 1) * (KO_CARD_W + KO_COL_GAP);
                    const top = getKnockoutSlotCenterY(node.roundNumber, node.bracketPosition) - KO_CARD_H / 2;
                    return (
                        <View
                            key={`ko-node-${m.match.id}`}
                            style={{ position: 'absolute', left, top }}
                        >
                            <FixtureNodeCard
                                matchState={m}
                                isKnockout
                                width={KO_CARD_W}
                                height={KO_CARD_H}
                                theme={theme}
                                headerLabel={`${formatMatchStageLabel(
                                    node.stage,
                                    node.roundNumber
                                )} · M${node.fixtureOrder}`}
                                onPress={onPressMatch}
                            />
                        </View>
                    );
                })}

                {/* Direct Round-1 Bye Pills (clearly distinct from real fixtures) */}
                {Array.from(round1ByeBySlot.entries()).map(([slotPos, byeTeam]) => {
                    const top = getKnockoutSlotCenterY(1, slotPos) - KO_BYE_H / 2;
                    return (
                        <View
                            key={`ko-bye-${slotPos}-${byeTeam.id}`}
                            style={[
                                styles.koByeNode,
                                {
                                    position: 'absolute',
                                    left: KO_PAD_X,
                                    top,
                                    width: KO_CARD_W,
                                    height: KO_BYE_H,
                                    backgroundColor: theme.surfaceSubtle,
                                    borderColor: theme.primary,
                                },
                            ]}
                        >
                            <View
                                style={[
                                    styles.miniBadge,
                                    { backgroundColor: byeTeam.logo_color || theme.scoreboxBg },
                                ]}
                            >
                                <Text style={[styles.miniBadgeText, { color: theme.onPrimary }]}>
                                    {deriveTeamInitials(byeTeam.name)}
                                </Text>
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text
                                    style={[styles.koByeTeamName, { color: theme.textPrimary }]}
                                    numberOfLines={1}
                                >
                                    {byeTeam.name}
                                </Text>
                                <Text style={[styles.koByeLabel, { color: theme.primary }]}>
                                    Round-1 Direct Bye
                                </Text>
                            </View>
                        </View>
                    );
                })}

                {/* Champion Trophy Destination Card */}
                <View
                    style={[
                        styles.championCard,
                        {
                            position: 'absolute',
                            left: champLineX + KO_COL_GAP,
                            top: finalCenterY - KO_CHAMP_H / 2,
                            width: KO_CHAMP_W,
                            height: KO_CHAMP_H,
                            backgroundColor: championTeam
                                ? theme.primaryContainer
                                : theme.surfaceSubtle,
                            borderColor: championTeam ? theme.primary : theme.border,
                        },
                    ]}
                >
                    <View
                        style={[
                            styles.championIconBox,
                            {
                                backgroundColor: championTeam ? theme.primary : theme.surface,
                            },
                        ]}
                    >
                        <MaterialCommunityIcons
                            name="trophy"
                            size={20}
                            color={championTeam ? theme.onPrimary : theme.textSecondary}
                        />
                    </View>
                    <Text
                        style={[
                            styles.championLabel,
                            {
                                color: championTeam
                                    ? theme.onPrimaryContainer
                                    : theme.textSecondary,
                            },
                        ]}
                        numberOfLines={2}
                    >
                        {championTeam ? championTeam.name : 'Champion TBD'}
                    </Text>
                </View>
            </View>
        );
    }
);

// ---------- Interactive Pan & Focal Pinch Viewport ----------
export const FixtureCanvas: React.FC<FixtureCanvasProps> = ({
    tournament,
    teams,
    rounds,
    derivedMatches,
    roundRobinMode,
    onSelectFixture,
}) => {
    const { theme } = useTheme();
    const isKnockout = tournament.format === 'KNOCKOUT';
    const isDoubleRoundRobin = tournament.format === 'DOUBLE_ROUND_ROBIN';

    const contentSize: CanvasDimensions = useMemo(() => {
        if (isKnockout) {
            if (teams.length < 2) return { width: 320, height: 220 };
            const plan = generateKnockoutBracketPlan(teams.map((t) => t.id));
            const leafPairs = plan.bracketSize / 2;
            return {
                width:
                    KO_PAD_X * 2 +
                    plan.totalRounds * KO_CARD_W +
                    plan.totalRounds * KO_COL_GAP +
                    KO_CHAMP_W,
                height:
                    KO_PAD_Y * 2 + KO_HDR_H + 14 + (leafPairs - 1) * KO_SLOT_STEP + KO_CARD_H,
            };
        }

        if (roundRobinMode === 'MATRIX') {
            const count = teams.length;
            return {
                width:
                    MATRIX_PAD * 2 +
                    MATRIX_ROW_HDR_W +
                    count * MATRIX_COL_W +
                    count * MATRIX_GAP,
                height:
                    MATRIX_PAD * 2 +
                    MATRIX_HDR_H +
                    count * MATRIX_CELL_H +
                    count * MATRIX_GAP,
            };
        }

        const maxFixturesInRound = Math.max(
            1,
            ...rounds.map((r) => r.fixtures.length)
        );
        const hasAnyBye = rounds.some((r) => r.byeTeamId !== null);
        const roundCols = Math.max(1, rounds.length);
        return {
            width: RR_PAD * 2 + roundCols * RR_COL_W + Math.max(0, roundCols - 1) * RR_COL_GAP,
            height:
                RR_PAD * 2 +
                RR_HDR_H +
                maxFixturesInRound * RR_CARD_H +
                maxFixturesInRound * RR_CARD_GAP +
                (hasAnyBye ? RR_BYE_H + RR_CARD_GAP : 0),
        };
    }, [isKnockout, teams, rounds, roundRobinMode]);

    const [viewportSize, setViewportSize] = useState<CanvasDimensions>({ width: 0, height: 0 });
    const [zoomPercent, setZoomPercent] = useState(100);

    const viewportRef = useRef<any>(null);
    const viewportPageOriginRef = useRef({ x: 0, y: 0 });
    const viewportSizeRef = useRef(viewportSize);
    viewportSizeRef.current = viewportSize;

    const contentSizeRef = useRef(contentSize);
    contentSizeRef.current = contentSize;

    const txAnim = useRef(new Animated.Value(0)).current;
    const tyAnim = useRef(new Animated.Value(0)).current;
    const scaleAnim = useRef(new Animated.Value(1)).current;

    const transformRef = useRef({ tx: 0, ty: 0, scale: 1 });
    const lastFittedSignatureRef = useRef<string>('');
    const gestureGuardUntilRef = useRef(0);

    const updateZoomReadout = useCallback((scaleVal: number) => {
        const nextPct = Math.round(scaleVal * 100);
        setZoomPercent((prev) => (prev === nextPct ? prev : nextPct));
    }, []);

    const getScaleLimits = useCallback(
        (vp: CanvasDimensions, cs: CanvasDimensions) => {
            if (vp.width <= 0 || vp.height <= 0 || cs.width <= 0 || cs.height <= 0) {
                return { minScale: 0.35, maxScale: 2.2, fitScale: 1 };
            }
            const rawFit = Math.min(
                (vp.width - 20) / cs.width,
                (vp.height - 20) / cs.height
            );
            const fitScale = Math.max(0.26, Math.min(1.0, rawFit));
            const minScale = Math.max(0.22, Math.min(0.45, fitScale * 0.72));
            return { minScale, maxScale: 2.3, fitScale };
        },
        []
    );

    const clampTranslation = useCallback(
        (tx: number, ty: number, scale: number, vp: CanvasDimensions, cs: CanvasDimensions) => {
            if (vp.width <= 0 || vp.height <= 0) return { tx, ty };
            const sw = cs.width * scale;
            const sh = cs.height * scale;
            const marginX = Math.min(vp.width * 0.3, 84);
            const marginY = Math.min(vp.height * 0.3, 84);

            const minTx = marginX - cs.width / 2 - sw / 2;
            const maxTx = vp.width - marginX - cs.width / 2 + sw / 2;
            const minTy = marginY - cs.height / 2 - sh / 2;
            const maxTy = vp.height - marginY - cs.height / 2 + sh / 2;

            return {
                tx: Math.max(minTx, Math.min(maxTx, tx)),
                ty: Math.max(minTy, Math.min(maxTy, ty)),
            };
        },
        []
    );

    const applyTransformImmediate = useCallback(
        (nextTx: number, nextTy: number, nextScale: number) => {
            const clamped = clampTranslation(
                nextTx,
                nextTy,
                nextScale,
                viewportSizeRef.current,
                contentSizeRef.current
            );
            transformRef.current = { tx: clamped.tx, ty: clamped.ty, scale: nextScale };
            txAnim.setValue(clamped.tx);
            tyAnim.setValue(clamped.ty);
            scaleAnim.setValue(nextScale);
            updateZoomReadout(nextScale);
        },
        [clampTranslation, scaleAnim, txAnim, tyAnim, updateZoomReadout]
    );

    const fitToViewport = useCallback(
        (animated: boolean) => {
            const vp = viewportSizeRef.current;
            const cs = contentSizeRef.current;
            if (vp.width <= 0 || vp.height <= 0) return;

            const { fitScale } = getScaleLimits(vp, cs);
            const targetTx = (vp.width - cs.width) / 2;
            const targetTy = (vp.height - cs.height) / 2;
            transformRef.current = { tx: targetTx, ty: targetTy, scale: fitScale };
            updateZoomReadout(fitScale);

            if (animated) {
                Animated.parallel([
                    Animated.timing(txAnim, {
                        toValue: targetTx,
                        duration: 180,
                        useNativeDriver: true,
                    }),
                    Animated.timing(tyAnim, {
                        toValue: targetTy,
                        duration: 180,
                        useNativeDriver: true,
                    }),
                    Animated.timing(scaleAnim, {
                        toValue: fitScale,
                        duration: 180,
                        useNativeDriver: true,
                    }),
                ]).start();
            } else {
                txAnim.setValue(targetTx);
                tyAnim.setValue(targetTy);
                scaleAnim.setValue(fitScale);
            }
        },
        [getScaleLimits, scaleAnim, txAnim, tyAnim, updateZoomReadout]
    );

    const diagramSignature = `${tournament.id}-${tournament.format}-${roundRobinMode}-${contentSize.width}x${contentSize.height}`;

    useEffect(() => {
        if (viewportSize.width <= 0 || viewportSize.height <= 0) return;
        if (lastFittedSignatureRef.current !== diagramSignature) {
            lastFittedSignatureRef.current = diagramSignature;
            fitToViewport(false);
        }
    }, [diagramSignature, fitToViewport, viewportSize]);

    const zoomByFactor = useCallback(
        (factor: number) => {
            const vp = viewportSizeRef.current;
            const cs = contentSizeRef.current;
            if (vp.width <= 0 || vp.height <= 0) return;

            const { minScale, maxScale } = getScaleLimits(vp, cs);
            const cur = transformRef.current;
            const nextScale = Math.max(minScale, Math.min(maxScale, cur.scale * factor));
            const ratio = nextScale / cur.scale;
            const focalX = vp.width / 2;
            const focalY = vp.height / 2;

            const rawTx = focalX - cs.width / 2 - ratio * (focalX - cs.width / 2 - cur.tx);
            const rawTy = focalY - cs.height / 2 - ratio * (focalY - cs.height / 2 - cur.ty);
            const clamped = clampTranslation(rawTx, rawTy, nextScale, vp, cs);
            transformRef.current = { tx: clamped.tx, ty: clamped.ty, scale: nextScale };
            updateZoomReadout(nextScale);

            Animated.parallel([
                Animated.timing(txAnim, {
                    toValue: clamped.tx,
                    duration: 140,
                    useNativeDriver: true,
                }),
                Animated.timing(tyAnim, {
                    toValue: clamped.ty,
                    duration: 140,
                    useNativeDriver: true,
                }),
                Animated.timing(scaleAnim, {
                    toValue: nextScale,
                    duration: 140,
                    useNativeDriver: true,
                }),
            ]).start();
        },
        [clampTranslation, getScaleLimits, scaleAnim, txAnim, tyAnim, updateZoomReadout]
    );

    const refreshViewportWindowOrigin = useCallback(() => {
        viewportRef.current?.measureInWindow((x: number, y: number) => {
            viewportPageOriginRef.current = { x, y };
        });
    }, []);

    const handleViewportLayout = (e: LayoutChangeEvent) => {
        const { width, height } = e.nativeEvent.layout;
        if (width !== viewportSize.width || height !== viewportSize.height) {
            setViewportSize({ width, height });
        }
        requestAnimationFrame(refreshViewportWindowOrigin);
    };

    // Gesture session snapshot (updated cleanly on touch-count transitions)
    const gestureSessionRef = useRef<{
        mode: 0 | 1 | 2;
        startTx: number;
        startTy: number;
        startScale: number;
        startAnchorX: number;
        startAnchorY: number;
        startPinchDist: number;
    }>({
        mode: 0,
        startTx: 0,
        startTy: 0,
        startScale: 1,
        startAnchorX: 0,
        startAnchorY: 0,
        startPinchDist: 1,
    });

    const beginOrSwitchGestureMode = useCallback(
        (evt: GestureResponderEvent) => {
            const touches = evt.nativeEvent.touches;
            const origin = viewportPageOriginRef.current;
            const cur = transformRef.current;

            if (touches.length >= 2) {
                const t1 = touches[0];
                const t2 = touches[1];
                const x1 = t1.pageX - origin.x;
                const y1 = t1.pageY - origin.y;
                const x2 = t2.pageX - origin.x;
                const y2 = t2.pageY - origin.y;
                const dist = Math.max(8, Math.hypot(x2 - x1, y2 - y1));
                gestureSessionRef.current = {
                    mode: 2,
                    startTx: cur.tx,
                    startTy: cur.ty,
                    startScale: cur.scale,
                    startAnchorX: (x1 + x2) / 2,
                    startAnchorY: (y1 + y2) / 2,
                    startPinchDist: dist,
                };
            } else if (touches.length === 1) {
                const t = touches[0];
                gestureSessionRef.current = {
                    mode: 1,
                    startTx: cur.tx,
                    startTy: cur.ty,
                    startScale: cur.scale,
                    startAnchorX: t.pageX - origin.x,
                    startAnchorY: t.pageY - origin.y,
                    startPinchDist: 1,
                };
            }
        },
        []
    );

    const panResponder = useMemo(
        () =>
            PanResponder.create({
                onStartShouldSetPanResponder: (evt) => evt.nativeEvent.touches.length >= 2,
                onMoveShouldSetPanResponder: (evt, gs) =>
                    evt.nativeEvent.touches.length >= 2 || Math.hypot(gs.dx, gs.dy) > 7,
                onMoveShouldSetPanResponderCapture: (evt, gs) =>
                    evt.nativeEvent.touches.length >= 2 || Math.hypot(gs.dx, gs.dy) > 7,
                onPanResponderGrant: (evt) => {
                    refreshViewportWindowOrigin();
                    gestureGuardUntilRef.current = Date.now() + 220;
                    beginOrSwitchGestureMode(evt);
                },
                onPanResponderMove: (evt) => {
                    const touches = evt.nativeEvent.touches;
                    const desiredMode: 0 | 1 | 2 =
                        touches.length >= 2 ? 2 : touches.length === 1 ? 1 : 0;
                    if (desiredMode === 0) return;

                    gestureGuardUntilRef.current = Date.now() + 220;
                    if (gestureSessionRef.current.mode !== desiredMode) {
                        beginOrSwitchGestureMode(evt);
                        return;
                    }

                    const snap = gestureSessionRef.current;
                    const origin = viewportPageOriginRef.current;

                    if (desiredMode === 2 && touches.length >= 2) {
                        const t1 = touches[0];
                        const t2 = touches[1];
                        const x1 = t1.pageX - origin.x;
                        const y1 = t1.pageY - origin.y;
                        const x2 = t2.pageX - origin.x;
                        const y2 = t2.pageY - origin.y;
                        const dist = Math.max(8, Math.hypot(x2 - x1, y2 - y1));
                        const midX = (x1 + x2) / 2;
                        const midY = (y1 + y2) / 2;

                        const { minScale, maxScale } = getScaleLimits(
                            viewportSizeRef.current,
                            contentSizeRef.current
                        );
                        const nextScale = Math.max(
                            minScale,
                            Math.min(maxScale, snap.startScale * (dist / snap.startPinchDist))
                        );
                        const ratio = nextScale / snap.startScale;
                        const cs = contentSizeRef.current;

                        const nextTx =
                            midX -
                            cs.width / 2 -
                            ratio * (snap.startAnchorX - cs.width / 2 - snap.startTx);
                        const nextTy =
                            midY -
                            cs.height / 2 -
                            ratio * (snap.startAnchorY - cs.height / 2 - snap.startTy);

                        applyTransformImmediate(nextTx, nextTy, nextScale);
                    } else if (desiredMode === 1 && touches.length === 1) {
                        const t = touches[0];
                        const curX = t.pageX - origin.x;
                        const curY = t.pageY - origin.y;
                        applyTransformImmediate(
                            snap.startTx + (curX - snap.startAnchorX),
                            snap.startTy + (curY - snap.startAnchorY),
                            snap.startScale
                        );
                    }
                },
                onPanResponderRelease: () => {
                    gestureSessionRef.current.mode = 0;
                    gestureGuardUntilRef.current = Date.now() + 180;
                },
                onPanResponderTerminate: () => {
                    gestureSessionRef.current.mode = 0;
                    gestureGuardUntilRef.current = Date.now() + 180;
                },
            }),
        [
            applyTransformImmediate,
            beginOrSwitchGestureMode,
            getScaleLimits,
            refreshViewportWindowOrigin,
        ]
    );

    const handleCardTap = useCallback(
        (matchState: MatchDerivedState) => {
            if (Date.now() < gestureGuardUntilRef.current) return;
            onSelectFixture(matchState);
        },
        [onSelectFixture]
    );

    const teamsById = useMemo(() => {
        const map = new Map<number, Team>();
        teams.forEach((t) => map.set(t.id, t));
        return map;
    }, [teams]);

    return (
        <View
            ref={viewportRef}
            onLayout={handleViewportLayout}
            style={[
                styles.viewport,
                {
                    backgroundColor: theme.surfaceSubtle,
                    borderColor: theme.border,
                },
            ]}
            {...panResponder.panHandlers}
        >
            {viewportSize.width > 0 && (
                <Animated.View
                    style={[
                        styles.diagramLayer,
                        {
                            width: contentSize.width,
                            height: contentSize.height,
                            transform: [
                                { translateX: txAnim },
                                { translateY: tyAnim },
                                { scale: scaleAnim },
                            ],
                        },
                    ]}
                >
                    {isKnockout ? (
                        <KnockoutBracketDiagram
                            teams={teams}
                            derivedMatches={derivedMatches}
                            theme={theme}
                            onPressMatch={handleCardTap}
                        />
                    ) : roundRobinMode === 'MATRIX' ? (
                        <RoundRobinMatrixDiagram
                            teams={teams}
                            derivedMatches={derivedMatches}
                            isDoubleRoundRobin={isDoubleRoundRobin}
                            theme={theme}
                            onPressMatch={handleCardTap}
                        />
                    ) : (
                        <RoundRobinRoundsDiagram
                            rounds={rounds}
                            teamsById={teamsById}
                            derivedMatches={derivedMatches}
                            isDoubleRoundRobin={isDoubleRoundRobin}
                            theme={theme}
                            onPressMatch={handleCardTap}
                        />
                    )}
                </Animated.View>
            )}

            {/* Floating Compact Zoom Controls Overlay */}
            <View
                style={[
                    styles.zoomControlsBar,
                    {
                        backgroundColor: theme.surface,
                        borderColor: theme.border,
                    },
                ]}
            >
                <TouchableOpacity
                    onPress={() => zoomByFactor(0.8)}
                    accessibilityRole="button"
                    accessibilityLabel="Zoom out diagram"
                    style={styles.zoomBtn}
                    activeOpacity={0.75}
                >
                    <MaterialCommunityIcons name="minus" size={16} color={theme.textPrimary} />
                </TouchableOpacity>
                <Text style={[styles.zoomReadout, styles.tabularNum, { color: theme.textSecondary }]}>
                    {zoomPercent}%
                </Text>
                <TouchableOpacity
                    onPress={() => zoomByFactor(1.25)}
                    accessibilityRole="button"
                    accessibilityLabel="Zoom in diagram"
                    style={styles.zoomBtn}
                    activeOpacity={0.75}
                >
                    <MaterialCommunityIcons name="plus" size={16} color={theme.textPrimary} />
                </TouchableOpacity>
                <View style={[styles.zoomDivider, { backgroundColor: theme.border }]} />
                <TouchableOpacity
                    onPress={() => fitToViewport(true)}
                    accessibilityRole="button"
                    accessibilityLabel="Fit diagram to screen"
                    style={styles.fitBtn}
                    activeOpacity={0.75}
                >
                    <Text style={[styles.fitBtnText, { color: theme.primary }]}>Fit</Text>
                </TouchableOpacity>
            </View>
        </View>
    );
};

const styles = StyleSheet.create({
    viewport: {
        flex: 1,
        borderRadius: 14,
        borderWidth: 1,
        overflow: 'hidden',
        position: 'relative',
    },
    diagramLayer: {
        position: 'absolute',
        left: 0,
        top: 0,
    },
    tabularNum: {
        fontVariant: ['tabular-nums'],
    },
    zoomControlsBar: {
        position: 'absolute',
        right: 10,
        bottom: 10,
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 10,
        borderWidth: 1,
        paddingHorizontal: 4,
        paddingVertical: 3,
        gap: 2,
    },
    zoomBtn: {
        width: 30,
        height: 30,
        borderRadius: 7,
        alignItems: 'center',
        justifyContent: 'center',
    },
    zoomReadout: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
        minWidth: 38,
        textAlign: 'center',
    },
    zoomDivider: {
        width: 1,
        height: 18,
        marginHorizontal: 2,
    },
    fitBtn: {
        height: 30,
        paddingHorizontal: 8,
        borderRadius: 7,
        alignItems: 'center',
        justifyContent: 'center',
    },
    fitBtnText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
    },

    // Matrix Styles
    matrixCornerCell: {
        borderRadius: 10,
        paddingHorizontal: 10,
        justifyContent: 'center',
        gap: 2,
    },
    matrixCornerLabel: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 10,
        fontWeight: '900',
        letterSpacing: 0.7,
    },
    matrixCornerSub: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 10,
        fontWeight: '600',
    },
    matrixColHeader: {
        borderRadius: 10,
        borderWidth: 1,
        paddingHorizontal: 6,
        paddingVertical: 4,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
    },
    matrixRowHeader: {
        borderRadius: 10,
        borderWidth: 1,
        paddingHorizontal: 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
    },
    miniBadge: {
        width: 22,
        height: 22,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
    },
    miniBadgeText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 9,
        fontWeight: '900',
    },
    matrixHeaderName: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 10,
        fontWeight: '700',
        textAlign: 'center',
    },
    matrixHeaderSeed: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 9,
        fontWeight: '700',
    },
    matrixRowName: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '700',
        lineHeight: 14,
    },
    matrixEmptyCell: {
        borderRadius: 10,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    matrixSelfDash: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '700',
    },
    matrixFixtureCell: {
        borderRadius: 10,
        borderWidth: 1,
        paddingHorizontal: 7,
        paddingVertical: 6,
        justifyContent: 'space-between',
    },
    matrixCellTopRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    matrixRoundMicro: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 9,
        fontWeight: '800',
    },
    matrixStatusPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        borderRadius: 5,
        paddingHorizontal: 4,
        paddingVertical: 1.5,
    },
    matrixStatusText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 8.5,
        fontWeight: '900',
    },
    matrixPrimaryVal: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
    },
    matrixSecondaryVal: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 9.5,
        fontWeight: '600',
    },

    // Shared Node Card Styles
    nodeCard: {
        borderRadius: 11,
        overflow: 'hidden',
    },
    nodeHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 9,
        paddingVertical: 5,
        borderBottomWidth: 1,
        gap: 6,
    },
    nodeHeaderStage: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 10,
        fontWeight: '800',
        flex: 1,
    },
    nodeBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 3,
        borderRadius: 5,
        paddingHorizontal: 5,
        paddingVertical: 2,
    },
    nodeBadgeText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 9,
        fontWeight: '900',
    },
    nodeBody: {
        flex: 1,
        paddingHorizontal: 9,
        paddingVertical: 7,
        justifyContent: 'space-evenly',
    },
    nodeTeamRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    nodeTeamDot: {
        width: 8,
        height: 8,
        borderRadius: 4,
    },
    nodeTeamName: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        flex: 1,
    },
    nodeTeamScore: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11.5,
        fontWeight: '800',
    },

    // Round Column Headers & Byes
    roundDiagramHeader: {
        borderRadius: 9,
        paddingHorizontal: 10,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    roundDiagramTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
        letterSpacing: 0.3,
    },
    legTag: {
        borderRadius: 5,
        paddingHorizontal: 6,
        paddingVertical: 2,
    },
    legTagText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 9,
        fontWeight: '900',
    },
    byePillNode: {
        borderRadius: 9,
        borderWidth: 1,
        borderStyle: 'dashed',
        paddingHorizontal: 10,
        justifyContent: 'center',
    },
    byePillText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '700',
    },

    // Knockout Specific Nodes
    koByeNode: {
        borderRadius: 10,
        borderWidth: 1,
        borderStyle: 'dashed',
        paddingHorizontal: 10,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    koByeTeamName: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '700',
    },
    koByeLabel: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 9.5,
        fontWeight: '800',
    },
    championCard: {
        borderRadius: 12,
        borderWidth: 1.5,
        paddingHorizontal: 12,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 7,
    },
    championIconBox: {
        width: 34,
        height: 34,
        borderRadius: 17,
        alignItems: 'center',
        justifyContent: 'center',
    },
    championLabel: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12.5,
        fontWeight: '800',
        textAlign: 'center',
    },
});
