import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
    Animated,
    Easing,
    KeyboardAvoidingView,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
import { createTournamentWithFixtures } from '../database/tournamentRepository';
import {
    DEFAULT_TOURNAMENT_POINTS,
    SupportedTournamentFormat,
    formatTournamentFormatLabel,
    generateKnockoutBracketPlan,
    generateRoundRobinFixtures,
    validateTournamentCreationDraft,
} from '../engine/tournamentEngine';

const OVERS_PRESETS = ['6', '10', '12', '16', '20'];
const MAX_PREVIEW_CHIPS = 5;

const FORMAT_OPTIONS: Array<{
    key: SupportedTournamentFormat;
    label: string;
    description: string;
}> = [
    {
        key: 'SINGLE_ROUND_ROBIN',
        label: 'Single Round Robin',
        description: 'Every team plays every other team once.',
    },
    {
        key: 'DOUBLE_ROUND_ROBIN',
        label: 'Double Round Robin',
        description: 'Every team plays every other team twice (home & away).',
    },
    {
        key: 'KNOCKOUT',
        label: 'Knockout',
        description: 'Single elimination bracket. Winners advance; losers are eliminated.',
    },
];

const parseNonNegStrict = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
};

export default function CreateTournamentScreen() {
    const navigation = useNavigation<any>();
    const insets = useSafeAreaInsets();
    const { theme } = useTheme();

    // Section A: Details
    const [nameInput, setNameInput] = useState('');
    const [format, setFormat] = useState<SupportedTournamentFormat>('SINGLE_ROUND_ROBIN');
    const [oversInput, setOversInput] = useState('16');

    // Section B: Compact Multi-Select Team Dropdown (collapsed by default)
    const [availableTeams, setAvailableTeams] = useState<TeamWithStats[]>([]);
    const [selectedTeamIds, setSelectedTeamIds] = useState<number[]>([]);
    const [teamSearch, setTeamSearch] = useState('');
    const [isTeamsExpanded, setIsTeamsExpanded] = useState(false);
    const [showCreateTeamModal, setShowCreateTeamModal] = useState(false);
    const dropdownAnim = useRef(new Animated.Value(0)).current;

    // Section C: Points Configuration (synced single string state for stepper & text edits)
    const [pointsWinInput, setPointsWinInput] = useState(String(DEFAULT_TOURNAMENT_POINTS.win));
    const [pointsLossInput, setPointsLossInput] = useState(String(DEFAULT_TOURNAMENT_POINTS.loss));
    const [pointsTieInput, setPointsTieInput] = useState(String(DEFAULT_TOURNAMENT_POINTS.tie));
    const [pointsNoResultInput, setPointsNoResultInput] = useState(
        String(DEFAULT_TOURNAMENT_POINTS.noResult)
    );

    // Submission state
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const submittingRef = useRef(false);

    const loadTeams = useCallback(() => {
        try {
            const loaded = getTeamsWithStats();
            setAvailableTeams(loaded);
            const validIds = new Set(loaded.map((t) => t.id));
            setSelectedTeamIds((prev) => prev.filter((id) => validIds.has(id)));
        } catch (e) {
            console.log('Failed loading teams for tournament setup', e);
        }
    }, []);

    useFocusEffect(
        useCallback(() => {
            loadTeams();
        }, [loadTeams])
    );

    const setDropdownOpen = (open: boolean) => {
        setIsTeamsExpanded(open);
        Animated.timing(dropdownAnim, {
            toValue: open ? 1 : 0,
            duration: 180,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
        }).start();
    };

    const chevronRotate = dropdownAnim.interpolate({
        inputRange: [0, 1],
        outputRange: ['0deg', '180deg'],
    });
    const panelTranslateY = dropdownAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [-6, 0],
    });

    const filteredTeams = useMemo(
        () => searchTeamsByName(availableTeams, teamSearch),
        [availableTeams, teamSearch]
    );

    const teamsById = useMemo(() => {
        const map = new Map<number, TeamWithStats>();
        for (const t of availableTeams) {
            map.set(t.id, t);
        }
        return map;
    }, [availableTeams]);

    const selectedTeams = useMemo(
        () =>
            selectedTeamIds
                .map((id) => teamsById.get(id))
                .filter((t): t is TeamWithStats => Boolean(t)),
        [selectedTeamIds, teamsById]
    );

    const previewChips = useMemo(
        () => selectedTeams.slice(0, MAX_PREVIEW_CHIPS),
        [selectedTeams]
    );
    const overflowChipCount = Math.max(0, selectedTeams.length - MAX_PREVIEW_CHIPS);
    const selectedSet = useMemo(() => new Set(selectedTeamIds), [selectedTeamIds]);

    const toggleTeam = (teamId: number) => {
        setErrorMessage(null);
        setSelectedTeamIds((prev) =>
            prev.includes(teamId) ? prev.filter((id) => id !== teamId) : [...prev, teamId]
        );
    };

    const handleSelectAll = () => {
        setErrorMessage(null);
        setSelectedTeamIds(availableTeams.map((t) => t.id));
    };

    const handleClearAll = () => {
        setErrorMessage(null);
        setSelectedTeamIds([]);
    };

    const handleResetPoints = () => {
        setErrorMessage(null);
        setPointsWinInput(String(DEFAULT_TOURNAMENT_POINTS.win));
        setPointsLossInput(String(DEFAULT_TOURNAMENT_POINTS.loss));
        setPointsTieInput(String(DEFAULT_TOURNAMENT_POINTS.tie));
        setPointsNoResultInput(String(DEFAULT_TOURNAMENT_POINTS.noResult));
    };

    const validationPreview = useMemo(
        () =>
            validateTournamentCreationDraft({
                name: nameInput,
                format,
                oversText: oversInput,
                pointsWinText: pointsWinInput,
                pointsLossText: pointsLossInput,
                pointsTieText: pointsTieInput,
                pointsNoResultText: pointsNoResultInput,
                teamIds: selectedTeamIds,
            }),
        [
            nameInput,
            format,
            oversInput,
            pointsWinInput,
            pointsLossInput,
            pointsTieInput,
            pointsNoResultInput,
            selectedTeamIds,
        ]
    );

    const isKnockout = format === 'KNOCKOUT';

    const roundRobinPreview = useMemo(() => {
        if (isKnockout || selectedTeamIds.length < 2) return null;
        try {
            return generateRoundRobinFixtures(selectedTeamIds, format);
        } catch {
            return null;
        }
    }, [isKnockout, selectedTeamIds, format]);

    const knockoutPreview = useMemo(() => {
        if (!isKnockout || selectedTeamIds.length < 2) return null;
        try {
            return generateKnockoutBracketPlan(selectedTeamIds);
        } catch {
            return null;
        }
    }, [isKnockout, selectedTeamIds]);

    const matchesPerTeam = useMemo(() => {
        const count = selectedTeamIds.length;
        if (isKnockout || count < 2) return 0;
        return format === 'DOUBLE_ROUND_ROBIN' ? (count - 1) * 2 : count - 1;
    }, [selectedTeamIds.length, format, isKnockout]);

    const hasOddTeamBye = useMemo(
        () => Boolean(roundRobinPreview?.rounds.some((r) => r.byeTeamId !== null)),
        [roundRobinPreview]
    );

    const handleSubmit = () => {
        if (submittingRef.current) return;

        if (!validationPreview.ok) {
            setErrorMessage(validationPreview.message);
            return;
        }

        submittingRef.current = true;
        setIsSubmitting(true);
        setErrorMessage(null);

        try {
            const d = validationPreview.data;
            const res = createTournamentWithFixtures({
                name: d.name,
                format: d.format,
                oversPerInnings: d.oversPerInnings,
                pointsWin: d.pointsWin,
                pointsLoss: d.pointsLoss,
                pointsTie: d.pointsTie,
                pointsNoResult: d.pointsNoResult,
                teamIds: d.teamIds,
                generateFixtures: true,
            });

            if (!res.ok) {
                setErrorMessage(res.message);
                submittingRef.current = false;
                setIsSubmitting(false);
                return;
            }

            navigation.goBack();
        } catch (e: any) {
            setErrorMessage(e?.message || 'Unable to create tournament. Check your entries.');
            submittingRef.current = false;
            setIsSubmitting(false);
        }
    };

    const pointsRows: Array<{
        key: string;
        label: string;
        value: string;
        onChange: (val: string) => void;
    }> = [
        { key: 'win', label: 'Win', value: pointsWinInput, onChange: setPointsWinInput },
        { key: 'loss', label: 'Loss', value: pointsLossInput, onChange: setPointsLossInput },
        { key: 'tie', label: 'Tie', value: pointsTieInput, onChange: setPointsTieInput },
        {
            key: 'nr',
            label: 'No Result',
            value: pointsNoResultInput,
            onChange: setPointsNoResultInput,
        },
    ];

    const isDefaultPoints =
        pointsWinInput.trim() === String(DEFAULT_TOURNAMENT_POINTS.win) &&
        pointsLossInput.trim() === String(DEFAULT_TOURNAMENT_POINTS.loss) &&
        pointsTieInput.trim() === String(DEFAULT_TOURNAMENT_POINTS.tie) &&
        pointsNoResultInput.trim() === String(DEFAULT_TOURNAMENT_POINTS.noResult);

    return (
        <ScreenWrapper noPadding edges={['top']}>
            <AppHeader
                title="Create Tournament"
                subtitle="Tournament configuration"
                onBack={() => navigation.goBack()}
            />

            <KeyboardAvoidingView
                style={styles.flex}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
                <ScrollView
                    nestedScrollEnabled
                    contentContainerStyle={[
                        styles.scrollContent,
                        { paddingBottom: Math.max(insets.bottom, 20) + 20 },
                    ]}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                >
                    {/* Section A: Tournament Details */}
                    <View
                        style={[
                            styles.sectionCard,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                            Tournament Details
                        </Text>

                        <View style={styles.fieldGroup}>
                            <Text style={[styles.label, { color: theme.textSecondary }]}>
                                TOURNAMENT NAME
                            </Text>
                            <TextInput
                                style={[
                                    styles.input,
                                    {
                                        backgroundColor: theme.surfaceSubtle,
                                        borderColor: theme.border,
                                        color: theme.textPrimary,
                                    },
                                ]}
                                placeholder="e.g., Monsoon Premier Cup"
                                placeholderTextColor={theme.textPlaceholder}
                                value={nameInput}
                                onChangeText={(t) => {
                                    setErrorMessage(null);
                                    setNameInput(t);
                                }}
                            />
                        </View>

                        <View style={styles.fieldGroup}>
                            <Text style={[styles.label, { color: theme.textSecondary }]}>
                                COMPETITION FORMAT
                            </Text>
                            <View style={styles.formatList}>
                                {FORMAT_OPTIONS.map((opt) => {
                                    const active = format === opt.key;
                                    return (
                                        <Pressable
                                            key={opt.key}
                                            onPress={() => {
                                                setErrorMessage(null);
                                                setFormat(opt.key);
                                            }}
                                            accessibilityRole="radio"
                                            accessibilityState={{ selected: active }}
                                            style={({ pressed }) => [
                                                styles.formatCard,
                                                {
                                                    backgroundColor: active
                                                        ? theme.primaryContainer
                                                        : pressed
                                                        ? theme.surfaceAlt
                                                        : theme.surfaceSubtle,
                                                    borderColor: active
                                                        ? theme.primary
                                                        : theme.border,
                                                },
                                            ]}
                                        >
                                            <View style={styles.formatTextCol}>
                                                <Text
                                                    style={[
                                                        styles.formatTitle,
                                                        {
                                                            color: active
                                                                ? theme.onPrimaryContainer
                                                                : theme.textPrimary,
                                                        },
                                                    ]}
                                                >
                                                    {opt.label}
                                                </Text>
                                                <Text
                                                    style={[
                                                        styles.formatDesc,
                                                        {
                                                            color: active
                                                                ? theme.onPrimaryContainer
                                                                : theme.textSecondary,
                                                        },
                                                    ]}
                                                >
                                                    {opt.description}
                                                </Text>
                                            </View>
                                            <MaterialCommunityIcons
                                                name={
                                                    active
                                                        ? 'radiobox-marked'
                                                        : 'radiobox-blank'
                                                }
                                                size={22}
                                                color={
                                                    active ? theme.primary : theme.textSecondary
                                                }
                                            />
                                        </Pressable>
                                    );
                                })}
                            </View>
                        </View>

                        <View style={styles.fieldGroup}>
                            <Text style={[styles.label, { color: theme.textSecondary }]}>
                                OVERS PER INNINGS
                            </Text>
                            <View style={styles.presetRow}>
                                {OVERS_PRESETS.map((preset) => {
                                    const selected = oversInput.trim() === preset;
                                    return (
                                        <TouchableOpacity
                                            key={preset}
                                            onPress={() => {
                                                setErrorMessage(null);
                                                setOversInput(preset);
                                            }}
                                            activeOpacity={0.8}
                                            style={[
                                                styles.presetChip,
                                                {
                                                    backgroundColor: selected
                                                        ? theme.primary
                                                        : theme.surfaceSubtle,
                                                    borderColor: selected
                                                        ? theme.primary
                                                        : theme.border,
                                                },
                                            ]}
                                        >
                                            <Text
                                                style={[
                                                    styles.presetText,
                                                    styles.tabularNum,
                                                    {
                                                        color: selected
                                                            ? theme.onPrimary
                                                            : theme.textPrimary,
                                                    },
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
                                    {
                                        backgroundColor: theme.surfaceSubtle,
                                        borderColor: theme.border,
                                    },
                                ]}
                            >
                                <Text style={[styles.inlineTag, { color: theme.textSecondary }]}>
                                    CUSTOM
                                </Text>
                                <TextInput
                                    style={[
                                        styles.inlineNumericInput,
                                        styles.tabularNum,
                                        { color: theme.textPrimary },
                                    ]}
                                    value={oversInput}
                                    onChangeText={(t) => {
                                        setErrorMessage(null);
                                        setOversInput(t);
                                    }}
                                    keyboardType="number-pad"
                                    placeholder="16"
                                    placeholderTextColor={theme.textPlaceholder}
                                />
                                <Text style={[styles.oversUnit, { color: theme.textSecondary }]}>
                                    overs
                                </Text>
                            </View>
                        </View>
                    </View>

                    {/* Section B: Participating Teams — Compact Multi-Select Dropdown */}
                    <View
                        style={[
                            styles.sectionCard,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <View style={styles.sectionHeaderRow}>
                            <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                                Participating Teams
                            </Text>
                            <Text
                                style={[
                                    styles.selectedCounter,
                                    styles.tabularNum,
                                    {
                                        color:
                                            selectedTeamIds.length >= 2
                                                ? theme.primary
                                                : theme.textSecondary,
                                    },
                                ]}
                            >
                                {selectedTeamIds.length} selected
                            </Text>
                        </View>

                        {/* Collapsed / Expand Trigger */}
                        <Pressable
                            onPress={() => setDropdownOpen(!isTeamsExpanded)}
                            accessibilityRole="button"
                            accessibilityState={{ expanded: isTeamsExpanded }}
                            accessibilityLabel={
                                selectedTeamIds.length === 0
                                    ? 'Select participating teams'
                                    : `${selectedTeamIds.length} teams selected. Toggle team selector`
                            }
                            style={({ pressed }) => [
                                styles.dropdownTrigger,
                                {
                                    backgroundColor: pressed
                                        ? theme.surfaceAlt
                                        : theme.surfaceSubtle,
                                    borderColor: isTeamsExpanded ? theme.primary : theme.border,
                                },
                            ]}
                        >
                            <MaterialCommunityIcons
                                name="account-group-outline"
                                size={20}
                                color={
                                    selectedTeamIds.length > 0 || isTeamsExpanded
                                        ? theme.primary
                                        : theme.textSecondary
                                }
                            />
                            <Text
                                style={[
                                    styles.dropdownTriggerText,
                                    styles.tabularNum,
                                    {
                                        color:
                                            selectedTeamIds.length > 0
                                                ? theme.textPrimary
                                                : theme.textPlaceholder,
                                    },
                                ]}
                                numberOfLines={1}
                            >
                                {selectedTeamIds.length === 0
                                    ? 'Select teams'
                                    : `${selectedTeamIds.length} ${
                                          selectedTeamIds.length === 1 ? 'team' : 'teams'
                                      } selected`}
                            </Text>
                            <Animated.View style={{ transform: [{ rotate: chevronRotate }] }}>
                                <MaterialCommunityIcons
                                    name="chevron-down"
                                    size={22}
                                    color={theme.textSecondary}
                                />
                            </Animated.View>
                        </Pressable>

                        {/* Compact Selected Chips Preview */}
                        {selectedTeams.length > 0 && (
                            <View style={styles.chipsWrap}>
                                {previewChips.map((team) => (
                                    <View
                                        key={team.id}
                                        style={[
                                            styles.selectedChip,
                                            {
                                                backgroundColor: theme.surfaceSubtle,
                                                borderColor: theme.border,
                                            },
                                        ]}
                                    >
                                        <View
                                            style={[
                                                styles.chipDotBadge,
                                                {
                                                    backgroundColor:
                                                        team.logo_color || theme.scoreboxBg,
                                                },
                                            ]}
                                        >
                                            <Text
                                                style={[
                                                    styles.chipDotInitials,
                                                    { color: theme.onPrimary },
                                                ]}
                                            >
                                                {deriveTeamInitials(team.name)}
                                            </Text>
                                        </View>
                                        <Text
                                            style={[
                                                styles.selectedChipName,
                                                { color: theme.textPrimary },
                                            ]}
                                            numberOfLines={1}
                                        >
                                            {team.name}
                                        </Text>
                                        <TouchableOpacity
                                            onPress={() => toggleTeam(team.id)}
                                            hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
                                            accessibilityRole="button"
                                            accessibilityLabel={`Remove ${team.name}`}
                                        >
                                            <MaterialCommunityIcons
                                                name="close"
                                                size={16}
                                                color={theme.textSecondary}
                                            />
                                        </TouchableOpacity>
                                    </View>
                                ))}
                                {overflowChipCount > 0 && (
                                    <TouchableOpacity
                                        onPress={() => setDropdownOpen(true)}
                                        activeOpacity={0.8}
                                        style={[
                                            styles.overflowChip,
                                            {
                                                backgroundColor: theme.primaryContainer,
                                                borderColor: theme.primary,
                                            },
                                        ]}
                                    >
                                        <Text
                                            style={[
                                                styles.overflowChipText,
                                                styles.tabularNum,
                                                { color: theme.onPrimaryContainer },
                                            ]}
                                        >
                                            +{overflowChipCount} more
                                        </Text>
                                    </TouchableOpacity>
                                )}
                            </View>
                        )}

                        {/* Expandable Multi-Select Panel with Bounded Independent Scroll */}
                        {isTeamsExpanded && (
                            <Animated.View
                                style={[
                                    styles.dropdownPanel,
                                    {
                                        backgroundColor: theme.background,
                                        borderColor: theme.border,
                                        opacity: dropdownAnim,
                                        transform: [{ translateY: panelTranslateY }],
                                    },
                                ]}
                            >
                                {/* Fixed Header: Search + Select All / Clear All */}
                                <View style={styles.dropdownHeader}>
                                    <View
                                        style={[
                                            styles.searchBar,
                                            {
                                                backgroundColor: theme.surface,
                                                borderColor: theme.border,
                                            },
                                        ]}
                                    >
                                        <MaterialCommunityIcons
                                            name="magnify"
                                            size={18}
                                            color={theme.textSecondary}
                                        />
                                        <TextInput
                                            style={[
                                                styles.searchInput,
                                                { color: theme.textPrimary },
                                            ]}
                                            placeholder="Search teams..."
                                            placeholderTextColor={theme.textPlaceholder}
                                            value={teamSearch}
                                            onChangeText={setTeamSearch}
                                            autoCorrect={false}
                                        />
                                        {teamSearch.length > 0 && (
                                            <TouchableOpacity
                                                onPress={() => setTeamSearch('')}
                                                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                                                accessibilityLabel="Clear team search"
                                            >
                                                <MaterialCommunityIcons
                                                    name="close-circle"
                                                    size={17}
                                                    color={theme.textSecondary}
                                                />
                                            </TouchableOpacity>
                                        )}
                                    </View>

                                    <View style={styles.bulkActionRow}>
                                        <TouchableOpacity
                                            onPress={handleSelectAll}
                                            disabled={availableTeams.length === 0}
                                            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                                            accessibilityRole="button"
                                        >
                                            <Text
                                                style={[
                                                    styles.bulkActionText,
                                                    {
                                                        color:
                                                            availableTeams.length === 0
                                                                ? theme.textSecondary
                                                                : theme.primary,
                                                    },
                                                ]}
                                            >
                                                Select All
                                            </Text>
                                        </TouchableOpacity>
                                        <TouchableOpacity
                                            onPress={handleClearAll}
                                            disabled={selectedTeamIds.length === 0}
                                            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                                            accessibilityRole="button"
                                        >
                                            <Text
                                                style={[
                                                    styles.bulkActionText,
                                                    {
                                                        color:
                                                            selectedTeamIds.length === 0
                                                                ? theme.textPlaceholder
                                                                : theme.textSecondary,
                                                    },
                                                ]}
                                            >
                                                Clear All
                                            </Text>
                                        </TouchableOpacity>
                                    </View>
                                </View>

                                {/* Independently Scrollable Bounded List (shrinks naturally if few teams) */}
                                <ScrollView
                                    nestedScrollEnabled
                                    style={styles.dropdownListScroll}
                                    contentContainerStyle={styles.dropdownListContent}
                                    keyboardShouldPersistTaps="handled"
                                    showsVerticalScrollIndicator
                                >
                                    {availableTeams.length === 0 ? (
                                        <Text
                                            style={[
                                                styles.emptyListHint,
                                                { color: theme.textSecondary },
                                            ]}
                                        >
                                            No saved teams yet. Tap &ldquo;+ Create Team&rdquo; below to add teams without leaving this form.
                                        </Text>
                                    ) : filteredTeams.length === 0 ? (
                                        <Text
                                            style={[
                                                styles.emptyListHint,
                                                { color: theme.textSecondary },
                                            ]}
                                        >
                                            No teams match &ldquo;{teamSearch.trim()}&rdquo;.
                                        </Text>
                                    ) : (
                                        filteredTeams.map((team) => {
                                            const checked = selectedSet.has(team.id);
                                            return (
                                                <Pressable
                                                    key={team.id}
                                                    onPress={() => toggleTeam(team.id)}
                                                    accessibilityRole="checkbox"
                                                    accessibilityState={{ checked }}
                                                    accessibilityLabel={`${team.name}, ${team.playerCount} players`}
                                                    style={({ pressed }) => [
                                                        styles.teamOptionRow,
                                                        {
                                                            backgroundColor: checked
                                                                ? theme.primaryContainer
                                                                : pressed
                                                                ? theme.surfaceAlt
                                                                : theme.surface,
                                                            borderColor: checked
                                                                ? theme.primary
                                                                : theme.border,
                                                        },
                                                    ]}
                                                >
                                                    <View
                                                        style={[
                                                            styles.teamAvatar,
                                                            {
                                                                backgroundColor:
                                                                    team.logo_color ||
                                                                    theme.scoreboxBg,
                                                            },
                                                        ]}
                                                    >
                                                        <Text
                                                            style={[
                                                                styles.teamInitials,
                                                                { color: theme.onPrimary },
                                                            ]}
                                                        >
                                                            {deriveTeamInitials(team.name)}
                                                        </Text>
                                                    </View>

                                                    <View style={styles.teamInfo}>
                                                        <Text
                                                            style={[
                                                                styles.teamName,
                                                                {
                                                                    color: checked
                                                                        ? theme.onPrimaryContainer
                                                                        : theme.textPrimary,
                                                                },
                                                            ]}
                                                            numberOfLines={1}
                                                        >
                                                            {team.name}
                                                        </Text>
                                                        <Text
                                                            style={[
                                                                styles.teamMeta,
                                                                styles.tabularNum,
                                                                {
                                                                    color: checked
                                                                        ? theme.onPrimaryContainer
                                                                        : theme.textSecondary,
                                                                },
                                                            ]}
                                                        >
                                                            {team.playerCount}{' '}
                                                            {team.playerCount === 1
                                                                ? 'player'
                                                                : 'players'}
                                                        </Text>
                                                    </View>

                                                    <MaterialCommunityIcons
                                                        name={
                                                            checked
                                                                ? 'checkbox-marked-circle'
                                                                : 'checkbox-blank-circle-outline'
                                                        }
                                                        size={22}
                                                        color={
                                                            checked
                                                                ? theme.primary
                                                                : theme.textSecondary
                                                        }
                                                    />
                                                </Pressable>
                                            );
                                        })
                                    )}
                                </ScrollView>

                                {/* Fixed Footer: + Create Team & Done */}
                                <View
                                    style={[
                                        styles.dropdownFooter,
                                        { borderTopColor: theme.border },
                                    ]}
                                >
                                    <TouchableOpacity
                                        onPress={() => setShowCreateTeamModal(true)}
                                        activeOpacity={0.8}
                                        accessibilityRole="button"
                                        accessibilityLabel="Create new team"
                                        style={[
                                            styles.createTeamFooterBtn,
                                            {
                                                backgroundColor: theme.primaryContainer,
                                                borderColor: theme.primary,
                                            },
                                        ]}
                                    >
                                        <MaterialCommunityIcons
                                            name="plus"
                                            size={18}
                                            color={theme.primary}
                                        />
                                        <Text
                                            style={[
                                                styles.createTeamFooterText,
                                                { color: theme.onPrimaryContainer },
                                            ]}
                                        >
                                            Create Team
                                        </Text>
                                    </TouchableOpacity>

                                    <TouchableOpacity
                                        onPress={() => setDropdownOpen(false)}
                                        activeOpacity={0.85}
                                        accessibilityRole="button"
                                        accessibilityLabel="Done selecting teams"
                                        style={[
                                            styles.doneFooterBtn,
                                            { backgroundColor: theme.primary },
                                        ]}
                                    >
                                        <Text
                                            style={[
                                                styles.doneFooterText,
                                                { color: theme.onPrimary },
                                            ]}
                                        >
                                            Done
                                        </Text>
                                    </TouchableOpacity>
                                </View>
                            </Animated.View>
                        )}
                    </View>

                    {/* Section C: Points Configuration with Numeric Steppers (Round Robin formats only) */}
                    {!isKnockout && (
                    <View
                        style={[
                            styles.sectionCard,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <View style={styles.sectionHeaderRow}>
                            <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                                Points Configuration
                            </Text>
                            {!isDefaultPoints && (
                                <TouchableOpacity
                                    onPress={handleResetPoints}
                                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                                    accessibilityRole="button"
                                    accessibilityLabel="Reset points to defaults"
                                >
                                    <Text style={[styles.resetText, { color: theme.primary }]}>
                                        Reset to defaults
                                    </Text>
                                </TouchableOpacity>
                            )}
                        </View>

                        <View style={styles.stepperList}>
                            {pointsRows.map((item, idx) => {
                                const parsed = parseNonNegStrict(item.value);
                                const canDecrement = parsed !== null && parsed > 0;
                                const isInvalid = item.value.trim() === '' || parsed === null;

                                const handleStep = (delta: 1 | -1) => {
                                    setErrorMessage(null);
                                    if (delta === -1) {
                                        if (parsed === null || parsed <= 0) return;
                                        item.onChange(String(parsed - 1));
                                    } else {
                                        const next = parsed !== null ? parsed + 1 : 1;
                                        item.onChange(String(next));
                                    }
                                };

                                return (
                                    <View
                                        key={item.key}
                                        style={[
                                            styles.stepperRow,
                                            idx < pointsRows.length - 1 && {
                                                borderBottomWidth: 1,
                                                borderBottomColor: theme.borderSubtle,
                                            },
                                        ]}
                                    >
                                        <Text style={[styles.stepperLabel, { color: theme.textPrimary }]}>
                                            {item.label}
                                        </Text>

                                        <View style={styles.stepperControls}>
                                            <Pressable
                                                disabled={!canDecrement}
                                                onPress={() => handleStep(-1)}
                                                hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                                                accessibilityRole="button"
                                                accessibilityLabel={`Decrease ${item.label} points`}
                                                accessibilityState={{ disabled: !canDecrement }}
                                                style={({ pressed }) => [
                                                    styles.stepBtn,
                                                    {
                                                        backgroundColor:
                                                            pressed && canDecrement
                                                                ? theme.primaryContainer
                                                                : theme.surfaceSubtle,
                                                        borderColor: theme.border,
                                                        opacity: canDecrement ? 1 : 0.35,
                                                    },
                                                ]}
                                            >
                                                <MaterialCommunityIcons
                                                    name="minus"
                                                    size={18}
                                                    color={theme.textPrimary}
                                                />
                                            </Pressable>

                                            <TextInput
                                                style={[
                                                    styles.stepInput,
                                                    styles.tabularNum,
                                                    {
                                                        backgroundColor: theme.surfaceSubtle,
                                                        borderColor: isInvalid
                                                            ? theme.danger
                                                            : theme.border,
                                                        color: theme.textPrimary,
                                                    },
                                                ]}
                                                value={item.value}
                                                onChangeText={(t) => {
                                                    setErrorMessage(null);
                                                    item.onChange(t);
                                                }}
                                                onBlur={() => {
                                                    const normalized = parseNonNegStrict(item.value);
                                                    if (normalized !== null) {
                                                        item.onChange(String(normalized));
                                                    }
                                                }}
                                                keyboardType="number-pad"
                                                selectTextOnFocus
                                                placeholder="0"
                                                placeholderTextColor={theme.textPlaceholder}
                                                accessibilityLabel={`${item.label} points value`}
                                            />

                                            <Pressable
                                                onPress={() => handleStep(1)}
                                                hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                                                accessibilityRole="button"
                                                accessibilityLabel={`Increase ${item.label} points`}
                                                style={({ pressed }) => [
                                                    styles.stepBtn,
                                                    {
                                                        backgroundColor: pressed
                                                            ? theme.primary
                                                            : theme.primaryContainer,
                                                        borderColor: theme.primary,
                                                    },
                                                ]}
                                            >
                                                {({ pressed }) => (
                                                    <MaterialCommunityIcons
                                                        name="plus"
                                                        size={18}
                                                        color={
                                                            pressed
                                                                ? theme.onPrimary
                                                                : theme.primary
                                                        }
                                                    />
                                                )}
                                            </Pressable>
                                        </View>
                                    </View>
                                );
                            })}
                        </View>
                    </View>
                    )}

                    {/* Section D: Live Tournament Summary */}
                    <View
                        style={[
                            styles.sectionCard,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                            Live Tournament Summary
                        </Text>

                        <View style={styles.summaryRows}>
                            <View style={styles.summaryRow}>
                                <Text style={[styles.summaryKey, { color: theme.textSecondary }]}>
                                    Tournament
                                </Text>
                                <Text
                                    style={[styles.summaryVal, { color: theme.textPrimary }]}
                                    numberOfLines={1}
                                >
                                    {nameInput.trim() || 'Not named yet'}
                                </Text>
                            </View>
                            <View style={styles.summaryRow}>
                                <Text style={[styles.summaryKey, { color: theme.textSecondary }]}>
                                    Format
                                </Text>
                                <Text style={[styles.summaryVal, { color: theme.textPrimary }]}>
                                    {formatTournamentFormatLabel(format)}
                                </Text>
                            </View>
                            <View style={styles.summaryRow}>
                                <Text style={[styles.summaryKey, { color: theme.textSecondary }]}>
                                    Teams
                                </Text>
                                <Text
                                    style={[
                                        styles.summaryVal,
                                        styles.tabularNum,
                                        { color: theme.textPrimary },
                                    ]}
                                >
                                    {selectedTeamIds.length} selected
                                </Text>
                            </View>
                            <View style={styles.summaryRow}>
                                <Text style={[styles.summaryKey, { color: theme.textSecondary }]}>
                                    Overs per Innings
                                </Text>
                                <Text
                                    style={[
                                        styles.summaryVal,
                                        styles.tabularNum,
                                        { color: theme.textPrimary },
                                    ]}
                                >
                                    {oversInput.trim() || '—'} ov
                                </Text>
                            </View>
                            <View style={styles.summaryRow}>
                                <Text style={[styles.summaryKey, { color: theme.textSecondary }]}>
                                    Generated Fixtures
                                </Text>
                                <Text
                                    style={[
                                        styles.summaryVal,
                                        styles.tabularNum,
                                        { color: theme.primary },
                                    ]}
                                >
                                    {isKnockout
                                        ? knockoutPreview
                                            ? `${knockoutPreview.nodes.length} matches (${knockoutPreview.totalRounds} rounds)`
                                            : 'Select 2+ teams'
                                        : roundRobinPreview
                                          ? `${roundRobinPreview.fixtures.length} matches (${roundRobinPreview.totalRounds} rounds)`
                                          : 'Select 2+ teams'}
                                </Text>
                            </View>
                            {isKnockout ? (
                                <View style={styles.summaryRow}>
                                    <Text style={[styles.summaryKey, { color: theme.textSecondary }]}>
                                        Round-1 Byes
                                    </Text>
                                    <Text
                                        style={[
                                            styles.summaryVal,
                                            styles.tabularNum,
                                            { color: theme.textPrimary },
                                        ]}
                                    >
                                        {knockoutPreview
                                            ? knockoutPreview.byeCount > 0
                                                ? `${knockoutPreview.byeCount} ${
                                                      knockoutPreview.byeCount === 1 ? 'bye' : 'byes'
                                                  } (top seeds)`
                                                : 'None'
                                            : '—'}
                                    </Text>
                                </View>
                            ) : (
                                <>
                                    <View style={styles.summaryRow}>
                                        <Text
                                            style={[styles.summaryKey, { color: theme.textSecondary }]}
                                        >
                                            Matches per Team
                                        </Text>
                                        <Text
                                            style={[
                                                styles.summaryVal,
                                                styles.tabularNum,
                                                { color: theme.textPrimary },
                                            ]}
                                        >
                                            {matchesPerTeam > 0 ? matchesPerTeam : '—'}
                                        </Text>
                                    </View>
                                    <View style={styles.summaryRow}>
                                        <Text
                                            style={[styles.summaryKey, { color: theme.textSecondary }]}
                                        >
                                            Points System
                                        </Text>
                                        <Text
                                            style={[
                                                styles.summaryVal,
                                                styles.tabularNum,
                                                { color: theme.textPrimary },
                                            ]}
                                        >
                                            W {pointsWinInput || '?'} · L {pointsLossInput || '?'} · T{' '}
                                            {pointsTieInput || '?'} · NR{' '}
                                            {pointsNoResultInput || '?'}
                                        </Text>
                                    </View>
                                </>
                            )}
                        </View>

                        {!isKnockout && hasOddTeamBye && (
                            <Text style={[styles.byeNote, { color: theme.textSecondary }]}>
                                Odd team count: one team receives a rest bye each round while every team still plays {matchesPerTeam} equal matches.
                            </Text>
                        )}
                        {isKnockout && knockoutPreview && knockoutPreview.byeCount > 0 && (
                            <Text style={[styles.byeNote, { color: theme.textSecondary }]}>
                                Non-power-of-two team count: top seeds advance past Round 1 via direct byes without placeholder matches.
                            </Text>
                        )}
                    </View>

                    {errorMessage && (
                        <View
                            style={[
                                styles.errorBox,
                                {
                                    backgroundColor: theme.dangerContainer,
                                    borderColor: theme.danger,
                                },
                            ]}
                        >
                            <MaterialCommunityIcons
                                name="alert-circle-outline"
                                size={18}
                                color={theme.danger}
                            />
                            <Text style={[styles.errorText, { color: theme.onDangerContainer }]}>
                                {errorMessage}
                            </Text>
                        </View>
                    )}

                    <TouchableOpacity
                        style={[
                            styles.submitBtn,
                            {
                                backgroundColor: theme.primary,
                                opacity: isSubmitting ? 0.65 : 1,
                            },
                        ]}
                        disabled={isSubmitting}
                        onPress={handleSubmit}
                        activeOpacity={0.85}
                        accessibilityRole="button"
                        accessibilityLabel="Create tournament"
                    >
                        <Text style={[styles.submitBtnText, { color: theme.onPrimary }]}>
                            {isSubmitting ? 'CREATING...' : 'CREATE TOURNAMENT'}
                        </Text>
                    </TouchableOpacity>
                </ScrollView>
            </KeyboardAvoidingView>

            {/* Reused Create Team Modal (auto-selects created/reused team without leaving form) */}
            <CreateTeamModal
                visible={showCreateTeamModal}
                onClose={() => setShowCreateTeamModal(false)}
                reuseActionLabel="Select Existing Team"
                duplicatePromptSuffix="Select existing team for this tournament?"
                onTeamCreated={(newTeam) => {
                    setShowCreateTeamModal(false);
                    setTeamSearch('');
                    setErrorMessage(null);
                    loadTeams();
                    setSelectedTeamIds((prev) =>
                        prev.includes(newTeam.id) ? prev : [...prev, newTeam.id]
                    );
                }}
                onReuseExistingTeam={(existingTeam) => {
                    setShowCreateTeamModal(false);
                    setTeamSearch('');
                    setErrorMessage(null);
                    setSelectedTeamIds((prev) =>
                        prev.includes(existingTeam.id) ? prev : [...prev, existingTeam.id]
                    );
                }}
            />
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
    scrollContent: {
        padding: 16,
        gap: 14,
    },
    sectionCard: {
        borderRadius: 12,
        borderWidth: 1,
        padding: 16,
        gap: 12,
    },
    sectionHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    sectionTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 16,
        fontWeight: '800',
    },
    fieldGroup: {
        gap: 8,
    },
    label: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 0.7,
    },
    input: {
        fontFamily: APP_FONT_FAMILY,
        borderWidth: 1,
        borderRadius: 10,
        paddingHorizontal: 14,
        minHeight: 48,
        fontSize: 16,
        fontWeight: '600',
    },
    formatList: {
        gap: 8,
    },
    formatCard: {
        flexDirection: 'row',
        alignItems: 'center',
        borderWidth: 1,
        borderRadius: 10,
        padding: 12,
        minHeight: 58,
        gap: 12,
    },
    formatTextCol: {
        flex: 1,
        gap: 2,
    },
    formatTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        fontWeight: '800',
    },
    formatDesc: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '500',
    },
    presetRow: {
        flexDirection: 'row',
        gap: 8,
    },
    presetChip: {
        flex: 1,
        minHeight: 44,
        borderRadius: 10,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    presetText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        fontWeight: '800',
    },
    oversInputWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 10,
        borderWidth: 1,
        paddingHorizontal: 14,
        minHeight: 48,
    },
    inlineTag: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 0.6,
        width: 64,
    },
    inlineNumericInput: {
        flex: 1,
        fontFamily: APP_FONT_FAMILY,
        fontSize: 16,
        fontWeight: '700',
        paddingVertical: 10,
    },
    oversUnit: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '700',
    },
    selectedCounter: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
    },
    dropdownTrigger: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 10,
        borderWidth: 1,
        paddingHorizontal: 14,
        minHeight: 50,
        gap: 10,
    },
    dropdownTriggerText: {
        flex: 1,
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '700',
    },
    chipsWrap: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    selectedChip: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 999,
        borderWidth: 1,
        paddingLeft: 5,
        paddingRight: 8,
        paddingVertical: 5,
        gap: 6,
    },
    chipDotBadge: {
        width: 22,
        height: 22,
        borderRadius: 11,
        alignItems: 'center',
        justifyContent: 'center',
    },
    chipDotInitials: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 9,
        fontWeight: '900',
    },
    selectedChipName: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '700',
        maxWidth: 130,
    },
    overflowChip: {
        borderRadius: 999,
        borderWidth: 1,
        paddingHorizontal: 10,
        paddingVertical: 6,
        justifyContent: 'center',
    },
    overflowChipText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
    },
    dropdownPanel: {
        borderRadius: 12,
        borderWidth: 1,
        padding: 12,
        gap: 10,
    },
    dropdownHeader: {
        gap: 8,
    },
    searchBar: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 10,
        borderWidth: 1,
        paddingHorizontal: 12,
        minHeight: 44,
        gap: 8,
    },
    searchInput: {
        flex: 1,
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        fontWeight: '600',
        paddingVertical: 8,
    },
    bulkActionRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 2,
    },
    bulkActionText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
    },
    dropdownListScroll: {
        maxHeight: 272,
    },
    dropdownListContent: {
        gap: 8,
    },
    emptyListHint: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        lineHeight: 19,
        fontWeight: '500',
        paddingVertical: 8,
    },
    teamOptionRow: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 10,
        borderWidth: 1,
        paddingHorizontal: 10,
        paddingVertical: 9,
        minHeight: 50,
        gap: 10,
    },
    teamAvatar: {
        width: 32,
        height: 32,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    teamInitials: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '900',
    },
    teamInfo: {
        flex: 1,
        gap: 1,
    },
    teamName: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        fontWeight: '700',
    },
    teamMeta: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '600',
    },
    dropdownFooter: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        borderTopWidth: 1,
        paddingTop: 10,
        gap: 10,
    },
    createTeamFooterBtn: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 10,
        borderWidth: 1,
        minHeight: 44,
        paddingHorizontal: 12,
        gap: 6,
    },
    createTeamFooterText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '800',
    },
    doneFooterBtn: {
        minHeight: 44,
        minWidth: 88,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 16,
    },
    doneFooterText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '800',
    },
    resetText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
    },
    stepperList: {
        gap: 2,
    },
    stepperRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        minHeight: 54,
        paddingVertical: 6,
        gap: 12,
    },
    stepperLabel: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '700',
        flex: 1,
    },
    stepperControls: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    stepBtn: {
        width: 44,
        height: 40,
        borderRadius: 10,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    stepInput: {
        width: 54,
        height: 40,
        borderRadius: 10,
        borderWidth: 1,
        textAlign: 'center',
        fontFamily: APP_FONT_FAMILY,
        fontSize: 16,
        fontWeight: '800',
    },
    summaryRows: {
        gap: 8,
    },
    summaryRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
    },
    summaryKey: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '600',
    },
    summaryVal: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '800',
        flexShrink: 1,
        textAlign: 'right',
    },
    byeNote: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        lineHeight: 17,
        fontWeight: '600',
        paddingTop: 4,
    },
    errorBox: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 10,
        borderWidth: 1,
        padding: 12,
        gap: 8,
    },
    errorText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '700',
        flex: 1,
    },
    submitBtn: {
        minHeight: 54,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    submitBtnText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '800',
        letterSpacing: 0.8,
    },
});
