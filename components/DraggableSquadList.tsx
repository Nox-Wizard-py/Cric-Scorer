import React, { useEffect, useRef, useState } from 'react';
import {
    Animated,
    Easing,
    PanResponder,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { APP_FONT_FAMILY } from '../constants/colors';
import { useTheme } from '../constants/theme';
import { Player } from '../database/types';
import { derivePlayerInitials } from '../database/teamRepository';

const ROW_HEIGHT = 64;
const ROW_GAP = 8;
const STRIDE = ROW_HEIGHT + ROW_GAP;
const HOLD_DELAY_MS = 140;
const PICKUP_DURATION_MS = 140;
const DISPLACE_DURATION_MS = 180;
const SETTLE_DURATION_MS = 200;
const DRAG_PICKUP_SCALE = 1.032;

interface DraggableSquadListProps {
    players: Player[];
    accentColor: string;
    scrollRef: React.RefObject<React.ComponentRef<typeof ScrollView> | null>;
    scrollOffsetRef: React.MutableRefObject<number>;
    viewportRef: React.RefObject<React.ComponentRef<typeof View> | null>;
    contentHeightRef: React.MutableRefObject<number>;
    viewportHeightRef: React.MutableRefObject<number>;
    onDragActiveChange: (dragging: boolean) => void;
    onCommitOrder: (orderedIds: number[]) => void;
    onMoveStep: (index: number, delta: -1 | 1) => void;
    onSelectPlayer: (player: Player) => void;
}

const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));

export const DraggableSquadList: React.FC<DraggableSquadListProps> = ({
    players,
    accentColor,
    scrollRef,
    scrollOffsetRef,
    viewportRef,
    contentHeightRef,
    viewportHeightRef,
    onDragActiveChange,
    onCommitOrder,
    onMoveStep,
    onSelectPlayer,
}) => {
    const { theme } = useTheme();
    const [activeDragId, setActiveDragId] = useState<number | null>(null);
    const [visualTargetIndex, setVisualTargetIndex] = useState<number | null>(null);

    const playersRef = useRef<Player[]>(players);
    playersRef.current = players;

    const dragTranslateY = useRef(new Animated.Value(0)).current;
    const dragScale = useRef(new Animated.Value(1)).current;
    const settlingRef = useRef(false);
    const rowOffsetsRef = useRef<Record<number, Animated.Value>>({});
    const getRowOffset = (playerId: number) => {
        if (!rowOffsetsRef.current[playerId]) {
            rowOffsetsRef.current[playerId] = new Animated.Value(0);
        }
        return rowOffsetsRef.current[playerId];
    };

    const dragSession = useRef<{
        active: boolean;
        armed: boolean;
        playerId: number;
        startIndex: number;
        targetIndex: number;
        startScrollOffset: number;
        lastDy: number;
        lastMoveY: number;
        viewportTopY: number;
        viewportBottomY: number;
    }>({
        active: false,
        armed: false,
        playerId: 0,
        startIndex: -1,
        targetIndex: -1,
        startScrollOffset: 0,
        lastDy: 0,
        lastMoveY: 0,
        viewportTopY: 0,
        viewportBottomY: 9999,
    });

    const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const autoScrollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

    const clearHoldTimer = () => {
        if (holdTimerRef.current) {
            clearTimeout(holdTimerRef.current);
            holdTimerRef.current = null;
        }
    };

    const stopAutoScroll = () => {
        if (autoScrollIntervalRef.current) {
            clearInterval(autoScrollIntervalRef.current);
            autoScrollIntervalRef.current = null;
        }
    };

    useEffect(() => {
        return () => {
            clearHoldTimer();
            stopAutoScroll();
        };
    }, []);

    // Reset animated transforms whenever canonical players array updates
    useEffect(() => {
        settlingRef.current = false;
        dragTranslateY.setValue(0);
        dragScale.setValue(1);
        for (const p of players) {
            getRowOffset(p.id).setValue(0);
        }
    }, [players, dragTranslateY, dragScale]);

    const applyDisplacements = (startIdx: number, nextTargetIdx: number) => {
        const list = playersRef.current;
        list.forEach((p, j) => {
            if (j === startIdx) return;
            let shift = 0;
            if (startIdx < nextTargetIdx && j > startIdx && j <= nextTargetIdx) {
                shift = -STRIDE;
            } else if (nextTargetIdx < startIdx && j >= nextTargetIdx && j < startIdx) {
                shift = STRIDE;
            }
            Animated.timing(getRowOffset(p.id), {
                toValue: shift,
                duration: DISPLACE_DURATION_MS,
                easing: Easing.out(Easing.cubic),
                useNativeDriver: true,
            }).start();
        });
    };

    const updateDragFrame = (dy: number) => {
        const sess = dragSession.current;
        if (!sess.active) return;

        const list = playersRef.current;
        const scrollDelta = scrollOffsetRef.current - sess.startScrollOffset;
        const rawDelta = dy + scrollDelta;
        const minDelta = -sess.startIndex * STRIDE;
        const maxDelta = (list.length - 1 - sess.startIndex) * STRIDE;
        const clampedDelta = clamp(rawDelta, minDelta, maxDelta);

        dragTranslateY.setValue(clampedDelta);

        const nextTarget = clamp(
            Math.round((sess.startIndex * STRIDE + clampedDelta) / STRIDE),
            0,
            list.length - 1
        );
        if (nextTarget !== sess.targetIndex) {
            sess.targetIndex = nextTarget;
            setVisualTargetIndex(nextTarget);
            applyDisplacements(sess.startIndex, nextTarget);
        }
    };

    const ensureAutoScroll = (moveY: number) => {
        const sess = dragSession.current;
        if (!sess.active) {
            stopAutoScroll();
            return;
        }
        sess.lastMoveY = moveY;
        const edgeThreshold = 58;
        const nearTop = moveY < sess.viewportTopY + edgeThreshold;
        const nearBottom = moveY > sess.viewportBottomY - edgeThreshold;

        if (!nearTop && !nearBottom) {
            stopAutoScroll();
            return;
        }
        if (autoScrollIntervalRef.current) return;

        autoScrollIntervalRef.current = setInterval(() => {
            const cur = dragSession.current;
            if (!cur.active) {
                stopAutoScroll();
                return;
            }
            const maxScroll = Math.max(0, contentHeightRef.current - viewportHeightRef.current);
            let step = 0;
            if (cur.lastMoveY < cur.viewportTopY + edgeThreshold && scrollOffsetRef.current > 0) {
                step = -9;
            } else if (
                cur.lastMoveY > cur.viewportBottomY - edgeThreshold &&
                scrollOffsetRef.current < maxScroll
            ) {
                step = 9;
            }
            if (step === 0) return;

            const nextScroll = clamp(scrollOffsetRef.current + step, 0, maxScroll);
            scrollOffsetRef.current = nextScroll;
            scrollRef.current?.scrollTo({ y: nextScroll, animated: false });
            updateDragFrame(cur.lastDy);
        }, 24);
    };

    const finishDrag = (commit: boolean) => {
        clearHoldTimer();
        stopAutoScroll();

        const sess = dragSession.current;
        const wasActive = sess.active;
        const draggedId = sess.playerId;
        const startIdx = sess.startIndex;
        const targetIdx = sess.targetIndex;

        sess.active = false;
        sess.armed = false;

        if (!wasActive) return;

        const list = playersRef.current;
        const didReorder = commit && startIdx >= 0 && targetIdx >= 0 && startIdx !== targetIdx;
        const finalDelta = didReorder ? (targetIdx - startIdx) * STRIDE : 0;

        settlingRef.current = true;
        const settleAnims: Animated.CompositeAnimation[] = [
            Animated.timing(dragTranslateY, {
                toValue: finalDelta,
                duration: SETTLE_DURATION_MS,
                easing: Easing.out(Easing.cubic),
                useNativeDriver: true,
            }),
            Animated.timing(dragScale, {
                toValue: 1,
                duration: SETTLE_DURATION_MS,
                easing: Easing.out(Easing.cubic),
                useNativeDriver: true,
            }),
        ];

        if (!didReorder) {
            for (const p of list) {
                if (p.id === draggedId) continue;
                settleAnims.push(
                    Animated.timing(getRowOffset(p.id), {
                        toValue: 0,
                        duration: DISPLACE_DURATION_MS,
                        easing: Easing.out(Easing.cubic),
                        useNativeDriver: true,
                    })
                );
            }
        }

        Animated.parallel(settleAnims).start(() => {
            settlingRef.current = false;
            dragTranslateY.setValue(0);
            dragScale.setValue(1);
            for (const p of list) {
                getRowOffset(p.id).setValue(0);
            }
            setActiveDragId(null);
            setVisualTargetIndex(null);
            onDragActiveChange(false);

            if (didReorder) {
                const reordered = [...list];
                const [moved] = reordered.splice(startIdx, 1);
                reordered.splice(targetIdx, 0, moved);
                onCommitOrder(reordered.map((p) => p.id));
            }
        });
    };

    const panRespondersRef = useRef<Record<number, ReturnType<typeof PanResponder.create>>>({});
    const getHandlePanResponder = (playerId: number) => {
        if (panRespondersRef.current[playerId]) {
            return panRespondersRef.current[playerId];
        }

        const pr = PanResponder.create({
            onStartShouldSetPanResponder: () => true,
            onMoveShouldSetPanResponder: () => dragSession.current.active || dragSession.current.armed,
            onPanResponderTerminationRequest: () => !dragSession.current.active,
            onPanResponderGrant: () => {
                if (settlingRef.current) return;
                const idx = playersRef.current.findIndex((p) => p.id === playerId);
                if (idx < 0 || playersRef.current.length < 2) return;

                clearHoldTimer();
                const sess = dragSession.current;
                sess.armed = true;
                sess.active = false;
                sess.playerId = playerId;
                sess.startIndex = idx;
                sess.targetIndex = idx;
                sess.lastDy = 0;
                sess.startScrollOffset = scrollOffsetRef.current;

                viewportRef.current?.measureInWindow((_x, y, _w, h) => {
                    if (h > 0) {
                        dragSession.current.viewportTopY = y;
                        dragSession.current.viewportBottomY = y + h;
                    }
                });

                holdTimerRef.current = setTimeout(() => {
                    if (!dragSession.current.armed || dragSession.current.playerId !== playerId) return;
                    dragSession.current.active = true;
                    dragTranslateY.setValue(0);
                    dragScale.setValue(1);
                    setActiveDragId(playerId);
                    setVisualTargetIndex(idx);
                    onDragActiveChange(true);
                    Animated.timing(dragScale, {
                        toValue: DRAG_PICKUP_SCALE,
                        duration: PICKUP_DURATION_MS,
                        easing: Easing.out(Easing.cubic),
                        useNativeDriver: true,
                    }).start();
                }, HOLD_DELAY_MS);
            },
            onPanResponderMove: (_evt, gesture) => {
                const sess = dragSession.current;
                if (!sess.active) {
                    if (Math.abs(gesture.dx) > 14 || Math.abs(gesture.dy) > 14) {
                        clearHoldTimer();
                        sess.armed = false;
                    }
                    return;
                }
                sess.lastDy = gesture.dy;
                updateDragFrame(gesture.dy);
                if (gesture.moveY > 0) {
                    ensureAutoScroll(gesture.moveY);
                }
            },
            onPanResponderRelease: () => finishDrag(true),
            onPanResponderTerminate: () => finishDrag(false),
        });

        panRespondersRef.current[playerId] = pr;
        return pr;
    };

    return (
        <View style={styles.listContainer}>
            {activeDragId !== null && visualTargetIndex !== null && (
                <View
                    pointerEvents="none"
                    style={[
                        styles.targetSlotGuide,
                        {
                            top: visualTargetIndex * STRIDE,
                            backgroundColor: theme.primaryContainer,
                            borderColor: theme.primary,
                        },
                    ]}
                />
            )}
            {players.map((player, index) => {
                const isDragging = activeDragId === player.id;
                const displayPosition =
                    isDragging && visualTargetIndex !== null ? visualTargetIndex + 1 : index + 1;
                const rowTransform = isDragging ? dragTranslateY : getRowOffset(player.id);
                const isFirst = index === 0;
                const isLast = index === players.length - 1;
                const anyDragging = activeDragId !== null;

                return (
                    <Animated.View
                        key={player.id}
                        style={[
                            styles.rowOuter,
                            {
                                backgroundColor: theme.surface,
                                borderColor: isDragging ? theme.primary : theme.border,
                                transform: [
                                    { translateY: rowTransform },
                                    ...(isDragging ? [{ scale: dragScale }] : []),
                                ],
                                zIndex: isDragging ? 999 : 1,
                            },
                            isDragging && styles.rowDragging,
                        ]}
                    >
                        <TouchableOpacity
                            style={styles.rowTapArea}
                            disabled={anyDragging}
                            onPress={() => onSelectPlayer(player)}
                            activeOpacity={0.8}
                            accessibilityRole="button"
                            accessibilityLabel={`Player ${index + 1}, ${player.name}. Tap to rename or remove.`}
                        >
                            <Text style={[styles.priorityText, styles.tabularNum, { color: theme.textSecondary }]}>
                                #{displayPosition}
                            </Text>
                            <View style={[styles.avatar, { backgroundColor: accentColor }]}>
                                <Text style={[styles.avatarText, { color: theme.onPrimary }]}>
                                    {derivePlayerInitials(player.name)}
                                </Text>
                            </View>
                            <View style={styles.nameWrap}>
                                <Text style={[styles.playerName, { color: theme.textPrimary }]} numberOfLines={1}>
                                    {player.name}
                                </Text>
                            </View>
                        </TouchableOpacity>

                        <View style={styles.controlsGroup}>
                            <TouchableOpacity
                                style={[
                                    styles.stepBtn,
                                    {
                                        backgroundColor: theme.surfaceSubtle,
                                        opacity: isFirst || anyDragging ? 0.35 : 1,
                                    },
                                ]}
                                disabled={isFirst || anyDragging}
                                onPress={() => onMoveStep(index, -1)}
                                hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                                activeOpacity={0.75}
                                accessibilityRole="button"
                                accessibilityLabel={`Move ${player.name} up`}
                            >
                                <MaterialCommunityIcons
                                    name="chevron-up"
                                    size={18}
                                    color={theme.textPrimary}
                                />
                            </TouchableOpacity>

                            <TouchableOpacity
                                style={[
                                    styles.stepBtn,
                                    {
                                        backgroundColor: theme.surfaceSubtle,
                                        opacity: isLast || anyDragging ? 0.35 : 1,
                                    },
                                ]}
                                disabled={isLast || anyDragging}
                                onPress={() => onMoveStep(index, 1)}
                                hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                                activeOpacity={0.75}
                                accessibilityRole="button"
                                accessibilityLabel={`Move ${player.name} down`}
                            >
                                <MaterialCommunityIcons
                                    name="chevron-down"
                                    size={18}
                                    color={theme.textPrimary}
                                />
                            </TouchableOpacity>

                            <View
                                {...getHandlePanResponder(player.id).panHandlers}
                                style={styles.dragHandle}
                                accessible
                                accessibilityLabel={`Drag handle for ${player.name}. Press and hold to reorder.`}
                            >
                                <MaterialCommunityIcons
                                    name="drag-horizontal-variant"
                                    size={22}
                                    color={isDragging ? theme.primary : theme.textSecondary}
                                />
                            </View>
                        </View>
                    </Animated.View>
                );
            })}
        </View>
    );
};

const styles = StyleSheet.create({
    tabularNum: {
        fontVariant: ['tabular-nums'],
    },
    listContainer: {
        gap: ROW_GAP,
        position: 'relative',
    },
    targetSlotGuide: {
        position: 'absolute',
        left: 0,
        right: 0,
        height: ROW_HEIGHT,
        borderRadius: 12,
        borderWidth: 1,
        borderStyle: 'dashed',
        opacity: 0.45,
        zIndex: 0,
    },
    rowOuter: {
        height: ROW_HEIGHT,
        borderRadius: 12,
        borderWidth: 1,
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: 12,
        paddingRight: 6,
    },
    rowDragging: {
        borderWidth: 2,
        elevation: 12,
        shadowColor: '#102030',
        shadowOpacity: 0.2,
        shadowOffset: { width: 0, height: 8 },
        shadowRadius: 14,
    },
    rowTapArea: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        height: '100%',
    },
    priorityText: {
        width: 26,
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
    },
    avatar: {
        width: 34,
        height: 34,
        borderRadius: 17,
        alignItems: 'center',
        justifyContent: 'center',
    },
    avatarText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '800',
    },
    nameWrap: {
        flex: 1,
        paddingRight: 4,
    },
    playerName: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 15,
        fontWeight: '700',
    },
    controlsGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    stepBtn: {
        width: 30,
        height: 34,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    dragHandle: {
        width: 38,
        height: 48,
        alignItems: 'center',
        justifyContent: 'center',
    },
});
