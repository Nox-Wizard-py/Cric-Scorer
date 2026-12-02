import React from 'react';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MatchLedgerView } from '../components/MatchLedgerView';
import { useTheme } from '../constants/theme';

export default function ArchivedMatchesScreen() {
    const { theme } = useTheme();
    const insets = useSafeAreaInsets();
    const navigation = useNavigation<any>();

    return (
        <MatchLedgerView
            archived={true}
            title="Archived Matches"
            subtitle="Restore or delete archived matches"
            onBack={() => navigation.goBack()}
            emptyIcon="archive-outline"
            emptyTitle="No archived matches"
            emptyBody="Swipe right on any match in History to archive it here. You can restore or permanently delete archived matches anytime."
            hintText="Swipe right to restore · Swipe left to delete"
            deleteModalPrefix="Permanently delete"
            snackbarBottom={Math.max(insets.bottom, 16)}
            scrollBottomPadding={Math.max(insets.bottom, 16) + 72}
            swipeRightConfig={{
                label: 'Restore',
                iconName: 'archive-arrow-up-outline',
                backgroundColor: theme.primary,
                textColor: theme.onPrimary,
            }}
        />
    );
}
