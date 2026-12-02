import React, { useCallback, useRef, useState } from 'react';
import {
    Alert,
    Modal,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { ScreenWrapper } from './ScreenWrapper';
import { AppHeader } from './AppHeader';
import { RightSwipeAction, SwipeableMatchCard } from './SwipeableMatchCard';
import { APP_FONT_FAMILY } from '../constants/colors';
import { useTheme } from '../constants/theme';
import {
    MatchRow,
    deleteMatchRecord,
    fetchMatchesByArchiveState,
    setMatchArchived,
} from '../database/matchLedger';

const UNDO_TIMEOUT_SECONDS = 5;

interface MatchLedgerViewProps {
    archived: boolean;
    title: string;
    subtitle: string;
    onBack?: () => void;
    emptyIcon: keyof typeof MaterialCommunityIcons.glyphMap;
    emptyTitle: string;
    emptyBody: string;
    emptyCtaLabel?: string;
    onEmptyCta?: () => void;
    hintText?: string;
    deleteModalPrefix: string;
    snackbarBottom: number;
    scrollBottomPadding: number;
    swipeRightConfig: Omit<RightSwipeAction, 'onTrigger'>;
}

export const MatchLedgerView: React.FC<MatchLedgerViewProps> = ({
    archived,
    title,
    subtitle,
    onBack,
    emptyIcon,
    emptyTitle,
    emptyBody,
    emptyCtaLabel,
    onEmptyCta,
    hintText,
    deleteModalPrefix,
    snackbarBottom,
    scrollBottomPadding,
    swipeRightConfig,
}) => {
    const { theme } = useTheme();
    const navigation = useNavigation<any>();

    const [matches, setMatches] = useState<MatchRow[]>([]);
    const [deleteTarget, setDeleteTarget] = useState<MatchRow | null>(null);
    const [pendingDelete, setPendingDelete] = useState<MatchRow | null>(null);
    const [undoSecondsLeft, setUndoSecondsLeft] = useState(0);

    const pendingDeleteRef = useRef<MatchRow | null>(null);
    const deleteTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

    const clearUndoTimers = () => {
        if (deleteTimeoutRef.current) {
            clearTimeout(deleteTimeoutRef.current);
            deleteTimeoutRef.current = null;
        }
        if (countdownIntervalRef.current) {
            clearInterval(countdownIntervalRef.current);
            countdownIntervalRef.current = null;
        }
    };

    const loadMatches = useCallback(
        (excludeId?: number | null) => {
            try {
                const rows = fetchMatchesByArchiveState(archived);
                setMatches(excludeId ? rows.filter((r) => r.id !== excludeId) : rows);
            } catch (e) {
                console.log('Failed loading match ledger', e);
            }
        },
        [archived]
    );

    useFocusEffect(
        useCallback(() => {
            loadMatches(pendingDeleteRef.current?.id);

            return () => {
                clearUndoTimers();
                if (pendingDeleteRef.current) {
                    try {
                        deleteMatchRecord(pendingDeleteRef.current.id);
                    } catch (e) {
                        console.log('Failed deleting match', e);
                    }
                    pendingDeleteRef.current = null;
                    setPendingDelete(null);
                    setUndoSecondsLeft(0);
                }
            };
        }, [loadMatches])
    );

    const handleSwipeRight = (item: MatchRow) => {
        try {
            setMatchArchived(item.id, !archived);
            loadMatches(pendingDeleteRef.current?.id);
        } catch (e) {
            console.log('Failed updating match archive state', e);
        }
    };

    const handleConfirmDelete = () => {
        if (!deleteTarget) return;
        const target = deleteTarget;
        setDeleteTarget(null);

        clearUndoTimers();
        const commitPendingDelete = (id: number) => {
            try {
                const res = deleteMatchRecord(id);
                if (!res.ok && res.reason === 'tournament_fixture') {
                    Alert.alert('Tournament Fixture Protected', res.message);
                }
            } catch (e) {
                console.log('Failed deleting match', e);
            }
        };

        if (pendingDeleteRef.current) {
            commitPendingDelete(pendingDeleteRef.current.id);
        }

        if (target.tournament_id !== null && target.tournament_id !== undefined) {
            pendingDeleteRef.current = null;
            setPendingDelete(null);
            setUndoSecondsLeft(0);
            loadMatches();
            Alert.alert(
                'Tournament Fixture Protected',
                'Tournament fixtures cannot be permanently deleted from History or Archive. You can archive or restore them instead.'
            );
            return;
        }

        pendingDeleteRef.current = target;
        setPendingDelete(target);
        setUndoSecondsLeft(UNDO_TIMEOUT_SECONDS);
        setMatches((prev) => prev.filter((m) => m.id !== target.id));

        countdownIntervalRef.current = setInterval(() => {
            setUndoSecondsLeft((prev) => (prev > 1 ? prev - 1 : 0));
        }, 1000);

        deleteTimeoutRef.current = setTimeout(() => {
            clearUndoTimers();
            if (pendingDeleteRef.current?.id === target.id) {
                commitPendingDelete(target.id);
                pendingDeleteRef.current = null;
                setPendingDelete(null);
                setUndoSecondsLeft(0);
                loadMatches();
            }
        }, UNDO_TIMEOUT_SECONDS * 1000);
    };

    const handleUndoDelete = () => {
        clearUndoTimers();
        pendingDeleteRef.current = null;
        setPendingDelete(null);
        setUndoSecondsLeft(0);
        loadMatches();
    };

    return (
        <ScreenWrapper noPadding edges={['top']}>
            <AppHeader title={title} subtitle={subtitle} onBack={onBack} />

            <ScrollView
                contentContainerStyle={[
                    styles.contentContainer,
                    { paddingBottom: scrollBottomPadding },
                ]}
            >
                {matches.length === 0 ? (
                    <View
                        style={[
                            styles.emptyCard,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <View style={[styles.iconBox, { backgroundColor: theme.primaryContainer }]}>
                            <MaterialCommunityIcons name={emptyIcon} size={28} color={theme.primary} />
                        </View>
                        <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
                            {emptyTitle}
                        </Text>
                        <Text style={[styles.emptyBody, { color: theme.textSecondary }]}>
                            {emptyBody}
                        </Text>
                        {emptyCtaLabel && onEmptyCta ? (
                            <TouchableOpacity
                                style={[styles.ctaButton, { backgroundColor: theme.primary }]}
                                onPress={onEmptyCta}
                                activeOpacity={0.85}
                            >
                                <Text style={[styles.ctaText, { color: theme.onPrimary }]}>
                                    {emptyCtaLabel}
                                </Text>
                            </TouchableOpacity>
                        ) : null}
                    </View>
                ) : (
                    <>
                        {hintText ? (
                            <Text style={[styles.hintText, { color: theme.textSecondary }]}>
                                {hintText}
                            </Text>
                        ) : null}
                        {matches.map((m) => (
                            <SwipeableMatchCard
                                key={m.id}
                                item={m}
                                onPress={(id) =>
                                    m.status === 'SCHEDULED'
                                        ? navigation.navigate('ScheduledMatchSetup', { matchId: id })
                                        : navigation.navigate('Scoring', { matchId: id })
                                }
                                onSwipeLeftDelete={(item) => {
                                    if (item.tournament_id !== null && item.tournament_id !== undefined) {
                                        Alert.alert(
                                            'Tournament Fixture Protected',
                                            'Tournament fixtures cannot be permanently deleted from History or Archive. Swipe right to archive or restore them instead.'
                                        );
                                        return;
                                    }
                                    setDeleteTarget(item);
                                }}
                                rightSwipeAction={{
                                    ...swipeRightConfig,
                                    onTrigger: handleSwipeRight,
                                }}
                            />
                        ))}
                    </>
                )}
            </ScrollView>

            {/* 5-Second Undo Delete Snackbar (Icon-Only Undo Button) */}
            {pendingDelete && (
                <View
                    style={[
                        styles.snackbar,
                        {
                            backgroundColor: theme.headerBg,
                            borderColor: theme.primary,
                            bottom: snackbarBottom,
                        },
                    ]}
                >
                    <View style={styles.snackbarLeft}>
                        <Text style={[styles.snackbarText, { color: theme.headerText }]} numberOfLines={1}>
                            Deleted {pendingDelete.homeName} vs {pendingDelete.awayName}
                        </Text>
                        <Text style={[styles.snackbarTimer, { color: theme.headerMuted }]}>
                            {undoSecondsLeft}s
                        </Text>
                    </View>
                    <TouchableOpacity
                        onPress={handleUndoDelete}
                        style={[styles.undoIconBtn, { backgroundColor: theme.headerSubtle }]}
                        hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                        activeOpacity={0.75}
                        accessibilityRole="button"
                        accessibilityLabel="Undo delete"
                    >
                        <MaterialCommunityIcons name="undo" size={20} color={theme.scoreAccent} />
                    </TouchableOpacity>
                </View>
            )}

            {/* Delete Confirmation Dialog */}
            <Modal
                visible={deleteTarget !== null}
                animationType="fade"
                transparent
                onRequestClose={() => setDeleteTarget(null)}
            >
                <View style={[styles.modalOverlay, { backgroundColor: theme.modalOverlay }]}>
                    <View
                        style={[
                            styles.modalCard,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                    >
                        <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
                            Delete Match?
                        </Text>
                        <Text style={[styles.modalBody, { color: theme.textSecondary }]}>
                            {deleteTarget
                                ? `${deleteModalPrefix} ${deleteTarget.homeName} vs ${deleteTarget.awayName} (Match #${deleteTarget.id})? You will have 5 seconds to undo.`
                                : ''}
                        </Text>
                        <TouchableOpacity
                            style={[styles.modalPrimaryBtn, { backgroundColor: theme.danger }]}
                            onPress={handleConfirmDelete}
                            activeOpacity={0.85}
                        >
                            <Text style={[styles.modalPrimaryText, { color: theme.onDanger }]}>
                                Delete
                            </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={styles.modalCancelBtn}
                            onPress={() => setDeleteTarget(null)}
                            activeOpacity={0.75}
                        >
                            <Text style={[styles.modalCancelText, { color: theme.textSecondary }]}>
                                Cancel
                            </Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </Modal>
        </ScreenWrapper>
    );
};

const styles = StyleSheet.create({
    contentContainer: {
        padding: 16,
        gap: 10,
    },
    hintText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '600',
        marginBottom: 2,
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
    snackbar: {
        position: 'absolute',
        left: 16,
        right: 16,
        borderRadius: 12,
        borderWidth: 1,
        paddingLeft: 14,
        paddingRight: 8,
        paddingVertical: 8,
        minHeight: 52,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
    },
    snackbarLeft: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    snackbarText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '700',
        flexShrink: 1,
    },
    snackbarTimer: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
        fontVariant: ['tabular-nums'],
    },
    undoIconBtn: {
        width: 40,
        height: 40,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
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
        marginBottom: 8,
    },
    modalBody: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 14,
        fontWeight: '600',
        lineHeight: 20,
        marginBottom: 18,
    },
    modalPrimaryBtn: {
        minHeight: 48,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    modalPrimaryText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '800',
    },
    modalCancelBtn: {
        marginTop: 8,
        minHeight: 48,
        alignItems: 'center',
        justifyContent: 'center',
    },
    modalCancelText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '700',
    },
});
