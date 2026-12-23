import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  RefreshControl,
  StatusBar,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather, Ionicons } from '@expo/vector-icons';
import { ListLoadingState } from '../../components/common/LoadingScreen';
import { AppToast } from '../../components/common/AppToast';
import { EmptyState } from '../../components/common/EmptyState';
import { Avatar } from '../../components/ui/Avatar';
import { UserProfileModal } from '../../components/common/UserProfileModal';
import { showToast } from '../../store/useToastStore';
import { isSameId } from '../../utils/idUtils';
import { useNavigation, useRoute, useFocusEffect } from '@react-navigation/native';
import type { FriendsScreenNavigationProp, FriendsRouteProp } from '../../types/navigation';
import friendService, {
  FriendItem,
  FriendRequestItem,
  FriendSearchHit,
} from '../../services/api/friendService';
import { colors } from '../../theme/colors';
import {
  copyOrShareErrorReport,
  getApiErrorMessage,
  getApiStatus,
} from '../../utils/apiError';

function utf8ByteLength(str: string): number {
  return encodeURIComponent(str).replace(/%[A-F\d]{2}/g, 'U').length;
}

const C = {
  primary: colors.primary,
  primaryDark: colors.primaryDark,
  heading: colors.heading,
  text: colors.textPrimary,
  sub: colors.textSecondary,
  bg: colors.background,
  card: colors.card,
  border: colors.border,
  borderLight: colors.borderLight,
  success: colors.success,
  warning: colors.warning,
  danger: colors.danger,
  dangerBg: colors.dangerBg,
};

type FriendTab = 'friends' | 'requests' | 'search';

const FriendsScreen = () => {
  const navigation = useNavigation<FriendsScreenNavigationProp>();
  const route = useRoute<FriendsRouteProp>();

  const [activeTab, setActiveTab] = useState<FriendTab>(route.params?.initialTab || 'friends');
  const [requestBox, setRequestBox] = useState<'in' | 'out'>('in');

  useEffect(() => {
    if (route.params?.initialTab) {
      setActiveTab(route.params.initialTab);
    }
  }, [route.params?.initialTab]);

  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [totalFriendsCount, setTotalFriendsCount] = useState(0);
  const [friendFilter, setFriendFilter] = useState('');
  const [isFilteringFriends, setIsFilteringFriends] = useState(false);
  const [friendFilterError, setFriendFilterError] = useState<string | null>(null);
  const [incomingReqs, setIncomingReqs] = useState<FriendRequestItem[]>([]);
  const [outgoingReqs, setOutgoingReqs] = useState<FriendRequestItem[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<FriendSearchHit[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionBusyKey, setActionBusyKey] = useState<string | null>(null);

  // Xem hồ sơ người dùng (dùng chung UserProfileModal)
  const [viewingUser, setViewingUser] = useState<{
    visible: boolean;
    userId: string | null;
    username?: string;
    avatarUrl?: string | null;
  }>({ visible: false, userId: null });

  // Modal xác nhận & thông báo
  const [confirmModal, setConfirmModal] = useState<{
    visible: boolean;
    type: 'danger' | 'success' | 'notice';
    title: string;
    message: string;
    confirmText: string;
    onConfirm?: () => void;
  }>({
    visible: false,
    type: 'notice',
    title: '',
    message: '',
    confirmText: 'Đồng ý',
  });

  const [loadError, setLoadError] = useState<string | null>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchReqIdRef = useRef(0);
  const friendSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const friendSearchReqIdRef = useRef(0);
  const friendFilterRef = useRef('');
  friendFilterRef.current = friendFilter;

  useEffect(() => {
    return () => {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
      }
      if (friendSearchTimerRef.current) {
        clearTimeout(friendSearchTimerRef.current);
      }
    };
  }, []);

  const loadAllFriendData = useCallback(async () => {
    setLoadError(null);
    setFriendFilterError(null);
    try {
      const q = friendFilterRef.current.trim();
      const [friendRes, allFriendRes, inRes, outRes] = await Promise.all([
        friendService.getFriends(q || undefined),
        q ? friendService.getFriends() : Promise.resolve(null),
        friendService.getFriendRequests('in'),
        friendService.getFriendRequests('out'),
      ]);
      setFriends(friendRes.friends || []);
      setTotalFriendsCount(
        allFriendRes ? allFriendRes.count ?? allFriendRes.friends.length : friendRes.count ?? friendRes.friends.length
      );
      setIncomingReqs(inRes.requests || []);
      setOutgoingReqs(outRes.requests || []);
    } catch (err: unknown) {
      setLoadError(getApiErrorMessage(err, 'Không thể tải danh sách bạn bè.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadAllFriendData();
    }, [loadAllFriendData])
  );

  const handleFilterFriends = useCallback((q: string) => {
    setFriendFilter(q);
    setFriendFilterError(null);
    if (friendSearchTimerRef.current) {
      clearTimeout(friendSearchTimerRef.current);
      friendSearchTimerRef.current = null;
    }
    const trimmed = q.trim();
    const reqId = ++friendSearchReqIdRef.current;
    setIsFilteringFriends(true);
    friendSearchTimerRef.current = setTimeout(async () => {
      try {
        const res = await friendService.getFriends(trimmed || undefined);
        if (reqId !== friendSearchReqIdRef.current) return;
        setFriends(res.friends || []);
        if (!trimmed) {
          setTotalFriendsCount(res.count ?? res.friends.length);
        }
      } catch (err: unknown) {
        if (reqId !== friendSearchReqIdRef.current) return;
        setFriends([]);
        setFriendFilterError(getApiErrorMessage(err, 'Không thể tìm bạn bè lúc này.'));
      } finally {
        if (reqId === friendSearchReqIdRef.current) {
          setIsFilteringFriends(false);
        }
      }
    }, 320);
  }, []);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void loadAllFriendData();
  }, [loadAllFriendData]);

  const handleSearchUsers = useCallback((q: string) => {
    setSearchQuery(q);
    setSearchError(null);
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = null;
    }

    const trimmed = q.trim();
    const reqId = ++searchReqIdRef.current;

    if (!trimmed) {
      setIsSearching(false);
      setSearchResults([]);
      return;
    }

    // BE kiểm tra len(query) <= 64 theo UTF-8 bytes
    if (utf8ByteLength(trimmed) > 64) {
      setIsSearching(false);
      setSearchResults([]);
      setSearchError('Từ khoá tìm kiếm quá dài (tối đa 64 byte UTF-8). Hãy rút gọn từ khoá.');
      return;
    }

    setIsSearching(true);
    searchTimerRef.current = setTimeout(async () => {
      try {
        const res = await friendService.searchUsers(trimmed);
        if (reqId !== searchReqIdRef.current) return;
        setSearchResults(res.users || []);
      } catch (err: unknown) {
        if (reqId !== searchReqIdRef.current) return;
        setSearchResults([]);
        setSearchError(getApiErrorMessage(err, 'Không thể tìm kiếm người dùng.'));
      } finally {
        if (reqId === searchReqIdRef.current) {
          setIsSearching(false);
        }
      }
    }, 350);
  }, []);

  const refreshSearchSilently = useCallback(async () => {
    const trimmed = searchQuery.trim();
    if (!trimmed || utf8ByteLength(trimmed) > 64) return;
    const reqId = ++searchReqIdRef.current;
    try {
      const res = await friendService.searchUsers(trimmed);
      if (reqId !== searchReqIdRef.current) return;
      setSearchResults(res.users || []);
      setSearchError(null);
    } catch {
      // Giữ kết quả hiện tại nếu lần đồng bộ lại gặp lỗi tạm thời
    }
  }, [searchQuery]);

  const handleOpenUserProfile = (userId: string, fallbackUsername: string, fallbackAvatar?: string | null) => {
    setViewingUser({
      visible: true,
      userId,
      username: fallbackUsername,
      avatarUrl: fallbackAvatar ?? null,
    });
  };

  const handleSendRequest = async (targetUser: FriendSearchHit) => {
    setActionBusyKey(`send:${targetUser.userId}`);
    try {
      const res = await friendService.sendFriendRequest(targetUser.userId);
      const nextRelation = res?.status === 'accepted' ? 'friends' : 'outgoing';
      setSearchResults((prev) =>
        prev.map((u) => (u.userId === targetUser.userId ? { ...u, relation: nextRelation } : u))
      );
      await loadAllFriendData();
      showToast(nextRelation === 'friends' ? 'Đã trở thành bạn bè' : 'Đã gửi lời mời kết bạn');
    } catch (err: unknown) {
      if (getApiStatus(err) === 409) {
        await Promise.all([loadAllFriendData(), refreshSearchSilently()]);
      }
      setConfirmModal({
        visible: true,
        type: 'danger',
        title: 'Không thể gửi lời mời',
        message: getApiErrorMessage(err, 'Đã có lỗi xảy ra khi gửi lời mời kết bạn.'),
        confirmText: 'Đóng',
      });
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleRespondRequest = async (req: FriendRequestItem, action: 'accept' | 'reject') => {
    setActionBusyKey(`${action}:${req.userId}`);
    try {
      await friendService.respondFriendRequest(req.userId, action);
      setIncomingReqs((prev) => prev.filter((r) => r.userId !== req.userId));
      setSearchResults((prev) =>
        prev.map((u) =>
          u.userId === req.userId
            ? { ...u, relation: action === 'accept' ? 'friends' : 'none' }
            : u
        )
      );
      await loadAllFriendData();
      showToast(action === 'accept' ? 'Đã chấp nhận lời mời kết bạn' : 'Đã từ chối lời mời');
    } catch (err: unknown) {
      if (getApiStatus(err) === 409) {
        await Promise.all([loadAllFriendData(), refreshSearchSilently()]);
      }
      setConfirmModal({
        visible: true,
        type: 'danger',
        title: 'Lỗi xử lý',
        message: getApiErrorMessage(err, 'Không thể phản hồi lời mời kết bạn.'),
        confirmText: 'Đóng',
      });
    } finally {
      setActionBusyKey(null);
    }
  };

  const handleCancelRequest = async (userId: string) => {
    setActionBusyKey(`cancel:${userId}`);
    try {
      await friendService.cancelFriendRequest(userId);
      setOutgoingReqs((prev) => prev.filter((r) => r.userId !== userId));
      setSearchResults((prev) =>
        prev.map((u) => (u.userId === userId ? { ...u, relation: 'none' } : u))
      );
      showToast('Đã thu hồi lời mời kết bạn');
    } catch (err: unknown) {
      if (getApiStatus(err) === 404 || getApiStatus(err) === 409) {
        await Promise.all([loadAllFriendData(), refreshSearchSilently()]);
      }
      setConfirmModal({
        visible: true,
        type: 'danger',
        title: 'Lỗi',
        message: getApiErrorMessage(err, 'Không thể huỷ lời mời đã gửi.'),
        confirmText: 'Đóng',
      });
    } finally {
      setActionBusyKey(null);
    }
  };

  const triggerUnfriendConfirm = (friend: FriendItem) => {
    setConfirmModal({
      visible: true,
      type: 'danger',
      title: 'Huỷ kết bạn',
      message: `Bạn có chắc chắn muốn huỷ kết bạn với @${friend.username} không?`,
      confirmText: 'Huỷ kết bạn',
      onConfirm: async () => {
        setConfirmModal((prev) => ({ ...prev, visible: false }));
        setActionBusyKey(`unfriend:${friend.userId}`);
        try {
          await friendService.unfriend(friend.userId);
          setFriends((prev) => prev.filter((f) => f.userId !== friend.userId));
          setTotalFriendsCount((c) => Math.max(0, c - 1));
          setSearchResults((prev) =>
            prev.map((u) => (u.userId === friend.userId ? { ...u, relation: 'none' } : u))
          );
          showToast('Đã huỷ kết bạn');
        } catch (err: unknown) {
          if (getApiStatus(err) === 404) {
            await loadAllFriendData();
          }
          setConfirmModal({
            visible: true,
            type: 'danger',
            title: 'Lỗi',
            message: getApiErrorMessage(err, 'Không thể huỷ kết bạn.'),
            confirmText: 'Đóng',
          });
        } finally {
          setActionBusyKey(null);
        }
      },
    });
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Feather name="arrow-left" size={22} color={C.heading} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Bạn bè</Text>
        <View style={{ width: 36 }} />
      </View>

      {/* Tabs */}
      <View style={styles.tabsRow}>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'friends' && styles.tabBtnActive]}
          onPress={() => setActiveTab('friends')}
        >
          <Text
            style={[styles.tabBtnText, activeTab === 'friends' && styles.tabBtnTextActive]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
          >
            Bạn bè ({totalFriendsCount})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'requests' && styles.tabBtnActive]}
          onPress={() => setActiveTab('requests')}
        >
          <Text
            style={[styles.tabBtnText, activeTab === 'requests' && styles.tabBtnTextActive]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
          >
            Lời mời ({incomingReqs.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'search' && styles.tabBtnActive]}
          onPress={() => setActiveTab('search')}
        >
          <Text
            style={[styles.tabBtnText, activeTab === 'search' && styles.tabBtnTextActive]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
          >
            Tìm bạn
          </Text>
        </TouchableOpacity>
      </View>

      {/* Tab 1: Danh sách bạn bè */}
      {activeTab === 'friends' && (
        <>
          <View style={styles.searchBar}>
            <Feather name="search" size={18} color={C.primary} />
            <TextInput
              style={styles.searchInput}
              placeholder="Tìm bạn bè theo tên tài khoản..."
              placeholderTextColor={colors.textMuted}
              value={friendFilter}
              onChangeText={handleFilterFriends}
            />
            {isFilteringFriends ? (
              <ActivityIndicator size="small" color={C.primary} />
            ) : friendFilter.length > 0 ? (
              <TouchableOpacity onPress={() => handleFilterFriends('')}>
                <Ionicons name="close-circle" size={18} color={colors.textMuted} />
              </TouchableOpacity>
            ) : null}
          </View>

          <ScrollView
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                tintColor={C.primary}
                colors={[C.primary]}
              />
            }
          >
            {loading ? (
              <ListLoadingState message="Đang tải danh sách bạn bè..." count={3} />
            ) : loadError ? (
              <EmptyState
                icon="alert-circle-outline"
                title="Lỗi kết nối"
                message={loadError}
                actionLabel="Thử lại"
                onAction={() => {
                  setLoading(true);
                  loadAllFriendData();
                }}
              />
            ) : friendFilterError ? (
              <EmptyState
                icon="alert-circle-outline"
                title="Không thể tìm bạn bè"
                message={friendFilterError}
                actionLabel="Thử lại"
                onAction={() => handleFilterFriends(friendFilter)}
              />
            ) : friends.length === 0 ? (
              <EmptyState
                icon="people-outline"
                title={friendFilter.trim() ? 'Không tìm thấy bạn bè' : 'Chưa có bạn bè nào'}
                message={
                  friendFilter.trim()
                    ? `Không có ai khớp với từ khoá "${friendFilter}".`
                    : 'Hãy chuyển sang tab Tìm bạn để kết nối với đồng đội trên Road2D.'
                }
              />
            ) : (
              friends.map((f) => (
                <View key={f.userId} style={styles.itemCard}>
                  <TouchableOpacity
                    style={styles.itemLeft}
                    onPress={() => handleOpenUserProfile(f.userId, f.username, f.avatar)}
                  >
                    <Avatar uri={f.avatar || null} name={f.username} size="md" style={styles.avatar} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.username} numberOfLines={1}>
                        @{f.username}
                      </Text>
                      <Text style={styles.subText} numberOfLines={1}>
                        Bạn bè
                      </Text>
                    </View>
                  </TouchableOpacity>

                  <View style={styles.actionGroup}>
                    <TouchableOpacity
                      style={styles.chatMiniBtn}
                      onPress={() => navigation.navigate('CreateTrip', { initialMembers: [f] })}
                      accessibilityLabel="Mời đi cùng"
                    >
                      <Ionicons name="compass-outline" size={16} color={C.primary} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.unfriendBtn}
                      disabled={actionBusyKey === `unfriend:${f.userId}`}
                      onPress={() => triggerUnfriendConfirm(f)}
                    >
                      {actionBusyKey === `unfriend:${f.userId}` ? (
                        <ActivityIndicator size="small" color={C.danger} />
                      ) : (
                        <Ionicons name="person-remove-outline" size={16} color={C.danger} />
                      )}
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}
          </ScrollView>
        </>
      )}

      {/* Tab 2: Lời mời kết bạn (Đã nhận / Đã gửi) */}
      {activeTab === 'requests' && (
        <>
          <View style={styles.subTabsRow}>
            <TouchableOpacity
              style={[styles.subTabBtn, requestBox === 'in' && styles.subTabBtnActive]}
              onPress={() => setRequestBox('in')}
            >
              <Text style={[styles.subTabText, requestBox === 'in' && styles.subTabTextActive]}>
                Đã nhận ({incomingReqs.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.subTabBtn, requestBox === 'out' && styles.subTabBtnActive]}
              onPress={() => setRequestBox('out')}
            >
              <Text style={[styles.subTabText, requestBox === 'out' && styles.subTabTextActive]}>
                Đã gửi ({outgoingReqs.length})
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                tintColor={C.primary}
                colors={[C.primary]}
              />
            }
          >
            {loading ? (
              <ListLoadingState message="Đang tải lời mời kết bạn..." count={3} />
            ) : loadError ? (
              <EmptyState
                icon="alert-circle-outline"
                title="Lỗi kết nối"
                message={loadError}
                actionLabel="Thử lại"
                onAction={() => {
                  setLoading(true);
                  loadAllFriendData();
                }}
              />
            ) : requestBox === 'in' ? (
              incomingReqs.length === 0 ? (
                <EmptyState
                  icon="mail-open-outline"
                  title="Không có lời mời kết bạn"
                  message="Hiện tại bạn không có lời mời kết bạn nào đang chờ duyệt."
                />
              ) : (
                incomingReqs.map((req) => (
                  <View key={req.userId} style={styles.itemCard}>
                    <TouchableOpacity
                      style={styles.itemLeft}
                      onPress={() => handleOpenUserProfile(req.userId, req.username, req.avatar)}
                    >
                      <Avatar uri={req.avatar || null} name={req.username} size="md" style={styles.avatar} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.username} numberOfLines={1}>
                          @{req.username}
                        </Text>
                        <Text style={styles.subText}>Muốn kết bạn với bạn</Text>
                      </View>
                    </TouchableOpacity>
                    <View style={styles.actionGroup}>
                      <TouchableOpacity
                        style={[
                          styles.acceptBtn,
                          (actionBusyKey === `accept:${req.userId}` || actionBusyKey === `reject:${req.userId}`) && { opacity: 0.6 },
                        ]}
                        disabled={Boolean(actionBusyKey)}
                        onPress={() => handleRespondRequest(req, 'accept')}
                      >
                        {actionBusyKey === `accept:${req.userId}` ? (
                          <ActivityIndicator size="small" color="#FFF" />
                        ) : (
                          <Text style={styles.acceptBtnText}>Chấp nhận</Text>
                        )}
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          styles.rejectBtn,
                          (actionBusyKey === `accept:${req.userId}` || actionBusyKey === `reject:${req.userId}`) && { opacity: 0.6 },
                        ]}
                        disabled={Boolean(actionBusyKey)}
                        onPress={() => handleRespondRequest(req, 'reject')}
                      >
                        {actionBusyKey === `reject:${req.userId}` ? (
                          <ActivityIndicator size="small" color={C.sub} />
                        ) : (
                          <Text style={styles.rejectBtnText}>Từ chối</Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )
            ) : outgoingReqs.length === 0 ? (
              <EmptyState
                icon="paper-plane-outline"
                title="Chưa gửi lời mời nào"
                message="Các lời mời kết bạn bạn đã gửi sẽ hiển thị tại đây."
              />
            ) : (
              outgoingReqs.map((req) => (
                <View key={req.userId} style={styles.itemCard}>
                  <TouchableOpacity
                    style={styles.itemLeft}
                    onPress={() => handleOpenUserProfile(req.userId, req.username, req.avatar)}
                  >
                    <Avatar uri={req.avatar || null} name={req.username} size="md" style={styles.avatar} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.username} numberOfLines={1}>
                        @{req.username}
                      </Text>
                      <Text style={styles.subText}>Đang chờ phản hồi</Text>
                    </View>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.rejectBtn, actionBusyKey === `cancel:${req.userId}` && { opacity: 0.6 }]}
                    disabled={actionBusyKey === `cancel:${req.userId}`}
                    onPress={() => handleCancelRequest(req.userId)}
                  >
                    {actionBusyKey === `cancel:${req.userId}` ? (
                      <ActivityIndicator size="small" color={C.sub} />
                    ) : (
                      <Text style={styles.rejectBtnText}>Huỷ lời mời</Text>
                    )}
                  </TouchableOpacity>
                </View>
              ))
            )}
          </ScrollView>
        </>
      )}

      {/* Tab 3: Tìm kiếm người dùng */}
      {activeTab === 'search' && (
        <>
          <View style={styles.searchBar}>
            <Feather name="search" size={18} color={C.primary} />
            <TextInput
              style={styles.searchInput}
              placeholder="Nhập tên tài khoản hoặc đủ số điện thoại..."
              placeholderTextColor={colors.textMuted}
              value={searchQuery}
              onChangeText={handleSearchUsers}
              maxLength={64}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {isSearching ? (
              <ActivityIndicator size="small" color={C.primary} />
            ) : searchQuery.length > 0 ? (
              <TouchableOpacity onPress={() => handleSearchUsers('')}>
                <Ionicons name="close-circle" size={18} color={colors.textMuted} />
              </TouchableOpacity>
            ) : null}
          </View>

          <ScrollView
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            {!searchQuery.trim() ? (
              <EmptyState
                icon="search-outline"
                title="Tìm kiếm đồng đội"
                message="Nhập tên tài khoản của bạn bè để tìm kiếm và gửi lời mời kết bạn."
              />
            ) : searchError && !isSearching ? (
              <EmptyState
                icon="alert-circle-outline"
                title="Không thể tìm kiếm"
                message={searchError}
                actionLabel="Thử lại"
                onAction={() => handleSearchUsers(searchQuery)}
              />
            ) : searchResults.length === 0 && !isSearching ? (
              <EmptyState
                icon="person-outline"
                title="Không tìm thấy người dùng"
                message={`Không có tài khoản nào khớp với từ khoá "${searchQuery}".`}
              />
            ) : (
              searchResults.map((hit) => (
                <View key={hit.userId} style={styles.itemCard}>
                  <TouchableOpacity
                    style={styles.itemLeft}
                    onPress={() => handleOpenUserProfile(hit.userId, hit.username, hit.avatar)}
                  >
                    <Avatar uri={hit.avatar || null} name={hit.username} size="md" style={styles.avatar} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.username} numberOfLines={1}>
                        @{hit.username}
                      </Text>
                      <Text style={styles.subText}>
                        {hit.relation === 'friends'
                          ? 'Đã là bạn bè'
                          : hit.relation === 'outgoing'
                            ? 'Đã gửi lời mời'
                            : hit.relation === 'incoming'
                              ? 'Đang gửi lời mời cho bạn'
                              : 'Người dùng Road2D'}
                      </Text>
                    </View>
                  </TouchableOpacity>

                  {hit.relation === 'friends' ? (
                    <View style={styles.friendBadge}>
                      <Text style={styles.friendBadgeText}>Bạn bè</Text>
                    </View>
                  ) : hit.relation === 'outgoing' ? (
                    <TouchableOpacity
                      style={[styles.rejectBtn, actionBusyKey === `cancel:${hit.userId}` && { opacity: 0.65 }]}
                      disabled={actionBusyKey === `cancel:${hit.userId}`}
                      onPress={() => handleCancelRequest(hit.userId)}
                    >
                      {actionBusyKey === `cancel:${hit.userId}` ? (
                        <ActivityIndicator size="small" color={C.primary} />
                      ) : (
                        <Text style={styles.rejectBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                          Huỷ gửi
                        </Text>
                      )}
                    </TouchableOpacity>
                  ) : hit.relation === 'incoming' ? (
                    <View style={styles.actionGroup}>
                      <TouchableOpacity
                        style={[
                          styles.acceptBtn,
                          (actionBusyKey === `accept:${hit.userId}` || actionBusyKey === `reject:${hit.userId}`) && { opacity: 0.65 },
                        ]}
                        disabled={Boolean(actionBusyKey)}
                        onPress={() =>
                          handleRespondRequest(
                            { userId: hit.userId, username: hit.username, status: 'pending' },
                            'accept'
                          )
                        }
                      >
                        {actionBusyKey === `accept:${hit.userId}` ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <Text style={styles.acceptBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                            Chấp nhận
                          </Text>
                        )}
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[
                          styles.rejectBtn,
                          (actionBusyKey === `accept:${hit.userId}` || actionBusyKey === `reject:${hit.userId}`) && { opacity: 0.65 },
                        ]}
                        disabled={Boolean(actionBusyKey)}
                        onPress={() =>
                          handleRespondRequest(
                            { userId: hit.userId, username: hit.username, status: 'pending' },
                            'reject'
                          )
                        }
                      >
                        {actionBusyKey === `reject:${hit.userId}` ? (
                          <ActivityIndicator size="small" color={C.sub} />
                        ) : (
                          <Text style={styles.rejectBtnText}>Từ chối</Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <TouchableOpacity
                      style={[styles.acceptBtn, actionBusyKey === `send:${hit.userId}` && { opacity: 0.65 }]}
                      disabled={actionBusyKey === `send:${hit.userId}`}
                      onPress={() => handleSendRequest(hit)}
                    >
                      {actionBusyKey === `send:${hit.userId}` ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.acceptBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                          Kết bạn
                        </Text>
                      )}
                    </TouchableOpacity>
                  )}
                </View>
              ))
            )}
          </ScrollView>
        </>
      )}

      {/* Modal xem hồ sơ người dùng (dùng chung UserProfileModal) */}
      <UserProfileModal
        visible={viewingUser.visible}
        userId={viewingUser.userId}
        fallbackUsername={viewingUser.username}
        fallbackAvatarUrl={viewingUser.avatarUrl}
        onClose={() => setViewingUser({ visible: false, userId: null })}
        onFriendChanged={(uid, relation) => {
          setSearchResults((prev) =>
            prev.map((u) => (isSameId(u.userId, uid) ? { ...u, relation } : u))
          );
          void loadAllFriendData();
        }}
      />

      {/* Modal xác nhận */}
      <Modal
        visible={confirmModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmModal((prev) => ({ ...prev, visible: false }))}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <Text style={styles.modalTitle}>{confirmModal.title}</Text>
            <Text selectable style={styles.modalMessage}>{confirmModal.message}</Text>
            <View style={{ width: '100%', gap: 10, marginTop: 12 }}>
              {!confirmModal.onConfirm && confirmModal.type === 'danger' && (
                <TouchableOpacity
                  style={styles.modalSecondaryBtn}
                  onPress={() => {
                    void copyOrShareErrorReport(confirmModal.title, confirmModal.message);
                  }}
                >
                  <Text style={styles.modalSecondaryBtnText}>Sao chép / Gửi lỗi</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[
                  styles.modalPrimaryBtn,
                  confirmModal.type === 'danger' && { backgroundColor: C.danger },
                ]}
                onPress={() => {
                  if (confirmModal.onConfirm) {
                    confirmModal.onConfirm();
                  } else {
                    setConfirmModal((prev) => ({ ...prev, visible: false }));
                  }
                }}
              >
                <Text style={styles.modalPrimaryBtnText}>{confirmModal.confirmText}</Text>
              </TouchableOpacity>
              {confirmModal.onConfirm && (
                <TouchableOpacity
                  style={styles.modalSecondaryBtn}
                  onPress={() => setConfirmModal((prev) => ({ ...prev, visible: false }))}
                >
                  <Text style={styles.modalSecondaryBtnText}>Huỷ</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

export default FriendsScreen;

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
  tabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    marginTop: 12,
    marginBottom: 8,
    gap: 8,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 12,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.borderLight,
    alignItems: 'center',
    overflow: 'hidden',
  },
  tabBtnActive: {
    backgroundColor: C.primary,
    borderColor: C.primary,
  },
  tabBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: C.sub,
  },
  tabBtnTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  subTabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    marginBottom: 8,
    gap: 10,
  },
  subTabBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#FAF5EE',
    borderWidth: 1,
    borderColor: C.borderLight,
  },
  subTabBtnActive: {
    backgroundColor: C.heading,
    borderColor: C.heading,
  },
  subTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: C.sub,
  },
  subTabTextActive: {
    color: '#FFFFFF',
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.card,
    marginHorizontal: 20,
    marginVertical: 8,
    paddingHorizontal: 14,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
  },
  searchInput: {
    flex: 1,
    marginLeft: 10,
    fontSize: 14,
    color: C.heading,
  },
  listContent: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 32,
    flexGrow: 1,
  },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.card,
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: C.borderLight,
    shadowColor: C.heading,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
    overflow: 'hidden',
  },
  itemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    marginRight: 12,
    backgroundColor: '#FAF5EE',
  },
  username: {
    fontSize: 15,
    fontWeight: '700',
    color: C.heading,
    flexShrink: 1,
  },
  subText: {
    fontSize: 12,
    color: C.sub,
    marginTop: 2,
  },
  actionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  chatMiniBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FAF5EE',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: C.border,
  },
  unfriendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFEBEE',
    justifyContent: 'center',
    alignItems: 'center',
  },
  acceptBtn: {
    minHeight: 36,
    backgroundColor: C.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  acceptBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  rejectBtn: {
    minHeight: 36,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  rejectBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: C.sub,
  },
  friendBadge: {
    minHeight: 32,
    backgroundColor: '#E8F5E9',
    paddingHorizontal: 10,
    paddingVertical: 6,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
    borderRadius: 10,
  },
  friendBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: C.success,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalBox: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: C.card,
    borderRadius: 20,
    padding: 22,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
  },
  profileModalAvatar: {
    width: 76,
    height: 76,
    borderRadius: 38,
    marginBottom: 12,
    borderWidth: 2,
    borderColor: C.primary,
  },
  profileModalBox: {
    padding: 0,
    maxHeight: '85%',
    alignItems: 'stretch',
  },
  profileModalCover: {
    width: '100%',
    height: 92,
    backgroundColor: C.borderLight,
    overflow: 'hidden',
    position: 'relative',
  },
  profileModalCoverClose: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(28, 17, 10, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  profileModalInner: {
    paddingHorizontal: 22,
    paddingBottom: 20,
    alignItems: 'center',
  },
  profileModalAvatarOverlap: {
    marginTop: -38,
    borderWidth: 3,
    borderColor: C.card,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: C.heading,
    marginBottom: 6,
    textAlign: 'center',
  },
  modalMessage: {
    fontSize: 14,
    color: C.sub,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 4,
  },
  modalPrimaryBtn: {
    width: '100%',
    backgroundColor: C.primary,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  modalPrimaryBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  modalSecondaryBtn: {
    width: '100%',
    backgroundColor: '#FAF5EE',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  modalSecondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: C.heading,
  },
  profileUsernameSub: {
    fontSize: 13,
    fontWeight: '600',
    color: C.primary,
    marginTop: -2,
    marginBottom: 8,
  },
  profileMetaLine: {
    fontSize: 12.5,
    fontWeight: '600',
    color: C.heading,
    marginTop: 2,
    marginBottom: 6,
  },
  profileStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    backgroundColor: '#FAF5EE',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.borderLight,
    paddingVertical: 10,
    marginTop: 6,
    marginBottom: 10,
    overflow: 'hidden',
  },
  profileStatItem: {
    flex: 1,
    alignItems: 'center',
  },
  profileStatNum: {
    fontSize: 15,
    fontWeight: '800',
    color: C.heading,
  },
  profileStatLbl: {
    fontSize: 11.5,
    color: C.sub,
    marginTop: 1,
  },
  profileStatDivider: {
    width: 1,
    height: 24,
    backgroundColor: C.border,
  },
  profileFollowBtn: {
    width: '100%',
    backgroundColor: C.primary,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 4,
    marginBottom: 8,
    overflow: 'hidden',
  },
  profileFollowOutlineBtn: {
    width: '100%',
    backgroundColor: '#FAF5EE',
    borderWidth: 1,
    borderColor: C.border,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 4,
    marginBottom: 8,
    overflow: 'hidden',
  },
  profileFollowOutlineBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: C.heading,
  },
});
