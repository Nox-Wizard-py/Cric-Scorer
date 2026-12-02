import React, { useEffect, useState } from 'react';
import {
    KeyboardAvoidingView,
    Modal,
    Platform,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { APP_FONT_FAMILY } from '../constants/colors';
import { useTheme } from '../constants/theme';
import {
    TEAM_COLOR_SWATCHES,
    createTeam,
    deriveTeamInitials,
    findTeamByNormalizedName,
} from '../database/teamRepository';
import { Team } from '../database/types';

interface CreateTeamModalProps {
    visible: boolean;
    onClose: () => void;
    onTeamCreated: (team: Team) => void;
    onReuseExistingTeam: (team: Team) => void;
    reuseActionLabel?: string;
    duplicatePromptSuffix?: string;
}

export const CreateTeamModal: React.FC<CreateTeamModalProps> = ({
    visible,
    onClose,
    onTeamCreated,
    onReuseExistingTeam,
    reuseActionLabel = 'Open Existing Team',
    duplicatePromptSuffix = 'Open existing team instead?',
}) => {
    const { theme } = useTheme();

    const [teamNameInput, setTeamNameInput] = useState('');
    const [selectedColor, setSelectedColor] = useState<string>(TEAM_COLOR_SWATCHES[0]);
    const [createError, setCreateError] = useState<string | null>(null);
    const [duplicateTeam, setDuplicateTeam] = useState<Team | null>(null);

    useEffect(() => {
        if (visible) {
            setTeamNameInput('');
            setSelectedColor(TEAM_COLOR_SWATCHES[0]);
            setCreateError(null);
            setDuplicateTeam(null);
        }
    }, [visible]);

    const handleNameChange = (text: string) => {
        setTeamNameInput(text);
        setCreateError(null);
        const match = text.trim() ? findTeamByNormalizedName(text) : null;
        setDuplicateTeam(match);
    };

    const handleConfirmCreate = () => {
        const res = createTeam(teamNameInput, selectedColor);
        if (!res.ok) {
            setCreateError(res.message);
            if (res.existingTeam) setDuplicateTeam(res.existingTeam);
            return;
        }
        onTeamCreated(res.data);
    };

    const handleReuseExisting = () => {
        if (!duplicateTeam) return;
        onReuseExistingTeam(duplicateTeam);
    };

    return (
        <Modal
            visible={visible}
            animationType="fade"
            transparent
            onRequestClose={onClose}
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
                    <View style={styles.modalHeaderRow}>
                        <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
                            Create Team
                        </Text>
                        <View style={[styles.previewBadge, { backgroundColor: selectedColor }]}>
                            <Text style={[styles.previewBadgeText, { color: theme.onPrimary }]}>
                                {deriveTeamInitials(teamNameInput)}
                            </Text>
                        </View>
                    </View>

                    <Text style={[styles.label, { color: theme.textSecondary }]}>TEAM NAME</Text>
                    <TextInput
                        style={[
                            styles.input,
                            {
                                backgroundColor: theme.surfaceSubtle,
                                borderColor: createError ? theme.danger : theme.border,
                                color: theme.textPrimary,
                            },
                        ]}
                        placeholder="e.g., Super Kings"
                        placeholderTextColor={theme.textPlaceholder}
                        value={teamNameInput}
                        onChangeText={handleNameChange}
                        autoFocus
                    />

                    {createError && (
                        <Text style={[styles.errorText, { color: theme.danger }]}>{createError}</Text>
                    )}

                    {duplicateTeam && (
                        <View
                            style={[
                                styles.duplicateBox,
                                {
                                    backgroundColor: theme.primaryContainer,
                                    borderColor: theme.primary,
                                },
                            ]}
                        >
                            <Text
                                style={[styles.duplicateText, { color: theme.onPrimaryContainer }]}
                            >
                                &ldquo;{duplicateTeam.name}&rdquo; is already registered.{' '}
                                {duplicatePromptSuffix}
                            </Text>
                            <TouchableOpacity
                                style={[styles.reuseBtn, { backgroundColor: theme.primary }]}
                                onPress={handleReuseExisting}
                                activeOpacity={0.85}
                            >
                                <Text style={[styles.reuseBtnText, { color: theme.onPrimary }]}>
                                    {reuseActionLabel}
                                </Text>
                            </TouchableOpacity>
                        </View>
                    )}

                    <Text style={[styles.label, { color: theme.textSecondary }]}>TEAM COLOUR</Text>
                    <View style={styles.swatchRow}>
                        {TEAM_COLOR_SWATCHES.map((hex) => {
                            const active = selectedColor === hex;
                            return (
                                <TouchableOpacity
                                    key={hex}
                                    onPress={() => setSelectedColor(hex)}
                                    style={[
                                        styles.swatchBtn,
                                        {
                                            backgroundColor: hex,
                                            borderColor: active ? theme.textPrimary : 'transparent',
                                        },
                                    ]}
                                    activeOpacity={0.8}
                                    accessibilityRole="button"
                                    accessibilityLabel={`Select colour ${hex}`}
                                >
                                    {active && (
                                        <MaterialCommunityIcons
                                            name="check"
                                            size={16}
                                            color={theme.onPrimary}
                                        />
                                    )}
                                </TouchableOpacity>
                            );
                        })}
                    </View>

                    <TouchableOpacity
                        style={[
                            styles.primaryBtn,
                            {
                                backgroundColor: theme.primary,
                                opacity: duplicateTeam ? 0.45 : 1,
                            },
                        ]}
                        disabled={Boolean(duplicateTeam)}
                        onPress={handleConfirmCreate}
                        activeOpacity={0.85}
                    >
                        <Text style={[styles.primaryBtnText, { color: theme.onPrimary }]}>
                            Create Team
                        </Text>
                    </TouchableOpacity>

                    <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
                        <Text style={[styles.cancelBtnText, { color: theme.textSecondary }]}>
                            Cancel
                        </Text>
                    </TouchableOpacity>
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
};

const styles = StyleSheet.create({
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
    modalHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 14,
    },
    modalTitle: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 20,
        fontWeight: '800',
    },
    previewBadge: {
        width: 38,
        height: 38,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    previewBadgeText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '900',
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
    duplicateBox: {
        borderRadius: 10,
        borderWidth: 1,
        padding: 12,
        marginBottom: 12,
        gap: 8,
    },
    duplicateText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '700',
        lineHeight: 17,
    },
    reuseBtn: {
        minHeight: 40,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    reuseBtnText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '800',
    },
    swatchRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 10,
        marginBottom: 16,
    },
    swatchBtn: {
        width: 34,
        height: 34,
        borderRadius: 17,
        borderWidth: 2,
        alignItems: 'center',
        justifyContent: 'center',
    },
    primaryBtn: {
        minHeight: 50,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    primaryBtnText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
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
});
