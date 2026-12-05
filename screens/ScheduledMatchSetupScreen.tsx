import React, { useCallback, useRef, useState } from 'react';
import {
    KeyboardAvoidingView,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons, MaterialIcons } from '@expo/vector-icons';
import { ScreenWrapper } from '../components/ScreenWrapper';
import { AppHeader } from '../components/AppHeader';
import { AnimatedSegmentedControl } from '../components/AnimatedSegmentedControl';
import { OpeningPlayersFields } from '../components/OpeningPlayersFields';
import { APP_FONT_FAMILY } from '../constants/colors';
import { useTheme } from '../constants/theme';
import { db } from '../database/db';
import { Match, Player } from '../database/types';
import { deriveTeamInitials } from '../database/teamRepository';
import {
    MatchSetupContext,
    PlayerSelectionInput,
    getMatchSetupContext,
    startScheduledMatch,
} from '../database/matchRepository';
import { describeKnockoutFeederSlot, formatMatchStageLabel } from '../engine/tournamentEngine';

const EMPTY_PLAYER: PlayerSelectionInput = { existingPlayerId: null, name: '' };

interface UnresolvedPreviewInfo {
    match: Match;
    tournamentName: string | null;
    homeLabel: string;
    awayLabel: string;
    feederHomeText: string | null;
    feederAwayText: string | null;
}

export default function ScheduledMatchSetupScreen() {
    const route = useRoute<any>();
    const navigation = useNavigation<any>();
    const insets = useSafeAreaInsets();
    const { theme } = useTheme();
    const { matchId, initialStep } = route.params || {};
    const startsWithPreview = initialStep === 'preview';

    const [step, setStep] = useState<'preview' | 'setup'>(
        startsWithPreview ? 'preview' : 'setup'
    );
    const [context, setContext] = useState<MatchSetupContext | null>(null);
    const [unresolvedInfo, setUnresolvedInfo] = useState<UnresolvedPreviewInfo | null>(null);
    const [tossSide, setTossSide] = useState<'Home' | 'Away' | null>(null);
    const [optTo, setOptTo] = useState<'Bat' | 'Bowl' | null>(null);
    const [striker, setStriker] = useState<PlayerSelectionInput>(EMPTY_PLAYER);
    const [nonStriker, setNonStriker] = useState<PlayerSelectionInput>(EMPTY_PLAYER);
    const [bowler, setBowler] = useState<PlayerSelectionInput>(EMPTY_PLAYER);
    const [error, setError] = useState<string | null>(null);
    const [starting, setStarting] = useState(false);
    const startingRef = useRef(false);

    useFocusEffect(
        useCallback(() => {
            if (!matchId) return;
            const ctx = getMatchSetupContext(matchId);
            setContext(ctx);

            if (ctx) {
                setUnresolvedInfo(null);
                if (ctx.match.toss_winner_id && ctx.match.opt_to) {
                    setTossSide(ctx.match.toss_winner_id === ctx.homeTeam.id ? 'Home' : 'Away');
                    setOptTo(ctx.match.opt_to);
                }
                return;
            }

            // Inspect whether this is an unresolved Knockout fixture rather than a missing record
            const rawMatch = db.getFirstSync(
                'SELECT * FROM Matches WHERE id = ?',
                matchId
            ) as Match | null;
            if (!rawMatch) {
                setUnresolvedInfo(null);
                return;
            }

            const tRow = rawMatch.tournament_id
                ? (db.getFirstSync(
                      'SELECT name FROM Tournaments WHERE id = ?',
                      rawMatch.tournament_id
                  ) as { name: string } | null)
                : null;
            const siblingMatches = rawMatch.tournament_id
                ? (db.getAllSync(
                      'SELECT * FROM Matches WHERE tournament_id = ? ORDER BY COALESCE(round_number, 0) ASC, COALESCE(bracket_position, 0) ASC, id ASC',
                      rawMatch.tournament_id
                  ) as Match[])
                : [];
            const resolveName = (tid: number | null) => {
                if (tid === null) return 'TBD';
                const team = db.getFirstSync('SELECT name FROM Teams WHERE id = ?', tid) as {
                    name: string;
                } | null;
                return team?.name ?? 'TBD';
            };

            setUnresolvedInfo({
                match: rawMatch,
                tournamentName: tRow?.name ?? null,
                homeLabel: resolveName(rawMatch.home_team_id),
                awayLabel: resolveName(rawMatch.away_team_id),
                feederHomeText: describeKnockoutFeederSlot(
                    rawMatch.feeder_home_match_id,
                    siblingMatches
                ),
                feederAwayText: describeKnockoutFeederSlot(
                    rawMatch.feeder_away_match_id,
                    siblingMatches
                ),
            });
        }, [matchId])
    );

    const handleSideOrOptChange = (
        nextSide: 'Home' | 'Away' | null,
        nextOpt: 'Bat' | 'Bowl' | null
    ) => {
        if (nextSide !== tossSide || nextOpt !== optTo) {
            setStriker(EMPTY_PLAYER);
            setNonStriker(EMPTY_PLAYER);
            setBowler(EMPTY_PLAYER);
            setError(null);
        }
        setTossSide(nextSide);
        setOptTo(nextOpt);
    };

    const getBattingBowlingOrder = () => {
        if (!context || !tossSide || !optTo) return null;
        const homeBatsFirst =
            (tossSide === 'Home' && optTo === 'Bat') ||
            (tossSide === 'Away' && optTo === 'Bowl');
        return homeBatsFirst
            ? {
                  battingTeam: context.homeTeam,
                  bowlingTeam: context.awayTeam,
                  battingRoster: context.homeRoster,
                  bowlingRoster: context.awayRoster,
              }
            : {
                  battingTeam: context.awayTeam,
                  bowlingTeam: context.homeTeam,
                  battingRoster: context.awayRoster,
                  bowlingRoster: context.homeRoster,
              };
    };

    const sides = getBattingBowlingOrder();

    const handleBeginScoring = () => {
        if (startingRef.current) return;
        if (!context || !tossSide || !optTo) {
            setError('Select toss winner and bat/bowl decision.');
            return;
        }

        startingRef.current = true;
        setStarting(true);
        setError(null);

        try {
            const tossWinnerTeamId =
                tossSide === 'Home' ? context.homeTeam.id : context.awayTeam.id;
            const res = startScheduledMatch({
                matchId: context.match.id,
                tossWinnerTeamId,
                optTo,
                striker,
                nonStriker,
                bowler,
            });
            if (!res.ok) {
                setError(res.message);
                startingRef.current = false;
                setStarting(false);
                return;
            }
            navigation.replace('Scoring', { matchId: context.match.id });
        } catch (e: any) {
            setError(e?.message || 'Unable to start match. Check selections.');
            startingRef.current = false;
            setStarting(false);
        }
    };

    const handleHeaderBack = () => {
        if (step === 'setup' && startsWithPreview && context) {
            setError(null);
            setStep('preview');
            return;
        }
        navigation.goBack();
    };

    const stageLabel = context
        ? formatMatchStageLabel(context.match.stage, context.match.round_number)
        : unresolvedInfo
          ? formatMatchStageLabel(unresolvedInfo.match.stage, unresolvedInfo.match.round_number)
          : '';

    const headerSubtitle =
        step === 'preview'
            ? context?.tournamentName
                ? `${context.tournamentName} · ${stageLabel}`
                : 'Scheduled match preview'
            : context?.tournamentName
              ? `${context.tournamentName} · Pre-toss setup`
              : 'Scheduled fixture · Pre-toss';

    const renderSquadCard = (teamName: string, teamColor: string, roster: Player[]) => (
        <View
            style={[
                styles.squadCard,
                { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
        >
            <View style={styles.squadHeader}>
                <View
                    style={[
                        styles.squadSwatch,
                        { backgroundColor: teamColor || theme.scoreboxBg },
                    ]}
                >
                    <Text style={[styles.squadSwatchText, { color: theme.onPrimary }]}>
                        {deriveTeamInitials(teamName)}
                    </Text>
                </View>
                <View style={styles.squadHeaderCol}>
                    <Text style={[styles.squadTeamName, { color: theme.textPrimary }]} numberOfLines={1}>
                        {teamName}
                    </Text>
                    <Text style={[styles.squadMetaText, styles.tabularNum, { color: theme.textSecondary }]}>
                        {roster.length} {roster.length === 1 ? 'player' : 'players'} · Priority order
                    </Text>
                </View>
            </View>

            {roster.length === 0 ? (
                <Text style={[styles.emptySquadHint, { color: theme.textSecondary }]}>
                    No saved players in this squad yet. Opening players can be added during match setup.
                </Text>
            ) : (
                <ScrollView
                    nestedScrollEnabled
                    style={styles.rosterScroll}
                    contentContainerStyle={styles.rosterScrollContent}
                    showsVerticalScrollIndicator={roster.length > 6}
                >
                    {roster.map((p, idx) => (
                        <View
                            key={p.id}
                            style={[
                                styles.rosterRow,
                                idx < roster.length - 1 && {
                                    borderBottomWidth: 1,
                                    borderBottomColor: theme.borderSubtle,
                                },
                            ]}
                        >
                            <Text
                                style={[
                                    styles.rosterOrder,
                                    styles.tabularNum,
                                    { color: theme.textSecondary },
                                ]}
                            >
                                #{idx + 1}
                            </Text>
                            <Text style={[styles.rosterName, { color: theme.textPrimary }]} numberOfLines={1}>
                                {p.name}
                            </Text>
                        </View>
                    ))}
                </ScrollView>
            )}
        </View>
    );

    return (
        <ScreenWrapper noPadding edges={['top']}>
            <AppHeader
                title={step === 'preview' ? 'Match Preview' : 'Match Setup'}
                subtitle={headerSubtitle}
                onBack={handleHeaderBack}
            />

            <KeyboardAvoidingView
                style={styles.flex}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
                <ScrollView
                    nestedScrollEnabled
                    contentContainerStyle={[
                        styles.scrollContent,
                        { paddingBottom: Math.max(insets.bottom, 20) + 16 },
                    ]}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                >
                    {!context && unresolvedInfo ? (
                        <View
                            style={[
                                styles.card,
                                { backgroundColor: theme.surface, borderColor: theme.border },
                            ]}
                        >
                            <Text style={[styles.fixtureTitle, { color: theme.textPrimary }]}>
                                {unresolvedInfo.homeLabel} vs {unresolvedInfo.awayLabel}
                            </Text>
                            <Text
                                style={[
                                    styles.fixtureMeta,
                                    styles.tabularNum,
                                    { color: theme.textSecondary },
                                ]}
                            >
                                {stageLabel} · Match #{unresolvedInfo.match.id} ·{' '}
                                {unresolvedInfo.match.overs} overs
                            </Text>
                            {(unresolvedInfo.feederHomeText || unresolvedInfo.feederAwayText) && (
                                <View
                                    style={[
                                        styles.feederBox,
                                        {
                                            backgroundColor: theme.surfaceSubtle,
                                            borderColor: theme.border,
                                        },
                                    ]}
                                >
                                    {unresolvedInfo.feederHomeText && (
                                        <Text
                                            style={[styles.feederText, { color: theme.textSecondary }]}
                                        >
                                            Home slot: {unresolvedInfo.feederHomeText}
                                        </Text>
                                    )}
                                    {unresolvedInfo.feederAwayText && (
                                        <Text
                                            style={[styles.feederText, { color: theme.textSecondary }]}
                                        >
                                            Away slot: {unresolvedInfo.feederAwayText}
                                        </Text>
                                    )}
                                </View>
                            )}
                            <Text style={[styles.emptySquadHint, { color: theme.textSecondary }]}>
                                Participants for this knockout fixture are not decided yet. Match setup and scoring will unlock automatically once feeder matches conclude.
                            </Text>
                            <TouchableOpacity
                                disabled
                                style={[
                                    styles.primaryCta,
                                    { backgroundColor: theme.surfaceSubtle, marginTop: 12 },
                                ]}
                            >
                                <Text style={[styles.primaryCtaText, { color: theme.textPlaceholder }]}>
                                    AWAITING PARTICIPANTS
                                </Text>
                            </TouchableOpacity>
                        </View>
                    ) : !context ? (
                        <View
                            style={[
                                styles.card,
                                { backgroundColor: theme.surface, borderColor: theme.border },
                            ]}
                        >
                            <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
                                Scheduled fixture not found
                            </Text>
                        </View>
                    ) : step === 'preview' ? (
                        <>
                            <View
                                style={[
                                    styles.card,
                                    { backgroundColor: theme.surface, borderColor: theme.border },
                                ]}
                            >
                                <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
                                    {stageLabel.toUpperCase()} · MATCH #{context.match.id}
                                </Text>
                                <Text style={[styles.fixtureTitle, { color: theme.textPrimary, marginTop: 4 }]}>
                                    {context.homeTeam.name} vs {context.awayTeam.name}
                                </Text>
                                <Text
                                    style={[
                                        styles.fixtureMeta,
                                        styles.tabularNum,
                                        { color: theme.textSecondary },
                                    ]}
                                >
                                    {context.match.overs} overs per innings · Scheduled
                                </Text>
                            </View>

                            <View style={styles.section}>
                                <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
                                    AVAILABLE TEAM ROSTERS
                                </Text>
                                <Text style={[styles.rosterNote, { color: theme.textSecondary }]}>
                                    Ordered by squad priority suggestion. Opening batters and bowler are selected on the next screen after toss.
                                </Text>
                                {renderSquadCard(
                                    context.homeTeam.name,
                                    context.homeTeam.logo_color,
                                    context.homeRoster
                                )}
                                {renderSquadCard(
                                    context.awayTeam.name,
                                    context.awayTeam.logo_color,
                                    context.awayRoster
                                )}
                            </View>

                            <TouchableOpacity
                                style={[styles.primaryCta, { backgroundColor: theme.primary }]}
                                onPress={() => setStep('setup')}
                                activeOpacity={0.85}
                                accessibilityRole="button"
                            >
                                <Text style={[styles.primaryCtaText, { color: theme.onPrimary }]}>
                                    START MATCH
                                </Text>
                            </TouchableOpacity>
                        </>
                    ) : (
                        <>
                            <View
                                style={[
                                    styles.card,
                                    { backgroundColor: theme.surface, borderColor: theme.border },
                                ]}
                            >
                                <Text style={[styles.fixtureTitle, { color: theme.textPrimary }]}>
                                    {context.homeTeam.name} vs {context.awayTeam.name}
                                </Text>
                                <Text
                                    style={[
                                        styles.fixtureMeta,
                                        styles.tabularNum,
                                        { color: theme.textSecondary },
                                    ]}
                                >
                                    {context.match.overs} overs · Match #{context.match.id}
                                    {context.match.stage ? ` · ${stageLabel}` : ''}
                                </Text>
                            </View>

                            <View style={styles.section}>
                                <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
                                    TOSS WON BY
                                </Text>
                                <AnimatedSegmentedControl
                                    options={[
                                        { label: context.homeTeam.name },
                                        { label: context.awayTeam.name },
                                    ]}
                                    selectedIndex={
                                        tossSide === 'Home' ? 0 : tossSide === 'Away' ? 1 : -1
                                    }
                                    onChange={(idx) =>
                                        handleSideOrOptChange(idx === 0 ? 'Home' : 'Away', optTo)
                                    }
                                />
                            </View>

                            <View style={styles.section}>
                                <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
                                    OPTED TO
                                </Text>
                                <AnimatedSegmentedControl
                                    options={[
                                        {
                                            label: 'Bat',
                                            icon: (isActive) => (
                                                <MaterialIcons
                                                    name="sports-cricket"
                                                    size={18}
                                                    color={
                                                        isActive
                                                            ? theme.onPrimary
                                                            : theme.textSecondary
                                                    }
                                                    style={{ marginRight: 6 }}
                                                />
                                            ),
                                        },
                                        {
                                            label: 'Bowl',
                                            icon: (isActive) => (
                                                <MaterialCommunityIcons
                                                    name="tennis-ball"
                                                    size={18}
                                                    color={
                                                        isActive
                                                            ? theme.onPrimary
                                                            : theme.textSecondary
                                                    }
                                                    style={{ marginRight: 6 }}
                                                />
                                            ),
                                        },
                                    ]}
                                    selectedIndex={optTo === 'Bat' ? 0 : optTo === 'Bowl' ? 1 : -1}
                                    onChange={(idx) =>
                                        handleSideOrOptChange(
                                            tossSide,
                                            idx === 0 ? 'Bat' : 'Bowl'
                                        )
                                    }
                                />
                            </View>

                            {sides && (
                                <View
                                    style={[
                                        styles.card,
                                        { backgroundColor: theme.surface, borderColor: theme.border },
                                    ]}
                                >
                                    <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                                        Opening Players
                                    </Text>
                                    <OpeningPlayersFields
                                        battingTeamName={sides.battingTeam.name}
                                        bowlingTeamName={sides.bowlingTeam.name}
                                        battingRoster={sides.battingRoster}
                                        bowlingRoster={sides.bowlingRoster}
                                        striker={striker}
                                        nonStriker={nonStriker}
                                        bowler={bowler}
                                        onChangeStriker={(v) => {
                                            setError(null);
                                            setStriker(v);
                                        }}
                                        onChangeNonStriker={(v) => {
                                            setError(null);
                                            setNonStriker(v);
                                        }}
                                        onChangeBowler={(v) => {
                                            setError(null);
                                            setBowler(v);
                                        }}
                                        error={error}
                                    />
                                </View>
                            )}

                            {!sides && error ? (
                                <Text style={[styles.standaloneError, { color: theme.danger }]}>
                                    {error}
                                </Text>
                            ) : null}

                            <TouchableOpacity
                                disabled={starting}
                                style={[
                                    styles.primaryCta,
                                    {
                                        backgroundColor: theme.primary,
                                        opacity: starting ? 0.65 : 1,
                                    },
                                ]}
                                onPress={handleBeginScoring}
                                activeOpacity={0.85}
                            >
                                <Text style={[styles.primaryCtaText, { color: theme.onPrimary }]}>
                                    {starting ? 'STARTING MATCH...' : 'BEGIN SCORING'}
                                </Text>
                            </TouchableOpacity>
                        </>
                    )}
                </ScrollView>
            </KeyboardAvoidingView>
        </ScreenWrapper>
    );
}

const styles = StyleSheet.create({
    flex: {
        flex: 1,
    },
    scrollContent: {
        padding: 16,
        gap: 16,
    },
    card: {
        borderRadius: 12,
        borderWidth: 1,
        padding: 16,
    },
    fixtureTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 18,
        fontWeight: '800',
    },
    fixtureMeta: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '600',
        marginTop: 4,
    },
    tabularNum: {
        fontVariant: ['tabular-nums'],
    },
    section: {
        gap: 8,
    },
    sectionLabel: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
        letterSpacing: 0.8,
    },
    sectionTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 17,
        fontWeight: '800',
        marginBottom: 12,
    },
    rosterNote: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12.5,
        lineHeight: 17,
        fontWeight: '500',
    },
    squadCard: {
        borderRadius: 12,
        borderWidth: 1,
        padding: 14,
        gap: 10,
    },
    squadHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    squadSwatch: {
        width: 34,
        height: 34,
        borderRadius: 9,
        alignItems: 'center',
        justifyContent: 'center',
    },
    squadSwatchText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
    },
    squadHeaderCol: {
        flex: 1,
        gap: 2,
    },
    squadTeamName: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '800',
    },
    squadMetaText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '600',
    },
    rosterScroll: {
        maxHeight: 220,
    },
    rosterScrollContent: {
        gap: 0,
    },
    rosterRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 8,
        gap: 10,
    },
    rosterOrder: {
        width: 28,
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '700',
    },
    rosterName: {
        flex: 1,
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        fontWeight: '600',
    },
    emptySquadHint: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12.5,
        lineHeight: 18,
        fontWeight: '500',
    },
    feederBox: {
        marginTop: 10,
        marginBottom: 8,
        borderRadius: 10,
        borderWidth: 1,
        padding: 10,
        gap: 4,
    },
    feederText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12.5,
        fontWeight: '600',
    },
    standaloneError: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '700',
    },
    emptyTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 16,
        fontWeight: '800',
    },
    primaryCta: {
        borderRadius: 12,
        minHeight: 54,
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
