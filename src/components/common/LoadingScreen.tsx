import React from 'react';
import { View, StyleSheet, ActivityIndicator, Text } from 'react-native';
import { Typography } from '../ui/Typography';
import { Skeleton } from '../ui/Skeleton';
import { colors } from '../../theme/colors';

interface LoadingScreenProps {
  message?: string;
}

export const LoadingScreen = ({ message = 'Đang tải...' }: LoadingScreenProps) => {
  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color={colors.primary} />
      <Typography variant="body" color="primary" style={styles.message}>
        {message}
      </Typography>
    </View>
  );
};

interface ListLoadingStateProps {
  message?: string;
  count?: number;
  withSkeleton?: boolean;
}

/**
 * Trạng thái tải chuẩn cho các danh sách/tab trong ứng dụng.
 */
export const ListLoadingState = ({
  message = 'Đang tải dữ liệu...',
  count = 3,
  withSkeleton = true,
}: ListLoadingStateProps) => {
  return (
    <View style={styles.listContainer}>
      <View style={styles.listHeaderRow}>
        <ActivityIndicator size="small" color={colors.primary} style={{ marginRight: 8 }} />
        <Text style={styles.listMessage} numberOfLines={2}>
          {message}
        </Text>
      </View>
      {withSkeleton &&
        Array.from({ length: count }).map((_, index) => (
          <View key={index} style={styles.skeletonCard}>
            <View style={styles.skeletonTopRow}>
              <Skeleton width={42} height={42} borderRadius={21} />
              <View style={styles.skeletonLines}>
                <Skeleton width="58%" height={14} borderRadius={6} />
                <Skeleton width="38%" height={11} borderRadius={5} style={{ marginTop: 8 }} />
              </View>
            </View>
            <Skeleton width="100%" height={12} borderRadius={6} style={{ marginTop: 12 }} />
            <Skeleton width="76%" height={12} borderRadius={6} style={{ marginTop: 8 }} />
          </View>
        ))}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.background,
    paddingHorizontal: 24,
  },
  message: {
    marginTop: 14,
    textAlign: 'center',
  },
  listContainer: {
    paddingVertical: 16,
    paddingHorizontal: 4,
  },
  listHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  listMessage: {
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: '600',
    color: colors.textSecondary,
    flexShrink: 1,
  },
  skeletonCard: {
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: 14,
    marginBottom: 12,
    overflow: 'hidden',
  },
  skeletonTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  skeletonLines: {
    flex: 1,
    marginLeft: 12,
  },
});
