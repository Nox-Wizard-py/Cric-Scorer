import React, { useCallback, useState } from 'react';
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
import {
    MatchSetupContext,
    PlayerSelectionInput,
    getMatchSetupContext,
    startScheduledMatch,
} from '../database/matchRepository';

const EMPTY_PLAYER: PlayerSelectionInput = { existingPlayerId: null, name: '' };

export default function ScheduledMatchSetupScreen() {
    const route = useRoute<any>();
    const navigation = useNavigation<any>();
    const insets = useSafeAreaInsets();
    const { theme } = useTheme();
    const { matchId } = route.params || {};

    const [context, setContext] = useState<MatchSetupContext | null>(null);
    const [tossSide, setTossSide] = useState<'Home' | 'Away' | null>(null);
    const [optTo, setOptTo] = useState<'Bat' | 'Bowl' | null>(null);
    const [striker, setStriker] = useState<PlayerSelectionInput>(EMPTY_PLAYER);
    const [nonStriker, setNonStriker] = useState<PlayerSelectionInput>(EMPTY_PLAYER);
    const [bowler, setBowler] = useState<PlayerSelectionInput>(EMPTY_PLAYER);
    const [error, setError] = useState<string | null>(null);

    useFocusEffect(
        useCallback(() => {
            if (!matchId) return;
            const ctx = getMatchSetupContext(matchId);
            setContext(ctx);
            if (ctx && ctx.match.toss_winner_id && ctx.match.opt_to) {
                setTossSide(ctx.match.toss_winner_id === ctx.homeTeam.id ? 'Home' : 'Away');
                setOptTo(ctx.match.opt_to);
            }
        }, [matchId])
    );

    const handleSideOrOptChange = (nextSide: 'Home' | 'Away' | null, nextOpt: 'Bat' | 'Bowl' | null) => {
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
        if (!context || !tossSide || !optTo) {
            setError('Select toss winner and bat/bowl decision.');
            return;
        }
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
            return;
        }
        navigation.replace('Scoring', { matchId: context.match.id });
    };

    return (
        <ScreenWrapper noPadding edges={['top']}>
            <AppHeader
                title="Match Setup"
                subtitle="Scheduled fixture · Pre-toss"
                onBack={() => navigation.goBack()}
            />

            <KeyboardAvoidingView
                style={styles.flex}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
                <ScrollView
                    contentContainerStyle={[
                        styles.scrollContent,
                        { paddingBottom: Math.max(insets.bottom, 20) + 16 },
                    ]}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                >
                    {!context ? (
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
                                    {context.match.stage ? ` · ${context.match.stage}` : ''}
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
                                    selectedIndex={tossSide === 'Home' ? 0 : tossSide === 'Away' ? 1 : -1}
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
                                                    color={isActive ? theme.onPrimary : theme.textSecondary}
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
                                                    color={isActive ? theme.onPrimary : theme.textSecondary}
                                                    style={{ marginRight: 6 }}
                                                />
                                            ),
                                        },
                                    ]}
                                    selectedIndex={optTo === 'Bat' ? 0 : optTo === 'Bowl' ? 1 : -1}
                                    onChange={(idx) =>
                                        handleSideOrOptChange(tossSide, idx === 0 ? 'Bat' : 'Bowl')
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
                                style={[styles.primaryCta, { backgroundColor: theme.primary }]}
                                onPress={handleBeginScoring}
                                activeOpacity={0.85}
                            >
                                <Text style={[styles.primaryCtaText, { color: theme.onPrimary }]}>
                                    BEGIN SCORING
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
