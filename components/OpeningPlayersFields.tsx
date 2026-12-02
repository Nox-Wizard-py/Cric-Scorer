import React from 'react';
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { APP_FONT_FAMILY } from '../constants/colors';
import { useTheme } from '../constants/theme';
import { PlayerSelectionInput } from '../database/matchRepository';
import { normalizePlayerName } from '../database/playerIdentity';
import { Player } from '../database/types';

interface OpeningPlayersFieldsProps {
    battingTeamName: string;
    bowlingTeamName: string;
    battingRoster: Player[];
    bowlingRoster: Player[];
    striker: PlayerSelectionInput;
    nonStriker: PlayerSelectionInput;
    bowler: PlayerSelectionInput;
    onChangeStriker: (val: PlayerSelectionInput) => void;
    onChangeNonStriker: (val: PlayerSelectionInput) => void;
    onChangeBowler: (val: PlayerSelectionInput) => void;
    error?: string | null;
}

export const OpeningPlayersFields: React.FC<OpeningPlayersFieldsProps> = ({
    battingTeamName,
    bowlingTeamName,
    battingRoster,
    bowlingRoster,
    striker,
    nonStriker,
    bowler,
    onChangeStriker,
    onChangeNonStriker,
    onChangeBowler,
    error,
}) => {
    const { theme } = useTheme();

    const matchesPlayer = (sel: PlayerSelectionInput, p: Player): boolean => {
        if (sel.existingPlayerId) return sel.existingPlayerId === p.id;
        return Boolean(sel.name.trim()) && normalizePlayerName(sel.name) === normalizePlayerName(p.name);
    };

    const renderSquadStrip = (
        roster: Player[],
        selected: PlayerSelectionInput,
        blockedOther: PlayerSelectionInput | null,
        onPick: (player: Player) => void
    ) => {
        if (roster.length === 0) return null;
        return (
            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.chipScroll}
                style={styles.chipScrollWrap}
            >
                {roster.map((p, idx) => {
                    const isSelected = matchesPlayer(selected, p);
                    const isBlocked = blockedOther ? matchesPlayer(blockedOther, p) : false;
                    return (
                        <TouchableOpacity
                            key={p.id}
                            disabled={isBlocked}
                            onPress={() => onPick(p)}
                            activeOpacity={0.8}
                            accessibilityRole="button"
                            accessibilityState={{ selected: isSelected, disabled: isBlocked }}
                            accessibilityLabel={`Select ${p.name}, squad position ${idx + 1}`}
                            style={[
                                styles.chip,
                                {
                                    backgroundColor: isSelected
                                        ? theme.primaryContainer
                                        : theme.surfaceSubtle,
                                    borderColor: isSelected ? theme.primary : theme.border,
                                    opacity: isBlocked ? 0.38 : 1,
                                },
                            ]}
                        >
                            <Text
                                style={[
                                    styles.chipRank,
                                    styles.tabularNum,
                                    { color: isSelected ? theme.primary : theme.textSecondary },
                                ]}
                            >
                                {idx + 1}.
                            </Text>
                            <Text
                                style={[
                                    styles.chipText,
                                    { color: isSelected ? theme.onPrimaryContainer : theme.textPrimary },
                                ]}
                            >
                                {p.name}
                            </Text>
                        </TouchableOpacity>
                    );
                })}
            </ScrollView>
        );
    };

    return (
        <View style={styles.root}>
            {error && <Text style={[styles.errorText, { color: theme.danger }]}>{error}</Text>}

            <View style={styles.fieldGroup}>
                <View style={styles.labelRow}>
                    <Text style={[styles.label, { color: theme.textSecondary }]}>
                        STRIKER · {battingTeamName.toUpperCase()}
                    </Text>
                    {striker.existingPlayerId ? (
                        <Text style={[styles.savedTag, { color: theme.primary }]}>Saved</Text>
                    ) : null}
                </View>
                <TextInput
                    style={[
                        styles.input,
                        {
                            backgroundColor: theme.surfaceSubtle,
                            borderColor: theme.border,
                            color: theme.textPrimary,
                        },
                    ]}
                    value={striker.name}
                    onChangeText={(text) => onChangeStriker({ existingPlayerId: null, name: text })}
                    placeholder="Enter or pick striker"
                    placeholderTextColor={theme.textPlaceholder}
                />
                {renderSquadStrip(battingRoster, striker, nonStriker, (p) =>
                    onChangeStriker({ existingPlayerId: p.id, name: p.name })
                )}
            </View>

            <View style={styles.fieldGroup}>
                <View style={styles.labelRow}>
                    <Text style={[styles.label, { color: theme.textSecondary }]}>
                        NON-STRIKER · {battingTeamName.toUpperCase()}
                    </Text>
                    {nonStriker.existingPlayerId ? (
                        <Text style={[styles.savedTag, { color: theme.primary }]}>Saved</Text>
                    ) : null}
                </View>
                <TextInput
                    style={[
                        styles.input,
                        {
                            backgroundColor: theme.surfaceSubtle,
                            borderColor: theme.border,
                            color: theme.textPrimary,
                        },
                    ]}
                    value={nonStriker.name}
                    onChangeText={(text) => onChangeNonStriker({ existingPlayerId: null, name: text })}
                    placeholder="Enter or pick non-striker"
                    placeholderTextColor={theme.textPlaceholder}
                />
                {renderSquadStrip(battingRoster, nonStriker, striker, (p) =>
                    onChangeNonStriker({ existingPlayerId: p.id, name: p.name })
                )}
            </View>

            <View style={styles.fieldGroup}>
                <View style={styles.labelRow}>
                    <Text style={[styles.label, { color: theme.textSecondary }]}>
                        OPENING BOWLER · {bowlingTeamName.toUpperCase()}
                    </Text>
                    {bowler.existingPlayerId ? (
                        <Text style={[styles.savedTag, { color: theme.primary }]}>Saved</Text>
                    ) : null}
                </View>
                <TextInput
                    style={[
                        styles.input,
                        {
                            backgroundColor: theme.surfaceSubtle,
                            borderColor: theme.border,
                            color: theme.textPrimary,
                        },
                    ]}
                    value={bowler.name}
                    onChangeText={(text) => onChangeBowler({ existingPlayerId: null, name: text })}
                    placeholder="Enter or pick opening bowler"
                    placeholderTextColor={theme.textPlaceholder}
                />
                {renderSquadStrip(bowlingRoster, bowler, null, (p) =>
                    onChangeBowler({ existingPlayerId: p.id, name: p.name })
                )}
            </View>
        </View>
    );
};

const styles = StyleSheet.create({
    root: {
        gap: 12,
    },
    errorText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '700',
    },
    fieldGroup: {
        gap: 6,
    },
    labelRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    label: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 0.6,
        flex: 1,
    },
    savedTag: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
        marginLeft: 8,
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
    chipScrollWrap: {
        marginTop: 2,
    },
    chipScroll: {
        gap: 8,
        paddingVertical: 2,
    },
    chip: {
        flexDirection: 'row',
        alignItems: 'center',
        borderWidth: 1,
        borderRadius: 999,
        paddingHorizontal: 12,
        minHeight: 38,
        gap: 4,
    },
    chipRank: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
    },
    chipText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '700',
    },
    tabularNum: {
        fontVariant: ['tabular-nums'],
    },
});
