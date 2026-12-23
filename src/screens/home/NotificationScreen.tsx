import React, { useState, useCallback, useRef } from 'react';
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
import { EmptyState } from '../../components/common/EmptyState';
import { Avatar } from '../../components/ui/Avatar';
import { UserProfileModal } from '../../components/common/UserProfileModal';
import type { NotificationScreenNavigationProp } from '../../types/navigation';
import tripService, { TripInvitationItem } from '../../services/api/tripService';
import friendService, { FriendRequestItem } from '../../services/api/friendService';
import notificationService, {
  NotificationItem,
  normalizeNotification,
} from '../../services/api/notificationService';
import { buildChatWsUrl } from '../../services/api/chatService';
import tokenStorage from '../../services/storage/tokenStorage';
import { decodeHtmlEntities } from '../../utils/htmlEntities';
import { isSameId } from '../../utils/idUtils';
import { useTripStore } from '../../store/useTripStore';
import { showToast } from '../../store/useToastStore';
import {
  copyOrShareErrorReport,
  getApiErrorMessage,
  showErrorAlert,
  splitDiagnosticMessage,
} from '../../utils/apiError';
import { colors } from '../../theme/colors';

type NotificationCategory = 'all' | 'community' | 'explore' | 'invitations';

const CATEGORY_TABS: Array<{
  key: NotificationCategory;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
    { key: 'all', label: 'Tất cả', icon: 'apps-outline' },
    { key: 'community', label: 'Cộng đồng', icon: 'people-outline' },
    { key: 'explore', label: 'Khám phá', icon: 'compass-outline' },
    { key: 'invitations', label: 'Lời mời', icon: 'mail-outline' },
  ];

function getNotificationCategory(type: string): Exclude<NotificationCategory, 'all'> {
  if (
    type === 'user.followed' ||
    type.startsWith('post.') ||
    type.startsWith('comment.') ||
    type.startsWith('social.')
  ) {
    return 'community';
  }
  if (type === 'trip.invitationCreated') {
    return 'invitations';
  }
  return 'explore';
}

function formatRelativeNotificationTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Vừa xong';
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} giờ trước`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay} ngày trước`;
  return new Date(ts).toLocaleDateString('vi-VN');
}

const NotificationScreen = () => {
  const navigation = useNavigation<NotificationScreenNavigationProp>();
  const fetchTrips = useTripStore((s) => s.fetchTrips);
  const myTrips = useTripStore((s) => s.trips);

  const [activeCategory, setActiveCategory] = useState<NotificationCategory>('all');
  const [tripInvitations, setTripInvitations] = useState<TripInvitationItem[]>([]);
  const [friendRequests, setFriendRequests] = useState<FriendRequestItem[]>([]);
  const [inboxItems, setInboxItems] = useState<NotificationItem[]>([]);
  const [inboxUnreadCount, setInboxUnreadCount] = useState(0);
  const [inboxHasMore, setInboxHasMore] = useState(false);
  const [inboxCursor, setInboxCursor] = useState<string | undefined>(undefined);
  const [inboxUnreadOnly, setInboxUnreadOnly] = useState(false);
  const [loadingMoreInbox, setLoadingMoreInbox] = useState(false);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const [loadWarning, setLoadWarning] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [processingIds, setProcessingIds] = useState<Set<string>>(() => new Set());
  const [profileModal, setProfileModal] = useState<{
    visible: boolean;
    userId: string | null;
    username?: string;
    displayName?: string;
    avatarUrl?: string | null;
  }>({ visible: false, userId: null });
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const unreadOnlyRef = useRef(false);
  unreadOnlyRef.current = inboxUnreadOnly;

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

  const fetchInbox = useCallback(
    async (opts: { unreadOnly?: boolean; cursor?: string; append?: boolean } = {}) => {
      const effectiveUnreadOnly = opts.unreadOnly ?? unreadOnlyRef.current;
      const res = await notificationService.listNotifications({
        limit: 20,
        cursor: opts.cursor,
        unreadOnly: effectiveUnreadOnly,
      });
      setInboxUnreadCount(res.unreadCount);
      setInboxHasMore(res.hasMore);
      setInboxCursor(res.nextCursor);
      setInboxItems((prev) => {
        if (!opts.append) {
          const prevReadMap = new Map<string, string>();
          prev.forEach((p) => {
            if (p.readAt) prevReadMap.set(p.id, p.readAt);
          });
          return res.items.map((item) => {
            const localReadAt = prevReadMap.get(item.id);
            return !item.readAt && localReadAt ? { ...item, readAt: localReadAt } : item;
          });
        }
        const seen = new Set(prev.map((p) => p.id));
        const appended = res.items.filter((i) => !seen.has(i.id));
        return [...prev, ...appended];
      });
    },
    []
  );

  const loadAllNotifications = useCallback(
    async (overrideUnreadOnly?: boolean) => {
      setLoadWarning(null);
      let firstError: unknown = null;
      try {
        const [tInvsRes, fReqsRes, inboxRes] = await Promise.allSettled([
          tripService.listMyTripInvitations(),
          friendService.getFriendRequests('in').then((r) => r.requests || []),
          fetchInbox({ unreadOnly: overrideUnreadOnly }),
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

        if (inboxRes.status === 'rejected') {
          firstError = firstError ?? inboxRes.reason;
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
    },
    [fetchInbox]
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      let ws: WebSocket | null = null;
      let wsOpenedOnce = false;
      void loadAllNotifications();

      tokenStorage
        .getAccessToken()
        .then((token) => {
          if (!active || !token) return;
          ws = new WebSocket(buildChatWsUrl('/realtime/me', token));
          ws.onopen = () => {
            if (!active) return;
            // Tránh gọi trùng GET /v1/notifications ngay lần mở đầu (chỉ refetch khi reconnect)
            if (!wsOpenedOnce) {
              wsOpenedOnce = true;
              return;
            }
            void fetchInbox().catch(() => { });
          };
          ws.onmessage = (event) => {
            if (!active) return;
            try {
              const frame = JSON.parse(event.data);
              const eventId = frame?.payload?.eventId;
              if (typeof eventId === 'string' && eventId) {
                if (seenEventIdsRef.current.has(eventId)) return;
                seenEventIdsRef.current.add(eventId);
              }
              if (frame?.type === 'notification.created' && frame?.payload?.notification) {
                const incoming = normalizeNotification(
                  frame.payload.notification as Partial<NotificationItem> & Record<string, unknown>
                );
                setInboxItems((prev) => {
                  const idx = prev.findIndex((item) => item.id === incoming.id);
                  if (idx >= 0) {
                    const existing = prev[idx];
                    const merged: NotificationItem = {
                      ...incoming,
                      readAt: existing.readAt || incoming.readAt || null,
                    };
                    const copy = [...prev];
                    copy[idx] = merged;
                    return copy;
                  }
                  if (unreadOnlyRef.current && incoming.readAt) return prev;
                  return [incoming, ...prev];
                });
                if (incoming.type === 'trip.invitationCreated') {
                  void tripService
                    .listMyTripInvitations()
                    .then((invs) => {
                      if (active) setTripInvitations(invs);
                    })
                    .catch(() => { });
                }
                void notificationService
                  .getUnreadCount()
                  .then((count) => {
                    if (active) setInboxUnreadCount(count);
                  })
                  .catch(() => { });
              } else if (frame?.type === 'notification.readUpdated' && frame?.payload?.read) {
                const readPayload = frame.payload.read as {
                  notificationId?: string;
                  all?: boolean;
                  readAt?: string;
                };
                if (readPayload.all) {
                  void fetchInbox().catch(() => { });
                } else if (readPayload.notificationId) {
                  const targetId = readPayload.notificationId;
                  const readAtVal = readPayload.readAt || new Date().toISOString();
                  setInboxItems((prev) => {
                    if (unreadOnlyRef.current) {
                      return prev.filter((item) => item.id !== targetId);
                    }
                    return prev.map((item) =>
                      item.id === targetId ? { ...item, readAt: item.readAt || readAtVal } : item
                    );
                  });
                }
                void notificationService
                  .getUnreadCount()
                  .then((count) => {
                    if (active) setInboxUnreadCount(count);
                  })
                  .catch(() => { });
              }
            } catch {
              // Bỏ qua khung không hợp lệ
            }
          };
        })
        .catch(() => {
          // Tiếp tục dùng dữ liệu HTTP
        });

      return () => {
        active = false;
        if (ws) {
          ws.close();
          ws = null;
        }
      };
    }, [loadAllNotifications, fetchInbox])
  );

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void loadAllNotifications();
  }, [loadAllNotifications]);

  const handleToggleInboxFilter = (nextUnreadOnly: boolean) => {
    if (nextUnreadOnly === inboxUnreadOnly) return;
    setInboxUnreadOnly(nextUnreadOnly);
    setInboxCursor(undefined);
    setInboxHasMore(false);
    void fetchInbox({ unreadOnly: nextUnreadOnly }).catch((err: unknown) => {
      showErrorAlert('Không thể lọc thông báo', err, 'Vui lòng thử lại sau.');
    });
  };

  const handleLoadMoreInbox = async () => {
    if (!inboxHasMore || !inboxCursor || loadingMoreInbox) return;
    setLoadingMoreInbox(true);
    try {
      await fetchInbox({ cursor: inboxCursor, append: true });
    } catch (err: unknown) {
      showErrorAlert('Không thể tải thêm thông báo', err, 'Vui lòng thử lại sau.');
    } finally {
      setLoadingMoreInbox(false);
    }
  };

  const handleMarkAllRead = async () => {
    if (markingAllRead || inboxUnreadCount <= 0) return;
    setMarkingAllRead(true);
    try {
      await notificationService.markAllRead();
      const nowIso = new Date().toISOString();
      setInboxUnreadCount(0);
      setInboxItems((prev) =>
        unreadOnlyRef.current
          ? []
          : prev.map((item) => (item.readAt ? item : { ...item, readAt: nowIso }))
      );
      showToast('Đã đánh dấu đọc tất cả');
    } catch (err: unknown) {
      showErrorAlert('Không thể đánh dấu đã đọc', err, 'Vui lòng thử lại sau.');
    } finally {
      setMarkingAllRead(false);
    }
  };

  const handlePressNotification = async (item: NotificationItem) => {
    if (!item.readAt) {
      const removedIndex = inboxItems.findIndex((n) => n.id === item.id);
      const originalItem = item;
      const nowIso = new Date().toISOString();
      const wasUnreadFilter = unreadOnlyRef.current;
      setInboxUnreadCount((c) => Math.max(0, c - 1));
      setInboxItems((prev) =>
        wasUnreadFilter
          ? prev.filter((n) => n.id !== item.id)
          : prev.map((n) => (n.id === item.id ? { ...n, readAt: nowIso } : n))
      );
      try {
        await notificationService.markRead(item.id);
      } catch {
        setInboxUnreadCount((c) => c + 1);
        setInboxItems((prev) => {
          if (wasUnreadFilter) {
            if (prev.some((n) => n.id === originalItem.id)) return prev;
            const copy = [...prev];
            const insertAt = removedIndex >= 0 ? Math.min(removedIndex, copy.length) : 0;
            copy.splice(insertAt, 0, originalItem);
            return copy;
          }
          return prev.map((n) =>
            n.id === originalItem.id ? { ...n, readAt: originalItem.readAt } : n
          );
        });
      }
    }

    const targetTripId = typeof item.data?.tripId === 'string' ? item.data.tripId : '';
    const targetUserId =
      typeof item.data?.userId === 'string'
        ? item.data.userId
        : item.actor?.id || '';

    // Tránh 404 khi bấm thông báo mời vào chuyến đi riêng tư chưa chấp nhận
    if (item.type === 'trip.invitationCreated') {
      const stillPending =
        Boolean(targetTripId) &&
        tripInvitations.some((inv) => isSameId(inv.tripId, targetTripId));
      if (stillPending) {
        setActiveCategory('invitations');
        showToast('Hãy phản hồi lời mời ở mục Lời mời chuyến đi');
        return;
      }
      if (targetTripId && myTrips.some((t) => isSameId(t.id, targetTripId))) {
        navigation.navigate('TripDetails', { tripId: targetTripId });
      } else {
        showToast('Lời mời chuyến đi này đã được xử lý');
      }
      return;
    }

    // Tránh 404 khi bấm thông báo bị từ chối chuyến đi riêng tư
    if (item.type === 'trip.joinRejected' || item.type === 'trip.invitationDeclined') {
      if (targetTripId && myTrips.some((t) => isSameId(t.id, targetTripId))) {
        navigation.navigate('TripDetails', { tripId: targetTripId });
      } else {
        showToast('Đã xem thông báo');
      }
      return;
    }

    if (item.type === 'user.followed' && targetUserId) {
      setProfileModal({
        visible: true,
        userId: targetUserId,
        username: item.actor?.username,
        displayName: item.actor?.displayName,
        avatarUrl: item.actor?.avatarUrl ?? null,
      });
      return;
    }

    if (targetTripId) {
      navigation.navigate('TripDetails', { tripId: targetTripId });
    } else if (targetUserId) {
      setProfileModal({
        visible: true,
        userId: targetUserId,
        username: item.actor?.username,
        displayName: item.actor?.displayName,
        avatarUrl: item.actor?.avatarUrl ?? null,
      });
    }
  };

  const handleRespondTripInvitation = async (inv: TripInvitationItem, action: 'accept' | 'reject') => {
    const key = `trip-${inv.tripId}`;
    addProcessing(key);
    try {
      await tripService.respondTripInvitation(inv.tripId, action);
      setTripInvitations((prev) => prev.filter((item) => item.tripId !== inv.tripId));
      // Đồng bộ đánh dấu đã đọc thông báo trip.invitationCreated tương ứng để không bị đếm trùng
      const matchingUnread = inboxItems.filter(
        (n) =>
          !n.readAt &&
          n.type === 'trip.invitationCreated' &&
          isSameId(typeof n.data?.tripId === 'string' ? n.data.tripId : '', inv.tripId)
      );
      if (matchingUnread.length > 0) {
        const nowIso = new Date().toISOString();
        const readIds = new Set(matchingUnread.map((n) => n.id));
        setInboxItems((prev) =>
          unreadOnlyRef.current
            ? prev.filter((n) => !readIds.has(n.id))
            : prev.map((n) => (readIds.has(n.id) ? { ...n, readAt: nowIso } : n))
        );
        setInboxUnreadCount((c) => Math.max(0, c - matchingUnread.length));
        await Promise.allSettled(matchingUnread.map((n) => notificationService.markRead(n.id)));
      }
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

  // Lọc bỏ các thông báo trip.invitationCreated trùng với danh sách lời mời đang chờ duyệt ở mục 1
  const pendingTripInviteIds = new Set(tripInvitations.map((inv) => inv.tripId.toLowerCase()));
  const deduplicatedInboxItems = inboxItems.filter((item) => {
    if (item.type !== 'trip.invitationCreated') return true;
    const tid = typeof item.data?.tripId === 'string' ? item.data.tripId.toLowerCase() : '';
    return !tid || !pendingTripInviteIds.has(tid);
  });
  const duplicateUnreadTripInvites = inboxItems.filter((item) => {
    if (item.readAt || item.type !== 'trip.invitationCreated') return false;
    const tid = typeof item.data?.tripId === 'string' ? item.data.tripId.toLowerCase() : '';
    return Boolean(tid && pendingTripInviteIds.has(tid));
  }).length;

  const filteredInboxItems =
    activeCategory === 'all'
      ? deduplicatedInboxItems
      : deduplicatedInboxItems.filter(
        (item) => getNotificationCategory(item.type) === activeCategory
      );

  const showTripInvites = activeCategory === 'all' || activeCategory === 'invitations';
  const showFriendReqs = activeCategory === 'all' || activeCategory === 'invitations';
  const unreadCount =
    tripInvitations.length +
    friendRequests.length +
    Math.max(0, inboxUnreadCount - duplicateUnreadTripInvites);
  const parsedLoadWarning = loadWarning ? splitDiagnosticMessage(loadWarning) : null;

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
          <Text style={styles.headerTitle} numberOfLines={1}>Thông báo</Text>
          {unreadCount > 0 ? (
            <View style={styles.headerCountBadge}>
              <Text style={styles.headerCountBadgeText} numberOfLines={1} allowFontScaling={false}>
                {unreadCount}
              </Text>
            </View>
          ) : null}
        </View>
        <View style={styles.headerRightSlot}>
          {inboxUnreadCount > 0 ? (
            <TouchableOpacity
              onPress={() => void handleMarkAllRead()}
              disabled={markingAllRead}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={styles.markAllText} numberOfLines={1} allowFontScaling={false}>
                {markingAllRead ? 'Đang xử lý' : 'Đọc tất cả'}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* Bộ lọc loại thông báo: Tất cả | Cộng đồng | Khám phá | Lời mời */}
      <View style={styles.categoryBarWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoryBarContent}
        >
          {CATEGORY_TABS.map((tab) => {
            const active = activeCategory === tab.key;
            const inviteBadge =
              tab.key === 'invitations' ? tripInvitations.length + friendRequests.length : 0;
            return (
              <TouchableOpacity
                key={tab.key}
                style={[styles.categoryPill, active && styles.categoryPillActive]}
                onPress={() => setActiveCategory(tab.key)}
                activeOpacity={0.8}
              >
                <Ionicons
                  name={tab.icon}
                  size={14}
                  color={active ? colors.textLight : colors.textSecondary}
                />
                <Text
                  style={[styles.categoryPillText, active && styles.categoryPillTextActive]}
                  numberOfLines={1}
                  allowFontScaling={false}
                >
                  {inviteBadge > 0 ? `${tab.label} (${inviteBadge})` : tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      >
        {loading ? (
          <ListLoadingState message="Đang tải thông báo..." count={3} />
        ) : null}

        {loadWarning && parsedLoadWarning ? (
          <View style={styles.warningBanner}>
            <View style={{ flex: 1 }}>
              <Text selectable style={styles.warningText}>{parsedLoadWarning.summary}</Text>
              {parsedLoadWarning.diagnostic ? (
                <Text selectable style={styles.warningDiagText}>{parsedLoadWarning.diagnostic}</Text>
              ) : null}
            </View>
            <View style={styles.warningActions}>
              <TouchableOpacity onPress={() => void loadAllNotifications()}>
                <Text style={styles.retryLink} numberOfLines={1}>Thử lại</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  void copyOrShareErrorReport('Lỗi tải thông báo', loadWarning);
                }}
              >
                <Text style={styles.retryLink} numberOfLines={1}>Sao chép lỗi</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {/* 1. Lời mời tham gia chuyến đi (GET /v1/trips/invitations) */}
        {showTripInvites && tripInvitations.length > 0 && (
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionLabel} numberOfLines={1}>Lời mời chuyến đi ({tripInvitations.length})</Text>
            {tripInvitations.map((inv) => (
              <View key={inv.tripId} style={[styles.notificationCard, styles.notificationCardUnread]}>
                <View style={styles.cardHeaderRow}>
                  <View style={styles.tripInviteIconCircle}>
                    <Ionicons name="compass-outline" size={18} color={colors.primaryDark} />
                  </View>
                  <View style={{ flex: 1 }}>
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
        {showFriendReqs && friendRequests.length > 0 && (
          <View style={styles.sectionBlock}>
            <Text style={styles.sectionLabel} numberOfLines={1}>Lời mời kết bạn ({friendRequests.length})</Text>
            {friendRequests.map((req) => (
              <View key={req.userId} style={[styles.notificationCard, styles.notificationCardUnread]}>
                <TouchableOpacity
                  style={styles.cardHeaderRow}
                  activeOpacity={0.75}
                  onPress={() =>
                    setProfileModal({
                      visible: true,
                      userId: req.userId,
                      username: req.username,
                      avatarUrl: req.avatarUrl || req.avatar || null,
                    })
                  }
                >
                  <Avatar
                    uri={req.avatarUrl || req.avatar || null}
                    name={req.username || 'R'}
                    size="sm"
                    style={styles.notifAvatar}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.cardTitle, styles.cardTitleUnread]} numberOfLines={1}>
                      @{req.username}
                    </Text>
                  </View>
                </TouchableOpacity>
                <Text style={styles.cardContent}>
                  đã gửi lời mời kết bạn cho bạn.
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

        {/* 3. Hộp thư thông báo (GET /v1/notifications) */}
        {!loading && (filteredInboxItems.length > 0 || inboxUnreadOnly) ? (
          <View style={styles.sectionBlock}>
            <View style={styles.inboxHeaderRow}>
              <Text style={styles.sectionLabel} numberOfLines={1}>
                Hoạt động gần đây
              </Text>
              <View style={styles.inboxFilterRow}>
                <TouchableOpacity
                  style={[
                    styles.inboxFilterPill,
                    !inboxUnreadOnly && styles.inboxFilterPillActive,
                  ]}
                  onPress={() => handleToggleInboxFilter(false)}
                >
                  <Text
                    style={[
                      styles.inboxFilterText,
                      !inboxUnreadOnly && styles.inboxFilterTextActive,
                    ]}
                    numberOfLines={1}
                    allowFontScaling={false}
                  >
                    Tất cả
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.inboxFilterPill,
                    inboxUnreadOnly && styles.inboxFilterPillActive,
                  ]}
                  onPress={() => handleToggleInboxFilter(true)}
                >
                  <Text
                    style={[
                      styles.inboxFilterText,
                      inboxUnreadOnly && styles.inboxFilterTextActive,
                    ]}
                    numberOfLines={1}
                    allowFontScaling={false}
                  >
                    Chưa đọc
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {filteredInboxItems.length === 0 ? (
              <EmptyState
                icon="checkmark-done-outline"
                title="Không có thông báo chưa đọc"
                message="Bạn đã xem tất cả thông báo gần đây."
                actionLabel="Xem tất cả"
                onAction={() => handleToggleInboxFilter(false)}
              />
            ) : (
              filteredInboxItems.map((item) => {
                const isUnread = !item.readAt;
                const actorName =
                  item.actor?.displayName || item.actor?.username || '';
                return (
                  <TouchableOpacity
                    key={item.id}
                    activeOpacity={0.82}
                    onPress={() => void handlePressNotification(item)}
                    style={[
                      styles.notificationCard,
                      isUnread && styles.inboxCardUnread,
                    ]}
                  >
                    <View style={styles.cardHeaderRow}>
                      {item.actor ? (
                        <Avatar
                          uri={item.actor.avatarUrl || null}
                          name={actorName || 'R'}
                          size="sm"
                          style={styles.notifAvatar}
                        />
                      ) : (
                        <View style={styles.tripInviteIconCircle}>
                          <Ionicons
                            name="notifications-outline"
                            size={17}
                            color={colors.primaryDark}
                          />
                        </View>
                      )}
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <Text
                          style={[styles.cardTitle, isUnread && styles.cardTitleUnread]}
                          numberOfLines={1}
                        >
                          {decodeHtmlEntities(item.title || 'Thông báo')}
                        </Text>
                        <Text style={styles.inboxTimeText} numberOfLines={1}>
                          {formatRelativeNotificationTime(item.createdAt)}
                        </Text>
                      </View>
                      {isUnread ? <View style={styles.unreadIndicatorDot} /> : null}
                    </View>
                    {item.body ? (
                      <Text style={styles.cardContent} numberOfLines={3}>
                        {decodeHtmlEntities(item.body)}
                      </Text>
                    ) : null}
                  </TouchableOpacity>
                );
              })
            )}

            {inboxHasMore && inboxCursor ? (
              <TouchableOpacity
                style={styles.loadMoreBtn}
                disabled={loadingMoreInbox}
                onPress={() => void handleLoadMoreInbox()}
              >
                {loadingMoreInbox ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Text
                    style={styles.loadMoreText}
                    numberOfLines={1}
                    allowFontScaling={false}
                  >
                    Tải thêm thông báo
                  </Text>
                )}
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        {!loading &&
          !(showTripInvites && tripInvitations.length > 0) &&
          !(showFriendReqs && friendRequests.length > 0) &&
          filteredInboxItems.length === 0 &&
          !inboxUnreadOnly &&
          !loadWarning && (
            <EmptyState
              icon={
                activeCategory === 'community'
                  ? 'people-outline'
                  : activeCategory === 'explore'
                    ? 'compass-outline'
                    : activeCategory === 'invitations'
                      ? 'mail-open-outline'
                      : 'notifications-outline'
              }
              title={
                activeCategory === 'community'
                  ? 'Chưa có thông báo cộng đồng'
                  : activeCategory === 'explore'
                    ? 'Chưa có thông báo khám phá'
                    : activeCategory === 'invitations'
                      ? 'Chưa có lời mời nào'
                      : 'Chưa có thông báo mới'
              }
              message={
                activeCategory === 'community'
                  ? 'Thông báo người theo dõi mới từ cộng đồng sẽ hiển thị tại đây.'
                  : activeCategory === 'explore'
                    ? 'Các cập nhật yêu cầu tham gia và chuyến đi sẽ hiển thị tại đây.'
                    : activeCategory === 'invitations'
                      ? 'Lời mời chuyến đi và lời mời kết bạn đang chờ phản hồi sẽ hiển thị tại đây.'
                      : 'Lời mời chuyến đi, lời mời kết bạn và các hoạt động liên quan sẽ hiển thị tại đây.'
              }
            />
          )}
      </ScrollView>

      <UserProfileModal
        visible={profileModal.visible}
        userId={profileModal.userId}
        fallbackUsername={profileModal.username}
        fallbackDisplayName={profileModal.displayName}
        fallbackAvatarUrl={profileModal.avatarUrl}
        onClose={() => setProfileModal({ visible: false, userId: null })}
        onFriendChanged={() => {
          void friendService
            .getFriendRequests('in')
            .then((r) => setFriendRequests(r.requests || []))
            .catch(() => { });
        }}
      />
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
    flexGrow: 1,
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
    backgroundColor: colors.card,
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
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: colors.dangerBg,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    overflow: 'hidden',
  },
  warningText: {
    fontSize: 12.5,
    color: colors.danger,
    lineHeight: 18,
  },
  warningDiagText: {
    fontSize: 11,
    color: colors.textSecondary,
    lineHeight: 16.5,
    marginTop: 4,
  },
  warningActions: {
    alignItems: 'flex-end',
    gap: 6,
    flexShrink: 0,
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
  headerRightSlot: {
    minWidth: 36,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  markAllText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  inboxHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  inboxFilterRow: {
    flexDirection: 'row',
    gap: 6,
  },
  inboxFilterPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    overflow: 'hidden',
  },
  inboxFilterPillActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  inboxFilterText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  inboxFilterTextActive: {
    color: colors.textLight,
    fontWeight: '700',
  },
  inboxCardUnread: {
    backgroundColor: colors.surface,
    borderColor: colors.primary,
  },
  inboxTimeText: {
    fontSize: 11.5,
    color: colors.textMuted,
    marginTop: 2,
  },
  unreadIndicatorDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.primary,
    flexShrink: 0,
  },
  loadMoreBtn: {
    marginTop: 4,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  loadMoreText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  categoryBarWrap: {
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  categoryBarContent: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
    alignItems: 'center',
  },
  categoryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    overflow: 'hidden',
  },
  categoryPillActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  categoryPillText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.textSecondary,
    includeFontPadding: false,
  },
  categoryPillTextActive: {
    color: colors.textLight,
    fontWeight: '700',
  },
});
