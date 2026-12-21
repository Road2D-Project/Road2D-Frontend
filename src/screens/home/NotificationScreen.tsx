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
import { Feather } from '@expo/vector-icons';
import { ListLoadingState } from '../../components/common/LoadingScreen';
import type { NotificationScreenNavigationProp } from '../../types/navigation';
import tripService, { TripInvitationItem } from '../../services/api/tripService';
import friendService, { FriendRequestItem } from '../../services/api/friendService';
import groupService, { GroupInvitationItem } from '../../services/api/groupService';
import { useTripStore } from '../../store/useTripStore';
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
  const [groupInvitations, setGroupInvitations] = useState<GroupInvitationItem[]>([]);
  const [groupJoinRequests, setGroupJoinRequests] = useState<GroupInvitationItem[]>([]);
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
      const [tInvsRes, fReqsRes, gInvsRes, myGroupsRes] = await Promise.allSettled([
        tripService.listMyTripInvitations(),
        friendService.getFriendRequests('in').then((r) => r.requests || []),
        groupService.listMyGroupInvitations(),
        groupService.listMyGroups(),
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

      if (gInvsRes.status === 'fulfilled') {
        setGroupInvitations(gInvsRes.value);
      } else {
        firstError = firstError ?? gInvsRes.reason;
      }

      if (myGroupsRes.status === 'fulfilled') {
        const managedGroups = myGroupsRes.value.filter(
          (g) => g.myRole === 'owner' || g.myRole === 'admin'
        );
        if (managedGroups.length > 0) {
          const joinReqResults = await Promise.allSettled(
            managedGroups.map(async (g) => {
              const reqs = await groupService.listGroupJoinRequests(g.id);
              return reqs.map((req) => ({
                ...req,
                groupId: req.groupId || g.id,
                groupName: req.groupName || g.name,
              }));
            })
          );
          const mergedJoinReqs: GroupInvitationItem[] = [];
          for (const res of joinReqResults) {
            if (res.status === 'fulfilled') {
              mergedJoinReqs.push(...res.value);
            } else {
              firstError = firstError ?? res.reason;
            }
          }
          setGroupJoinRequests(mergedJoinReqs);
        } else {
          setGroupJoinRequests([]);
        }
      } else {
        firstError = firstError ?? myGroupsRes.reason;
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
    } catch (err: unknown) {
      showErrorAlert('Không thể phản hồi lời mời', err, 'Không thể phản hồi lời mời kết bạn.');
    } finally {
      removeProcessing(key);
    }
  };

  const handleRespondGroupInvitation = async (inv: GroupInvitationItem, action: 'accept' | 'reject') => {
    const key = `group-${inv.groupId}`;
    addProcessing(key);
    try {
      await groupService.respondGroupInvitation(inv.groupId, action);
      setGroupInvitations((prev) => prev.filter((item) => item.groupId !== inv.groupId));
    } catch (err: unknown) {
      showErrorAlert('Không thể phản hồi lời mời', err, 'Không thể phản hồi lời mời vào nhóm.');
    } finally {
      removeProcessing(key);
    }
  };

  const handleRespondGroupJoinRequest = async (req: GroupInvitationItem, action: 'accept' | 'reject') => {
    const key = `joinreq-${req.groupId}-${req.userId}`;
    addProcessing(key);
    try {
      await groupService.respondGroupJoinRequest(req.groupId, req.userId, action);
      setGroupJoinRequests((prev) =>
        prev.filter((item) => !(item.groupId === req.groupId && item.userId === req.userId))
      );
    } catch (err: unknown) {
      showErrorAlert('Không thể xử lý yêu cầu', err, 'Không thể xử lý yêu cầu tham gia nhóm.');
    } finally {
      removeProcessing(key);
    }
  };

  const unreadCount =
    tripInvitations.length +
    friendRequests.length +
    groupInvitations.length +
    groupJoinRequests.length;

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
        <Text style={styles.headerTitle}>Thông báo ({unreadCount})</Text>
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
                  <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                    <View style={styles.unreadDot} />
                    <Text style={[styles.cardTitle, styles.cardTitleUnread]} numberOfLines={1}>
                      Lời mời chuyến đi: {inv.tripName || 'Hành trình Road2D'}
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
                      <Text style={styles.acceptBtnText}>Chấp nhận</Text>
                    )}
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.rejectBtn, isBusy(`trip-${inv.tripId}`) && { opacity: 0.6 }]}
                    disabled={isBusy(`trip-${inv.tripId}`)}
                    onPress={() => handleRespondTripInvitation(inv, 'reject')}
                  >
                    <Text style={styles.rejectBtnText}>Từ chối</Text>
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
                      <Text style={styles.acceptBtnText}>Đồng ý kết bạn</Text>
                    )}
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.rejectBtn, isBusy(`friend-${req.userId}`) && { opacity: 0.6 }]}
                    disabled={isBusy(`friend-${req.userId}`)}
                    onPress={() => handleRespondFriendRequest(req, 'reject')}
                  >
                    <Text style={styles.rejectBtnText}>Từ chối</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        )}

        {/* 3. Lời mời vào hội nhóm (GET /v1/groups/invitations) */}
        {groupInvitations.length > 0 && (
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionLabel}>Lời mời hội nhóm ({groupInvitations.length})</Text>
            {groupInvitations.map((gInv) => (
              <View key={gInv.groupId} style={[styles.notificationCard, styles.notificationCardUnread]}>
                <View style={styles.cardHeaderRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                    <View style={styles.unreadDot} />
                    <Text style={[styles.cardTitle, styles.cardTitleUnread]} numberOfLines={1}>
                      Hội nhóm: {gInv.groupName}
                    </Text>
                  </View>
                </View>
                <Text style={styles.cardContent}>
                  @{gInv.invitorName || 'Quản trị viên'} đã mời bạn tham gia hội nhóm.
                </Text>
                <View style={styles.actionRow}>
                  <TouchableOpacity
                    style={[styles.acceptBtn, isBusy(`group-${gInv.groupId}`) && { opacity: 0.6 }]}
                    disabled={isBusy(`group-${gInv.groupId}`)}
                    onPress={() => handleRespondGroupInvitation(gInv, 'accept')}
                  >
                    {isBusy(`group-${gInv.groupId}`) ? (
                      <ActivityIndicator size="small" color="#FFF" />
                    ) : (
                      <Text style={styles.acceptBtnText}>Tham gia nhóm</Text>
                    )}
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.rejectBtn, isBusy(`group-${gInv.groupId}`) && { opacity: 0.6 }]}
                    disabled={isBusy(`group-${gInv.groupId}`)}
                    onPress={() => handleRespondGroupInvitation(gInv, 'reject')}
                  >
                    <Text style={styles.rejectBtnText}>Từ chối</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        )}

        {/* 4. Yêu cầu xin vào nhóm cần duyệt (GET /v1/groups/:groupId/join-requests) */}
        {groupJoinRequests.length > 0 && (
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionLabel}>
              Yêu cầu xin vào nhóm ({groupJoinRequests.length})
            </Text>
            {groupJoinRequests.map((req) => {
              const key = `joinreq-${req.groupId}-${req.userId}`;
              return (
                <View key={key} style={[styles.notificationCard, styles.notificationCardUnread]}>
                  <View style={styles.cardHeaderRow}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                      <View style={styles.unreadDot} />
                      <Text style={[styles.cardTitle, styles.cardTitleUnread]} numberOfLines={1}>
                        @{req.userName} xin vào {req.groupName || 'hội nhóm'}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.cardContent}>
                    Thành viên này đang chờ bạn duyệt tham gia nhóm "{req.groupName || 'Hội nhóm Road2D'}".
                  </Text>
                  {req.message?.trim() ? (
                    <Text
                      style={[
                        styles.cardContent,
                        {
                          marginTop: 6,
                          fontStyle: 'italic',
                          backgroundColor: colors.surface,
                          padding: 8,
                          borderRadius: 8,
                          overflow: 'hidden',
                        },
                      ]}
                    >
                      {`Lời nhắn: "${req.message.trim()}"`}
                    </Text>
                  ) : null}
                  <View style={styles.actionRow}>
                    <TouchableOpacity
                      style={[styles.acceptBtn, isBusy(key) && { opacity: 0.6 }]}
                      disabled={isBusy(key)}
                      onPress={() => handleRespondGroupJoinRequest(req, 'accept')}
                    >
                      {isBusy(key) ? (
                        <ActivityIndicator size="small" color="#FFF" />
                      ) : (
                        <Text style={styles.acceptBtnText}>Duyệt vào nhóm</Text>
                      )}
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.rejectBtn, isBusy(key) && { opacity: 0.6 }]}
                      disabled={isBusy(key)}
                      onPress={() => handleRespondGroupJoinRequest(req, 'reject')}
                    >
                      <Text style={styles.rejectBtnText}>Từ chối</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {!loading && unreadCount === 0 && !loadWarning && (
          <View style={styles.emptyBox}>
            <View style={styles.emptyIconWrap}>
              <Feather name="bell" size={30} color={colors.primary} />
            </View>
            <Text style={styles.emptyTitle}>Chưa có thông báo mới</Text>
            <Text style={styles.emptySub}>
              Lời mời chuyến đi, lời mời kết bạn và yêu cầu hội nhóm sẽ hiển thị tại đây.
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
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  acceptBtnText: {
    color: '#FFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  rejectBtn: {
    backgroundColor: '#FAF5EE',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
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
