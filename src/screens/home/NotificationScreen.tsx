import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  StatusBar,
  RefreshControl,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { Feather, Ionicons } from '@expo/vector-icons';
import { ListLoadingState } from '../../components/common/LoadingScreen';
import { Avatar } from '../../components/ui/Avatar';
import type { NotificationScreenNavigationProp } from '../../types/navigation';
import tripService, { TripInvitationItem } from '../../services/api/tripService';
import friendService, { FriendRequestItem } from '../../services/api/friendService';
import { useTripStore } from '../../store/useTripStore';
import { showToast } from '../../store/useToastStore';
import {
  copyOrShareErrorReport,
  getApiErrorMessage,
  showErrorAlert,
} from '../../utils/apiError';
import { colors } from '../../theme/colors';

const NotificationScreen = () => {
  const navigation = useNavigation<NotificationScreenNavigationProp>();
  const fetchTrips = useTripStore((s) => s.fetchTrips);

  const [tripInvitations, setTripInvitations] = useState<TripInvitationItem[]>([]);
  const [friendRequests, setFriendRequests] = useState<FriendRequestItem[]>([]);
  const [loadWarning, setLoadWarning] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [processingIds, setProcessingIds] = useState<Set<string>>(() => new Set());

  const addProcessing = (id: string) =>
    setProcessingIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });

  const removeProcessing = (id: string) =>
    setProcessingIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });

  const isBusy = (id: string) => processingIds.has(id);

  const loadAllNotifications = useCallback(async () => {
    setLoadWarning(null);
    let firstError: unknown = null;
    try {
      const [tInvsRes, fReqsRes] = await Promise.allSettled([
        tripService.listMyTripInvitations(),
        friendService.getFriendRequests('in').then((r) => r.requests || []),
      ]);

      if (tInvsRes.status === 'fulfilled') {
        setTripInvitations(tInvsRes.value);
      } else {
        firstError = firstError ?? tInvsRes.reason;
      }

      if (fReqsRes.status === 'fulfilled') {
        setFriendRequests(fReqsRes.value);
      } else {
        firstError = firstError ?? fReqsRes.reason;
      }

      if (firstError) {
        setLoadWarning(
          getApiErrorMessage(firstError, 'Một số mục thông báo chưa thể tải. Kéo xuống để thử lại.')
        );
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadAllNotifications();
    }, [loadAllNotifications])
  );

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    loadAllNotifications();
  }, [loadAllNotifications]);

  const handleRespondTripInvitation = async (inv: TripInvitationItem, action: 'accept' | 'reject') => {
    const key = `trip-${inv.tripId}`;
    addProcessing(key);
    try {
      await tripService.respondTripInvitation(inv.tripId, action);
      setTripInvitations((prev) => prev.filter((item) => item.tripId !== inv.tripId));
      if (action === 'accept') {
        await fetchTrips();
        Alert.alert('Đã tham gia chuyến đi', `Bạn đã chấp nhận tham gia "${inv.tripName || 'Chuyến đi'}".`, [
          {
            text: 'Xem chuyến đi',
            onPress: () => navigation.navigate('TripDetails', { tripId: inv.tripId }),
          },
          { text: 'Đóng' },
        ]);
      } else {
        showToast('Đã từ chối lời mời chuyến đi');
      }
    } catch (err: unknown) {
      showErrorAlert('Không thể phản hồi lời mời', err, 'Không thể phản hồi lời mời chuyến đi.');
    } finally {
      removeProcessing(key);
    }
  };

  const handleRespondFriendRequest = async (req: FriendRequestItem, action: 'accept' | 'reject') => {
    const key = `friend-${req.userId}`;
    addProcessing(key);
    try {
      await friendService.respondFriendRequest(req.userId, action);
      setFriendRequests((prev) => prev.filter((item) => item.userId !== req.userId));
      showToast(
        action === 'accept'
          ? 'Đã chấp nhận lời mời kết bạn'
          : 'Đã từ chối lời mời kết bạn'
      );
    } catch (err: unknown) {
      showErrorAlert('Không thể phản hồi lời mời', err, 'Không thể phản hồi lời mời kết bạn.');
    } finally {
      removeProcessing(key);
    }
  };

  const unreadCount = tripInvitations.length + friendRequests.length;

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Feather name="arrow-left" size={22} color={colors.heading} />
        </TouchableOpacity>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle}>Thông báo</Text>
          {unreadCount > 0 ? (
            <View style={styles.headerCountBadge}>
              <Text style={styles.headerCountBadgeText} numberOfLines={1} allowFontScaling={false}>
                {unreadCount}
              </Text>
            </View>
          ) : null}
        </View>
        <View style={{ width: 36 }} />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primary]} />
        }
      >
        {loading ? (
          <ListLoadingState message="Đang tải thông báo..." count={3} />
        ) : null}

        {loadWarning ? (
          <View style={styles.warningBanner}>
            <Text selectable style={styles.warningText}>{loadWarning}</Text>
            <View style={{ alignItems: 'flex-end', gap: 6 }}>
              <TouchableOpacity onPress={loadAllNotifications}>
                <Text style={styles.retryLink}>Thử lại</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  void copyOrShareErrorReport('Lỗi tải thông báo', loadWarning);
                }}
              >
                <Text style={styles.retryLink}>Sao chép lỗi</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {/* 1. Lời mời tham gia chuyến đi (GET /v1/trips/invitations) */}
        {tripInvitations.length > 0 && (
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionLabel}>Lời mời chuyến đi ({tripInvitations.length})</Text>
            {tripInvitations.map((inv) => (
              <View key={inv.tripId} style={[styles.notificationCard, styles.notificationCardUnread]}>
                <View style={styles.cardHeaderRow}>
                  <View style={styles.tripInviteIconCircle}>
                    <Ionicons name="compass-outline" size={18} color={colors.primaryDark} />
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                    <View style={styles.unreadDot} />
                    <Text style={[styles.cardTitle, styles.cardTitleUnread]} numberOfLines={1}>
                      {inv.tripName || 'Hành trình Road2D'}
                    </Text>
                  </View>
                </View>
                <Text style={styles.cardContent}>
                  {inv.invitorName
                    ? `@${inv.invitorName} đã mời bạn tham gia chuyến đi này.`
                    : 'Trưởng đoàn đã mời bạn tham gia chuyến đi này.'}
                </Text>
                <View style={styles.actionRow}>
                  <TouchableOpacity
                    style={[styles.acceptBtn, isBusy(`trip-${inv.tripId}`) && { opacity: 0.6 }]}
                    disabled={isBusy(`trip-${inv.tripId}`)}
                    onPress={() => handleRespondTripInvitation(inv, 'accept')}
                  >
                    {isBusy(`trip-${inv.tripId}`) ? (
                      <ActivityIndicator size="small" color="#FFF" />
                    ) : (
                      <Text
                        style={styles.acceptBtnText}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        allowFontScaling={false}
                      >
                        Chấp nhận
                      </Text>
                    )}
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.rejectBtn, isBusy(`trip-${inv.tripId}`) && { opacity: 0.6 }]}
                    disabled={isBusy(`trip-${inv.tripId}`)}
                    onPress={() => handleRespondTripInvitation(inv, 'reject')}
                  >
                    <Text
                      style={styles.rejectBtnText}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      allowFontScaling={false}
                    >
                      Từ chối
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        )}

        {/* 2. Lời mời kết bạn (GET /v1/friends/requests?box=in) */}
        {friendRequests.length > 0 && (
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionLabel}>Lời mời kết bạn ({friendRequests.length})</Text>
            {friendRequests.map((req) => (
              <View key={req.userId} style={[styles.notificationCard, styles.notificationCardUnread]}>
                <View style={styles.cardHeaderRow}>
                  <Avatar
                    uri={req.avatarUrl || req.avatar || null}
                    name={req.username || 'R'}
                    size="sm"
                    style={styles.notifAvatar}
                  />
                  <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                    <View style={styles.unreadDot} />
                    <Text style={[styles.cardTitle, styles.cardTitleUnread]} numberOfLines={1}>
                      @{req.username} muốn kết bạn
                    </Text>
                  </View>
                </View>
                <Text style={styles.cardContent}>
                  Chấp nhận lời mời kết bạn để có thể mời nhau vào các chuyến đi phượt.
                </Text>
                <View style={styles.actionRow}>
                  <TouchableOpacity
                    style={[styles.acceptBtn, isBusy(`friend-${req.userId}`) && { opacity: 0.6 }]}
                    disabled={isBusy(`friend-${req.userId}`)}
                    onPress={() => handleRespondFriendRequest(req, 'accept')}
                  >
                    {isBusy(`friend-${req.userId}`) ? (
                      <ActivityIndicator size="small" color="#FFF" />
                    ) : (
                      <Text
                        style={styles.acceptBtnText}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        allowFontScaling={false}
                      >
                        Đồng ý kết bạn
                      </Text>
                    )}
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.rejectBtn, isBusy(`friend-${req.userId}`) && { opacity: 0.6 }]}
                    disabled={isBusy(`friend-${req.userId}`)}
                    onPress={() => handleRespondFriendRequest(req, 'reject')}
                  >
                    <Text
                      style={styles.rejectBtnText}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      allowFontScaling={false}
                    >
                      Từ chối
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        )}

        {!loading && unreadCount === 0 && !loadWarning && (
          <View style={styles.emptyBox}>
            <View style={styles.emptyIconWrap}>
              <Feather name="bell" size={30} color={colors.primary} />
            </View>
            <Text style={styles.emptyTitle}>Chưa có thông báo mới</Text>
            <Text style={styles.emptySub}>
              Lời mời chuyến đi và lời mời kết bạn sẽ hiển thị tại đây.
            </Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

export default NotificationScreen;

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
    backgroundColor: colors.card,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FAF5EE',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerCountBadge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 7,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  headerCountBadgeText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: colors.textLight,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.heading,
  },
  listContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 32,
  },
  sectionBlock: {
    marginBottom: 12,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.textSecondary,
    marginBottom: 10,
    letterSpacing: 0.5,
  },
  notificationCard: {
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
    shadowColor: '#5D3A29',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1,
    overflow: 'hidden',
  },
  notificationCardUnread: {
    borderColor: colors.border,
    backgroundColor: '#FFFCFA',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  notifAvatar: {
    marginRight: 10,
    flexShrink: 0,
  },
  tripInviteIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    flexShrink: 0,
    overflow: 'hidden',
  },
  unreadDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: colors.primary,
    marginRight: 8,
  },
  cardTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: colors.heading,
    flexShrink: 1,
  },
  cardTitleUnread: {
    fontWeight: '800',
  },
  cardContent: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  acceptBtn: {
    flex: 1,
    minHeight: 40,
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  acceptBtnText: {
    color: '#FFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  rejectBtn: {
    flex: 1,
    minHeight: 40,
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: '#FFEBEE',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    overflow: 'hidden',
  },
  warningText: {
    flex: 1,
    fontSize: 12.5,
    color: colors.danger,
    lineHeight: 18,
  },
  retryLink: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  rejectBtnText: {
    color: colors.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  emptyBox: {
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 28,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginTop: 24,
    overflow: 'hidden',
  },
  emptyIconWrap: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.surface,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.heading,
    marginBottom: 6,
    textAlign: 'center',
  },
  emptySub: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
    paddingHorizontal: 8,
  },
});
