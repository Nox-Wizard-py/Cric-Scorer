import React from 'react';
import {
    Modal,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { APP_FONT_FAMILY } from '../../constants/colors';
import { useTheme } from '../../constants/theme';
import { deriveTeamInitials } from '../../database/teamRepository';
import { MatchDerivedState } from '../../engine/scoringEngine';
import { formatMatchStageLabel } from '../../engine/tournamentEngine';
import { resolveTournamentMatchTarget } from '../../utils/tournamentMatchNavigation';

interface FixtureDetailsModalProps {
    visible: boolean;
    matchState: MatchDerivedState | null;
    isKnockout: boolean;
    totalRoundRobinRounds?: number;
    isDoubleRoundRobin?: boolean;
    feederHomeText?: string | null;
    feederAwayText?: string | null;
    hasConflict?: boolean;
    onActionPress?: (matchState: MatchDerivedState) => void;
    onClose: () => void;
}

export const FixtureDetailsModal: React.FC<FixtureDetailsModalProps> = ({
    visible,
    matchState,
    isKnockout,
    totalRoundRobinRounds,
    isDoubleRoundRobin = false,
    feederHomeText,
    feederAwayText,
    hasConflict = false,
    onActionPress,
    onClose,
}) => {
    const { theme } = useTheme();
    if (!matchState) return null;

    const { match, firstBatTeam, firstBowlTeam, inning1, inning2, lifecycleStatus, result } =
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
    const isTieOutcome = lifecycleStatus === 'COMPLETED' && result?.outcome === 'TIE';
    const isNoResultOutcome = lifecycleStatus === 'NO_RESULT' || result?.outcome === 'NO_RESULT';
    const isBlockedKnockout = isKnockout && (isTieOutcome || isNoResultOutcome);

    const statusInfo = (() => {
        if (isBlockedKnockout) {
            return {
                label: isTieOutcome ? 'TIE — BLOCKED' : 'NO RESULT — BLOCKED',
                icon: 'alert-circle-outline' as const,
                bg: theme.dangerContainer,
                fg: theme.onDangerContainer,
            };
        }
        if (lifecycleStatus === 'COMPLETED') {
            return {
                label: isTieOutcome ? 'TIED' : 'COMPLETED',
                icon: 'check-circle' as const,
                bg: theme.primaryContainer,
                fg: theme.onPrimaryContainer,
            };
        }
        if (lifecycleStatus === 'LIVE') {
            return {
                label: 'LIVE',
                icon: 'broadcast' as const,
                bg: theme.primaryContainer,
                fg: theme.primary,
            };
        }
        if (isNoResultOutcome) {
            return {
                label: 'NO RESULT',
                icon: 'minus-circle-outline' as const,
                bg: theme.dangerContainer,
                fg: theme.onDangerContainer,
            };
        }
        if (isHomeTbd || isAwayTbd) {
            return {
                label: 'AWAITING QUALIFIER',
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
    })();

    const stageLabel = formatMatchStageLabel(match.stage, match.round_number);
    const legLabel =
        !isKnockout && isDoubleRoundRobin && totalRoundRobinRounds && match.round_number
            ? match.round_number > Math.ceil(totalRoundRobinRounds / 2)
                ? ' · Leg 2'
                : ' · Leg 1'
            : '';

    const hasInningsData =
        lifecycleStatus !== 'SCHEDULED' &&
        (inning1.totalRuns > 0 || inning1.wickets > 0 || inning1.legalBalls > 0 || Boolean(inning2));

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
    const navTarget = resolveTournamentMatchTarget(matchState);
    const primaryActionLabel = onActionPress ? navTarget.actionLabel : null;

    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
            <Pressable
                style={[styles.overlay, { backgroundColor: theme.modalOverlay }]}
                onPress={onClose}
            >
                <Pressable
                    onPress={(e) => e.stopPropagation()}
                    style={[
                        styles.card,
                        { backgroundColor: theme.surface, borderColor: theme.border },
                    ]}
                >
                    <View style={styles.headerRow}>
                        <View style={styles.headerMetaCol}>
                            <Text style={[styles.stageEyebrow, { color: theme.textSecondary }]}>
                                {`${stageLabel}${legLabel} · ${match.overs} OV`}
                            </Text>
                            <View style={[styles.statusBadge, { backgroundColor: statusInfo.bg }]}>
                                <MaterialCommunityIcons
                                    name={statusInfo.icon}
                                    size={13}
                                    color={statusInfo.fg}
                                />
                                <Text style={[styles.statusBadgeText, { color: statusInfo.fg }]}>
                                    {statusInfo.label}
                                </Text>
                            </View>
                        </View>

                        <TouchableOpacity
                            onPress={onClose}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            accessibilityRole="button"
                            accessibilityLabel="Close fixture details"
                            style={[styles.closeIconBtn, { backgroundColor: theme.surfaceSubtle }]}
                        >
                            <MaterialCommunityIcons
                                name="close"
                                size={18}
                                color={theme.textPrimary}
                            />
                        </TouchableOpacity>
                    </View>

                    <ScrollView
                        style={styles.bodyScroll}
                        contentContainerStyle={styles.bodyContent}
                        showsVerticalScrollIndicator={false}
                    >
                        {/* Participants Card */}
                        <View
                            style={[
                                styles.matchupBox,
                                { backgroundColor: theme.surfaceSubtle, borderColor: theme.border },
                            ]}
                        >
                            {[
                                {
                                    slot: 'HOME',
                                    team: homeTeam,
                                    isTbd: isHomeTbd,
                                    won: homeWon,
                                },
                                {
                                    slot: 'AWAY',
                                    team: awayTeam,
                                    isTbd: isAwayTbd,
                                    won: awayWon,
                                },
                            ].map((entry, idx) => (
                                <View
                                    key={entry.slot}
                                    style={[
                                        styles.teamRow,
                                        idx === 0 && {
                                            borderBottomWidth: 1,
                                            borderBottomColor: theme.border,
                                        },
                                    ]}
                                >
                                    <View
                                        style={[
                                            styles.teamAvatar,
                                            entry.isTbd
                                                ? {
                                                      backgroundColor: theme.surface,
                                                      borderWidth: 1,
                                                      borderStyle: 'dashed',
                                                      borderColor: theme.border,
                                                  }
                                                : {
                                                      backgroundColor:
                                                          entry.team.logo_color || theme.scoreboxBg,
                                                  },
                                        ]}
                                    >
                                        <Text
                                            style={[
                                                styles.teamAvatarText,
                                                {
                                                    color: entry.isTbd
                                                        ? theme.textSecondary
                                                        : theme.onPrimary,
                                                },
                                            ]}
                                        >
                                            {entry.isTbd ? '?' : deriveTeamInitials(entry.team.name)}
                                        </Text>
                                    </View>

                                    <View style={styles.teamNameCol}>
                                        <Text
                                            style={[
                                                styles.teamNameText,
                                                {
                                                    color: entry.isTbd
                                                        ? theme.textSecondary
                                                        : theme.textPrimary,
                                                },
                                            ]}
                                            numberOfLines={2}
                                        >
                                            {entry.isTbd
                                                ? (entry.slot === 'HOME'
                                                      ? feederHomeText
                                                      : feederAwayText) || 'TBD (Awaiting opponent)'
                                                : entry.team.name}
                                        </Text>
                                        <Text style={[styles.slotLabel, { color: theme.textSecondary }]}>
                                            {entry.slot}
                                        </Text>
                                    </View>

                                    {entry.won && (
                                        <View
                                            style={[
                                                styles.winnerTag,
                                                { backgroundColor: theme.primaryContainer },
                                            ]}
                                        >
                                            <MaterialCommunityIcons
                                                name="trophy-variant-outline"
                                                size={12}
                                                color={theme.primary}
                                            />
                                            <Text
                                                style={[
                                                    styles.winnerTagText,
                                                    { color: theme.onPrimaryContainer },
                                                ]}
                                            >
                                                WON
                                            </Text>
                                        </View>
                                    )}
                                </View>
                            ))}
                        </View>

                        {/* Innings / Score Details */}
                        {hasInningsData && (
                            <View
                                style={[
                                    styles.scoresBox,
                                    { backgroundColor: theme.scoreboxBg },
                                ]}
                            >
                                <View style={styles.scoreRow}>
                                    <Text
                                        style={[styles.scoreTeamName, { color: theme.scoreboxMuted }]}
                                        numberOfLines={1}
                                    >
                                        {firstBatTeam.name}
                                    </Text>
                                    <Text
                                        style={[
                                            styles.scoreNumbers,
                                            styles.tabularNum,
                                            { color: theme.scoreboxText },
                                        ]}
                                    >
                                        {inning1.totalRuns}/{inning1.wickets} ({inning1.oversDisplay} ov)
                                    </Text>
                                </View>
                                {inning2 && (
                                    <View style={styles.scoreRow}>
                                        <Text
                                            style={[
                                                styles.scoreTeamName,
                                                { color: theme.scoreboxMuted },
                                            ]}
                                            numberOfLines={1}
                                        >
                                            {firstBowlTeam.name}
                                        </Text>
                                        <Text
                                            style={[
                                                styles.scoreNumbers,
                                                styles.tabularNum,
                                                { color: theme.scoreboxText },
                                            ]}
                                        >
                                            {inning2.totalRuns}/{inning2.wickets} ({inning2.oversDisplay} ov)
                                        </Text>
                                    </View>
                                )}
                            </View>
                        )}

                        {/* Outcome / Progression Guidance */}
                        <View
                            style={[
                                styles.noteBox,
                                {
                                    backgroundColor: isBlockedKnockout
                                        ? theme.dangerContainer
                                        : result?.outcome === 'WIN'
                                          ? theme.primaryContainer
                                          : theme.surfaceSubtle,
                                    borderColor: isBlockedKnockout
                                        ? theme.danger
                                        : result?.outcome === 'WIN'
                                          ? theme.primary
                                          : theme.border,
                                },
                            ]}
                        >
                            <Text
                                style={[
                                    styles.noteText,
                                    {
                                        color: isBlockedKnockout || hasConflict
                                            ? theme.onDangerContainer
                                            : result?.outcome === 'WIN'
                                              ? theme.onPrimaryContainer
                                              : theme.textSecondary,
                                    },
                                ]}
                            >
                                {hasConflict
                                    ? 'Progression conflict detected: an upstream fixture changed while this match had already started. Review upstream results safely.'
                                    : isBlockedKnockout
                                      ? isTieOutcome
                                          ? 'Match ended in a Tie. Knockout progression to the next round is paused until a winner is resolved.'
                                          : 'Match ended as No Result. Knockout progression to the next round is paused until a winner is resolved.'
                                      : result?.outcome === 'WIN'
                                        ? `${result.winner} won ${result.margin}`
                                        : result?.isTie
                                          ? 'Match ended in a Tie.'
                                          : result?.isNoResult
                                            ? 'Match ended with No Result.'
                                            : lifecycleStatus === 'LIVE'
                                              ? 'Match is currently in progress. Resume scoring from the current delivery ledger.'
                                              : isHomeTbd || isAwayTbd
                                                ? 'Waiting for feeder round fixture(s) to finish before teams are assigned here.'
                                                : 'Fixture is scheduled and ready for pre-match squad preview, toss, and opening-player setup.'}
                            </Text>
                        </View>
                    </ScrollView>

                    <View style={styles.footerActionsRow}>
                        {primaryActionLabel && (
                            <TouchableOpacity
                                onPress={() => {
                                    const targetMatch = matchState;
                                    onClose();
                                    onActionPress?.(targetMatch);
                                }}
                                activeOpacity={0.85}
                                accessibilityRole="button"
                                style={[styles.closeBtn, styles.primaryActionBtn, { backgroundColor: theme.primary }]}
                            >
                                <Text style={[styles.closeBtnText, { color: theme.onPrimary }]}>
                                    {primaryActionLabel}
                                </Text>
                            </TouchableOpacity>
                        )}
                        <TouchableOpacity
                            onPress={onClose}
                            activeOpacity={0.85}
                            accessibilityRole="button"
                            style={[
                                styles.closeBtn,
                                primaryActionLabel
                                    ? [
                                          styles.secondaryCloseBtn,
                                          {
                                              backgroundColor: theme.surfaceSubtle,
                                              borderColor: theme.border,
                                              borderWidth: 1,
                                          },
                                      ]
                                    : { backgroundColor: theme.primary, flex: 1 },
                            ]}
                        >
                            <Text
                                style={[
                                    styles.closeBtnText,
                                    {
                                        color: primaryActionLabel
                                            ? theme.textPrimary
                                            : theme.onPrimary,
                                    },
                                ]}
                            >
                                {primaryActionLabel ? 'Close' : 'Done'}
                            </Text>
                        </TouchableOpacity>
                    </View>
                </Pressable>
            </Pressable>
        </Modal>
    );
};

const styles = StyleSheet.create({
    overlay: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: 20,
    },
    card: {
        width: '100%',
        maxWidth: 420,
        maxHeight: '84%',
        borderRadius: 16,
        borderWidth: 1,
        padding: 16,
        gap: 12,
    },
    headerRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 12,
    },
    headerMetaCol: {
        flex: 1,
        gap: 6,
    },
    stageEyebrow: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 0.7,
    },
    statusBadge: {
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        borderRadius: 999,
        paddingHorizontal: 10,
        paddingVertical: 4,
    },
    statusBadgeText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 0.4,
    },
    closeIconBtn: {
        width: 32,
        height: 32,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
    },
    bodyScroll: {
        flexGrow: 0,
    },
    bodyContent: {
        gap: 12,
    },
    matchupBox: {
        borderRadius: 12,
        borderWidth: 1,
        overflow: 'hidden',
    },
    teamRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 12,
        paddingVertical: 11,
        gap: 10,
    },
    teamAvatar: {
        width: 34,
        height: 34,
        borderRadius: 9,
        alignItems: 'center',
        justifyContent: 'center',
    },
    teamAvatarText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
    },
    teamNameCol: {
        flex: 1,
        gap: 1,
    },
    teamNameText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '700',
    },
    slotLabel: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 10,
        fontWeight: '700',
        letterSpacing: 0.6,
    },
    winnerTag: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        borderRadius: 6,
        paddingHorizontal: 7,
        paddingVertical: 4,
    },
    winnerTagText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 10,
        fontWeight: '800',
    },
    scoresBox: {
        borderRadius: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        gap: 6,
    },
    scoreRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
    },
    scoreTeamName: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '700',
        flex: 1,
    },
    scoreNumbers: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        fontWeight: '800',
    },
    tabularNum: {
        fontVariant: ['tabular-nums'],
    },
    noteBox: {
        borderRadius: 10,
        borderWidth: 1,
        paddingHorizontal: 12,
        paddingVertical: 10,
    },
    noteText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        lineHeight: 18,
        fontWeight: '600',
    },
    closeBtn: {
        minHeight: 46,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 14,
    },
    footerActionsRow: {
        flexDirection: 'row',
        gap: 10,
    },
    primaryActionBtn: {
        flex: 2,
    },
    secondaryCloseBtn: {
        flex: 1,
    },
    closeBtnText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        fontWeight: '800',
    },
});
