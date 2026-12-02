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
import type { NotificationScreenNavigationProp } from '../../types/navigation';
import tripService, { TripInvitationItem } from '../../services/api/tripService';
import friendService, { FriendRequestItem } from '../../services/api/friendService';
import groupService, { GroupInvitationItem } from '../../services/api/groupService';
import { useTripStore } from '../../store/useTripStore';

const C = {
  primary: '#CD8554',
  primaryDark: '#A85A32',
  heading: '#5D3A29',
  text: '#3E2723',
  sub: '#6D4C41',
  bg: '#FDFBF7',
  card: '#FFFFFF',
  border: '#E8D0BC',
  borderLight: '#F0E6DE',
  success: '#4CAF50',
};

interface NotificationItem {
  id: string;
  title: string;
  content: string;
  time: string;
  isRead: boolean;
}

const INITIAL_NOTIFICATIONS: NotificationItem[] = [
  {
    id: '1',
    title: 'Chào mừng bạn đến với Road2D',
    content: 'Chúc bạn có những chuyến đi phượt an toàn, gắn kết và đầy ắp trải nghiệm cùng đồng đội.',
    time: 'Vừa xong',
    isRead: false,
  },
  {
    id: '2',
    title: 'Sẵn sàng cho chuyến đi mới',
    content: 'Tạo lộ trình hoặc quét mã QR từ trưởng đoàn để cùng nhau lên đường khám phá.',
    time: 'Hôm nay',
    isRead: true,
  },
];

const NotificationScreen = () => {
  const navigation = useNavigation<NotificationScreenNavigationProp>();
  const fetchTrips = useTripStore((s) => s.fetchTrips);

  const [notifications, setNotifications] = useState<NotificationItem[]>(INITIAL_NOTIFICATIONS);
  const [tripInvitations, setTripInvitations] = useState<TripInvitationItem[]>([]);
  const [friendRequests, setFriendRequests] = useState<FriendRequestItem[]>([]);
  const [groupInvitations, setGroupInvitations] = useState<GroupInvitationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);

  const loadAllNotifications = useCallback(async () => {
    try {
      const [tInvs, fReqs, gInvs] = await Promise.all([
        tripService.listMyTripInvitations().catch(() => []),
        friendService.getFriendRequests('in').then((r) => r.requests || []).catch(() => []),
        groupService.listMyGroupInvitations().catch(() => []),
      ]);
      setTripInvitations(tInvs);
      setFriendRequests(fReqs);
      setGroupInvitations(gInvs);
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
    setProcessingId(`trip-${inv.tripId}`);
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
    } catch (err: any) {
      Alert.alert('Lỗi', err?.response?.data?.message || 'Không thể phản hồi lời mời chuyến đi.');
    } finally {
      setProcessingId(null);
    }
  };

  const handleRespondFriendRequest = async (req: FriendRequestItem, action: 'accept' | 'reject') => {
    setProcessingId(`friend-${req.userId}`);
    try {
      await friendService.respondFriendRequest(req.userId, action);
      setFriendRequests((prev) => prev.filter((item) => item.userId !== req.userId));
    } catch (err: any) {
      Alert.alert('Lỗi', err?.response?.data?.message || 'Không thể phản hồi lời mời kết bạn.');
    } finally {
      setProcessingId(null);
    }
  };

  const handleRespondGroupInvitation = async (inv: GroupInvitationItem, action: 'accept' | 'reject') => {
    setProcessingId(`group-${inv.groupId}`);
    try {
      await groupService.respondGroupInvitation(inv.groupId, action);
      setGroupInvitations((prev) => prev.filter((item) => item.groupId !== inv.groupId));
    } catch (err: any) {
      Alert.alert('Lỗi', err?.response?.data?.message || 'Không thể phản hồi lời mời vào nhóm.');
    } finally {
      setProcessingId(null);
    }
  };

  const handleMarkAllAsRead = () => {
    setNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })));
  };

  const unreadCount =
    notifications.filter((n) => !n.isRead).length +
    tripInvitations.length +
    friendRequests.length +
    groupInvitations.length;

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor={C.bg} />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Feather name="arrow-left" size={22} color={C.heading} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Thông báo ({unreadCount})</Text>
        {notifications.some((n) => !n.isRead) ? (
          <TouchableOpacity
            style={styles.markReadBtn}
            onPress={handleMarkAllAsRead}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={styles.markReadText}>Đã đọc hết</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 40 }} />
        )}
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[C.primary]} />
        }
      >
        {loading ? (
          <View style={{ paddingVertical: 20, alignItems: 'center' }}>
            <ActivityIndicator size="small" color={C.primary} />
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
                    style={styles.acceptBtn}
                    disabled={processingId === `trip-${inv.tripId}`}
                    onPress={() => handleRespondTripInvitation(inv, 'accept')}
                  >
                    <Text style={styles.acceptBtnText}>Chấp nhận</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.rejectBtn}
                    disabled={processingId === `trip-${inv.tripId}`}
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
                    style={styles.acceptBtn}
                    disabled={processingId === `friend-${req.userId}`}
                    onPress={() => handleRespondFriendRequest(req, 'accept')}
                  >
                    <Text style={styles.acceptBtnText}>Đồng ý kết bạn</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.rejectBtn}
                    disabled={processingId === `friend-${req.userId}`}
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
                    style={styles.acceptBtn}
                    disabled={processingId === `group-${gInv.groupId}`}
                    onPress={() => handleRespondGroupInvitation(gInv, 'accept')}
                  >
                    <Text style={styles.acceptBtnText}>Tham gia nhóm</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.rejectBtn}
                    disabled={processingId === `group-${gInv.groupId}`}
                    onPress={() => handleRespondGroupInvitation(gInv, 'reject')}
                  >
                    <Text style={styles.rejectBtnText}>Từ chối</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        )}

        {/* 4. Thông báo hệ thống */}
        <Text style={styles.sectionLabel}>Thông báo hệ thống</Text>
        {notifications.map((item) => (
          <TouchableOpacity
            key={item.id}
            style={[styles.notificationCard, !item.isRead && styles.notificationCardUnread]}
            activeOpacity={0.85}
            onPress={() => {
              setNotifications((prev) =>
                prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n))
              );
            }}
          >
            <View style={styles.cardHeaderRow}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                {!item.isRead && <View style={styles.unreadDot} />}
                <Text style={[styles.cardTitle, !item.isRead && styles.cardTitleUnread]} numberOfLines={1}>
                  {item.title}
                </Text>
              </View>
              <Text style={styles.cardTime}>{item.time}</Text>
            </View>
            <Text style={styles.cardContent}>{item.content}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
};

export default NotificationScreen;

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: C.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.borderLight,
    backgroundColor: C.card,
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
    color: C.heading,
  },
  markReadBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  markReadText: {
    fontSize: 13,
    fontWeight: '600',
    color: C.primary,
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
    color: C.sub,
    marginBottom: 10,
    letterSpacing: 0.5,
  },
  notificationCard: {
    backgroundColor: C.card,
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: C.borderLight,
    shadowColor: '#5D3A29',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1,
  },
  notificationCardUnread: {
    borderColor: C.border,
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
    backgroundColor: C.primary,
    marginRight: 8,
  },
  cardTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: C.heading,
    flexShrink: 1,
  },
  cardTitleUnread: {
    fontWeight: '800',
  },
  cardTime: {
    fontSize: 12,
    color: '#A0938C',
    marginLeft: 8,
  },
  cardContent: {
    fontSize: 13,
    color: C.sub,
    lineHeight: 18,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  acceptBtn: {
    backgroundColor: C.primary,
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
    borderColor: C.border,
  },
  rejectBtnText: {
    color: C.sub,
    fontSize: 12.5,
    fontWeight: '600',
  },
});
