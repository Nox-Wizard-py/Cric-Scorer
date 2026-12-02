import React, { useEffect, useRef, useState } from 'react';
import {
    Animated,
    Easing,
    PanResponder,
    Pressable,
    StyleSheet,
    Text,
    View,
    useWindowDimensions,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { APP_FONT_FAMILY } from '../constants/colors';
import { useTheme } from '../constants/theme';
import { MatchRow } from '../database/matchLedger';

const SWIPE_THRESHOLD = 85;
const GESTURE_DEAD_ZONE = 4;

type SwipeDirection = 'none' | 'left' | 'right';

export interface RightSwipeAction {
    label: string;
    iconName: keyof typeof MaterialCommunityIcons.glyphMap;
    backgroundColor: string;
    textColor: string;
    onTrigger: (item: MatchRow) => void;
}

interface SwipeableMatchCardProps {
    item: MatchRow;
    onPress: (matchId: number) => void;
    onSwipeLeftDelete: (item: MatchRow) => void;
    rightSwipeAction: RightSwipeAction;
}

export const SwipeableMatchCard: React.FC<SwipeableMatchCardProps> = ({
    item,
    onPress,
    onSwipeLeftDelete,
    rightSwipeAction,
}) => {
    const { theme } = useTheme();
    const { width: windowWidth } = useWindowDimensions();
    const translateX = useRef(new Animated.Value(0)).current;
    const isSwiping = useRef(false);
    const isAnimatingOut = useRef(false);
    const dirRef = useRef<SwipeDirection>('none');
    const [activeDirection, setActiveDirection] = useState<SwipeDirection>('none');

    const setDirection = (next: SwipeDirection) => {
        if (dirRef.current !== next) {
            dirRef.current = next;
            setActiveDirection(next);
        }
    };

    useEffect(() => {
        translateX.stopAnimation();
        translateX.setValue(0);
        isSwiping.current = false;
        isAnimatingOut.current = false;
        dirRef.current = 'none';
        setActiveDirection('none');
    }, [item.id, translateX]);

    const callbacksRef = useRef({
        onSwipeLeftDelete,
        onSwipeRight: rightSwipeAction.onTrigger,
        dismissWidth: Math.max(windowWidth, 420),
        item,
    });
    callbacksRef.current = {
        onSwipeLeftDelete,
        onSwipeRight: rightSwipeAction.onTrigger,
        dismissWidth: Math.max(windowWidth, 420),
        item,
    };

    const settleToRest = () => {
        Animated.timing(translateX, {
            toValue: 0,
            duration: 185,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
        }).start(({ finished }) => {
            if (finished && !isSwiping.current && !isAnimatingOut.current) {
                setDirection('none');
            }
        });
    };

    const panResponder = useRef(
        PanResponder.create({
            onMoveShouldSetPanResponder: (_evt, gesture) =>
                !isAnimatingOut.current &&
                Math.abs(gesture.dx) > 10 &&
                Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.3,
            onPanResponderGrant: () => {
                translateX.stopAnimation();
                isSwiping.current = true;
            },
            onPanResponderMove: (_evt, gesture) => {
                if (isAnimatingOut.current) return;
                const clamped = Math.max(-140, Math.min(140, gesture.dx));
                translateX.setValue(clamped);

                if (clamped <= -GESTURE_DEAD_ZONE) {
                    setDirection('left');
                } else if (clamped >= GESTURE_DEAD_ZONE) {
                    setDirection('right');
                } else {
                    setDirection('none');
                }
            },
            onPanResponderRelease: (_evt, gesture) => {
                isSwiping.current = false;
                if (gesture.dx <= -SWIPE_THRESHOLD) {
                    setDirection('left');
                    callbacksRef.current.onSwipeLeftDelete(callbacksRef.current.item);
                    settleToRest();
                } else if (gesture.dx >= SWIPE_THRESHOLD) {
                    isAnimatingOut.current = true;
                    setDirection('right');
                    Animated.timing(translateX, {
                        toValue: callbacksRef.current.dismissWidth,
                        duration: 190,
                        easing: Easing.out(Easing.cubic),
                        useNativeDriver: true,
                    }).start(({ finished }) => {
                        isAnimatingOut.current = false;
                        if (finished) {
                            callbacksRef.current.onSwipeRight(callbacksRef.current.item);
                        } else {
                            setDirection('none');
                        }
                    });
                } else {
                    settleToRest();
                }
            },
            onPanResponderTerminate: () => {
                isSwiping.current = false;
                settleToRest();
            },
        })
    ).current;

    const completed = item.is_completed === 1 || item.status === 'COMPLETED' || item.status === 'NO_RESULT';
    const statusLabel =
        item.status === 'SCHEDULED'
            ? 'SCHEDULED'
            : item.status === 'NO_RESULT'
            ? 'NO RESULT'
            : completed
            ? 'FINAL'
            : 'IN PROGRESS';

    return (
        <View style={styles.swipeContainer}>
            {activeDirection !== 'none' && (
                <View
                    pointerEvents="none"
                    style={[
                        StyleSheet.absoluteFill,
                        styles.swipeBackdropSingle,
                        {
                            backgroundColor:
                                activeDirection === 'left'
                                    ? theme.danger
                                    : rightSwipeAction.backgroundColor,
                            justifyContent:
                                activeDirection === 'left' ? 'flex-end' : 'flex-start',
                        },
                    ]}
                >
                    {activeDirection === 'left' ? (
                        <View style={styles.swipeContentRight}>
                            <Text style={[styles.swipeActionText, { color: theme.onDanger }]}>
                                Delete
                            </Text>
                            <MaterialCommunityIcons
                                name="trash-can-outline"
                                size={20}
                                color={theme.onDanger}
                            />
                        </View>
                    ) : (
                        <View style={styles.swipeContentLeft}>
                            <MaterialCommunityIcons
                                name={rightSwipeAction.iconName}
                                size={20}
                                color={rightSwipeAction.textColor}
                            />
                            <Text
                                style={[
                                    styles.swipeActionText,
                                    { color: rightSwipeAction.textColor },
                                ]}
                            >
                                {rightSwipeAction.label}
                            </Text>
                        </View>
                    )}
                </View>
            )}

            <Animated.View
                {...panResponder.panHandlers}
                style={[styles.foregroundWrap, { transform: [{ translateX }] }]}
            >
                <Pressable
                    onPress={() => {
                        if (!isSwiping.current && activeDirection === 'none') {
                            onPress(item.id);
                        }
                    }}
                    style={({ pressed }) => [
                        styles.matchCard,
                        {
                            backgroundColor:
                                pressed && activeDirection === 'none'
                                    ? theme.surfaceSubtle
                                    : theme.surface,
                            borderColor: theme.border,
                        },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`${item.homeName} versus ${item.awayName}, ${item.overs} overs, ${statusLabel}`}
                >
                    <View style={styles.matchLeft}>
                        <Text style={[styles.matchTeams, { color: theme.textPrimary }]} numberOfLines={1}>
                            {item.homeName} vs {item.awayName}
                        </Text>
                        <Text style={[styles.matchMeta, { color: theme.textSecondary }]}>
                            {item.overs} overs · Match #{item.id}
                        </Text>
                    </View>
                    <View
                        style={[
                            styles.statusBadge,
                            {
                                backgroundColor: completed
                                    ? theme.primaryContainer
                                    : theme.surfaceSubtle,
                            },
                        ]}
                    >
                        <Text
                            style={[
                                styles.statusText,
                                {
                                    color: completed
                                        ? theme.onPrimaryContainer
                                        : theme.textSecondary,
                                },
                            ]}
                        >
                            {statusLabel}
                        </Text>
                    </View>
                </Pressable>
            </Animated.View>
        </View>
    );
};

const styles = StyleSheet.create({
    swipeContainer: {
        borderRadius: 12,
        overflow: 'hidden',
        position: 'relative',
    },
    swipeBackdropSingle: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 12,
    },
    swipeContentLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: 18,
        gap: 8,
    },
    swipeContentRight: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingRight: 18,
        gap: 8,
    },
    foregroundWrap: {
        opacity: 1,
    },
    swipeActionText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 13,
        fontWeight: '800',
    },
    matchCard: {
        borderRadius: 12,
        borderWidth: 1,
        padding: 14,
        minHeight: 68,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
    },
    matchLeft: {
        flex: 1,
    },
    matchTeams: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 16,
        fontWeight: '800',
    },
    matchMeta: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 12,
        fontWeight: '600',
        marginTop: 3,
        fontVariant: ['tabular-nums'],
    },
    statusBadge: {
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 6,
    },
    statusText: {
        fontFamily: APP_FONT_FAMILY,
        fontSize: 11,
        fontWeight: '800',
        letterSpacing: 0.4,
    },
});
