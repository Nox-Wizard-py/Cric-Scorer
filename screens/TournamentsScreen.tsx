import React, { useCallback, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { ScreenWrapper } from '../components/ScreenWrapper';
import { AppHeader } from '../components/AppHeader';
import { APP_FONT_FAMILY } from '../constants/colors';
import { useTheme } from '../constants/theme';
import {
    TournamentSummaryItem,
    listTournamentsWithProgress,
} from '../database/tournamentRepository';
import { formatTournamentFormatLabel } from '../engine/tournamentEngine';

export default function TournamentsScreen() {
    const { theme } = useTheme();
    const navigation = useNavigation<any>();
    const insets = useSafeAreaInsets();

    const [items, setItems] = useState<TournamentSummaryItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const hasLoadedOnce = useRef(false);

    const loadTournaments = useCallback(() => {
        if (!hasLoadedOnce.current) {
            setLoading(true);
        }
        setErrorMessage(null);
        try {
            const rows = listTournamentsWithProgress();
            setItems(rows);
        } catch (e: any) {
            setErrorMessage(e?.message || 'Unable to load tournaments from local storage.');
        } finally {
            hasLoadedOnce.current = true;
            setLoading(false);
        }
    }, []);

    useFocusEffect(
        useCallback(() => {
            loadTournaments();
        }, [loadTournaments])
    );

    const fabBottom = Math.max(insets.bottom, 8) + 86;
    const scrollBottom = Math.max(insets.bottom, 8) + 158;

    return (
        <ScreenWrapper noPadding>
            <AppHeader title="Tournaments" subtitle="Manage your competitions" />

            <View style={styles.root}>
                <ScrollView
                    contentContainerStyle={[
                        styles.contentContainer,
                        { paddingBottom: scrollBottom },
                    ]}
                    showsVerticalScrollIndicator={false}
                >
                    {loading ? (
                        <View style={styles.loadingWrap}>
                            <ActivityIndicator size="small" color={theme.primary} />
                            <Text style={[styles.loadingText, { color: theme.textSecondary }]}>
                                Loading tournaments...
                            </Text>
                        </View>
                    ) : errorMessage ? (
                        <View
                            style={[
                                styles.stateCard,
                                { backgroundColor: theme.surface, borderColor: theme.border },
                            ]}
                        >
                            <View style={[styles.iconBox, { backgroundColor: theme.dangerContainer }]}>
                                <MaterialCommunityIcons
                                    name="alert-circle-outline"
                                    size={26}
                                    color={theme.danger}
                                />
                            </View>
                            <Text style={[styles.stateTitle, { color: theme.textPrimary }]}>
                                Could not load tournaments
                            </Text>
                            <Text style={[styles.stateBody, { color: theme.textSecondary }]}>
                                {errorMessage}
                            </Text>
                            <TouchableOpacity
                                style={[styles.retryBtn, { backgroundColor: theme.primary }]}
                                onPress={loadTournaments}
                                activeOpacity={0.85}
                            >
                                <Text style={[styles.retryText, { color: theme.onPrimary }]}>Retry</Text>
                            </TouchableOpacity>
                        </View>
                    ) : items.length === 0 ? (
                        <View
                            style={[
                                styles.stateCard,
                                { backgroundColor: theme.surface, borderColor: theme.border },
                            ]}
                        >
                            <View style={[styles.iconBox, { backgroundColor: theme.primaryContainer }]}>
                                <MaterialCommunityIcons name="trophy-outline" size={28} color={theme.primary} />
                            </View>
                            <Text style={[styles.stateTitle, { color: theme.textPrimary }]}>
                                No tournaments created yet
                            </Text>
                            <Text style={[styles.stateBody, { color: theme.textSecondary }]}>
                                Tap the + button below to create a Round Robin tournament, register teams, and generate fixtures.
                            </Text>
                        </View>
                    ) : (
                        items.map(({ tournament, teamCount, progress }) => {
                            const isFinished = progress.allFixturesResolved;
                            const statusColor = isFinished ? theme.danger : theme.primary;
                            const statusLabel = isFinished ? 'Finished' : 'Ongoing';
                            const oversLabel = tournament.overs_per_innings || 16;

                            return (
                                <Pressable
                                    key={tournament.id}
                                    onPress={() =>
                                        navigation.navigate('TournamentWorkspace', {
                                            tournamentId: tournament.id,
                                        })
                                    }
                                    accessibilityRole="button"
                                    accessibilityLabel={`Open ${tournament.name}, ${statusLabel}, ${progress.resolvedFixtures} of ${progress.totalFixtures} matches completed`}
                                    style={({ pressed }) => [
                                        styles.card,
                                        {
                                            backgroundColor: pressed
                                                ? theme.surfaceSubtle
                                                : theme.surface,
                                            borderColor: theme.border,
                                        },
                                    ]}
                                >
                                    <View style={styles.cardTopRow}>
                                        <View
                                            style={[
                                                styles.trophyBadge,
                                                { backgroundColor: theme.primaryContainer },
                                            ]}
                                        >
                                            <MaterialCommunityIcons
                                                name="trophy"
                                                size={20}
                                                color={theme.primary}
                                            />
                                        </View>

                                        <View style={styles.titleWrap}>
                                            <Text
                                                style={[styles.cardTitle, { color: theme.textPrimary }]}
                                                numberOfLines={1}
                                            >
                                                {tournament.name}
                                            </Text>
                                            <Text
                                                style={[
                                                    styles.cardFormat,
                                                    styles.tabularNum,
                                                    { color: theme.textSecondary },
                                                ]}
                                                numberOfLines={1}
                                            >
                                                {formatTournamentFormatLabel(tournament.format)} ·{' '}
                                                {oversLabel} ov
                                            </Text>
                                        </View>

                                        <View
                                            style={[
                                                styles.statusPill,
                                                {
                                                    backgroundColor: theme.surfaceSubtle,
                                                    borderColor: theme.border,
                                                },
                                            ]}
                                        >
                                            <View
                                                style={[
                                                    styles.statusDot,
                                                    { backgroundColor: statusColor },
                                                ]}
                                            />
                                            <Text
                                                style={[
                                                    styles.statusLabel,
                                                    { color: theme.textPrimary },
                                                ]}
                                            >
                                                {statusLabel}
                                            </Text>
                                        </View>

                                        <MaterialCommunityIcons
                                            name="chevron-right"
                                            size={22}
                                            color={theme.textSecondary}
                                        />
                                    </View>

                                    <View style={styles.metaRow}>
                                        <Text
                                            style={[
                                                styles.metaText,
                                                styles.tabularNum,
                                                { color: theme.textSecondary },
                                            ]}
                                        >
                                            {teamCount} {teamCount === 1 ? 'team' : 'teams'} ·{' '}
                                            {progress.resolvedFixtures}/{progress.totalFixtures}{' '}
                                            matches
                                        </Text>
                                        <Text
                                            style={[
                                                styles.metaPercent,
                                                styles.tabularNum,
                                                { color: theme.textSecondary },
                                            ]}
                                        >
                                            {progress.progressPercent}%
                                        </Text>
                                    </View>

                                    <View
                                        style={[
                                            styles.progressTrack,
                                            { backgroundColor: theme.surfaceSubtle },
                                        ]}
                                    >
                                        <View
                                            style={[
                                                styles.progressFill,
                                                {
                                                    backgroundColor: statusColor,
                                                    width: `${progress.progressPercent}%`,
                                                },
                                            ]}
                                        />
                                    </View>

                                    {isFinished && (
                                        <View
                                            style={[
                                                styles.winnerStrip,
                                                {
                                                    backgroundColor: progress.winnerTeamName
                                                        ? theme.primaryContainer
                                                        : theme.surfaceSubtle,
                                                },
                                            ]}
                                        >
                                            <MaterialCommunityIcons
                                                name={
                                                    progress.winnerTeamName
                                                        ? 'crown-outline'
                                                        : 'scale-balance'
                                                }
                                                size={15}
                                                color={
                                                    progress.winnerTeamName
                                                        ? theme.primary
                                                        : theme.textSecondary
                                                }
                                            />
                                            <Text
                                                style={[
                                                    styles.winnerText,
                                                    {
                                                        color: progress.winnerTeamName
                                                            ? theme.onPrimaryContainer
                                                            : theme.textSecondary,
                                                    },
                                                ]}
                                                numberOfLines={1}
                                            >
                                                {progress.winnerTeamName
                                                    ? `Winner: ${progress.winnerTeamName}`
                                                    : 'All matches finished · Tie-breaker resolution required'}
                                            </Text>
                                        </View>
                                    )}
                                </Pressable>
                            );
                        })
                    )}
                </ScrollView>

                {/* Circular Floating Create Tournament Button (above glass bottom dock) */}
                <TouchableOpacity
                    onPress={() => navigation.navigate('CreateTournament')}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                    accessibilityLabel="Create tournament"
                    style={[
                        styles.fab,
                        {
                            backgroundColor: theme.primary,
                            bottom: fabBottom,
                        },
                    ]}
                >
                    <MaterialCommunityIcons name="plus" size={28} color={theme.onPrimary} />
                </TouchableOpacity>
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
    contentContainer: {
        padding: 16,
        gap: 12,
    },
    loadingWrap: {
        paddingVertical: 48,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
    },
    loadingText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '600',
    },
    stateCard: {
        borderRadius: 12,
        borderWidth: 1,
        padding: 20,
        alignItems: 'flex-start',
        gap: 10,
    },
    iconBox: {
        width: 48,
        height: 48,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    stateTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 18,
        fontWeight: '800',
    },
    stateBody: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        lineHeight: 20,
        fontWeight: '500',
    },
    retryBtn: {
        marginTop: 4,
        minHeight: 48,
        paddingHorizontal: 18,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    retryText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '800',
    },
    card: {
        borderRadius: 12,
        borderWidth: 1,
        padding: 14,
        gap: 10,
    },
    cardTopRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    trophyBadge: {
        width: 40,
        height: 40,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    titleWrap: {
        flex: 1,
        gap: 2,
    },
    cardTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 16,
        fontWeight: '800',
    },
    cardFormat: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '600',
    },
    statusPill: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 999,
        borderWidth: 1,
        paddingHorizontal: 9,
        paddingVertical: 4,
        gap: 6,
    },
    statusDot: {
        width: 8,
        height: 8,
        borderRadius: 4,
    },
    statusLabel: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
    },
    metaRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    metaText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '700',
    },
    metaPercent: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
    },
    progressTrack: {
        height: 5,
        borderRadius: 999,
        overflow: 'hidden',
    },
    progressFill: {
        height: '100%',
        borderRadius: 999,
    },
    winnerStrip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 7,
    },
    winnerText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
        flex: 1,
    },
    fab: {
        position: 'absolute',
        right: 20,
        width: 56,
        height: 56,
        borderRadius: 28,
        alignItems: 'center',
        justifyContent: 'center',
        elevation: 5,
        shadowColor: '#102030',
        shadowOpacity: 0.18,
        shadowOffset: { width: 0, height: 4 },
        shadowRadius: 8,
    },
});
