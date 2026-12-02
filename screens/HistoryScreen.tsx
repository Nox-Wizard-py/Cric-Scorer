import React from 'react';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MatchLedgerView } from '../components/MatchLedgerView';
import { useTheme } from '../constants/theme';

export default function HistoryScreen() {
    const { theme } = useTheme();
    const insets = useSafeAreaInsets();
    const navigation = useNavigation<any>();

    return (
        <MatchLedgerView
            archived={false}
            title="History"
            subtitle="Local match ledger"
            emptyIcon="history"
            emptyTitle="No matches recorded yet"
            emptyBody="Every fixture you start on-device is saved to SQLite and shows up here with its match status and overs."
            emptyCtaLabel="START NEW MATCH"
            onEmptyCta={() => navigation.navigate('Home')}
            deleteModalPrefix="Remove from history:"
            snackbarBottom={Math.max(insets.bottom, 8) + 84}
            scrollBottomPadding={112}
            swipeRightConfig={{
                label: 'Archive',
                iconName: 'archive-arrow-down-outline',
                backgroundColor: theme.warning,
                textColor: theme.onWarning,
            }}
        />
    );
}
