import React, { useCallback, useRef, useState } from 'react';
import {
    Alert,
    KeyboardAvoidingView,
    Modal,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { ScreenWrapper } from '../components/ScreenWrapper';
import { AppHeader } from '../components/AppHeader';
import { DraggableSquadList } from '../components/DraggableSquadList';
import { APP_FONT_FAMILY } from '../constants/colors';
import { useTheme } from '../constants/theme';
import {
    TEAM_COLOR_SWATCHES,
    TeamRosterOverview,
    addPlayerToTeam,
    deleteTeamIfSafe,
    deriveTeamInitials,
    getTeamRosterOverview,
    removePlayerIfSafe,
    renamePlayerInTeam,
    renameTeam,
    reorderTeamPlayers,
    updateTeamColor,
} from '../database/teamRepository';
import { Player } from '../database/types';

export default function TeamRosterScreen() {
    const route = useRoute<any>();
    const navigation = useNavigation<any>();
    const insets = useSafeAreaInsets();
    const { theme } = useTheme();
    const { teamId } = route.params || {};

    const [overview, setOverview] = useState<TeamRosterOverview | null>(null);
    const [isDragging, setIsDragging] = useState(false);

    // Team overflow & edit states
    const [showTeamMenu, setShowTeamMenu] = useState(false);
    const [showRenameTeamModal, setShowRenameTeamModal] = useState(false);
    const [teamNameDraft, setTeamNameDraft] = useState('');
    const [teamError, setTeamError] = useState<string | null>(null);
    const [showColorModal, setShowColorModal] = useState(false);

    // Player modals
    const [showAddPlayerModal, setShowAddPlayerModal] = useState(false);
    const [newPlayerName, setNewPlayerName] = useState('');
    const [playerInputError, setPlayerInputError] = useState<string | null>(null);

    const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);
    const [renamePlayerDraft, setRenamePlayerDraft] = useState('');
    const [renamePlayerError, setRenamePlayerError] = useState<string | null>(null);

    // Scroll coordinates for auto-scroll while dragging
    const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
    const viewportRef = useRef<React.ComponentRef<typeof View> | null>(null);
    const scrollOffsetRef = useRef(0);
    const contentHeightRef = useRef(0);
    const viewportHeightRef = useRef(0);

    const loadOverview = useCallback(() => {
        if (!teamId) return;
        const data = getTeamRosterOverview(teamId);
        setOverview(data);
    }, [teamId]);

    useFocusEffect(
        useCallback(() => {
            loadOverview();
        }, [loadOverview])
    );

    const handleCommitOrder = (orderedIds: number[]) => {
        if (!teamId) return;
        const res = reorderTeamPlayers(teamId, orderedIds);
        if (res.ok) {
            setOverview((prev) => (prev ? { ...prev, players: res.data } : prev));
        }
    };

    const handleMoveStep = (index: number, delta: -1 | 1) => {
        if (!overview) return;
        const nextIdx = index + delta;
        if (nextIdx < 0 || nextIdx >= overview.players.length) return;
        const reordered = [...overview.players];
        const [moved] = reordered.splice(index, 1);
        reordered.splice(nextIdx, 0, moved);
        handleCommitOrder(reordered.map((p) => p.id));
    };

    // --- Team Actions ---
    const handleRenameTeamConfirm = () => {
        if (!overview) return;
        const res = renameTeam(overview.team.id, teamNameDraft);
        if (!res.ok) {
            setTeamError(res.message);
            return;
        }
        setShowRenameTeamModal(false);
        loadOverview();
    };

    const handleSelectColor = (hex: string) => {
        if (!overview) return;
        updateTeamColor(overview.team.id, hex);
        setShowColorModal(false);
        loadOverview();
    };

    const handleDeleteTeamPress = () => {
        if (!overview) return;
        setShowTeamMenu(false);

        if (overview.matchCount > 0) {
            Alert.alert(
                'Cannot Delete Team',
                `"${overview.team.name}" is linked to ${overview.matchCount} recorded ${
                    overview.matchCount === 1 ? 'match' : 'matches'
                } and cannot be removed.`
            );
            return;
        }

        Alert.alert(
            'Delete Team?',
            `Remove "${overview.team.name}" and its ${overview.players.length} unreferenced squad ${
                overview.players.length === 1 ? 'player' : 'players'
            }?`,
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Delete',
                    style: 'destructive',
                    onPress: () => {
                        const res = deleteTeamIfSafe(overview.team.id);
                        if (!res.ok) {
                            Alert.alert('Cannot Delete Team', res.message);
                            return;
                        }
                        navigation.goBack();
                    },
                },
            ]
        );
    };

    // --- Player Actions ---
    const handleAddPlayerConfirm = () => {
        if (!overview) return;
        const res = addPlayerToTeam(overview.team.id, newPlayerName);
        if (!res.ok) {
            setPlayerInputError(res.message);
            return;
        }
        setNewPlayerName('');
        setPlayerInputError(null);
        setShowAddPlayerModal(false);
        loadOverview();
    };

    const handleOpenPlayerActions = (player: Player) => {
        setSelectedPlayer(player);
        setRenamePlayerDraft(player.name);
        setRenamePlayerError(null);
    };

    const handleRenamePlayerConfirm = () => {
        if (!overview || !selectedPlayer) return;
        const res = renamePlayerInTeam(overview.team.id, selectedPlayer.id, renamePlayerDraft);
        if (!res.ok) {
            setRenamePlayerError(res.message);
            return;
        }
        setSelectedPlayer(null);
        loadOverview();
    };

    const handleRemovePlayerPress = () => {
        if (!overview || !selectedPlayer) return;
        const target = selectedPlayer;
        const res = removePlayerIfSafe(overview.team.id, target.id);
        if (!res.ok) {
            setRenamePlayerError(res.message);
            return;
        }
        setSelectedPlayer(null);
        loadOverview();
    };

    const teamColor = overview?.team.logo_color || theme.scoreboxBg;

    return (
        <ScreenWrapper noPadding edges={['top']}>
            <AppHeader
                title={overview?.team.name || 'Team Roster'}
                onBack={() => navigation.goBack()}
                rightAction={
                    overview ? (
                        <TouchableOpacity
                            onPress={() => setShowTeamMenu(true)}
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
                            accessibilityLabel="Team options"
                        >
                            <MaterialCommunityIcons
                                name="dots-vertical"
                                size={20}
                                color={theme.headerText}
                            />
                        </TouchableOpacity>
                    ) : null
                }
            />

            <View
                ref={viewportRef}
                style={styles.flex}
                onLayout={(e) => {
                    viewportHeightRef.current = e.nativeEvent.layout.height;
                }}
            >
                <ScrollView
                    ref={scrollRef}
                    scrollEnabled={!isDragging}
                    onScroll={(e) => {
                        scrollOffsetRef.current = e.nativeEvent.contentOffset.y;
                    }}
                    onContentSizeChange={(_w, h) => {
                        contentHeightRef.current = h;
                    }}
                    scrollEventThrottle={16}
                    showsVerticalScrollIndicator={false}
                    contentContainerStyle={[
                        styles.scrollContent,
                        { paddingBottom: Math.max(insets.bottom, 20) + 16 },
                    ]}
                >
                    {!overview ? (
                        <View
                            style={[
                                styles.emptyCard,
                                { backgroundColor: theme.surface, borderColor: theme.border },
                            ]}
                        >
                            <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
                                Team not found
                            </Text>
                        </View>
                    ) : (
                        <>
                            {/* Compact Team Overview */}
                            <View
                                style={[
                                    styles.overviewCard,
                                    { backgroundColor: theme.surface, borderColor: theme.border },
                                ]}
                            >
                                <View style={styles.overviewTop}>
                                    <View style={[styles.teamBadge, { backgroundColor: teamColor }]}>
                                        <Text style={[styles.teamBadgeText, { color: theme.onPrimary }]}>
                                            {deriveTeamInitials(overview.team.name)}
                                        </Text>
                                    </View>
                                    <View style={styles.overviewTitleBlock}>
                                        <Text
                                            style={[styles.overviewName, { color: theme.textPrimary }]}
                                            numberOfLines={1}
                                        >
                                            {overview.team.name}
                                        </Text>
                                        <Text style={[styles.overviewSub, { color: theme.textSecondary }]}>
                                            Team ID #{overview.team.id} · Preferred squad order
                                        </Text>
                                    </View>
                                </View>

                                <View style={styles.metricsRow}>
                                    {[
                                        { label: 'PLAYERS', val: overview.players.length },
                                        { label: 'MATCHES', val: overview.matchCount },
                                        { label: 'WINS', val: overview.winCount },
                                    ].map((stat) => (
                                        <View
                                            key={stat.label}
                                            style={[
                                                styles.metricCell,
                                                {
                                                    backgroundColor: theme.surfaceSubtle,
                                                    borderColor: theme.border,
                                                },
                                            ]}
                                        >
                                            <Text style={[styles.metricLabel, { color: theme.textSecondary }]}>
                                                {stat.label}
                                            </Text>
                                            <Text
                                                style={[
                                                    styles.metricVal,
                                                    styles.tabularNum,
                                                    { color: theme.textPrimary },
                                                ]}
                                            >
                                                {stat.val}
                                            </Text>
                                        </View>
                                    ))}
                                </View>
                            </View>

                            {/* Squad Section Header */}
                            <View style={styles.squadHeader}>
                                <View>
                                    <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
                                        SQUAD ORDER
                                    </Text>
                                    {overview.players.length > 1 && (
                                        <Text style={[styles.hintLine, { color: theme.textSecondary }]}>
                                            Hold handle to drag or use arrows · Tap player to edit
                                        </Text>
                                    )}
                                </View>
                                <TouchableOpacity
                                    style={[styles.addPlayerBtn, { backgroundColor: theme.primary }]}
                                    onPress={() => {
                                        setNewPlayerName('');
                                        setPlayerInputError(null);
                                        setShowAddPlayerModal(true);
                                    }}
                                    hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                                    activeOpacity={0.85}
                                >
                                    <MaterialCommunityIcons name="plus" size={16} color={theme.onPrimary} />
                                    <Text style={[styles.addPlayerText, { color: theme.onPrimary }]}>
                                        Add Player
                                    </Text>
                                </TouchableOpacity>
                            </View>

                            {overview.players.length === 0 ? (
                                <View
                                    style={[
                                        styles.emptyCard,
                                        { backgroundColor: theme.surface, borderColor: theme.border },
                                    ]}
                                >
                                    <View
                                        style={[styles.iconBox, { backgroundColor: theme.primaryContainer }]}
                                    >
                                        <MaterialCommunityIcons
                                            name="account-plus-outline"
                                            size={26}
                                            color={theme.primary}
                                        />
                                    </View>
                                    <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
                                        No players in squad yet
                                    </Text>
                                    <Text style={[styles.emptyBody, { color: theme.textSecondary }]}>
                                        Add players to {overview.team.name} and arrange their preferred squad order.
                                    </Text>
                                </View>
                            ) : (
                                <DraggableSquadList
                                    players={overview.players}
                                    accentColor={teamColor}
                                    scrollRef={scrollRef}
                                    scrollOffsetRef={scrollOffsetRef}
                                    viewportRef={viewportRef}
                                    contentHeightRef={contentHeightRef}
                                    viewportHeightRef={viewportHeightRef}
                                    onDragActiveChange={setIsDragging}
                                    onCommitOrder={handleCommitOrder}
                                    onMoveStep={handleMoveStep}
                                    onSelectPlayer={handleOpenPlayerActions}
                                />
                            )}
                        </>
                    )}
                </ScrollView>
            </View>

            {/* Add Player Modal */}
            <Modal
                visible={showAddPlayerModal}
                animationType="fade"
                transparent
                onRequestClose={() => setShowAddPlayerModal(false)}
            >
                <KeyboardAvoidingView
                    style={[styles.modalOverlay, { backgroundColor: theme.modalOverlay }]}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                >
                    <View
                        style={[
                            styles.modalCard,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
                            Add Squad Player
                        </Text>
                        <Text style={[styles.label, { color: theme.textSecondary }]}>PLAYER NAME</Text>
                        <TextInput
                            style={[
                                styles.input,
                                {
                                    backgroundColor: theme.surfaceSubtle,
                                    borderColor: playerInputError ? theme.danger : theme.border,
                                    color: theme.textPrimary,
                                },
                            ]}
                            placeholder="Enter player name"
                            placeholderTextColor={theme.textPlaceholder}
                            value={newPlayerName}
                            onChangeText={(t) => {
                                setPlayerInputError(null);
                                setNewPlayerName(t);
                            }}
                            autoFocus
                        />
                        {playerInputError && (
                            <Text style={[styles.errorText, { color: theme.danger }]}>
                                {playerInputError}
                            </Text>
                        )}
                        <TouchableOpacity
                            style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
                            onPress={handleAddPlayerConfirm}
                            activeOpacity={0.85}
                        >
                            <Text style={[styles.primaryBtnText, { color: theme.onPrimary }]}>
                                Add Player
                            </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={styles.cancelBtn}
                            onPress={() => setShowAddPlayerModal(false)}
                        >
                            <Text style={[styles.cancelBtnText, { color: theme.textSecondary }]}>
                                Cancel
                            </Text>
                        </TouchableOpacity>
                    </View>
                </KeyboardAvoidingView>
            </Modal>

            {/* Player Edit / Remove Modal */}
            <Modal
                visible={selectedPlayer !== null}
                animationType="fade"
                transparent
                onRequestClose={() => setSelectedPlayer(null)}
            >
                <KeyboardAvoidingView
                    style={[styles.modalOverlay, { backgroundColor: theme.modalOverlay }]}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                >
                    <View
                        style={[
                            styles.modalCard,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
                            Manage Player
                        </Text>
                        <Text style={[styles.label, { color: theme.textSecondary }]}>PLAYER NAME</Text>
                        <TextInput
                            style={[
                                styles.input,
                                {
                                    backgroundColor: theme.surfaceSubtle,
                                    borderColor: renamePlayerError ? theme.danger : theme.border,
                                    color: theme.textPrimary,
                                },
                            ]}
                            placeholder="Player name"
                            placeholderTextColor={theme.textPlaceholder}
                            value={renamePlayerDraft}
                            onChangeText={(t) => {
                                setRenamePlayerError(null);
                                setRenamePlayerDraft(t);
                            }}
                        />
                        {renamePlayerError && (
                            <Text style={[styles.errorText, { color: theme.danger }]}>
                                {renamePlayerError}
                            </Text>
                        )}
                        <TouchableOpacity
                            style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
                            onPress={handleRenamePlayerConfirm}
                            activeOpacity={0.85}
                        >
                            <Text style={[styles.primaryBtnText, { color: theme.onPrimary }]}>
                                Save Name
                            </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={[
                                styles.dangerBtn,
                                {
                                    backgroundColor: theme.dangerContainer,
                                    borderColor: theme.danger,
                                },
                            ]}
                            onPress={handleRemovePlayerPress}
                            activeOpacity={0.85}
                        >
                            <Text style={[styles.dangerBtnText, { color: theme.onDangerContainer }]}>
                                Remove from Squad
                            </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={styles.cancelBtn}
                            onPress={() => setSelectedPlayer(null)}
                        >
                            <Text style={[styles.cancelBtnText, { color: theme.textSecondary }]}>
                                Cancel
                            </Text>
                        </TouchableOpacity>
                    </View>
                </KeyboardAvoidingView>
            </Modal>

            {/* Team Overflow Menu Modal */}
            <Modal
                visible={showTeamMenu}
                animationType="fade"
                transparent
                onRequestClose={() => setShowTeamMenu(false)}
            >
                <TouchableOpacity
                    activeOpacity={1}
                    onPress={() => setShowTeamMenu(false)}
                    style={[styles.modalOverlay, { backgroundColor: theme.modalOverlay }]}
                >
                    <View
                        onStartShouldSetResponder={() => true}
                        style={[
                            styles.modalCard,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
                            Team Options
                        </Text>

                        <TouchableOpacity
                            style={[styles.menuRow, { borderBottomColor: theme.borderSubtle }]}
                            onPress={() => {
                                setShowTeamMenu(false);
                                setTeamNameDraft(overview?.team.name || '');
                                setTeamError(null);
                                setShowRenameTeamModal(true);
                            }}
                        >
                            <MaterialCommunityIcons
                                name="pencil-outline"
                                size={20}
                                color={theme.textPrimary}
                            />
                            <Text style={[styles.menuRowText, { color: theme.textPrimary }]}>
                                Rename Team
                            </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                            style={[styles.menuRow, { borderBottomColor: theme.borderSubtle }]}
                            onPress={() => {
                                setShowTeamMenu(false);
                                setShowColorModal(true);
                            }}
                        >
                            <MaterialCommunityIcons
                                name="palette-outline"
                                size={20}
                                color={theme.textPrimary}
                            />
                            <Text style={[styles.menuRowText, { color: theme.textPrimary }]}>
                                Change Team Colour
                            </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                            style={[styles.menuRow, styles.menuRowLast]}
                            onPress={handleDeleteTeamPress}
                        >
                            <MaterialCommunityIcons
                                name="trash-can-outline"
                                size={20}
                                color={theme.danger}
                            />
                            <Text style={[styles.menuRowText, { color: theme.danger }]}>
                                Delete Team
                            </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                            style={styles.cancelBtn}
                            onPress={() => setShowTeamMenu(false)}
                        >
                            <Text style={[styles.cancelBtnText, { color: theme.textSecondary }]}>
                                Cancel
                            </Text>
                        </TouchableOpacity>
                    </View>
                </TouchableOpacity>
            </Modal>

            {/* Rename Team Modal */}
            <Modal
                visible={showRenameTeamModal}
                animationType="fade"
                transparent
                onRequestClose={() => setShowRenameTeamModal(false)}
            >
                <KeyboardAvoidingView
                    style={[styles.modalOverlay, { backgroundColor: theme.modalOverlay }]}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                >
                    <View
                        style={[
                            styles.modalCard,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
                            Rename Team
                        </Text>
                        <TextInput
                            style={[
                                styles.input,
                                {
                                    backgroundColor: theme.surfaceSubtle,
                                    borderColor: teamError ? theme.danger : theme.border,
                                    color: theme.textPrimary,
                                },
                            ]}
                            value={teamNameDraft}
                            onChangeText={(t) => {
                                setTeamError(null);
                                setTeamNameDraft(t);
                            }}
                            autoFocus
                        />
                        {teamError && (
                            <Text style={[styles.errorText, { color: theme.danger }]}>{teamError}</Text>
                        )}
                        <TouchableOpacity
                            style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
                            onPress={handleRenameTeamConfirm}
                            activeOpacity={0.85}
                        >
                            <Text style={[styles.primaryBtnText, { color: theme.onPrimary }]}>
                                Save Name
                            </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={styles.cancelBtn}
                            onPress={() => setShowRenameTeamModal(false)}
                        >
                            <Text style={[styles.cancelBtnText, { color: theme.textSecondary }]}>
                                Cancel
                            </Text>
                        </TouchableOpacity>
                    </View>
                </KeyboardAvoidingView>
            </Modal>

            {/* Change Team Colour Modal */}
            <Modal
                visible={showColorModal}
                animationType="fade"
                transparent
                onRequestClose={() => setShowColorModal(false)}
            >
                <TouchableOpacity
                    activeOpacity={1}
                    onPress={() => setShowColorModal(false)}
                    style={[styles.modalOverlay, { backgroundColor: theme.modalOverlay }]}
                >
                    <View
                        onStartShouldSetResponder={() => true}
                        style={[
                            styles.modalCard,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
                            Team Colour
                        </Text>
                        <View style={styles.swatchRow}>
                            {TEAM_COLOR_SWATCHES.map((hex) => {
                                const active = teamColor === hex;
                                return (
                                    <TouchableOpacity
                                        key={hex}
                                        onPress={() => handleSelectColor(hex)}
                                        style={[
                                            styles.swatchBtn,
                                            {
                                                backgroundColor: hex,
                                                borderColor: active ? theme.textPrimary : 'transparent',
                                            },
                                        ]}
                                        activeOpacity={0.8}
                                        accessibilityRole="button"
                                        accessibilityLabel={`Choose colour ${hex}`}
                                    >
                                        {active && (
                                            <MaterialCommunityIcons
                                                name="check"
                                                size={18}
                                                color={theme.onPrimary}
                                            />
                                        )}
                                    </TouchableOpacity>
                                );
                            })}
                        </View>
                        <TouchableOpacity
                            style={styles.cancelBtn}
                            onPress={() => setShowColorModal(false)}
                        >
                            <Text style={[styles.cancelBtnText, { color: theme.textSecondary }]}>
                                Cancel
                            </Text>
                        </TouchableOpacity>
                    </View>
                </TouchableOpacity>
            </Modal>
        </ScreenWrapper>
    );
}

const styles = StyleSheet.create({
    flex: {
        flex: 1,
    },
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
    scrollContent: {
        padding: 16,
        gap: 14,
    },
    overviewCard: {
        borderRadius: 12,
        borderWidth: 1,
        padding: 16,
        gap: 14,
    },
    overviewTop: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    teamBadge: {
        width: 50,
        height: 50,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    teamBadgeText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 16,
        fontWeight: '900',
    },
    overviewTitleBlock: {
        flex: 1,
    },
    overviewName: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 19,
        fontWeight: '800',
    },
    overviewSub: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '600',
        marginTop: 2,
    },
    metricsRow: {
        flexDirection: 'row',
        gap: 8,
    },
    metricCell: {
        flex: 1,
        borderRadius: 10,
        borderWidth: 1,
        paddingHorizontal: 10,
        paddingVertical: 10,
    },
    metricLabel: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 10,
        fontWeight: '800',
        letterSpacing: 0.6,
        marginBottom: 4,
    },
    metricVal: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 20,
        fontWeight: '900',
    },
    squadHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
    },
    sectionLabel: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
        letterSpacing: 0.8,
    },
    hintLine: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '600',
        marginTop: 2,
    },
    addPlayerBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        minHeight: 40,
        paddingHorizontal: 12,
        borderRadius: 10,
    },
    addPlayerText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
    },
    emptyCard: {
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
    emptyTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 17,
        fontWeight: '800',
    },
    emptyBody: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        lineHeight: 19,
        fontWeight: '500',
    },
    modalOverlay: {
        flex: 1,
        justifyContent: 'center',
        padding: 20,
    },
    modalCard: {
        width: '100%',
        maxWidth: 380,
        alignSelf: 'center',
        borderRadius: 16,
        borderWidth: 1,
        padding: 20,
    },
    modalTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 19,
        fontWeight: '800',
        marginBottom: 14,
    },
    label: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 0.6,
        marginBottom: 6,
    },
    input: {
        fontFamily: APP_FONT_FAMILY,
        borderRadius: 10,
        borderWidth: 1,
        paddingHorizontal: 14,
        minHeight: 48,
        fontSize: 16,
        fontWeight: '600',
        marginBottom: 10,
    },
    errorText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '700',
        marginBottom: 10,
    },
    primaryBtn: {
        minHeight: 48,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    primaryBtnText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '800',
    },
    dangerBtn: {
        marginTop: 10,
        minHeight: 48,
        borderRadius: 12,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    dangerBtnText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        fontWeight: '800',
    },
    cancelBtn: {
        marginTop: 8,
        minHeight: 48,
        alignItems: 'center',
        justifyContent: 'center',
    },
    cancelBtnText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '700',
    },
    menuRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: 50,
        borderBottomWidth: 1,
    },
    menuRowLast: {
        borderBottomWidth: 0,
    },
    menuRowText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '700',
    },
    swatchRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 12,
        marginBottom: 14,
    },
    swatchBtn: {
        width: 40,
        height: 40,
        borderRadius: 20,
        borderWidth: 2,
        alignItems: 'center',
        justifyContent: 'center',
    },
});
