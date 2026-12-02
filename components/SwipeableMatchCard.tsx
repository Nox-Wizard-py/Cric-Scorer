import React, { useRef } from 'react';
import {
    Animated,
    PanResponder,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { APP_FONT_FAMILY } from '../constants/colors';
import { useTheme } from '../constants/theme';
import { MatchRow } from '../database/matchLedger';

const SWIPE_THRESHOLD = 85;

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
    const translateX = useRef(new Animated.Value(0)).current;
    const isSwiping = useRef(false);

    const callbacksRef = useRef({ onSwipeLeftDelete, onSwipeRight: rightSwipeAction.onTrigger });
    callbacksRef.current = { onSwipeLeftDelete, onSwipeRight: rightSwipeAction.onTrigger };

    const resetPosition = () => {
        Animated.spring(translateX, {
            toValue: 0,
            useNativeDriver: true,
            friction: 7,
            tension: 65,
        }).start();
    };

    const panResponder = useRef(
        PanResponder.create({
            onMoveShouldSetPanResponder: (_evt, gesture) =>
                Math.abs(gesture.dx) > 10 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.3,
            onPanResponderGrant: () => {
                isSwiping.current = true;
            },
            onPanResponderMove: (_evt, gesture) => {
                const clamped = Math.max(-140, Math.min(140, gesture.dx));
                translateX.setValue(clamped);
            },
            onPanResponderRelease: (_evt, gesture) => {
                isSwiping.current = false;
                if (gesture.dx <= -SWIPE_THRESHOLD) {
                    resetPosition();
                    callbacksRef.current.onSwipeLeftDelete(item);
                } else if (gesture.dx >= SWIPE_THRESHOLD) {
                    Animated.timing(translateX, {
                        toValue: 360,
                        duration: 180,
                        useNativeDriver: true,
                    }).start(() => {
                        callbacksRef.current.onSwipeRight(item);
                    });
                } else {
                    resetPosition();
                }
            },
            onPanResponderTerminate: () => {
                isSwiping.current = false;
                resetPosition();
            },
        })
    ).current;

    const completed = item.is_completed === 1;

    return (
        <View style={styles.swipeContainer}>
            <View style={[StyleSheet.absoluteFill, styles.swipeBackdropRow]} pointerEvents="none">
                <View style={[styles.swipeActionLeft, { backgroundColor: rightSwipeAction.backgroundColor }]}>
                    <MaterialCommunityIcons
                        name={rightSwipeAction.iconName}
                        size={20}
                        color={rightSwipeAction.textColor}
                    />
                    <Text style={[styles.swipeActionText, { color: rightSwipeAction.textColor }]}>
                        {rightSwipeAction.label}
                    </Text>
                </View>
                <View style={[styles.swipeActionRight, { backgroundColor: theme.danger }]}>
                    <Text style={[styles.swipeActionText, { color: theme.onDanger }]}>Delete</Text>
                    <MaterialCommunityIcons
                        name="trash-can-outline"
                        size={20}
                        color={theme.onDanger}
                    />
                </View>
            </View>

            <Animated.View
                {...panResponder.panHandlers}
                style={{ transform: [{ translateX }] }}
            >
                <TouchableOpacity
                    style={[
                        styles.matchCard,
                        { backgroundColor: theme.surface, borderColor: theme.border },
                    ]}
                    onPress={() => {
                        if (!isSwiping.current) onPress(item.id);
                    }}
                    activeOpacity={0.85}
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
                            {completed ? 'FINAL' : 'IN PROGRESS'}
                        </Text>
                    </View>
                </TouchableOpacity>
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
    swipeBackdropRow: {
        flexDirection: 'row',
    },
    swipeActionLeft: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: 18,
        gap: 8,
    },
    swipeActionRight: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'flex-end',
        paddingRight: 18,
        gap: 8,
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
