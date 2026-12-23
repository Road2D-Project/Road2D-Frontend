import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { colors } from '../../theme/colors';
import { useAuthStore } from '../../store/useAuthStore';
import authService, { UserProfile } from '../../services/api/authService';
import friendService, { FriendRelation } from '../../services/api/friendService';
import socialService, { FollowItem, PostItem } from '../../services/api/socialService';
import { Avatar } from '../ui/Avatar';
import { ResilientImage } from './ResilientImage';
import { CardScrimGradient, TerracottaCoverGradient } from './SvgGradientOverlay';
import { AppToast } from './AppToast';
import { showToast } from '../../store/useToastStore';
import { isSameId } from '../../utils/idUtils';
import { getApiErrorMessage, showErrorAlert } from '../../utils/apiError';
import { decodeHtmlEntities } from '../../utils/htmlEntities';

export interface UserProfileModalProps {
  visible: boolean;
  userId: string | null;
  fallbackUsername?: string;
  fallbackDisplayName?: string;
  fallbackAvatarUrl?: string | null;
  onClose: (opts?: { navigating?: boolean }) => void;
  onFollowChanged?: (userId: string, isFollowing: boolean) => void;
  onFriendChanged?: (userId: string, relation: FriendRelation) => void;
  onPressPost?: (post: PostItem) => void;
}

type ModalViewMode = 'profile' | 'followers' | 'following';

function formatJoinedDate(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `Tham gia từ ${mm}/${yyyy}`;
}

function formatShortDate(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  return new Date(ts).toLocaleDateString('vi-VN');
}

export const UserProfileModal: React.FC<UserProfileModalProps> = ({
  visible,
  userId,
  fallbackUsername,
  fallbackDisplayName,
  fallbackAvatarUrl,
  onClose,
  onFollowChanged,
  onFriendChanged,
  onPressPost,
}) => {
  const navigation = useNavigation<any>();
  const currentUserId = useAuthStore((s) => s.user?.id || '');

  const [historyIds, setHistoryIds] = useState<string[]>([]);
  const [activeUserId, setActiveUserId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ModalViewMode>('profile');

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [localFollowing, setLocalFollowing] = useState(false);
  const [friendRelation, setFriendRelation] = useState<FriendRelation>('none');
  const [friendStatusLoading, setFriendStatusLoading] = useState(false);
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [busyFollow, setBusyFollow] = useState(false);
  const [busyFriend, setBusyFriend] = useState(false);
  const [expandedAvatar, setExpandedAvatar] = useState(false);

  // Inline followers / following list
  const [followSearch, setFollowSearch] = useState('');
  const [followItems, setFollowItems] = useState<FollowItem[]>([]);
  const [followLoading, setFollowLoading] = useState(false);
  const [followLoadingMore, setFollowLoadingMore] = useState(false);
  const [followHasMore, setFollowHasMore] = useState(false);
  const [followCursor, setFollowCursor] = useState<string | undefined>(undefined);
  const [followError, setFollowError] = useState<string | null>(null);

  const reqSeqRef = useRef(0);
  const followReqSeqRef = useRef(0);
  const followTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const navTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (followTimerRef.current) clearTimeout(followTimerRef.current);
      if (navTimerRef.current) clearTimeout(navTimerRef.current);
    };
  }, []);

  const loadUserProfile = useCallback(
    async (targetId: string, hintUsername?: string) => {
      const seq = ++reqSeqRef.current;
      setLoading(true);
      setErrorMsg(null);
      setProfile(null);
      setLocalFollowing(false);
      setPosts([]);
      setFriendRelation('none');
      setExpandedAvatar(false);

      const viewingSelf = isSameId(targetId, currentUserId);
      setFriendStatusLoading(!viewingSelf);

      try {
        const [profileRes, postsRes, friendsRes, inRes, outRes] = await Promise.allSettled([
          authService.getUserById(targetId),
          socialService.listPosts({ authorId: targetId, limit: 6 }),
          viewingSelf ? Promise.resolve(null) : friendService.getFriends(),
          viewingSelf ? Promise.resolve(null) : friendService.getFriendRequests('in'),
          viewingSelf ? Promise.resolve(null) : friendService.getFriendRequests('out'),
        ]);

        if (seq !== reqSeqRef.current) return;

        let loadedUsername = hintUsername || '';
        if (profileRes.status === 'fulfilled') {
          setProfile(profileRes.value);
          setLocalFollowing(Boolean(profileRes.value.viewerIsFollowing));
          loadedUsername = profileRes.value.username || loadedUsername;
        } else {
          setErrorMsg(
            getApiErrorMessage(profileRes.reason, 'Không thể tải thông tin hồ sơ người dùng.')
          );
        }

        if (postsRes.status === 'fulfilled' && postsRes.value) {
          setPosts(postsRes.value.items.filter((p) => !p.archived));
        }

        if (!viewingSelf) {
          let resolvedRelation: FriendRelation = 'none';
          const friendsOk = friendsRes.status === 'fulfilled' && friendsRes.value;
          const inOk = inRes.status === 'fulfilled' && inRes.value;
          const outOk = outRes.status === 'fulfilled' && outRes.value;

          if (friendsOk && friendsRes.value!.friends.some((f) => isSameId(f.userId, targetId))) {
            resolvedRelation = 'friends';
          } else if (inOk && inRes.value!.requests.some((r) => isSameId(r.userId, targetId))) {
            resolvedRelation = 'incoming';
          } else if (outOk && outRes.value!.requests.some((r) => isSameId(r.userId, targetId))) {
            resolvedRelation = 'outgoing';
          } else if (!friendsOk && !inOk && !outOk && loadedUsername.trim()) {
            // Fallback khi cả 3 API bạn bè đều lỗi tạm thời (vd R2 503): đối chiếu qua searchUsers
            try {
              const hitRes = await friendService.searchUsers(loadedUsername.trim());
              if (seq !== reqSeqRef.current) return;
              const exactHit = (hitRes.users || []).find((u) => isSameId(u.userId, targetId));
              if (exactHit?.relation) {
                resolvedRelation = exactHit.relation;
              }
            } catch {
              // Giữ mặc định 'none' để người dùng vẫn có nút Kết bạn
            }
          }

          if (seq === reqSeqRef.current) {
            setFriendRelation(resolvedRelation);
            setFriendStatusLoading(false);
          }
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
          setFriendStatusLoading(false);
        }
      }
    },
    [currentUserId]
  );

  const loadFollowList = useCallback(
    async (
      targetId: string,
      mode: 'followers' | 'following',
      query: string,
      cursor?: string
    ) => {
      const seq = ++followReqSeqRef.current;
      if (cursor) {
        setFollowLoadingMore(true);
      } else {
        setFollowLoading(true);
        setFollowError(null);
      }
      try {
        const res =
          mode === 'followers'
            ? await socialService.getFollowers(targetId, cursor, 20, query)
            : await socialService.getFollowing(targetId, cursor, 20, query);
        if (seq !== followReqSeqRef.current) return;
        setFollowItems((prev) => {
          if (!cursor) return res.items;
          const seen = new Set(prev.map((i) => i.user.id));
          return [...prev, ...res.items.filter((i) => !seen.has(i.user.id))];
        });
        setFollowHasMore(Boolean(res.hasMore));
        setFollowCursor(res.nextCursor);
      } catch (err: unknown) {
        if (seq !== followReqSeqRef.current) return;
        if (!cursor) {
          setFollowItems([]);
          setFollowError(getApiErrorMessage(err, 'Không thể tải danh sách theo dõi.'));
        } else {
          showErrorAlert('Không thể tải thêm', err, 'Vui lòng thử lại.');
        }
      } finally {
        if (seq === followReqSeqRef.current) {
          setFollowLoading(false);
          setFollowLoadingMore(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (visible && userId) {
      setHistoryIds([]);
      setViewMode('profile');
      setFollowSearch('');
      setFollowItems([]);
      setActiveUserId(userId);
      void loadUserProfile(userId, fallbackUsername);
    } else if (!visible) {
      reqSeqRef.current += 1;
      followReqSeqRef.current += 1;
      setExpandedAvatar(false);
      setViewMode('profile');
    }
  }, [visible, userId, fallbackUsername, loadUserProfile]);

  const handleOpenSubFollowList = (mode: 'followers' | 'following') => {
    if (!activeUserId) return;
    setViewMode(mode);
    setFollowSearch('');
    setFollowCursor(undefined);
    setFollowHasMore(false);
    void loadFollowList(activeUserId, mode, '');
  };

  const handleFollowSearchChange = (text: string) => {
    setFollowSearch(text);
    if (followTimerRef.current) clearTimeout(followTimerRef.current);
    if (!activeUserId || (viewMode !== 'followers' && viewMode !== 'following')) return;
    followTimerRef.current = setTimeout(() => {
      setFollowCursor(undefined);
      setFollowHasMore(false);
      void loadFollowList(activeUserId, viewMode, text);
    }, 320);
  };

  const handleDrillIntoUser = (nextUserId: string) => {
    if (!nextUserId || isSameId(nextUserId, activeUserId)) {
      setViewMode('profile');
      return;
    }
    if (activeUserId) {
      setHistoryIds((prev) => [...prev, activeUserId]);
    }
    setViewMode('profile');
    setFollowSearch('');
    setFollowItems([]);
    setActiveUserId(nextUserId);
    void loadUserProfile(nextUserId);
  };

  const handleBack = () => {
    if (expandedAvatar) {
      setExpandedAvatar(false);
      return;
    }
    if (viewMode !== 'profile') {
      setViewMode('profile');
      return;
    }
    if (historyIds.length > 0) {
      const prevId = historyIds[historyIds.length - 1];
      setHistoryIds((prev) => prev.slice(0, -1));
      setActiveUserId(prevId);
      void loadUserProfile(prevId);
    }
  };

  const handleToggleFollow = async () => {
    if (!activeUserId || isSameId(activeUserId, currentUserId) || busyFollow) return;
    const nextFollowing = !localFollowing;
    setBusyFollow(true);
    try {
      if (nextFollowing) {
        await socialService.followUser(activeUserId);
      } else {
        await socialService.unfollowUser(activeUserId);
      }
      setLocalFollowing(nextFollowing);
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              viewerIsFollowing: nextFollowing,
              followerCount: Math.max(0, prev.followerCount + (nextFollowing ? 1 : -1)),
            }
          : prev
      );
      onFollowChanged?.(activeUserId, nextFollowing);
      showToast(nextFollowing ? 'Đã theo dõi' : 'Đã bỏ theo dõi');
    } catch (err: unknown) {
      showErrorAlert('Không thể cập nhật theo dõi', err, 'Vui lòng thử lại.');
    } finally {
      setBusyFollow(false);
    }
  };

  const handleOpenPost = (post: PostItem) => {
    if (!post?.id) return;
    if (onPressPost) {
      onClose({ navigating: true });
      onPressPost(post);
      return;
    }
    onClose({ navigating: true });
    const delay = Platform.OS === 'ios' ? 220 : 0;
    if (navTimerRef.current) clearTimeout(navTimerRef.current);
    navTimerRef.current = setTimeout(() => {
      navigation.navigate('Home', {
        screen: 'TabCommunity',
        params: { focusPostId: post.id, focusNonce: Date.now() },
      });
    }, delay);
  };

  const handleSendFriendRequest = async () => {
    if (!activeUserId || busyFriend) return;
    setBusyFriend(true);
    try {
      const res = await friendService.sendFriendRequest(activeUserId);
      const nextRelation: FriendRelation = res?.status === 'accepted' ? 'friends' : 'outgoing';
      setFriendRelation(nextRelation);
      onFriendChanged?.(activeUserId, nextRelation);
      showToast(nextRelation === 'friends' ? 'Đã trở thành bạn bè' : 'Đã gửi lời mời kết bạn');
    } catch (err: unknown) {
      showErrorAlert('Không thể gửi lời mời kết bạn', err, 'Vui lòng thử lại.');
    } finally {
      setBusyFriend(false);
    }
  };

  const handleCancelFriendRequest = async () => {
    if (!activeUserId || busyFriend) return;
    setBusyFriend(true);
    try {
      await friendService.cancelFriendRequest(activeUserId);
      setFriendRelation('none');
      onFriendChanged?.(activeUserId, 'none');
      showToast('Đã thu hồi lời mời kết bạn');
    } catch (err: unknown) {
      showErrorAlert('Không thể huỷ lời mời', err, 'Vui lòng thử lại.');
    } finally {
      setBusyFriend(false);
    }
  };

  const handleRespondFriendRequest = async (action: 'accept' | 'reject') => {
    if (!activeUserId || busyFriend) return;
    setBusyFriend(true);
    try {
      await friendService.respondFriendRequest(activeUserId, action);
      const nextRelation: FriendRelation = action === 'accept' ? 'friends' : 'none';
      setFriendRelation(nextRelation);
      onFriendChanged?.(activeUserId, nextRelation);
      showToast(
        action === 'accept' ? 'Đã chấp nhận lời mời kết bạn' : 'Đã từ chối lời mời kết bạn'
      );
    } catch (err: unknown) {
      showErrorAlert('Không thể phản hồi lời mời', err, 'Vui lòng thử lại.');
    } finally {
      setBusyFriend(false);
    }
  };

  const handleUnfriend = () => {
    if (!activeUserId || busyFriend) return;
    const uname = profile?.username || fallbackUsername || 'người dùng này';
    Alert.alert('Huỷ kết bạn', `Bạn có chắc muốn huỷ kết bạn với @${uname} không?`, [
      { text: 'Huỷ', style: 'cancel' },
      {
        text: 'Huỷ kết bạn',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setBusyFriend(true);
            try {
              await friendService.unfriend(activeUserId);
              setFriendRelation('none');
              onFriendChanged?.(activeUserId, 'none');
              showToast('Đã huỷ kết bạn');
            } catch (err: unknown) {
              showErrorAlert('Không thể huỷ kết bạn', err, 'Vui lòng thử lại.');
            } finally {
              setBusyFriend(false);
            }
          })();
        },
      },
    ]);
  };

  const isRootUser = Boolean(userId && activeUserId && isSameId(userId, activeUserId));
  const resolvedDisplayName =
    profile?.displayName ||
    profile?.username ||
    (isRootUser ? fallbackDisplayName || fallbackUsername : '') ||
    'Thành viên Road2D';
  const resolvedUsername =
    profile?.username || (isRootUser ? fallbackUsername : '') || '';
  const resolvedAvatarUrl =
    profile?.avatarUrl || (isRootUser ? fallbackAvatarUrl : null) || null;
  const isSelf = Boolean(activeUserId && isSameId(activeUserId, currentUserId));
  const joinedLabel = formatJoinedDate(profile?.created_at);
  const canGoBack = viewMode !== 'profile' || historyIds.length > 0;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => onClose()}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <View style={styles.card}>
          {/* Nút điều hướng ghim nổi góc trên thẻ (không bị cắt hay cuộn mất) */}
          {canGoBack ? (
            <TouchableOpacity
              style={styles.coverBackBtn}
              onPress={handleBack}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Quay lại"
            >
              <Ionicons name="arrow-back" size={18} color={colors.textLight} />
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity
            style={styles.coverCloseBtn}
            onPress={() => onClose()}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Đóng hồ sơ"
          >
            <Ionicons name="close" size={18} color={colors.textLight} />
          </TouchableOpacity>

          {/* Body: Profile View (cover + avatar cùng nằm trong ScrollView để KHÔNG BAO GIỜ bị cắt nửa trên) vs Followers/Following List View */}
          {viewMode === 'profile' ? (
            <ScrollView
              showsVerticalScrollIndicator={false}
              bounces={false}
              overScrollMode="never"
              contentContainerStyle={styles.profileScrollContent}
            >
              <View style={styles.cover}>
                {profile?.coverUrl ? (
                  <ResilientImage
                    uri={profile.coverUrl}
                    style={StyleSheet.absoluteFill}
                    containerStyle={StyleSheet.absoluteFill}
                    overlay={
                      <CardScrimGradient
                        id="sharedUserModalCoverScrim"
                        opacityTop={0.28}
                        opacityMid={0.18}
                        opacityBottom={0.44}
                      />
                    }
                    fallback={<TerracottaCoverGradient variant="hero" id="sharedUserModalCoverGrad" />}
                  />
                ) : (
                  <TerracottaCoverGradient variant="hero" id="sharedUserModalCoverGrad" />
                )}
              </View>

              <View style={styles.bodyInner}>
                {loading && !profile ? (
                  <View style={styles.loadingWrap}>
                    <ActivityIndicator size="large" color={colors.primary} />
                    <Text style={styles.loadingText}>Đang tải hồ sơ...</Text>
                  </View>
                ) : (
                  <>
                    <View style={styles.avatarHeaderRow}>
                      <TouchableOpacity
                        activeOpacity={resolvedAvatarUrl ? 0.85 : 1}
                        onPress={() => {
                          if (resolvedAvatarUrl) setExpandedAvatar(true);
                        }}
                        style={styles.avatarWrap}
                      >
                        <Avatar
                          uri={resolvedAvatarUrl}
                          name={resolvedDisplayName}
                          size="lg"
                          style={styles.avatarImg}
                        />
                      </TouchableOpacity>

                      <View style={styles.identityCol}>
                        <Text style={styles.displayName} numberOfLines={2}>
                          {decodeHtmlEntities(resolvedDisplayName)}
                        </Text>
                        {resolvedUsername ? (
                          <Text style={styles.username} numberOfLines={1}>
                            @{decodeHtmlEntities(resolvedUsername)}
                          </Text>
                        ) : null}
                        {joinedLabel ? (
                          <View style={styles.joinedRow}>
                            <Ionicons name="calendar-outline" size={12} color={colors.textMuted} />
                            <Text style={styles.joinedText} numberOfLines={1}>
                              {joinedLabel}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    </View>

                    {errorMsg ? (
                      <View style={styles.errorBox}>
                        <Text selectable style={styles.errorText}>
                          {errorMsg}
                        </Text>
                        {activeUserId ? (
                          <TouchableOpacity
                            style={styles.retryBtn}
                            onPress={() => void loadUserProfile(activeUserId, resolvedUsername)}
                          >
                            <Text style={styles.retryBtnText} numberOfLines={1}>
                              Thử lại
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    ) : null}

                    {profile?.bio?.trim() ? (
                      <Text style={styles.bioText}>{decodeHtmlEntities(profile.bio.trim())}</Text>
                    ) : null}

                    {profile?.vehicleName?.trim() ? (
                      <View style={styles.vehiclePill}>
                        <MaterialCommunityIcons
                          name="motorbike"
                          size={16}
                          color={colors.primaryDark}
                        />
                        <Text style={styles.vehicleText} numberOfLines={1}>
                          {decodeHtmlEntities(profile.vehicleName.trim())}
                        </Text>
                      </View>
                    ) : null}

                    {/* Stats */}
                    {profile ? (
                      <View style={styles.statsRow}>
                        <TouchableOpacity
                          style={styles.statItem}
                          activeOpacity={0.75}
                          onPress={() => handleOpenSubFollowList('followers')}
                        >
                          <Text style={styles.statNum}>{profile.followerCount}</Text>
                          <Text style={styles.statLbl} numberOfLines={1}>
                            Người theo dõi
                          </Text>
                        </TouchableOpacity>
                        <View style={styles.statDivider} />
                        <TouchableOpacity
                          style={styles.statItem}
                          activeOpacity={0.75}
                          onPress={() => handleOpenSubFollowList('following')}
                        >
                          <Text style={styles.statNum}>{profile.followingCount}</Text>
                          <Text style={styles.statLbl} numberOfLines={1}>
                            Đang theo dõi
                          </Text>
                        </TouchableOpacity>
                      </View>
                    ) : null}

                    {/* Actions: luôn hiện nút Theo dõi & Kết bạn với người khác; hiện nhãn rõ khi xem chính mình */}
                    {isSelf ? (
                      <View style={styles.selfHintPill}>
                        <Ionicons name="person-circle-outline" size={16} color={colors.textSecondary} />
                        <Text style={styles.selfHintText} numberOfLines={1}>
                          Hồ sơ của bạn
                        </Text>
                      </View>
                    ) : activeUserId ? (
                      <View style={styles.actionsWrap}>
                        <TouchableOpacity
                          style={[
                            localFollowing
                              ? styles.outlineActionBtn
                              : styles.primaryActionBtn,
                            busyFollow && styles.disabledBtn,
                          ]}
                          disabled={busyFollow}
                          onPress={() => void handleToggleFollow()}
                        >
                          {busyFollow ? (
                            <ActivityIndicator
                              size="small"
                              color={localFollowing ? colors.primary : colors.textLight}
                            />
                          ) : (
                            <>
                              <Ionicons
                                name={
                                  localFollowing
                                    ? 'checkmark-outline'
                                    : 'add-outline'
                                }
                                size={16}
                                color={localFollowing ? colors.primary : colors.textLight}
                              />
                              <Text
                                style={
                                  localFollowing
                                    ? styles.outlineActionText
                                    : styles.primaryActionText
                                }
                                numberOfLines={1}
                                allowFontScaling={false}
                              >
                                {localFollowing ? 'Đang theo dõi' : 'Theo dõi'}
                              </Text>
                            </>
                          )}
                        </TouchableOpacity>

                        {friendStatusLoading ? (
                          <View style={[styles.outlineActionBtn, styles.disabledBtn]}>
                            <ActivityIndicator size="small" color={colors.primary} />
                          </View>
                        ) : friendRelation === 'incoming' ? (
                          <>
                            <TouchableOpacity
                              style={[styles.primaryActionBtn, busyFriend && styles.disabledBtn]}
                              disabled={busyFriend}
                              onPress={() => void handleRespondFriendRequest('accept')}
                            >
                              {busyFriend ? (
                                <ActivityIndicator size="small" color={colors.textLight} />
                              ) : (
                                <Text
                                  style={styles.primaryActionText}
                                  numberOfLines={1}
                                  allowFontScaling={false}
                                >
                                  Chấp nhận
                                </Text>
                              )}
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[styles.iconRejectBtn, busyFriend && styles.disabledBtn]}
                              disabled={busyFriend}
                              onPress={() => void handleRespondFriendRequest('reject')}
                              accessibilityLabel="Từ chối kết bạn"
                            >
                              <Ionicons name="close" size={18} color={colors.danger} />
                            </TouchableOpacity>
                          </>
                        ) : friendRelation === 'friends' ? (
                          <TouchableOpacity
                            style={[styles.outlineActionBtn, busyFriend && styles.disabledBtn]}
                            disabled={busyFriend}
                            onPress={handleUnfriend}
                          >
                            <Ionicons name="people-outline" size={15} color={colors.primary} />
                            <Text
                              style={styles.outlineActionText}
                              numberOfLines={1}
                              allowFontScaling={false}
                            >
                              Bạn bè
                            </Text>
                          </TouchableOpacity>
                        ) : friendRelation === 'outgoing' ? (
                          <TouchableOpacity
                            style={[styles.outlineActionBtn, busyFriend && styles.disabledBtn]}
                            disabled={busyFriend}
                            onPress={() => void handleCancelFriendRequest()}
                          >
                            {busyFriend ? (
                              <ActivityIndicator size="small" color={colors.primary} />
                            ) : (
                              <Text
                                style={styles.outlineActionText}
                                numberOfLines={1}
                                allowFontScaling={false}
                              >
                                Huỷ lời mời
                              </Text>
                            )}
                          </TouchableOpacity>
                        ) : (
                          <TouchableOpacity
                            style={[styles.secondaryActionBtn, busyFriend && styles.disabledBtn]}
                            disabled={busyFriend}
                            onPress={() => void handleSendFriendRequest()}
                          >
                            {busyFriend ? (
                              <ActivityIndicator size="small" color={colors.textLight} />
                            ) : (
                              <>
                                <Ionicons
                                  name="person-add-outline"
                                  size={15}
                                  color={colors.textLight}
                                />
                                <Text
                                  style={styles.primaryActionText}
                                  numberOfLines={1}
                                  allowFontScaling={false}
                                >
                                  Kết bạn
                                </Text>
                              </>
                            )}
                          </TouchableOpacity>
                        )}
                      </View>
                    ) : null}

                    {/* Recent Public Posts (bấm để mở thẳng bài viết ở tab Cộng đồng) */}
                    <View style={styles.postsSection}>
                      <Text style={styles.postsSectionTitle}>Bài viết gần đây</Text>
                      {posts.length === 0 ? (
                        <Text style={styles.emptyPostsText}>Chưa có bài viết công khai nào.</Text>
                      ) : (
                        posts.map((post) => {
                          const firstImg = (post.assets ?? []).find((a) =>
                            String(a.contentType || '').toLowerCase().startsWith('image/')
                          )?.url;
                          const bodyText = decodeHtmlEntities((post.body || '').trim());
                          const tripName =
                            post.tripAttachment?.available && post.tripAttachment?.name
                              ? decodeHtmlEntities(post.tripAttachment.name)
                              : '';
                          return (
                            <TouchableOpacity
                              key={post.id}
                              style={styles.postRow}
                              activeOpacity={0.78}
                              onPress={() => handleOpenPost(post)}
                            >
                              {firstImg ? (
                                <ResilientImage
                                  uri={firstImg}
                                  style={styles.postThumb}
                                  containerStyle={styles.postThumbWrap}
                                />
                              ) : (
                                <View style={styles.postThumbPlaceholder}>
                                  <Ionicons
                                    name={tripName ? 'map-outline' : 'chatbubble-ellipses-outline'}
                                    size={18}
                                    color={colors.primary}
                                  />
                                </View>
                              )}
                              <View style={styles.postInfo}>
                                {tripName ? (
                                  <Text style={styles.postTripTitle} numberOfLines={1}>
                                    {tripName}
                                  </Text>
                                ) : null}
                                <Text style={styles.postBody} numberOfLines={2}>
                                  {bodyText || 'Chia sẻ khoảnh khắc hành trình'}
                                </Text>
                                <View style={styles.postMetaRow}>
                                  <Text style={styles.postMetaText} numberOfLines={1}>
                                    {formatShortDate(post.createdTime)}
                                  </Text>
                                  <View style={styles.postCounts}>
                                    <Ionicons
                                      name={
                                        post.tripAttachment?.available
                                          ? 'star-outline'
                                          : 'heart-outline'
                                      }
                                      size={12}
                                      color={colors.textMuted}
                                    />
                                    <Text style={styles.postMetaText}>
                                      {post.tripAttachment?.available
                                        ? typeof post.ratingAverage === 'number'
                                          ? post.ratingAverage.toFixed(1)
                                          : '-'
                                        : post.likeCount}
                                    </Text>
                                    <Ionicons
                                      name="chatbubble-outline"
                                      size={12}
                                      color={colors.textMuted}
                                      style={styles.metaIconGap}
                                    />
                                    <Text style={styles.postMetaText}>{post.commentCount}</Text>
                                  </View>
                                </View>
                              </View>
                              <Ionicons
                                name="chevron-forward"
                                size={16}
                                color={colors.textMuted}
                              />
                            </TouchableOpacity>
                          );
                        })
                      )}
                    </View>
                  </>
                )}
              </View>
            </ScrollView>
          ) : (
            <>
              <View style={styles.subHeader}>
                <Text style={styles.subHeaderTitle} numberOfLines={1}>
                  {viewMode === 'followers' ? 'Người theo dõi' : 'Đang theo dõi'}
                </Text>
              </View>
              <View style={styles.followListContainer}>
              <View style={styles.followSearchBar}>
                <Ionicons name="search-outline" size={16} color={colors.textMuted} />
                <TextInput
                  style={styles.followSearchInput}
                  value={followSearch}
                  onChangeText={handleFollowSearchChange}
                  placeholder="Tìm theo tên hiển thị hoặc tên tài khoản..."
                  placeholderTextColor={colors.textMuted}
                  maxLength={100}
                />
                {followSearch.length > 0 ? (
                  <TouchableOpacity onPress={() => handleFollowSearchChange('')}>
                    <Ionicons name="close-circle" size={16} color={colors.textMuted} />
                  </TouchableOpacity>
                ) : null}
              </View>

              <ScrollView
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.followListContent}
              >
                {followLoading ? (
                  <ActivityIndicator
                    size="small"
                    color={colors.primary}
                    style={styles.listSpinner}
                  />
                ) : followError ? (
                  <Text selectable style={styles.errorText}>
                    {followError}
                  </Text>
                ) : followItems.length === 0 ? (
                  <Text style={styles.emptyPostsText}>
                    {followSearch.trim()
                      ? 'Không tìm thấy tài khoản phù hợp.'
                      : viewMode === 'followers'
                        ? 'Chưa có người theo dõi.'
                        : 'Chưa theo dõi tài khoản nào.'}
                  </Text>
                ) : (
                  <>
                    {followItems.map((item) => {
                      const u = item.user;
                      const label = decodeHtmlEntities(u.displayName || u.username || 'Thành viên');
                      return (
                        <TouchableOpacity
                          key={u.id}
                          style={styles.followRow}
                          activeOpacity={0.75}
                          onPress={() => handleDrillIntoUser(u.id)}
                        >
                          <Avatar
                            uri={u.avatarUrl || null}
                            name={label}
                            size="sm"
                            style={styles.followRowAvatar}
                          />
                          <View style={styles.followRowInfo}>
                            <Text style={styles.followRowName} numberOfLines={1}>
                              {label}
                            </Text>
                            <Text style={styles.followRowUser} numberOfLines={1}>
                              @{decodeHtmlEntities(u.username)}
                            </Text>
                          </View>
                          <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
                        </TouchableOpacity>
                      );
                    })}

                    {followHasMore && followCursor ? (
                      <TouchableOpacity
                        style={styles.loadMoreBtn}
                        disabled={followLoadingMore}
                        onPress={() => {
                          if (activeUserId && (viewMode === 'followers' || viewMode === 'following')) {
                            void loadFollowList(activeUserId, viewMode, followSearch, followCursor);
                          }
                        }}
                      >
                        {followLoadingMore ? (
                          <ActivityIndicator size="small" color={colors.primary} />
                        ) : (
                          <Text style={styles.loadMoreText} numberOfLines={1}>
                            Tải thêm
                          </Text>
                        )}
                      </TouchableOpacity>
                    ) : null}
                  </>
                )}
              </ScrollView>
            </View>
            </>
          )}

          {/* Inline Full-Size Avatar Preview (avoids nested Modal freeze on iOS) */}
          {expandedAvatar && resolvedAvatarUrl ? (
            <TouchableOpacity
              style={styles.avatarLightbox}
              activeOpacity={1}
              onPress={() => setExpandedAvatar(false)}
            >
              <ResilientImage
                uri={resolvedAvatarUrl}
                style={styles.avatarLightboxImg}
                resizeMode="contain"
              />
              <TouchableOpacity
                style={styles.avatarLightboxClose}
                onPress={() => setExpandedAvatar(false)}
              >
                <Ionicons name="close" size={20} color={colors.textLight} />
              </TouchableOpacity>
            </TouchableOpacity>
          ) : null}
        </View>
      </KeyboardAvoidingView>
      <AppToast inModal active={visible} />
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.52)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 28,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '88%',
    backgroundColor: colors.card,
    borderRadius: 22,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.borderLight,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.22,
    shadowRadius: 14,
    elevation: 10,
  },
  cover: {
    height: 100,
    width: '100%',
    position: 'relative',
    backgroundColor: colors.primaryDark,
    overflow: 'hidden',
  },
  coverBackBtn: {
    position: 'absolute',
    top: 12,
    left: 12,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(0,0,0,0.38)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 12,
  },
  coverCloseBtn: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(0,0,0,0.38)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 12,
  },
  subHeader: {
    height: 54,
    backgroundColor: colors.primaryDark,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 52,
  },
  subHeaderTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: colors.textLight,
  },
  profileScrollContent: {
    paddingBottom: 22,
  },
  bodyInner: {
    paddingHorizontal: 18,
  },
  selfHintPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: 11,
    height: 36,
    marginBottom: 14,
  },
  selfHintText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  loadingWrap: {
    paddingVertical: 42,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: {
    fontSize: 13,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  bodyContent: {
    paddingHorizontal: 18,
    paddingBottom: 22,
  },
  avatarHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 10,
  },
  avatarWrap: {
    width: 74,
    height: 74,
    borderRadius: 37,
    borderWidth: 3,
    borderColor: colors.card,
    marginTop: -36,
    backgroundColor: colors.surface,
    overflow: 'hidden',
    elevation: 4,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 5,
  },
  avatarImg: {
    width: '100%',
    height: '100%',
    borderRadius: 34,
  },
  identityCol: {
    flex: 1,
    marginLeft: 12,
    paddingTop: 8,
  },
  displayName: {
    fontSize: 17.5,
    fontWeight: '800',
    color: colors.heading,
    lineHeight: 23,
  },
  username: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.primary,
    marginTop: 1,
  },
  joinedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 3,
  },
  joinedText: {
    fontSize: 11.5,
    color: colors.textMuted,
    fontWeight: '500',
  },
  errorBox: {
    backgroundColor: colors.dangerBg,
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
    gap: 8,
  },
  errorText: {
    fontSize: 12.5,
    color: colors.danger,
    lineHeight: 18,
  },
  retryBtn: {
    alignSelf: 'flex-start',
    backgroundColor: colors.card,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  retryBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  bioText: {
    fontSize: 13.5,
    color: colors.textSecondary,
    lineHeight: 20,
    marginBottom: 10,
  },
  vehiclePill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 12,
    maxWidth: '100%',
    overflow: 'hidden',
  },
  vehicleText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.heading,
    flexShrink: 1,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingVertical: 10,
    marginBottom: 12,
    overflow: 'hidden',
  },
  statItem: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 6,
  },
  statNum: {
    fontSize: 16.5,
    fontWeight: '800',
    color: colors.heading,
  },
  statLbl: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
    marginTop: 1,
  },
  statDivider: {
    width: 1,
    height: 24,
    backgroundColor: colors.border,
  },
  actionsWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
  },
  primaryActionBtn: {
    flex: 1,
    height: 38,
    borderRadius: 11,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 10,
    overflow: 'hidden',
  },
  secondaryActionBtn: {
    flex: 1,
    height: 38,
    borderRadius: 11,
    backgroundColor: colors.secondary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 10,
    overflow: 'hidden',
  },
  outlineActionBtn: {
    flex: 1,
    height: 38,
    borderRadius: 11,
    backgroundColor: colors.card,
    borderWidth: 1.5,
    borderColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 10,
    overflow: 'hidden',
  },
  iconRejectBtn: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: colors.dangerBg,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  primaryActionText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textLight,
    includeFontPadding: false,
  },
  outlineActionText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
    includeFontPadding: false,
  },
  disabledBtn: {
    opacity: 0.6,
  },
  postsSection: {
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    paddingTop: 12,
  },
  postsSectionTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 8,
  },
  emptyPostsText: {
    fontSize: 12.5,
    color: colors.textMuted,
    textAlign: 'center',
    paddingVertical: 14,
  },
  postRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: 8,
    marginBottom: 8,
    gap: 10,
    overflow: 'hidden',
  },
  postThumbWrap: {
    width: 52,
    height: 52,
    borderRadius: 9,
    overflow: 'hidden',
    backgroundColor: colors.cardBg,
    flexShrink: 0,
  },
  postThumb: {
    width: '100%',
    height: '100%',
  },
  postThumbPlaceholder: {
    width: 52,
    height: 52,
    borderRadius: 9,
    backgroundColor: colors.cardBg,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  postInfo: {
    flex: 1,
    minWidth: 0,
  },
  postTripTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
    marginBottom: 2,
  },
  postBody: {
    fontSize: 12.5,
    color: colors.textPrimary,
    lineHeight: 17,
  },
  postMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  postCounts: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  metaIconGap: {
    marginLeft: 6,
  },
  postMetaText: {
    fontSize: 11,
    color: colors.textMuted,
    fontWeight: '600',
  },
  followListContainer: {
    maxHeight: 420,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 14,
  },
  followSearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    height: 40,
    gap: 8,
    marginBottom: 10,
  },
  followSearchInput: {
    flex: 1,
    fontSize: 13.5,
    color: colors.heading,
    paddingVertical: 0,
  },
  followListContent: {
    paddingBottom: 12,
  },
  listSpinner: {
    marginVertical: 24,
  },
  followRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  followRowAvatar: {
    marginRight: 10,
  },
  followRowInfo: {
    flex: 1,
    marginRight: 8,
  },
  followRowName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.heading,
  },
  followRowUser: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 1,
  },
  loadMoreBtn: {
    marginTop: 10,
    alignSelf: 'center',
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  loadMoreText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  avatarLightbox: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    zIndex: 20,
  },
  avatarLightboxImg: {
    width: '100%',
    height: '80%',
  },
  avatarLightboxClose: {
    position: 'absolute',
    top: 16,
    right: 16,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
