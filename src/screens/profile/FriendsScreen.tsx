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
import { Avatar } from '../../components/ui/Avatar';
import { showToast } from '../../store/useToastStore';
import { ResilientImage } from '../../components/common/ResilientImage';
import { CardScrimGradient, TerracottaCoverGradient } from '../../components/common/SvgGradientOverlay';
import { isSameId } from '../../utils/idUtils';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { FriendsScreenNavigationProp, FriendsRouteProp } from '../../types/navigation';
import friendService, {
  FriendItem,
  FriendRequestItem,
  FriendSearchHit,
} from '../../services/api/friendService';
import authService from '../../services/api/authService';
import socialService from '../../services/api/socialService';
import { useAuthStore } from '../../store/useAuthStore';
import { colors } from '../../theme/colors';
import {
  copyOrShareErrorReport,
  getApiErrorMessage,
  getApiStatus,
  showErrorAlert,
} from '../../utils/apiError';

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
  const currentUserId = useAuthStore((s) => s.user?.id || '');

  const [activeTab, setActiveTab] = useState<FriendTab>(route.params?.initialTab || 'friends');
  const [requestBox, setRequestBox] = useState<'in' | 'out'>('in');

  useEffect(() => {
    if (route.params?.initialTab) {
      setActiveTab(route.params.initialTab);
    }
  }, [route.params?.initialTab]);

  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [friendFilter, setFriendFilter] = useState('');
  const [incomingReqs, setIncomingReqs] = useState<FriendRequestItem[]>([]);
  const [outgoingReqs, setOutgoingReqs] = useState<FriendRequestItem[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<FriendSearchHit[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionUserId, setActionUserId] = useState<string | null>(null);

  // Xem hồ sơ người dùng (GET /v1/auth/user/:id)
  const [viewingUser, setViewingUser] = useState<{
    visible: boolean;
    loading: boolean;
    userId?: string;
    username?: string;
    displayName?: string;
    bio?: string;
    vehicleName?: string;
    followerCount?: number;
    followingCount?: number;
    viewerIsFollowing?: boolean;
    email?: string;
    numberPhone?: string;
    avatarUrl?: string;
    coverUrl?: string;
    error?: string;
  }>({ visible: false, loading: false });
  const [busyViewingFollow, setBusyViewingFollow] = useState(false);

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

  useEffect(() => {
    return () => {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
      }
    };
  }, []);

  const loadAllFriendData = useCallback(async () => {
    setLoadError(null);
    try {
      const [friendRes, inRes, outRes] = await Promise.all([
        friendService.getFriends(),
        friendService.getFriendRequests('in'),
        friendService.getFriendRequests('out'),
      ]);
      setFriends(friendRes.friends || []);
      setIncomingReqs(inRes.requests || []);
      setOutgoingReqs(outRes.requests || []);
    } catch (err: unknown) {
      setLoadError(getApiErrorMessage(err, 'Không thể tải danh sách bạn bè.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadAllFriendData();
  }, [loadAllFriendData]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    loadAllFriendData();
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
    if (!trimmed) return;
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

  const handleOpenUserProfile = async (userId: string, fallbackUsername: string) => {
    setViewingUser({
      visible: true,
      loading: true,
      userId,
      username: fallbackUsername,
    });
    try {
      const profile = await authService.getUserById(userId);
      setViewingUser({
        visible: true,
        loading: false,
        userId,
        username: profile.username || fallbackUsername,
        displayName: profile.displayName || profile.username || fallbackUsername,
        bio: profile.bio || '',
        vehicleName: profile.vehicleName || '',
        followerCount: profile.followerCount,
        followingCount: profile.followingCount,
        viewerIsFollowing: profile.viewerIsFollowing,
        email: profile.email?.trim() || undefined,
        numberPhone: profile.numberPhone?.trim() || undefined,
        avatarUrl: profile.avatarUrl,
        coverUrl: profile.coverUrl,
      });
    } catch (err: unknown) {
      setViewingUser((prev) => ({
        ...prev,
        loading: false,
        error: getApiErrorMessage(err, 'Không thể tải hồ sơ người dùng.'),
      }));
    }
  };

  const handleToggleFollowViewingUser = async () => {
    if (!viewingUser.userId || isSameId(viewingUser.userId, currentUserId) || busyViewingFollow) return;
    const nextFollowing = !viewingUser.viewerIsFollowing;
    setBusyViewingFollow(true);
    try {
      if (nextFollowing) {
        await socialService.followUser(viewingUser.userId);
      } else {
        await socialService.unfollowUser(viewingUser.userId);
      }
      setViewingUser((prev) => ({
        ...prev,
        viewerIsFollowing: nextFollowing,
        followerCount:
          typeof prev.followerCount === 'number'
            ? Math.max(0, prev.followerCount + (nextFollowing ? 1 : -1))
            : prev.followerCount,
      }));
      showToast(nextFollowing ? 'Đã theo dõi' : 'Đã bỏ theo dõi');
    } catch (err: unknown) {
      showErrorAlert('Không thể cập nhật theo dõi', err, 'Vui lòng thử lại.');
    } finally {
      setBusyViewingFollow(false);
    }
  };

  const handleSendRequest = async (targetUser: FriendSearchHit) => {
    setActionUserId(targetUser.userId);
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
      setActionUserId(null);
    }
  };

  const handleRespondRequest = async (req: FriendRequestItem, action: 'accept' | 'reject') => {
    setActionUserId(req.userId);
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
      setActionUserId(null);
    }
  };

  const handleCancelRequest = async (userId: string) => {
    setActionUserId(userId);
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
      setActionUserId(null);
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
        setActionUserId(friend.userId);
        try {
          await friendService.unfriend(friend.userId);
          setFriends((prev) => prev.filter((f) => f.userId !== friend.userId));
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
          setActionUserId(null);
        }
      },
    });
  };

  const filteredFriends = friends.filter((f) =>
    f.username.toLowerCase().includes(friendFilter.trim().toLowerCase())
  );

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
            Bạn bè ({friends.length})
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
              placeholder="Tìm bạn bè trong danh sách..."
              placeholderTextColor="#A0938C"
              value={friendFilter}
              onChangeText={setFriendFilter}
            />
            {friendFilter.length > 0 && (
              <TouchableOpacity onPress={() => setFriendFilter('')}>
                <Ionicons name="close-circle" size={18} color="#A0938C" />
              </TouchableOpacity>
            )}
          </View>

          <ScrollView
            contentContainerStyle={styles.listContent}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[C.primary]} />}
          >
            {loading ? (
              <ListLoadingState message="Đang tải danh sách bạn bè..." count={3} />
            ) : loadError ? (
              <View style={styles.emptyBox}>
                <Ionicons name="alert-circle-outline" size={34} color={C.danger} />
                <Text style={styles.emptyTitle}>Lỗi kết nối</Text>
                <Text selectable style={styles.emptySub}>{loadError}</Text>
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                  <TouchableOpacity
                    style={styles.acceptBtn}
                    onPress={() => {
                      setLoading(true);
                      loadAllFriendData();
                    }}
                  >
                    <Text style={styles.acceptBtnText}>Thử lại</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.rejectBtn}
                    onPress={() => {
                      void copyOrShareErrorReport('Lỗi tải danh sách bạn bè', loadError);
                    }}
                  >
                    <Text style={styles.rejectBtnText}>Sao chép lỗi</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : filteredFriends.length === 0 ? (
              <View style={styles.emptyBox}>
                <View style={styles.emptyIconCircle}>
                  <Ionicons name="people-outline" size={34} color={C.primary} />
                </View>
                <Text style={styles.emptyTitle}>
                  {friendFilter.trim() ? 'Không tìm thấy bạn bè' : 'Chưa có bạn bè nào'}
                </Text>
                <Text style={styles.emptySub}>
                  {friendFilter.trim()
                    ? `Không có ai khớp với từ khoá "${friendFilter}".`
                    : 'Hãy chuyển sang tab Tìm bạn để kết nối với đồng đội trên Road2D.'}
                </Text>
              </View>
            ) : (
              filteredFriends.map((f) => (
                <View key={f.userId} style={styles.itemCard}>
                  <TouchableOpacity
                    style={styles.itemLeft}
                    onPress={() => handleOpenUserProfile(f.userId, f.username)}
                  >
                    <Avatar uri={f.avatar || null} name={f.username} size="md" style={styles.avatar} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.username} numberOfLines={1}>
                        @{f.username}
                      </Text>
                      <Text style={styles.subText} numberOfLines={1}>
                        Bạn bè, nhấn để xem hồ sơ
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
                      disabled={actionUserId === f.userId}
                      onPress={() => triggerUnfriendConfirm(f)}
                    >
                      {actionUserId === f.userId ? (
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
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[C.primary]} />}
          >
            {loading ? (
              <ListLoadingState message="Đang tải lời mời kết bạn..." count={3} />
            ) : loadError ? (
              <View style={styles.emptyBox}>
                <Ionicons name="alert-circle-outline" size={34} color={C.danger} />
                <Text style={styles.emptyTitle}>Lỗi kết nối</Text>
                <Text selectable style={styles.emptySub}>{loadError}</Text>
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                  <TouchableOpacity
                    style={styles.acceptBtn}
                    onPress={() => {
                      setLoading(true);
                      loadAllFriendData();
                    }}
                  >
                    <Text style={styles.acceptBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                      Thử lại
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.rejectBtn}
                    onPress={() => {
                      void copyOrShareErrorReport('Lỗi tải lời mời kết bạn', loadError);
                    }}
                  >
                    <Text style={styles.rejectBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                      Sao chép lỗi
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : requestBox === 'in' ? (
              incomingReqs.length === 0 ? (
                <View style={styles.emptyBox}>
                  <View style={styles.emptyIconCircle}>
                    <Ionicons name="mail-open-outline" size={34} color={C.primary} />
                  </View>
                  <Text style={styles.emptyTitle}>Không có lời mời kết bạn</Text>
                  <Text style={styles.emptySub}>Hiện tại bạn không có lời mời kết bạn nào đang chờ duyệt.</Text>
                </View>
              ) : (
                incomingReqs.map((req) => (
                  <View key={req.userId} style={styles.itemCard}>
                    <TouchableOpacity
                      style={styles.itemLeft}
                      onPress={() => handleOpenUserProfile(req.userId, req.username)}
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
                        style={[styles.acceptBtn, actionUserId === req.userId && { opacity: 0.6 }]}
                        disabled={actionUserId === req.userId}
                        onPress={() => handleRespondRequest(req, 'accept')}
                      >
                        {actionUserId === req.userId ? (
                          <ActivityIndicator size="small" color="#FFF" />
                        ) : (
                          <Text style={styles.acceptBtnText}>Chấp nhận</Text>
                        )}
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.rejectBtn, actionUserId === req.userId && { opacity: 0.6 }]}
                        disabled={actionUserId === req.userId}
                        onPress={() => handleRespondRequest(req, 'reject')}
                      >
                        <Text style={styles.rejectBtnText}>Từ chối</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )
            ) : outgoingReqs.length === 0 ? (
              <View style={styles.emptyBox}>
                <View style={styles.emptyIconCircle}>
                  <Ionicons name="paper-plane-outline" size={34} color={C.primary} />
                </View>
                <Text style={styles.emptyTitle}>Chưa gửi lời mời nào</Text>
                <Text style={styles.emptySub}>Các lời mời kết bạn bạn đã gửi sẽ hiển thị tại đây.</Text>
              </View>
            ) : (
              outgoingReqs.map((req) => (
                <View key={req.userId} style={styles.itemCard}>
                  <TouchableOpacity
                    style={styles.itemLeft}
                    onPress={() => handleOpenUserProfile(req.userId, req.username)}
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
                    style={[styles.rejectBtn, actionUserId === req.userId && { opacity: 0.6 }]}
                    disabled={actionUserId === req.userId}
                    onPress={() => handleCancelRequest(req.userId)}
                  >
                    {actionUserId === req.userId ? (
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
              placeholder="Tìm theo username hoặc số điện thoại đầy đủ..."
              placeholderTextColor={C.sub}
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
                <Ionicons name="close-circle" size={18} color="#A0938C" />
              </TouchableOpacity>
            ) : null}
          </View>

          <ScrollView contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
            {!searchQuery.trim() ? (
              <View style={styles.emptyBox}>
                <View style={styles.emptyIconCircle}>
                  <Ionicons name="search-outline" size={34} color={C.primary} />
                </View>
                <Text style={styles.emptyTitle}>Tìm kiếm đồng đội</Text>
                <Text style={styles.emptySub}>
                  Nhập username của bạn bè để tìm kiếm và gửi lời mời kết bạn.
                </Text>
              </View>
            ) : searchError && !isSearching ? (
              <View style={styles.emptyBox}>
                <Ionicons name="alert-circle-outline" size={34} color={C.danger} />
                <Text style={styles.emptyTitle}>Không thể tìm kiếm</Text>
                <Text selectable style={styles.emptySub}>{searchError}</Text>
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                  <TouchableOpacity
                    style={styles.acceptBtn}
                    onPress={() => handleSearchUsers(searchQuery)}
                  >
                    <Text style={styles.acceptBtnText}>Thử lại</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.rejectBtn}
                    onPress={() => {
                      void copyOrShareErrorReport('Lỗi tìm kiếm bạn bè', searchError);
                    }}
                  >
                    <Text style={styles.rejectBtnText}>Sao chép lỗi</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : searchResults.length === 0 && !isSearching ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>Không tìm thấy người dùng</Text>
                <Text style={styles.emptySub}>
                  Không có tài khoản nào khớp với từ khoá "{searchQuery}".
                </Text>
              </View>
            ) : (
              searchResults.map((hit) => (
                <View key={hit.userId} style={styles.itemCard}>
                  <TouchableOpacity
                    style={styles.itemLeft}
                    onPress={() => handleOpenUserProfile(hit.userId, hit.username)}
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
                      style={[styles.rejectBtn, actionUserId === hit.userId && { opacity: 0.65 }]}
                      disabled={actionUserId === hit.userId}
                      onPress={() => handleCancelRequest(hit.userId)}
                    >
                      {actionUserId === hit.userId ? (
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
                        style={[styles.acceptBtn, actionUserId === hit.userId && { opacity: 0.65 }]}
                        disabled={actionUserId === hit.userId}
                        onPress={() =>
                          handleRespondRequest(
                            { userId: hit.userId, username: hit.username, status: 'pending' },
                            'accept'
                          )
                        }
                      >
                        {actionUserId === hit.userId ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <Text style={styles.acceptBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                            Chấp nhận
                          </Text>
                        )}
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.rejectBtn}
                        disabled={actionUserId === hit.userId}
                        onPress={() =>
                          handleRespondRequest(
                            { userId: hit.userId, username: hit.username, status: 'pending' },
                            'reject'
                          )
                        }
                      >
                        <Text style={styles.rejectBtnText}>Từ chối</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <TouchableOpacity
                      style={styles.acceptBtn}
                      disabled={actionUserId === hit.userId}
                      onPress={() => handleSendRequest(hit)}
                    >
                      <Text style={styles.acceptBtnText}>Kết bạn</Text>
                    </TouchableOpacity>
                  )}
                </View>
              ))
            )}
          </ScrollView>
        </>
      )}

      {/* Modal xem hồ sơ người dùng (GET /v1/auth/user/:id) */}
      <Modal
        visible={viewingUser.visible}
        transparent
        animationType="fade"
        onRequestClose={() => setViewingUser({ visible: false, loading: false })}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, styles.profileModalBox]}>
            {viewingUser.loading ? (
              <ActivityIndicator size="large" color={C.primary} style={{ marginVertical: 28 }} />
            ) : (
              <>
                <View style={styles.profileModalCover}>
                  {viewingUser.coverUrl ? (
                    <ResilientImage
                      uri={viewingUser.coverUrl}
                      style={StyleSheet.absoluteFill}
                      containerStyle={StyleSheet.absoluteFill}
                      overlay={
                        <CardScrimGradient
                          id="friendProfileCoverScrim"
                          opacityTop={0.28}
                          opacityMid={0.18}
                          opacityBottom={0.45}
                        />
                      }
                      fallback={
                        <TerracottaCoverGradient variant="hero" id="friendProfileCoverGrad" />
                      }
                    />
                  ) : (
                    <TerracottaCoverGradient variant="hero" id="friendProfileCoverGrad" />
                  )}
                  <TouchableOpacity
                    style={styles.profileModalCoverClose}
                    onPress={() => setViewingUser({ visible: false, loading: false })}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    accessibilityLabel="Đóng hồ sơ"
                  >
                    <Ionicons name="close" size={18} color="#FFFFFF" />
                  </TouchableOpacity>
                </View>
                <View style={styles.profileModalInner}>
                  <Avatar
                    uri={viewingUser.avatarUrl || null}
                    name={viewingUser.displayName || viewingUser.username || 'User'}
                    size="lg"
                    style={[styles.profileModalAvatar, styles.profileModalAvatarOverlap]}
                  />
                  <Text style={styles.modalTitle} numberOfLines={2}>
                    {viewingUser.displayName || viewingUser.username}
                  </Text>
                  {viewingUser.username ? (
                    <Text style={styles.profileUsernameSub}>@{viewingUser.username}</Text>
                  ) : null}
                  {viewingUser.error ? (
                    <Text selectable style={[styles.modalMessage, { color: C.danger }]}>{viewingUser.error}</Text>
                  ) : null}
                  {viewingUser.bio?.trim() ? (
                    <Text style={styles.modalMessage}>{viewingUser.bio.trim()}</Text>
                  ) : null}
                  {viewingUser.vehicleName?.trim() ? (
                    <Text style={styles.profileMetaLine}>
                      Phương tiện: {viewingUser.vehicleName.trim()}
                    </Text>
                  ) : null}
                  {typeof viewingUser.followerCount === 'number' ||
                    typeof viewingUser.followingCount === 'number' ? (
                    <View style={styles.profileStatsRow}>
                      <View style={styles.profileStatItem}>
                        <Text style={styles.profileStatNum}>
                          {viewingUser.followerCount ?? 0}
                        </Text>
                        <Text style={styles.profileStatLbl}>Người theo dõi</Text>
                      </View>
                      <View style={styles.profileStatDivider} />
                      <View style={styles.profileStatItem}>
                        <Text style={styles.profileStatNum}>
                          {viewingUser.followingCount ?? 0}
                        </Text>
                        <Text style={styles.profileStatLbl}>Đang theo dõi</Text>
                      </View>
                    </View>
                  ) : null}
                  {viewingUser.email?.trim() ? (
                    <Text style={styles.modalMessage}>Email: {viewingUser.email.trim()}</Text>
                  ) : null}
                  {viewingUser.numberPhone?.trim() ? (
                    <Text style={styles.modalMessage}>SĐT: {viewingUser.numberPhone.trim()}</Text>
                  ) : null}
                  {viewingUser.userId && !isSameId(viewingUser.userId, currentUserId) ? (
                    <TouchableOpacity
                      style={[
                        viewingUser.viewerIsFollowing
                          ? styles.profileFollowOutlineBtn
                          : styles.profileFollowBtn,
                        busyViewingFollow && { opacity: 0.65 },
                      ]}
                      disabled={busyViewingFollow}
                      onPress={() => void handleToggleFollowViewingUser()}
                    >
                      {busyViewingFollow ? (
                        <ActivityIndicator
                          size="small"
                          color={viewingUser.viewerIsFollowing ? C.primary : '#FFFFFF'}
                        />
                      ) : (
                        <Text
                          style={
                            viewingUser.viewerIsFollowing
                              ? styles.profileFollowOutlineBtnText
                              : styles.modalPrimaryBtnText
                          }
                        >
                          {viewingUser.viewerIsFollowing ? 'Đang theo dõi' : 'Theo dõi'}
                        </Text>
                      )}
                    </TouchableOpacity>
                  ) : null}
                  <Text style={styles.modalSubText}>Thành viên cộng đồng phượt thủ Road2D</Text>
                  <TouchableOpacity
                    style={styles.modalPrimaryBtn}
                    onPress={() => setViewingUser({ visible: false, loading: false })}
                  >
                    <Text style={styles.modalPrimaryBtnText}>Đóng</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
            {viewingUser.loading ? (
              <View style={styles.profileModalFooterPad}>
                <TouchableOpacity
                  style={styles.modalPrimaryBtn}
                  onPress={() => setViewingUser({ visible: false, loading: false })}
                >
                  <Text style={styles.modalPrimaryBtnText}>Đóng</Text>
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
        </View>
        <AppToast inModal active={viewingUser.visible} />
      </Modal>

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
  headerRightBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FAF5EE',
    justifyContent: 'center',
    alignItems: 'center',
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
  },
  centerBox: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 10,
    fontSize: 13,
    color: C.sub,
  },
  emptyBox: {
    backgroundColor: C.card,
    borderRadius: 16,
    padding: 28,
    alignItems: 'center',
    marginTop: 16,
    borderWidth: 1,
    borderColor: C.borderLight,
    overflow: 'hidden',
  },
  emptyIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#FAF5EE',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: C.heading,
    marginBottom: 6,
  },
  emptySub: {
    fontSize: 13,
    color: C.sub,
    textAlign: 'center',
    lineHeight: 18,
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
    paddingBottom: 20,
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
    alignItems: 'center',
  },
  profileModalFooterPad: {
    paddingHorizontal: 22,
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
  modalSubText: {
    fontSize: 12,
    color: C.sub,
    marginTop: 4,
    marginBottom: 16,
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
