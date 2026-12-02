import React, { useCallback, useMemo, useState } from 'react';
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
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { MaterialCommunityIcons, MaterialIcons } from '@expo/vector-icons';
import {
    PlayerSelectionInput,
    createQuickMatch,
} from '../database/matchRepository';
import {
    TeamWithStats,
    deriveTeamInitials,
    getTeamRoster,
    getTeamsWithStats,
    normalizeTeamName,
    searchTeamsByName,
} from '../database/teamRepository';
import { Player } from '../database/types';
import { ScreenWrapper } from '../components/ScreenWrapper';
import { AppHeader } from '../components/AppHeader';
import { AnimatedSegmentedControl } from '../components/AnimatedSegmentedControl';
import { OpeningPlayersFields } from '../components/OpeningPlayersFields';
import { APP_FONT_FAMILY } from '../constants/colors';
import { useTheme } from '../constants/theme';

const OVERS_PRESETS = ['6', '10', '12', '16', '20'];
const EMPTY_PLAYER: PlayerSelectionInput = { existingPlayerId: null, name: '' };

interface TeamDraftState {
    existingTeamId: number | null;
    existingColor?: string;
    name: string;
}

export default function HomeScreen() {
    const navigation = useNavigation<any>();
    const { theme } = useTheme();

    const [savedTeams, setSavedTeams] = useState<TeamWithStats[]>([]);
    const [hostSelection, setHostSelection] = useState<TeamDraftState>({
        existingTeamId: null,
        name: '',
    });
    const [visitorSelection, setVisitorSelection] = useState<TeamDraftState>({
        existingTeamId: null,
        name: '',
    });
    const [activePickerSide, setActivePickerSide] = useState<'Host' | 'Visitor' | null>(null);

    const [tossWinner, setTossWinner] = useState<'Host' | 'Visitor' | null>(null);
    const [optTo, setOptTo] = useState<'Bat' | 'Bowl' | null>(null);
    const [overs, setOvers] = useState('16');

    const [showAccountModal, setShowAccountModal] = useState(false);
    const [showPlayerModal, setShowPlayerModal] = useState(false);
    const [striker, setStriker] = useState<PlayerSelectionInput>(EMPTY_PLAYER);
    const [nonStriker, setNonStriker] = useState<PlayerSelectionInput>(EMPTY_PLAYER);
    const [bowler, setBowler] = useState<PlayerSelectionInput>(EMPTY_PLAYER);
    const [openerError, setOpenerError] = useState<string | null>(null);

    const loadSavedTeams = useCallback(() => {
        try {
            setSavedTeams(getTeamsWithStats());
        } catch (e) {
            console.log('Failed loading saved teams', e);
        }
    }, []);

    useFocusEffect(
        useCallback(() => {
            loadSavedTeams();
        }, [loadSavedTeams])
    );

    const hostTeam = hostSelection.name;
    const visitorTeam = visitorSelection.name;

    const getExactMatches = (rawName: string): TeamWithStats[] => {
        const norm = normalizeTeamName(rawName);
        if (!norm) return [];
        return savedTeams.filter((t) => normalizeTeamName(t.name) === norm);
    };

    const hostExactMatches = useMemo(
        () => (hostSelection.existingTeamId ? [] : getExactMatches(hostTeam)),
        [hostSelection.existingTeamId, hostTeam, savedTeams]
    );
    const visitorExactMatches = useMemo(
        () => (visitorSelection.existingTeamId ? [] : getExactMatches(visitorTeam)),
        [visitorSelection.existingTeamId, visitorTeam, savedTeams]
    );

    const hostSuggestions = useMemo(
        () => searchTeamsByName(savedTeams, hostSelection.existingTeamId ? '' : hostTeam),
        [savedTeams, hostTeam, hostSelection.existingTeamId]
    );
    const visitorSuggestions = useMemo(
        () => searchTeamsByName(savedTeams, visitorSelection.existingTeamId ? '' : visitorTeam),
        [savedTeams, visitorTeam, visitorSelection.existingTeamId]
    );

    const selectSavedTeam = (side: 'Host' | 'Visitor', team: TeamWithStats) => {
        const otherId =
            side === 'Host' ? visitorSelection.existingTeamId : hostSelection.existingTeamId;
        if (otherId === team.id) {
            Alert.alert('Same Team Blocked', 'Host and Visitor must be two different teams.');
            return;
        }
        const draft: TeamDraftState = {
            existingTeamId: team.id,
            existingColor: team.logo_color,
            name: team.name,
        };
        if (side === 'Host') {
            setHostSelection(draft);
        } else {
            setVisitorSelection(draft);
        }
        setActivePickerSide(null);
    };

    const openOpeningPlayersModal = (host: TeamDraftState, visitor: TeamDraftState) => {
        setStriker(EMPTY_PLAYER);
        setNonStriker(EMPTY_PLAYER);
        setBowler(EMPTY_PLAYER);
        setOpenerError(null);
        setShowPlayerModal(true);
    };

    const handleInitialStart = () => {
        const parsedOvers = parseInt(overs, 10);
        if (
            !hostTeam.trim() ||
            !visitorTeam.trim() ||
            !tossWinner ||
            !optTo ||
            !overs ||
            Number.isNaN(parsedOvers) ||
            parsedOvers <= 0
        ) {
            Alert.alert('Missing Details', 'Enter both teams, toss winner, decision, and valid overs.');
            return;
        }

        if (
            hostSelection.existingTeamId &&
            visitorSelection.existingTeamId &&
            hostSelection.existingTeamId === visitorSelection.existingTeamId
        ) {
            Alert.alert('Same Team Selected', 'Host and Visitor cannot use the same team.');
            return;
        }

        if (
            !hostSelection.existingTeamId &&
            !visitorSelection.existingTeamId &&
            normalizeTeamName(hostTeam) === normalizeTeamName(visitorTeam)
        ) {
            Alert.alert('Duplicate Team Name', 'Host and Visitor must be different teams.');
            return;
        }

        if (!hostSelection.existingTeamId && hostExactMatches.length > 0) {
            if (hostExactMatches.length === 1) {
                const matchTeam = hostExactMatches[0];
                if (visitorSelection.existingTeamId === matchTeam.id) {
                    Alert.alert('Same Team Selected', 'Visitor is already using that saved team.');
                    return;
                }
                Alert.alert(
                    'Saved Team Found',
                    `"${matchTeam.name}" already exists in Saved Teams (#${matchTeam.id}). Reuse it for Host?`,
                    [
                        { text: 'Change Name', style: 'cancel' },
                        {
                            text: 'Reuse Existing Team',
                            onPress: () => {
                                const updatedHost: TeamDraftState = {
                                    existingTeamId: matchTeam.id,
                                    existingColor: matchTeam.logo_color,
                                    name: matchTeam.name,
                                };
                                setHostSelection(updatedHost);
                                if (visitorSelection.existingTeamId || visitorExactMatches.length === 0) {
                                    openOpeningPlayersModal(updatedHost, visitorSelection);
                                }
                            },
                        },
                    ]
                );
                return;
            }
            setActivePickerSide('Host');
            Alert.alert(
                'Multiple Saved Teams Match',
                'Select which existing Host team record to reuse from the list below the input.'
            );
            return;
        }

        if (!visitorSelection.existingTeamId && visitorExactMatches.length > 0) {
            if (visitorExactMatches.length === 1) {
                const matchTeam = visitorExactMatches[0];
                if (hostSelection.existingTeamId === matchTeam.id) {
                    Alert.alert('Same Team Selected', 'Host is already using that saved team.');
                    return;
                }
                Alert.alert(
                    'Saved Team Found',
                    `"${matchTeam.name}" already exists in Saved Teams (#${matchTeam.id}). Reuse it for Visitor?`,
                    [
                        { text: 'Change Name', style: 'cancel' },
                        {
                            text: 'Reuse Existing Team',
                            onPress: () => {
                                const updatedVisitor: TeamDraftState = {
                                    existingTeamId: matchTeam.id,
                                    existingColor: matchTeam.logo_color,
                                    name: matchTeam.name,
                                };
                                setVisitorSelection(updatedVisitor);
                                openOpeningPlayersModal(hostSelection, updatedVisitor);
                            },
                        },
                    ]
                );
                return;
            }
            setActivePickerSide('Visitor');
            Alert.alert(
                'Multiple Saved Teams Match',
                'Select which existing Visitor team record to reuse from the list below the input.'
            );
            return;
        }

        openOpeningPlayersModal(hostSelection, visitorSelection);
    };

    const firstBatSide: 'Host' | 'Visitor' =
        optTo === 'Bat'
            ? tossWinner || 'Host'
            : tossWinner === 'Host'
            ? 'Visitor'
            : 'Host';
    const firstBatTeamDraft = firstBatSide === 'Host' ? hostSelection : visitorSelection;
    const firstBowlTeamDraft = firstBatSide === 'Host' ? visitorSelection : hostSelection;

    const battingRoster: Player[] = useMemo(() => {
        if (!showPlayerModal || !firstBatTeamDraft.existingTeamId) return [];
        return getTeamRoster(firstBatTeamDraft.existingTeamId);
    }, [showPlayerModal, firstBatTeamDraft.existingTeamId]);

    const bowlingRoster: Player[] = useMemo(() => {
        if (!showPlayerModal || !firstBowlTeamDraft.existingTeamId) return [];
        return getTeamRoster(firstBowlTeamDraft.existingTeamId);
    }, [showPlayerModal, firstBowlTeamDraft.existingTeamId]);

    const confirmStartMatch = async () => {
        if (!tossWinner || !optTo) return;
        const parsedOvers = parseInt(overs, 10);
        const res = createQuickMatch({
            hostTeam: {
                existingTeamId: hostSelection.existingTeamId,
                name: hostSelection.name,
            },
            visitorTeam: {
                existingTeamId: visitorSelection.existingTeamId,
                name: visitorSelection.name,
            },
            tossWinner,
            optTo,
            overs: parsedOvers,
            striker,
            nonStriker,
            bowler,
            fallbackTeamColor: theme.scoreboxBg,
        });

        if (!res.ok) {
            setOpenerError(res.message);
            return;
        }

        setShowPlayerModal(false);
        loadSavedTeams();
        navigation.navigate('Scoring', { matchId: res.data.matchId });
    };

    const accountMenuItems: Array<{
        key: string;
        label: string;
        subtitle: string;
        iconName: keyof typeof MaterialCommunityIcons.glyphMap;
        onPress: () => void;
    }> = [
        {
            key: 'archived-matches',
            label: 'Archived Matches',
            subtitle: 'View and manage archived matches',
            iconName: 'archive-outline',
            onPress: () => {
                setShowAccountModal(false);
                navigation.navigate('ArchivedMatches');
            },
        },
    ];

    return (
        <ScreenWrapper noPadding>
            <AppHeader
                title="New Match"
                subtitle="Quick fixture · Offline SQLite"
                rightAction={
                    <TouchableOpacity
                        onPress={() => setShowAccountModal(true)}
                        style={[
                            styles.headerIconBtn,
                            {
                                backgroundColor: theme.headerSubtle,
                                borderColor: theme.border,
                            },
                        ]}
                        hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                        activeOpacity={0.75}
                        accessibilityRole="button"
                        accessibilityLabel="Open account menu"
                    >
                        <MaterialCommunityIcons
                            name="account-circle-outline"
                            size={22}
                            color={theme.headerText}
                        />
                    </TouchableOpacity>
                }
            />

            <KeyboardAvoidingView
                style={styles.flex}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
                <ScrollView
                    contentContainerStyle={styles.contentContainer}
                    showsVerticalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                >
                    {/* Teams Block */}
                    <View style={styles.sectionContainer}>
                        <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>TEAMS</Text>
                        <View
                            style={[
                                styles.surfaceCard,
                                { backgroundColor: theme.surface, borderColor: theme.border },
                            ]}
                        >
                            {(['Host', 'Visitor'] as const).map((side, rowIdx) => {
                                const sel = side === 'Host' ? hostSelection : visitorSelection;
                                const otherId =
                                    side === 'Host'
                                        ? visitorSelection.existingTeamId
                                        : hostSelection.existingTeamId;
                                const exactMatches =
                                    side === 'Host' ? hostExactMatches : visitorExactMatches;
                                const suggestions =
                                    side === 'Host' ? hostSuggestions : visitorSuggestions;
                                const isPickerOpen = activePickerSide === side;

                                return (
                                    <React.Fragment key={side}>
                                        {rowIdx > 0 && (
                                            <View
                                                style={[
                                                    styles.solidSeparator,
                                                    { backgroundColor: theme.borderSubtle },
                                                ]}
                                            />
                                        )}
                                        <View style={styles.teamRowWrap}>
                                            <View style={styles.inputRow}>
                                                <Text style={[styles.inputTag, { color: theme.textSecondary }]}>
                                                    {side === 'Host' ? 'HOST' : 'VISITOR'}
                                                </Text>
                                                {sel.existingTeamId ? (
                                                    <View style={styles.selectedTeamRow}>
                                                        <View
                                                            style={[
                                                                styles.miniAvatar,
                                                                {
                                                                    backgroundColor:
                                                                        sel.existingColor ||
                                                                        theme.scoreboxBg,
                                                                },
                                                            ]}
                                                        >
                                                            <Text
                                                                style={[
                                                                    styles.miniAvatarText,
                                                                    { color: theme.onPrimary },
                                                                ]}
                                                            >
                                                                {deriveTeamInitials(sel.name)}
                                                            </Text>
                                                        </View>
                                                        <Text
                                                            style={[
                                                                styles.selectedTeamName,
                                                                { color: theme.textPrimary },
                                                            ]}
                                                            numberOfLines={1}
                                                        >
                                                            {sel.name}
                                                        </Text>
                                                        <TouchableOpacity
                                                            onPress={() => {
                                                                const reset: TeamDraftState = {
                                                                    existingTeamId: null,
                                                                    name: '',
                                                                };
                                                                if (side === 'Host') {
                                                                    setHostSelection(reset);
                                                                } else {
                                                                    setVisitorSelection(reset);
                                                                }
                                                            }}
                                                            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                                                            accessibilityRole="button"
                                                            accessibilityLabel={`Clear selected ${side.toLowerCase()} team`}
                                                        >
                                                            <MaterialCommunityIcons
                                                                name="close-circle"
                                                                size={20}
                                                                color={theme.textSecondary}
                                                            />
                                                        </TouchableOpacity>
                                                    </View>
                                                ) : (
                                                    <>
                                                        <TextInput
                                                            style={[
                                                                styles.solidInput,
                                                                { color: theme.textPrimary },
                                                            ]}
                                                            placeholder={
                                                                side === 'Host'
                                                                    ? 'Host team name'
                                                                    : 'Visitor team name'
                                                            }
                                                            placeholderTextColor={
                                                                theme.textPlaceholder
                                                            }
                                                            value={sel.name}
                                                            onFocus={() => setActivePickerSide(side)}
                                                            onChangeText={(text) => {
                                                                const next: TeamDraftState = {
                                                                    existingTeamId: null,
                                                                    name: text,
                                                                };
                                                                if (side === 'Host') {
                                                                    setHostSelection(next);
                                                                } else {
                                                                    setVisitorSelection(next);
                                                                }
                                                                setActivePickerSide(side);
                                                            }}
                                                        />
                                                        {savedTeams.length > 0 && (
                                                            <TouchableOpacity
                                                                onPress={() =>
                                                                    setActivePickerSide(
                                                                        isPickerOpen ? null : side
                                                                    )
                                                                }
                                                                hitSlop={{
                                                                    top: 6,
                                                                    bottom: 6,
                                                                    left: 6,
                                                                    right: 6,
                                                                }}
                                                                style={[
                                                                    styles.savedToggleBtn,
                                                                    {
                                                                        backgroundColor: isPickerOpen
                                                                            ? theme.primaryContainer
                                                                            : theme.surfaceSubtle,
                                                                        borderColor: isPickerOpen
                                                                            ? theme.primary
                                                                            : theme.border,
                                                                    },
                                                                ]}
                                                                accessibilityRole="button"
                                                                accessibilityLabel={`Choose saved ${side.toLowerCase()} team`}
                                                            >
                                                                <Text
                                                                    style={[
                                                                        styles.savedToggleText,
                                                                        {
                                                                            color: isPickerOpen
                                                                                ? theme.onPrimaryContainer
                                                                                : theme.textSecondary,
                                                                        },
                                                                    ]}
                                                                >
                                                                    Saved
                                                                </Text>
                                                            </TouchableOpacity>
                                                        )}
                                                    </>
                                                )}
                                            </View>

                                            {!sel.existingTeamId && exactMatches.length === 1 && (
                                                <TouchableOpacity
                                                    onPress={() =>
                                                        selectSavedTeam(side, exactMatches[0])
                                                    }
                                                    disabled={otherId === exactMatches[0].id}
                                                    activeOpacity={0.8}
                                                    style={[
                                                        styles.reusePromptRow,
                                                        {
                                                            backgroundColor: theme.primaryContainer,
                                                            borderColor: theme.primary,
                                                            opacity:
                                                                otherId === exactMatches[0].id
                                                                    ? 0.5
                                                                    : 1,
                                                        },
                                                    ]}
                                                >
                                                    <Text
                                                        style={[
                                                            styles.reusePromptText,
                                                            { color: theme.onPrimaryContainer },
                                                        ]}
                                                        numberOfLines={1}
                                                    >
                                                        {otherId === exactMatches[0].id
                                                            ? `"${exactMatches[0].name}" is selected on the other side`
                                                            : `Saved team "${exactMatches[0].name}" · Tap to reuse`}
                                                    </Text>
                                                </TouchableOpacity>
                                            )}

                                            {!sel.existingTeamId &&
                                                savedTeams.length > 0 &&
                                                (isPickerOpen || exactMatches.length > 1) &&
                                                suggestions.length > 0 && (
                                                    <ScrollView
                                                        horizontal
                                                        showsHorizontalScrollIndicator={false}
                                                        keyboardShouldPersistTaps="handled"
                                                        contentContainerStyle={
                                                            styles.teamSuggestRow
                                                        }
                                                    >
                                                        {suggestions.map((team) => {
                                                            const disabled = otherId === team.id;
                                                            return (
                                                                <TouchableOpacity
                                                                    key={team.id}
                                                                    disabled={disabled}
                                                                    onPress={() =>
                                                                        selectSavedTeam(side, team)
                                                                    }
                                                                    activeOpacity={0.8}
                                                                    style={[
                                                                        styles.teamSuggestChip,
                                                                        {
                                                                            backgroundColor:
                                                                                theme.surfaceSubtle,
                                                                            borderColor:
                                                                                theme.border,
                                                                            opacity: disabled
                                                                                ? 0.4
                                                                                : 1,
                                                                        },
                                                                    ]}
                                                                >
                                                                    <View
                                                                        style={[
                                                                            styles.chipDot,
                                                                            {
                                                                                backgroundColor:
                                                                                    team.logo_color ||
                                                                                    theme.scoreboxBg,
                                                                            },
                                                                        ]}
                                                                    />
                                                                    <Text
                                                                        style={[
                                                                            styles.teamSuggestName,
                                                                            {
                                                                                color: theme.textPrimary,
                                                                            },
                                                                        ]}
                                                                    >
                                                                        {team.name}
                                                                    </Text>
                                                                    <Text
                                                                        style={[
                                                                            styles.teamSuggestMeta,
                                                                            styles.tabularNum,
                                                                            {
                                                                                color: theme.textSecondary,
                                                                            },
                                                                        ]}
                                                                    >
                                                                        {team.playerCount}p
                                                                    </Text>
                                                                </TouchableOpacity>
                                                            );
                                                        })}
                                                    </ScrollView>
                                                )}
                                        </View>
                                    </React.Fragment>
                                );
                            })}
                        </View>
                    </View>

                    {/* Toss Winner Block */}
                    <View style={styles.sectionContainer}>
                        <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>TOSS WON BY</Text>
                        <AnimatedSegmentedControl
                            options={[
                                { label: hostTeam.trim() || 'Host' },
                                { label: visitorTeam.trim() || 'Visitor' },
                            ]}
                            selectedIndex={tossWinner === 'Host' ? 0 : tossWinner === 'Visitor' ? 1 : -1}
                            onChange={(index) => setTossWinner(index === 0 ? 'Host' : 'Visitor')}
                        />
                    </View>

                    {/* Opted To Block */}
                    <View style={styles.sectionContainer}>
                        <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>OPTED TO</Text>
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
                            onChange={(index) => setOptTo(index === 0 ? 'Bat' : 'Bowl')}
                        />
                    </View>

                    {/* Overs Block */}
                    <View style={styles.sectionContainer}>
                        <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>OVERS</Text>
                        <View style={styles.presetRow}>
                            {OVERS_PRESETS.map((preset) => {
                                const selected = overs === preset;
                                return (
                                    <TouchableOpacity
                                        key={preset}
                                        onPress={() => setOvers(preset)}
                                        activeOpacity={0.8}
                                        style={[
                                            styles.presetChip,
                                            {
                                                backgroundColor: selected ? theme.primary : theme.surface,
                                                borderColor: selected ? theme.primary : theme.border,
                                            },
                                        ]}
                                    >
                                        <Text
                                            style={[
                                                styles.presetText,
                                                { color: selected ? theme.onPrimary : theme.textPrimary },
                                            ]}
                                        >
                                            {preset}
                                        </Text>
                                    </TouchableOpacity>
                                );
                            })}
                        </View>
                        <View
                            style={[
                                styles.oversInputWrap,
                                { backgroundColor: theme.surface, borderColor: theme.border },
                            ]}
                        >
                            <Text style={[styles.inputTag, { color: theme.textSecondary }]}>CUSTOM</Text>
                            <TextInput
                                style={[styles.solidInput, styles.tabularNum, { color: theme.textPrimary }]}
                                placeholder="16"
                                keyboardType="numeric"
                                placeholderTextColor={theme.textPlaceholder}
                                value={overs}
                                onChangeText={setOvers}
                            />
                            <Text style={[styles.oversUnit, { color: theme.textSecondary }]}>overs</Text>
                        </View>
                    </View>

                    {/* Primary CTA */}
                    <TouchableOpacity
                        style={[styles.primaryCta, { backgroundColor: theme.primary }]}
                        onPress={handleInitialStart}
                        activeOpacity={0.85}
                    >
                        <Text style={[styles.primaryCtaText, { color: theme.onPrimary }]}>START MATCH</Text>
                    </TouchableOpacity>
                </ScrollView>
            </KeyboardAvoidingView>

            {/* Opening Players Modal */}
            <Modal
                visible={showPlayerModal}
                animationType="fade"
                transparent
                onRequestClose={() => setShowPlayerModal(false)}
            >
                <KeyboardAvoidingView
                    style={[styles.modalOverlay, { backgroundColor: theme.modalOverlay }]}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                >
                    <ScrollView
                        contentContainerStyle={styles.modalScrollCenter}
                        keyboardShouldPersistTaps="handled"
                        showsVerticalScrollIndicator={false}
                    >
                        <View
                            style={[
                                styles.modalContent,
                                { backgroundColor: theme.surface, borderColor: theme.border },
                            ]}
                        >
                            <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
                                Opening Players
                            </Text>

                            <OpeningPlayersFields
                                battingTeamName={firstBatTeamDraft.name || 'Batting'}
                                bowlingTeamName={firstBowlTeamDraft.name || 'Bowling'}
                                battingRoster={battingRoster}
                                bowlingRoster={bowlingRoster}
                                striker={striker}
                                nonStriker={nonStriker}
                                bowler={bowler}
                                onChangeStriker={(v) => {
                                    setOpenerError(null);
                                    setStriker(v);
                                }}
                                onChangeNonStriker={(v) => {
                                    setOpenerError(null);
                                    setNonStriker(v);
                                }}
                                onChangeBowler={(v) => {
                                    setOpenerError(null);
                                    setBowler(v);
                                }}
                                error={openerError}
                            />

                            <TouchableOpacity
                                style={[styles.primaryCta, { backgroundColor: theme.primary, marginTop: 14 }]}
                                onPress={confirmStartMatch}
                                activeOpacity={0.85}
                            >
                                <Text style={[styles.primaryCtaText, { color: theme.onPrimary }]}>
                                    BEGIN SCORING
                                </Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                                style={styles.modalCancel}
                                onPress={() => setShowPlayerModal(false)}
                            >
                                <Text style={[styles.modalCancelText, { color: theme.textSecondary }]}>
                                    Cancel
                                </Text>
                            </TouchableOpacity>
                        </View>
                    </ScrollView>
                </KeyboardAvoidingView>
            </Modal>

            {/* Account Menu Dialogue */}
            <Modal
                visible={showAccountModal}
                animationType="fade"
                transparent
                onRequestClose={() => setShowAccountModal(false)}
            >
                <TouchableOpacity
                    activeOpacity={1}
                    onPress={() => setShowAccountModal(false)}
                    style={[styles.modalOverlay, { backgroundColor: theme.modalOverlay }]}
                >
                    <View
                        onStartShouldSetResponder={() => true}
                        style={[
                            styles.accountModalCard,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <View style={styles.accountModalHeader}>
                            <Text style={[styles.accountModalTitle, { color: theme.textPrimary }]}>
                                Account
                            </Text>
                            <TouchableOpacity
                                onPress={() => setShowAccountModal(false)}
                                style={styles.accountCloseBtn}
                                hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                                activeOpacity={0.75}
                                accessibilityRole="button"
                                accessibilityLabel="Close account menu"
                            >
                                <MaterialCommunityIcons
                                    name="close"
                                    size={22}
                                    color={theme.textSecondary}
                                />
                            </TouchableOpacity>
                        </View>

                        <View style={styles.accountMenuList}>
                            {accountMenuItems.map((item) => (
                                <TouchableOpacity
                                    key={item.key}
                                    onPress={item.onPress}
                                    activeOpacity={0.8}
                                    accessibilityRole="button"
                                    style={[
                                        styles.accountMenuRow,
                                        {
                                            backgroundColor: theme.surfaceSubtle,
                                            borderColor: theme.border,
                                        },
                                    ]}
                                >
                                    <View
                                        style={[
                                            styles.accountMenuIconWrap,
                                            { backgroundColor: theme.primaryContainer },
                                        ]}
                                    >
                                        <MaterialCommunityIcons
                                            name={item.iconName}
                                            size={20}
                                            color={theme.primary}
                                        />
                                    </View>
                                    <View style={styles.accountMenuCopy}>
                                        <Text style={[styles.accountMenuLabel, { color: theme.textPrimary }]}>
                                            {item.label}
                                        </Text>
                                        <Text
                                            style={[
                                                styles.accountMenuSubtitle,
                                                { color: theme.textSecondary },
                                            ]}
                                        >
                                            {item.subtitle}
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
        paddingBottom: 112,
    },
    sectionContainer: {
        marginBottom: 20,
    },
    sectionLabel: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        marginBottom: 8,
        fontWeight: '800',
        letterSpacing: 0.8,
        textTransform: 'uppercase',
    },
    surfaceCard: {
        borderRadius: 12,
        borderWidth: 1,
        overflow: 'hidden',
    },
    inputRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 14,
        minHeight: 52,
    },
    inputTag: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 0.6,
        width: 66,
    },
    solidInput: {
        fontFamily: APP_FONT_FAMILY,
        flex: 1,
        fontSize: 16,
        fontWeight: '600',
        paddingVertical: 14,
    },
    solidSeparator: {
        height: 1,
    },
    teamRowWrap: {
        paddingBottom: 2,
    },
    selectedTeamRow: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 10,
    },
    miniAvatar: {
        width: 28,
        height: 28,
        borderRadius: 7,
        alignItems: 'center',
        justifyContent: 'center',
    },
    miniAvatarText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '900',
    },
    selectedTeamName: {
        flex: 1,
        fontFamily: APP_FONT_FAMILY,
        fontSize: 16,
        fontWeight: '700',
    },
    savedToggleBtn: {
        borderRadius: 8,
        borderWidth: 1,
        paddingHorizontal: 10,
        paddingVertical: 6,
        marginLeft: 6,
    },
    savedToggleText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
    },
    reusePromptRow: {
        marginHorizontal: 14,
        marginBottom: 10,
        borderRadius: 8,
        borderWidth: 1,
        paddingHorizontal: 10,
        paddingVertical: 8,
    },
    reusePromptText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '700',
    },
    teamSuggestRow: {
        paddingHorizontal: 14,
        paddingBottom: 10,
        gap: 8,
    },
    teamSuggestChip: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 999,
        borderWidth: 1,
        paddingHorizontal: 10,
        minHeight: 34,
        gap: 6,
    },
    chipDot: {
        width: 8,
        height: 8,
        borderRadius: 999,
    },
    teamSuggestName: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '700',
    },
    teamSuggestMeta: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '700',
    },
    modalScrollCenter: {
        flexGrow: 1,
        justifyContent: 'center',
    },
    presetRow: {
        flexDirection: 'row',
        gap: 8,
        marginBottom: 10,
    },
    presetChip: {
        flex: 1,
        minHeight: 48,
        borderRadius: 10,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    presetText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '800',
        fontVariant: ['tabular-nums'],
    },
    oversInputWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 12,
        borderWidth: 1,
        paddingHorizontal: 14,
        minHeight: 50,
    },
    oversUnit: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '700',
    },
    tabularNum: {
        fontVariant: ['tabular-nums'],
    },
    primaryCta: {
        borderRadius: 12,
        minHeight: 54,
        width: '100%',
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 4,
    },
    primaryCtaText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '800',
        letterSpacing: 0.8,
    },
    modalOverlay: {
        flex: 1,
        justifyContent: 'center',
        padding: 20,
    },
    modalContent: {
        borderRadius: 16,
        padding: 20,
        borderWidth: 1,
    },
    modalTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 20,
        fontWeight: '800',
        marginBottom: 16,
    },
    modalLabel: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        marginBottom: 6,
        fontWeight: '800',
        letterSpacing: 0.6,
    },
    modalInput: {
        fontFamily: APP_FONT_FAMILY,
        borderWidth: 1,
        borderRadius: 10,
        paddingHorizontal: 14,
        minHeight: 48,
        marginBottom: 14,
        fontSize: 16,
        fontWeight: '600',
    },
    modalCancel: {
        marginTop: 10,
        minHeight: 48,
        alignItems: 'center',
        justifyContent: 'center',
    },
    modalCancelText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '700',
    },
    accountModalCard: {
        width: '100%',
        maxWidth: 380,
        alignSelf: 'center',
        borderRadius: 16,
        borderWidth: 1,
        padding: 20,
    },
    accountModalHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 14,
    },
    accountModalTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 20,
        fontWeight: '800',
    },
    accountCloseBtn: {
        width: 40,
        height: 40,
        alignItems: 'center',
        justifyContent: 'center',
    },
    accountMenuList: {
        gap: 10,
    },
    accountMenuRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 14,
        paddingVertical: 12,
        minHeight: 60,
        borderRadius: 12,
        borderWidth: 1,
        gap: 12,
    },
    accountMenuIconWrap: {
        width: 40,
        height: 40,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    accountMenuCopy: {
        flex: 1,
    },
    accountMenuLabel: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '800',
    },
    accountMenuSubtitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '600',
        marginTop: 2,
    },
});
