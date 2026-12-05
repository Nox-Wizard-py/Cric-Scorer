import React, { useCallback, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
    GlassNavigationTabBar,
    GlassScreenBackdrop,
} from '@rbayuokt/expo-adaptive-glass/navigation';
import { ScreenWrapper } from '../components/ScreenWrapper';
import {
    TournamentFixturesSection,
    TournamentMatchesSection,
    TournamentStatsSection,
    TournamentTableSection,
    TournamentWorkspaceContext,
} from '../components/tournament/WorkspaceSections';
import { APP_FONT_FAMILY } from '../constants/colors';
import { useTheme } from '../constants/theme';
import {
    TournamentOverview,
    getTournamentOverview,
} from '../database/tournamentRepository';
import { formatTournamentFormatLabel } from '../engine/tournamentEngine';

const WorkspaceTab = createBottomTabNavigator();

export default function TournamentWorkspaceScreen() {
    const route = useRoute<any>();
    const navigation = useNavigation<any>();
    const insets = useSafeAreaInsets();
    const { theme } = useTheme();
    const tournamentId: number | undefined = route.params?.tournamentId;

    const [overview, setOverview] = useState<TournamentOverview | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const loadedTournamentIdRef = useRef<number | undefined>(undefined);

    const loadOverview = useCallback(() => {
        if (!tournamentId) {
            setOverview(null);
            setLoading(false);
            setError('Missing tournament identifier.');
            return;
        }

        const isNewTournament = loadedTournamentIdRef.current !== tournamentId;
        if (isNewTournament) {
            setLoading(true);
            setOverview(null);
        }
        setError(null);

        try {
            const data = getTournamentOverview(tournamentId);
            setOverview(data);
            loadedTournamentIdRef.current = tournamentId;
        } catch (e: any) {
            setError(e?.message || 'Failed loading tournament details.');
        } finally {
            setLoading(false);
        }
    }, [tournamentId]);

    useFocusEffect(
        useCallback(() => {
            loadOverview();
        }, [loadOverview])
    );

    const tournament = overview?.tournament;
    const progress = overview?.progress;
    const isFinished = progress?.allFixturesResolved ?? false;
    const statusDotColor = isFinished ? theme.danger : theme.primary;
    const statusLabel = isFinished ? 'Finished' : 'Ongoing';

    return (
        <ScreenWrapper noPadding edges={['top']}>
            {/* Shared Compact Tournament Header across all four workspace sections */}
            <View
                style={[
                    styles.headerWrapper,
                    {
                        backgroundColor: theme.headerBg,
                        borderBottomColor: theme.primary,
                    },
                ]}
            >
                <View style={styles.headerTopRow}>
                    <TouchableOpacity
                        onPress={() => navigation.goBack()}
                        accessibilityLabel="Back to tournaments"
                        accessibilityRole="button"
                        hitSlop={{ top: 4, bottom: 4, left: 6, right: 4 }}
                        style={styles.backBtn}
                        activeOpacity={0.7}
                    >
                        <MaterialCommunityIcons
                            name="arrow-left"
                            size={24}
                            color={theme.headerText}
                        />
                    </TouchableOpacity>

                    <View style={styles.titleBlock}>
                        <Text
                            style={[styles.headerTitle, { color: theme.headerText }]}
                            numberOfLines={1}
                            ellipsizeMode="tail"
                        >
                            {tournament?.name || 'Tournament'}
                        </Text>
                        <Text
                            style={[
                                styles.headerSubtitle,
                                styles.tabularNum,
                                { color: theme.headerMuted },
                            ]}
                            numberOfLines={1}
                        >
                            {tournament
                                ? `${formatTournamentFormatLabel(tournament.format)} · ${
                                      overview?.teams.length ?? 0
                                  } teams · ${tournament.overs_per_innings || 16} ov`
                                : 'Competition workspace'}
                        </Text>
                    </View>

                    {overview ? (
                        <View
                            style={[
                                styles.statusPill,
                                { backgroundColor: theme.headerSubtle },
                            ]}
                        >
                            <View
                                style={[
                                    styles.statusDot,
                                    { backgroundColor: statusDotColor },
                                ]}
                            />
                            <Text style={[styles.statusText, { color: theme.headerText }]}>
                                {statusLabel}
                            </Text>
                        </View>
                    ) : null}
                    {/* Future Phase 4 administrative action button reserved cleanly here */}
                </View>

                {progress && (
                    <View style={styles.headerMetaStrip}>
                        <View style={styles.progressLeftGroup}>
                            <Text
                                style={[
                                    styles.progressCounter,
                                    styles.tabularNum,
                                    { color: theme.scoreAccent },
                                ]}
                            >
                                {progress.resolvedFixtures}/{progress.totalFixtures} matches
                            </Text>
                            <View
                                style={[
                                    styles.headerProgressTrack,
                                    { backgroundColor: theme.headerSubtle },
                                ]}
                            >
                                <View
                                    style={[
                                        styles.headerProgressFill,
                                        {
                                            backgroundColor: statusDotColor,
                                            width: `${progress.progressPercent}%`,
                                        },
                                    ]}
                                />
                            </View>
                        </View>

                        {(isFinished || progress.requiresWinnerResolution) && (
                            <Text
                                style={[
                                    styles.headerWinnerText,
                                    {
                                        color: progress.winnerTeamName
                                            ? theme.scoreAccent
                                            : theme.warning,
                                    },
                                ]}
                                numberOfLines={1}
                            >
                                {progress.winnerTeamName
                                    ? `Winner: ${progress.winnerTeamName}`
                                    : progress.hasProgressionConflict
                                      ? 'Progression conflict'
                                      : tournament?.format === 'KNOCKOUT'
                                        ? 'Progression blocked'
                                        : 'Tie-breaker required'}
                            </Text>
                        )}
                    </View>
                )}
            </View>

            {/* Shared Context + 4-Tab Adaptive Glass Tournament Navigation */}
            <TournamentWorkspaceContext.Provider
                value={{ overview, loading, error, onRefresh: loadOverview }}
            >
                <View style={styles.tabsHost}>
                    <WorkspaceTab.Navigator
                        key={tournamentId ?? 'none'}
                        initialRouteName="Fixtures"
                        backBehavior="none"
                        screenLayout={({ children }) => (
                            <GlassScreenBackdrop>{children}</GlassScreenBackdrop>
                        )}
                        tabBar={(props) => (
                            <GlassNavigationTabBar
                                {...props}
                                tint="light"
                                intensity={0.85}
                                lens={true}
                                selection="pill"
                                selectionColor="rgba(0, 180, 138, 0.16)"
                                style={{
                                    bottom: Math.max(insets.bottom, 8) + 8,
                                    left: 36,
                                    right: 36,
                                    borderRadius: 999,
                                    boxShadow: '0px 8px 22px rgba(16, 32, 48, 0.18)',
                                }}
                            />
                        )}
                        screenOptions={({ route: tabRoute }) => ({
                            headerShown: false,
                            tabBarShowLabel: true,
                            tabBarActiveTintColor: theme.tabActive,
                            tabBarInactiveTintColor: theme.tabInactive,
                            tabBarLabel: ({ color, children }) => (
                                <Text
                                    numberOfLines={1}
                                    style={{
                                        fontFamily: APP_FONT_FAMILY,
                                        fontSize: 11,
                                        fontWeight: '700',
                                        color,
                                        marginTop: 1,
                                    }}
                                >
                                    {children}
                                </Text>
                            ),
                            tabBarIcon: ({ color }) => {
                                let iconName: keyof typeof MaterialCommunityIcons.glyphMap =
                                    'tournament';
                                if (tabRoute.name === 'Fixtures') iconName = 'tournament';
                                else if (tabRoute.name === 'Matches')
                                    iconName = 'format-list-bulleted';
                                else if (tabRoute.name === 'Table') iconName = 'table-large';
                                else if (tabRoute.name === 'Stats') iconName = 'chart-bar';

                                return (
                                    <MaterialCommunityIcons
                                        name={iconName}
                                        size={22}
                                        color={color}
                                    />
                                );
                            },
                        })}
                    >
                        <WorkspaceTab.Screen
                            name="Fixtures"
                            component={TournamentFixturesSection}
                            options={{ title: 'Fixtures' }}
                        />
                        <WorkspaceTab.Screen
                            name="Matches"
                            component={TournamentMatchesSection}
                            options={{ title: 'Matches' }}
                        />
                        <WorkspaceTab.Screen
                            name="Table"
                            component={TournamentTableSection}
                            options={{ title: 'Table' }}
                        />
                        <WorkspaceTab.Screen
                            name="Stats"
                            component={TournamentStatsSection}
                            options={{ title: 'Stats' }}
                        />
                    </WorkspaceTab.Navigator>
                </View>
            </TournamentWorkspaceContext.Provider>
        </ScreenWrapper>
    );
}

const styles = StyleSheet.create({
    tabularNum: {
        fontVariant: ['tabular-nums'],
    },
    headerWrapper: {
        paddingHorizontal: 16,
        paddingTop: 8,
        paddingBottom: 11,
        borderBottomWidth: 4,
        gap: 8,
    },
    headerTopRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    backBtn: {
        width: 40,
        height: 40,
        alignItems: 'center',
        justifyContent: 'center',
        marginLeft: -6,
    },
    titleBlock: {
        flex: 1,
    },
    headerTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 19,
        fontWeight: '800',
        letterSpacing: -0.2,
    },
    headerSubtitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '600',
        marginTop: 1,
    },
    statusPill: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 999,
        paddingHorizontal: 9,
        paddingVertical: 5,
        gap: 6,
    },
    statusDot: {
        width: 8,
        height: 8,
        borderRadius: 4,
    },
    statusText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
    },
    headerMetaStrip: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingLeft: 34,
    },
    progressLeftGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    progressCounter: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
    },
    headerProgressTrack: {
        width: 60,
        height: 4,
        borderRadius: 999,
        overflow: 'hidden',
    },
    headerProgressFill: {
        height: '100%',
        borderRadius: 999,
    },
    headerWinnerText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
        flexShrink: 1,
        textAlign: 'right',
    },
    tabsHost: {
        flex: 1,
    },
});
