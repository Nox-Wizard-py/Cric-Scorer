import React, { useCallback, useEffect, useState } from 'react';
import {
    AccessibilityInfo,
    LayoutChangeEvent,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    useWindowDimensions,
} from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { CannonConfetti } from 'react-native-fast-confetti';
import { db } from '../database/db';
import { Delivery, Match, Player, Team } from '../database/types';
import {
    InningsDerivedState,
    MatchDerivedState,
    deriveMatchState,
} from '../engine/scoringEngine';
import { ScreenWrapper } from '../components/ScreenWrapper';
import { AppHeader } from '../components/AppHeader';
import { APP_FONT_FAMILY } from '../constants/colors';
import { useTheme } from '../constants/theme';

const CONFETTI_COLORS = ['#00B48A', '#F59E0B', '#FFFFFF', '#38BDF8', '#EF4444'];

export default function MatchResultScreen() {
    const route = useRoute<any>();
    const navigation = useNavigation<any>();
    const insets = useSafeAreaInsets();
    const { theme } = useTheme();
    const { width: winWidth, height: winHeight } = useWindowDimensions();
    const { matchId, winner, winnerTeamId: paramWinnerTeamId, margin } = route.params || {
        matchId: undefined,
        winner: 'Match Complete',
        winnerTeamId: null,
        margin: '',
    };

    const [matchState, setMatchState] = useState<MatchDerivedState | null>(null);
    const [reduceMotion, setReduceMotion] = useState(false);
    const [overlaySize, setOverlaySize] = useState<{ width: number; height: number }>({
        width: winWidth,
        height: winHeight,
    });

    const handleOverlayLayout = (e: LayoutChangeEvent) => {
        const { width, height } = e.nativeEvent.layout;
        if (width > 0 && height > 0) {
            setOverlaySize({ width, height });
        }
    };

    useEffect(() => {
        AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
        const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
        return () => sub.remove();
    }, []);

    useFocusEffect(
        useCallback(() => {
            if (!matchId) return;
            const match = db.getFirstSync('SELECT * FROM Matches WHERE id = ?', matchId) as Match | null;
            if (!match) return;

            const homeTeam =
                match.home_team_id !== null
                    ? (db.getFirstSync('SELECT * FROM Teams WHERE id = ?', match.home_team_id) as Team | null)
                    : null;
            const awayTeam =
                match.away_team_id !== null
                    ? (db.getFirstSync('SELECT * FROM Teams WHERE id = ?', match.away_team_id) as Team | null)
                    : null;
            if (!homeTeam || !awayTeam) return;
            const players = db.getAllSync(
                'SELECT * FROM Players WHERE team_id IN (?, ?) ORDER BY id ASC',
                homeTeam.id,
                awayTeam.id
            ) as Player[];
            const deliveries = db.getAllSync(
                'SELECT * FROM Deliveries WHERE match_id = ? ORDER BY inning ASC, id ASC',
                matchId
            ) as Delivery[];

            setMatchState(deriveMatchState({ match, homeTeam, awayTeam, players, deliveries }));
        }, [matchId])
    );

    const displayWinner = matchState?.result?.winner || winner || 'Match Complete';
    const winnerTeamId = matchState?.result?.winnerTeamId ?? paramWinnerTeamId ?? null;
    const displayMargin = matchState?.result ? matchState.result.margin : margin || '';
    const isTie = matchState?.result?.isTie ?? displayWinner === 'Match Tied';
    const isNoResult = matchState?.result?.isNoResult ?? displayWinner === 'No Result';
    const showConfetti = !isTie && !isNoResult && !reduceMotion;
    const tournamentId = matchState?.match.tournament_id ?? route.params?.tournamentId ?? null;

    const handleReturnPress = () => {
        if (tournamentId) {
            const routes = navigation.getState()?.routes ?? [];
            const hasWorkspace = routes.some((r: any) => r.name === 'TournamentWorkspace');
            if (hasWorkspace) {
                navigation.popTo('TournamentWorkspace', { tournamentId });
            } else {
                navigation.navigate('TournamentWorkspace', { tournamentId });
            }
            return;
        }
        navigation.popToTop();
    };

    const renderInningsRow = (innings: InningsDerivedState) => {
        const isWinningTeam =
            !isTie &&
            !isNoResult &&
            (winnerTeamId !== null
                ? innings.battingTeam.id === winnerTeamId
                : innings.battingTeam.name === displayWinner);
        return (
            <View
                key={innings.inning}
                style={[
                    styles.inningsRow,
                    isWinningTeam
                        ? {
                              backgroundColor: theme.primaryContainer,
                              borderColor: theme.primary,
                          }
                        : {
                              backgroundColor: theme.surfaceSubtle,
                              borderColor: theme.border,
                          },
                ]}
            >
                <View style={styles.inningsTeamWrap}>
                    <Text
                        style={[
                            styles.inningsTeamText,
                            {
                                color: isWinningTeam
                                    ? theme.onPrimaryContainer
                                    : theme.textPrimary,
                            },
                        ]}
                        numberOfLines={1}
                    >
                        {innings.battingTeam.name}
                    </Text>
                </View>

                <Text
                    style={[
                        styles.inningsScoreText,
                        styles.tabularNum,
                        { color: isWinningTeam ? theme.primary : theme.textPrimary },
                    ]}
                >
                    {innings.totalRuns}/{innings.wickets}{' '}
                    <Text
                        style={[
                            styles.inningsOversText,
                            { color: isWinningTeam ? theme.onPrimaryContainer : theme.textSecondary },
                        ]}
                    >
                        ({innings.oversDisplay} ov)
                    </Text>
                </Text>
            </View>
        );
    };

    return (
        <ScreenWrapper noPadding edges={['top']}>
            <AppHeader title="Match Result" badge="FINAL" />

            <View style={[styles.root, { backgroundColor: theme.background }]}>
                <ScrollView
                    contentContainerStyle={[
                        styles.scrollContent,
                        { paddingBottom: Math.max(insets.bottom, 20) + 12 },
                    ]}
                    showsVerticalScrollIndicator={false}
                >
                    <View
                        style={[
                            styles.resultCard,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        {/* Hero Winner Banner */}
                        <View
                            style={[
                                styles.heroBanner,
                                { backgroundColor: theme.scoreboxBg, borderBottomColor: theme.primary },
                            ]}
                        >
                            <View style={styles.trophyRing}>
                                <MaterialCommunityIcons
                                    name={isNoResult ? 'weather-pouring' : isTie ? 'handshake-outline' : 'trophy'}
                                    size={40}
                                    color={theme.warning}
                                />
                            </View>

                            <Text
                                style={[
                                    styles.statusEyebrow,
                                    { color: isTie || isNoResult ? theme.scoreboxMuted : theme.scoreAccent },
                                ]}
                            >
                                {isNoResult ? 'MATCH ENDED' : isTie ? 'MATCH TIED' : 'MATCH WINNER'}
                            </Text>

                            <Text style={[styles.winnerName, { color: theme.scoreboxText }]}>
                                {displayWinner}
                            </Text>

                            {displayMargin ? (
                                <View style={styles.marginPill}>
                                    <Text style={[styles.marginPillText, { color: theme.scoreAccent }]}>
                                        Won {displayMargin}
                                    </Text>
                                </View>
                            ) : (
                                <View style={[styles.marginPill, styles.tiePill]}>
                                    <Text style={[styles.marginPillText, { color: theme.scoreboxMuted }]}>
                                        {isNoResult ? 'No Official Result' : 'Scores Level'}
                                    </Text>
                                </View>
                            )}
                        </View>

                        {/* Body: Innings Score Summary + Actions */}
                        <View style={styles.cardBody}>
                            {matchState && (
                                <View style={styles.summarySection}>
                                    {renderInningsRow(matchState.inning1)}
                                    {matchState.inning2 && renderInningsRow(matchState.inning2)}
                                </View>
                            )}

                            {/* Equal-width 50/50 Actions Row */}
                            <View style={styles.secondaryRow}>
                                <TouchableOpacity
                                    style={[
                                        styles.secondaryBtn,
                                        {
                                            backgroundColor: theme.surfaceSubtle,
                                            borderColor: theme.border,
                                            opacity: matchId ? 1 : 0.5,
                                        },
                                    ]}
                                    disabled={!matchId}
                                    onPress={() => matchId && navigation.navigate('Graph', { matchId })}
                                    activeOpacity={0.8}
                                    accessibilityRole="button"
                                    accessibilityLabel="View runs per over graph"
                                >
                                    <MaterialCommunityIcons
                                        name="chart-bar"
                                        size={18}
                                        color={theme.primary}
                                    />
                                    <Text style={[styles.secondaryBtnText, { color: theme.textPrimary }]}>
                                        View Graph
                                    </Text>
                                </TouchableOpacity>

                                <TouchableOpacity
                                    style={[
                                        styles.secondaryBtn,
                                        {
                                            backgroundColor: theme.surfaceSubtle,
                                            borderColor: theme.border,
                                            opacity: matchId ? 1 : 0.5,
                                        },
                                    ]}
                                    disabled={!matchId}
                                    onPress={() => matchId && navigation.navigate('Scorecard', { matchId })}
                                    activeOpacity={0.8}
                                    accessibilityRole="button"
                                    accessibilityLabel="View full scorecard"
                                >
                                    <MaterialCommunityIcons
                                        name="clipboard-text-outline"
                                        size={18}
                                        color={theme.primary}
                                    />
                                    <Text style={[styles.secondaryBtnText, { color: theme.textPrimary }]}>
                                        View Scorecard
                                    </Text>
                                </TouchableOpacity>
                            </View>

                            {/* Primary Full-Width CTA */}
                            <TouchableOpacity
                                style={[styles.primaryCta, { backgroundColor: theme.primary }]}
                                onPress={handleReturnPress}
                                activeOpacity={0.85}
                                accessibilityRole="button"
                            >
                                <Text style={[styles.primaryCtaText, { color: theme.onPrimary }]}>
                                    {tournamentId ? 'RETURN TO TOURNAMENT' : 'RETURN HOME'}
                                </Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </ScrollView>

                {/* High-FPS Skia Dual Upper-Corner Upward-Arc Confetti Burst */}
                {showConfetti && (
                    <View
                        style={[StyleSheet.absoluteFill, styles.confettiOverlay]}
                        pointerEvents="none"
                        onLayout={handleOverlayLayout}
                    >
                        <CannonConfetti
                            autoplay
                            infinite={false}
                            fadeOutOnEnd
                            gravity={0.4}
                            drag={1.5}
                            sprayDuration={650}
                            colors={CONFETTI_COLORS}
                            reduceMotion="system"
                            containerStyle={styles.confettiContainer}
                        >
                            {[
                                { x: -8, y: Math.round(overlaySize.height * 0.16) },
                                { x: overlaySize.width + 8, y: Math.round(overlaySize.height * 0.16) },
                            ].map((originPos, idx) => (
                                <CannonConfetti.Origin
                                    key={idx}
                                    position={originPos}
                                    target={{ x: overlaySize.width * 0.5, y: -20 }}
                                    count={320}
                                    spread={Math.PI * 0.44}
                                    initialSpeed={0.85}
                                    speedVariation={{ min: 0.4, max: 1.0 }}
                                >
                                    <CannonConfetti.Flake width={8} height={16} radius={1} />
                                    <CannonConfetti.Flake size={9} radius={4.5} />
                                    <CannonConfetti.Flake size={10} radius={3} />
                                </CannonConfetti.Origin>
                            ))}
                        </CannonConfetti>
                    </View>
                )}
            </View>
        </ScreenWrapper>
    );
}

const styles = StyleSheet.create({
    root: {
        flex: 1,
        position: 'relative',
    },
    tabularNum: {
        fontVariant: ['tabular-nums'],
    },
    scrollContent: {
        flexGrow: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 18,
        paddingTop: 20,
    },
    confettiOverlay: {
        zIndex: 20,
    },
    confettiContainer: {
        width: '100%',
        height: '100%',
    },
    resultCard: {
        width: '100%',
        maxWidth: 400,
        borderRadius: 16,
        borderWidth: 1,
        overflow: 'hidden',
    },
    heroBanner: {
        paddingVertical: 26,
        paddingHorizontal: 20,
        alignItems: 'center',
        borderBottomWidth: 4,
    },
    trophyRing: {
        width: 76,
        height: 76,
        borderRadius: 38,
        backgroundColor: 'rgba(245, 158, 11, 0.14)',
        borderWidth: 1.5,
        borderColor: 'rgba(245, 158, 11, 0.45)',
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 14,
    },
    statusEyebrow: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 1.2,
        textTransform: 'uppercase',
        marginBottom: 6,
    },
    winnerName: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 28,
        fontWeight: '900',
        textAlign: 'center',
        lineHeight: 34,
        marginBottom: 12,
    },
    marginPill: {
        paddingVertical: 6,
        paddingHorizontal: 14,
        borderRadius: 999,
        backgroundColor: 'rgba(0, 180, 138, 0.18)',
        borderWidth: 1,
        borderColor: 'rgba(52, 211, 153, 0.38)',
    },
    tiePill: {
        backgroundColor: 'rgba(167, 192, 216, 0.14)',
        borderColor: 'rgba(167, 192, 216, 0.3)',
    },
    marginPillText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '800',
        letterSpacing: 0.2,
    },
    cardBody: {
        padding: 20,
        gap: 14,
    },
    summarySection: {
        gap: 8,
    },
    inningsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderRadius: 12,
        borderWidth: 1,
        gap: 10,
    },
    inningsTeamWrap: {
        flex: 1,
    },
    inningsTeamText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        fontWeight: '800',
    },
    inningsScoreText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 16,
        fontWeight: '900',
    },
    inningsOversText: {
        fontSize: 12,
        fontWeight: '700',
    },
    secondaryRow: {
        flexDirection: 'row',
        gap: 12,
        width: '100%',
    },
    secondaryBtn: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        minHeight: 48,
        borderRadius: 12,
        borderWidth: 1,
        paddingHorizontal: 10,
    },
    secondaryBtnText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '800',
    },
    primaryCta: {
        width: '100%',
        minHeight: 52,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    primaryCtaText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '800',
        letterSpacing: 0.8,
    },
});
