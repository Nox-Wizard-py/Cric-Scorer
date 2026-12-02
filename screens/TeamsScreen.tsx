import React, { useCallback, useMemo, useState } from 'react';
import {
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { ScreenWrapper } from '../components/ScreenWrapper';
import { AppHeader } from '../components/AppHeader';
import { CreateTeamModal } from '../components/CreateTeamModal';
import { APP_FONT_FAMILY } from '../constants/colors';
import { useTheme } from '../constants/theme';
import {
    TeamWithStats,
    deriveTeamInitials,
    getTeamsWithStats,
    searchTeamsByName,
} from '../database/teamRepository';

export default function TeamsScreen() {
    const { theme } = useTheme();
    const navigation = useNavigation<any>();
    const route = useRoute<any>();
    const isStackManageRoute = route.name === 'ManageTeams';

    const [teams, setTeams] = useState<TeamWithStats[]>([]);
    const [searchQuery, setSearchQuery] = useState('');
    const [showCreateModal, setShowCreateModal] = useState(false);

    const loadTeams = useCallback(() => {
        try {
            setTeams(getTeamsWithStats());
        } catch (e) {
            console.log('Failed loading teams', e);
        }
    }, []);

    useFocusEffect(
        useCallback(() => {
            loadTeams();
        }, [loadTeams])
    );

    const filteredTeams = useMemo(
        () => searchTeamsByName(teams, searchQuery),
        [teams, searchQuery]
    );

    const openCreateModal = () => {
        setShowCreateModal(true);
    };

    return (
        <ScreenWrapper noPadding edges={['top']}>
            <AppHeader
                title="Teams"
                subtitle="Persistent teams & squads"
                onBack={isStackManageRoute ? () => navigation.goBack() : undefined}
                rightAction={
                    <TouchableOpacity
                        onPress={openCreateModal}
                        style={[
                            styles.headerIconBtn,
                            {
                                backgroundColor: theme.headerSubtle,
                                borderColor: 'rgba(52, 211, 153, 0.45)',
                            },
                        ]}
                        hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                        activeOpacity={0.75}
                        accessibilityRole="button"
                        accessibilityLabel="Create new team"
                    >
                        <MaterialCommunityIcons name="plus" size={22} color={theme.scoreAccent} />
                    </TouchableOpacity>
                }
            />

            <ScrollView
                contentContainerStyle={styles.contentContainer}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
            >
                {teams.length > 0 && (
                    <View
                        style={[
                            styles.searchBar,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <MaterialCommunityIcons
                            name="magnify"
                            size={20}
                            color={theme.textSecondary}
                        />
                        <TextInput
                            style={[styles.searchInput, { color: theme.textPrimary }]}
                            placeholder="Search teams by name..."
                            placeholderTextColor={theme.textPlaceholder}
                            value={searchQuery}
                            onChangeText={setSearchQuery}
                            autoCorrect={false}
                        />
                        {searchQuery.length > 0 && (
                            <TouchableOpacity
                                onPress={() => setSearchQuery('')}
                                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                                accessibilityRole="button"
                                accessibilityLabel="Clear team search"
                            >
                                <MaterialCommunityIcons
                                    name="close-circle"
                                    size={18}
                                    color={theme.textSecondary}
                                />
                            </TouchableOpacity>
                        )}
                    </View>
                )}

                {teams.length === 0 ? (
                    <View
                        style={[
                            styles.emptyCard,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <View style={[styles.iconBox, { backgroundColor: theme.primaryContainer }]}>
                            <MaterialCommunityIcons name="account-group" size={28} color={theme.primary} />
                        </View>
                        <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
                            No teams saved yet
                        </Text>
                        <Text style={[styles.emptyBody, { color: theme.textSecondary }]}>
                            Create persistent teams and manage ordered squads right here for future matches and tournaments.
                        </Text>
                        <TouchableOpacity
                            style={[styles.ctaButton, { backgroundColor: theme.primary }]}
                            onPress={openCreateModal}
                            activeOpacity={0.85}
                        >
                            <Text style={[styles.ctaText, { color: theme.onPrimary }]}>CREATE TEAM</Text>
                        </TouchableOpacity>
                    </View>
                ) : filteredTeams.length === 0 ? (
                    <View
                        style={[
                            styles.emptyCard,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
                            No matching teams
                        </Text>
                        <Text style={[styles.emptyBody, { color: theme.textSecondary }]}>
                            No registered teams match &ldquo;{searchQuery.trim()}&rdquo;.
                        </Text>
                    </View>
                ) : (
                    <View style={styles.cardsColumn}>
                        {filteredTeams.map((team) => (
                            <TouchableOpacity
                                key={team.id}
                                style={[
                                    styles.teamCard,
                                    { backgroundColor: theme.surface, borderColor: theme.border },
                                ]}
                                onPress={() => navigation.navigate('TeamRoster', { teamId: team.id })}
                                activeOpacity={0.8}
                                accessibilityRole="button"
                                accessibilityLabel={`Open ${team.name} roster`}
                            >
                                <View
                                    style={[
                                        styles.teamAvatar,
                                        { backgroundColor: team.logo_color || theme.scoreboxBg },
                                    ]}
                                >
                                    <Text style={[styles.teamInitials, { color: theme.onPrimary }]}>
                                        {deriveTeamInitials(team.name)}
                                    </Text>
                                </View>

                                <View style={styles.teamInfo}>
                                    <Text
                                        style={[styles.teamName, { color: theme.textPrimary }]}
                                        numberOfLines={1}
                                    >
                                        {team.name}
                                    </Text>
                                    <Text style={[styles.teamMeta, styles.tabularNum, { color: theme.textSecondary }]}>
                                        {team.playerCount} {team.playerCount === 1 ? 'player' : 'players'} ·{' '}
                                        {team.matchCount} {team.matchCount === 1 ? 'match' : 'matches'}
                                    </Text>
                                </View>

                                <MaterialCommunityIcons
                                    name="chevron-right"
                                    size={22}
                                    color={theme.textSecondary}
                                />
                            </TouchableOpacity>
                        ))}
                    </View>
                )}
            </ScrollView>

            <CreateTeamModal
                visible={showCreateModal}
                onClose={() => setShowCreateModal(false)}
                onTeamCreated={(team) => {
                    setShowCreateModal(false);
                    loadTeams();
                    navigation.navigate('TeamRoster', { teamId: team.id });
                }}
                onReuseExistingTeam={(team) => {
                    setShowCreateModal(false);
                    navigation.navigate('TeamRoster', { teamId: team.id });
                }}
            />
        </ScreenWrapper>
    );
}

const styles = StyleSheet.create({
    tabularNum: {
        fontVariant: ['tabular-nums'],
    },
    headerIconBtn: {
        width: 40,
        height: 40,
        borderRadius: 999,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    contentContainer: {
        padding: 16,
        gap: 12,
        paddingBottom: 112,
    },
    searchBar: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 12,
        borderWidth: 1,
        paddingHorizontal: 12,
        minHeight: 48,
        gap: 8,
    },
    searchInput: {
        flex: 1,
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '600',
        paddingVertical: 10,
    },
    cardsColumn: {
        gap: 10,
    },
    teamCard: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 12,
        borderWidth: 1,
        padding: 14,
        minHeight: 72,
        gap: 12,
    },
    teamAvatar: {
        width: 44,
        height: 44,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    teamInitials: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        fontWeight: '900',
        letterSpacing: 0.4,
    },
    teamInfo: {
        flex: 1,
    },
    teamName: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 16,
        fontWeight: '800',
    },
    teamMeta: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '600',
        marginTop: 3,
    },
    emptyCard: {
        borderRadius: 12,
        borderWidth: 1,
        padding: 20,
        alignItems: 'flex-start',
        gap: 12,
    },
    iconBox: {
        width: 48,
        height: 48,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    emptyTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 18,
        fontWeight: '800',
    },
    emptyBody: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        lineHeight: 20,
        fontWeight: '500',
    },
    ctaButton: {
        marginTop: 4,
        minHeight: 48,
        paddingHorizontal: 18,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    ctaText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '800',
        letterSpacing: 0.6,
    },
});
