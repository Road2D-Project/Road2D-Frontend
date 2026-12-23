import React, { useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
  Share,
  Switch,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation, useRoute, useFocusEffect } from '@react-navigation/native';
import { colors } from '../../theme/colors';
import { ListLoadingState } from '../../components/common/LoadingScreen';
import { AppToast } from '../../components/common/AppToast';
import { EmptyState } from '../../components/common/EmptyState';
import { showToast } from '../../store/useToastStore';
import { MediaLightboxModal, LightboxMediaAsset } from '../../components/common/MediaLightboxModal';
import { UserProfileModal } from '../../components/common/UserProfileModal';
import { ResilientImage } from '../../components/common/ResilientImage';
import { Avatar } from '../../components/ui/Avatar';
import { useAuthStore } from '../../store/useAuthStore';
import { useTripStore } from '../../store/useTripStore';
import { isSameId, isLeaderRole, normalizeTripStatus } from '../../utils/idUtils';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';
import chatService, {
  ConversationSummary,
  ChatMessage,
  PollItem,
  ConversationMediaItem,
  ConversationLinkItem,
} from '../../services/api/chatService';
import tripService from '../../services/api/tripService';
import friendService from '../../services/api/friendService';
import { getApiErrorMessage, showErrorAlert } from '../../utils/apiError';
import type { Trip, TripMember } from '../../types';
import type { FriendItem } from '../../services/api/friendService';
import type {
  ConversationDetailsRouteProp,
  ConversationDetailsScreenNavigationProp,
} from '../../types/navigation';

const formatShortDateTime = (iso?: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${hh}:${mm} ${dd}/${mo}/${d.getFullYear()}`;
};

const ConversationDetailsScreen = () => {
  const navigation = useNavigation<ConversationDetailsScreenNavigationProp>();
  const route = useRoute<ConversationDetailsRouteProp>();
  const { conversationId, tripId: paramTripId, conversationName, myRole: paramRole } = route.params;

  const currentUserId = useAuthStore((s) => s.user?.id || '');
  const { isKeyboardVisible } = useKeyboardHeight();

  const [loading, setLoading] = useState(true);
  const [conversation, setConversation] = useState<ConversationSummary | null>(null);
  const [trip, setTrip] = useState<Trip | null>(null);
  const [members, setMembers] = useState<TripMember[]>([]);
  const [recentMessages, setRecentMessages] = useState<ChatMessage[]>([]);
  const [polls, setPolls] = useState<PollItem[]>([]);

  // Rename / Avatar Modal
  const [renameModalVisible, setRenameModalVisible] = useState(false);
  const [draftGroupName, setDraftGroupName] = useState('');
  const [savingGroupMeta, setSavingGroupMeta] = useState(false);

  // Add Member Modal
  const [inviteModalVisible, setInviteModalVisible] = useState(false);
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [invitingUserId, setInvitingUserId] = useState<string | null>(null);

  // UserProfileModal state (iOS-safe close/reopen quanh modal đang mở)
  const [profileModal, setProfileModal] = useState<{
    visible: boolean;
    userId: string | null;
    username?: string;
    displayName?: string;
    avatarUrl?: string | null;
  }>({ visible: false, userId: null });
  const reopenModalRef = React.useRef<'invite' | 'nickname' | null>(null);
  const profileTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (profileTimerRef.current) clearTimeout(profileTimerRef.current);
    };
  }, []);

  const openDetailsUserProfile = (
    target: { userId?: string; username?: string; nickname?: string; name?: string; avatar?: string; avatarUrl?: string },
    source: 'invite' | 'nickname'
  ) => {
    if (!target.userId) return;
    reopenModalRef.current = source;
    if (source === 'invite') setInviteModalVisible(false);
    else setNicknameModalVisible(false);
    const delay = Platform.OS === 'ios' ? 220 : 0;
    if (profileTimerRef.current) clearTimeout(profileTimerRef.current);
    profileTimerRef.current = setTimeout(() => {
      setProfileModal({
        visible: true,
        userId: target.userId || null,
        username: target.username,
        displayName: target.nickname || target.name || target.username,
        avatarUrl: target.avatarUrl || target.avatar || null,
      });
    }, delay);
  };

  // Nickname Modal
  const [nicknameModalVisible, setNicknameModalVisible] = useState(false);
  const [draftMyNickname, setDraftMyNickname] = useState('');
  const [savingNickname, setSavingNickname] = useState(false);

  // Search Messages Modal
  const [searchModalVisible, setSearchModalVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Media & Links Modal
  const [mediaModalVisible, setMediaModalVisible] = useState(false);
  const [mediaTab, setMediaTab] = useState<'media' | 'links'>('media');
  const [mediaFilter, setMediaFilter] = useState<'all' | 'image' | 'video'>('all');
  const [sharedMedia, setSharedMedia] = useState<ConversationMediaItem[]>([]);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaLoadingMore, setMediaLoadingMore] = useState(false);
  const [mediaHasMore, setMediaHasMore] = useState(false);
  const [mediaCursor, setMediaCursor] = useState<string | undefined>(undefined);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [previewGallery, setPreviewGallery] = useState<{
    assets: LightboxMediaAsset[];
    index: number;
  } | null>(null);

  // Shared Links state (GET /v1/conversations/:id/links)
  const [sharedLinks, setSharedLinks] = useState<ConversationLinkItem[]>([]);
  const [linksLoading, setLinksLoading] = useState(false);
  const [linksLoadingMore, setLinksLoadingMore] = useState(false);
  const [linksHasMore, setLinksHasMore] = useState(false);
  const [linksCursor, setLinksCursor] = useState<string | undefined>(undefined);
  const [linksError, setLinksError] = useState<string | null>(null);

  // Polls Modal
  const [pollsModalVisible, setPollsModalVisible] = useState(false);

  // Mute / Leave loading
  const [togglingMute, setTogglingMute] = useState(false);
  const [leavingTrip, setLeavingTrip] = useState(false);
  const [loadingInviteLink, setLoadingInviteLink] = useState(false);

  const effectiveTripId = conversation?.tripId || paramTripId || trip?.id || '';
  const effectiveRole = conversation?.myRole || paramRole || 'member';
  const canManageGroup = isLeaderRole(effectiveRole);
  const canCreateInviteLink =
    canManageGroup || String(effectiveRole || '').toLowerCase() === 'admin';
  const isTripPlanning = Boolean(trip && normalizeTripStatus(trip.status) === 'PLANNING');
  const isTripCompleted = trip ? normalizeTripStatus(trip.status) === 'COMPLETED' : false;
  const isMuted = Boolean(
    conversation?.mutedUntil && new Date(conversation.mutedUntil).getTime() > Date.now()
  );

  const loadDetails = useCallback(async () => {
    setLoading(true);
    try {
      const [conv, msgPage, pollPage] = await Promise.all([
        chatService.getConversation(conversationId),
        chatService.getMessages(conversationId, { limit: 100 }).catch(() => ({ messages: [], hasMore: false })),
        chatService.listPolls(conversationId, { limit: 20 }).catch(() => ({ items: [], hasMore: false })),
      ]);
      setConversation(conv);
      setRecentMessages(msgPage.messages);
      setPolls(pollPage.items);

      const tid = conv?.tripId || paramTripId;
      if (tid) {
        const [tripData, memberList] = await Promise.all([
          tripService.getTripById(tid).catch(() => null),
          tripService.getTripMembers(tid).catch(() => []),
        ]);
        if (tripData) setTrip(tripData);
        setMembers(memberList);
      }
    } catch (err: unknown) {
      showErrorAlert('Không thể tải thông tin đoạn chat', err, 'Vui lòng thử lại.');
    } finally {
      setLoading(false);
    }
  }, [conversationId, paramTripId]);

  useFocusEffect(
    useCallback(() => {
      void loadDetails();
    }, [loadDetails])
  );

  const displayName = conversation?.name || trip?.name || conversationName || 'Nhóm chuyến đi';
  const activeCount = conversation?.activeMemberCount ?? members.length;

  const filteredMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return recentMessages
      .filter((m) => !m.deletedAt && m.text && m.text.toLowerCase().includes(q))
      .reverse();
  }, [recentMessages, searchQuery]);

  const loadSharedMedia = useCallback(
    async (filter: 'all' | 'image' | 'video', cursor?: string) => {
      if (cursor) {
        setMediaLoadingMore(true);
      } else {
        setMediaLoading(true);
        setMediaError(null);
      }
      try {
        const res = await chatService.listConversationMedia(conversationId, {
          type: filter === 'all' ? undefined : filter,
          cursor,
          limit: 24,
        });
        setSharedMedia((prev) => {
          if (!cursor) return res.media;
          const existingKeys = new Set(prev.map((m) => `${m.messageId}_${m.assetId}`));
          const additions = res.media.filter((m) => !existingKeys.has(`${m.messageId}_${m.assetId}`));
          return [...prev, ...additions];
        });
        setMediaHasMore(res.hasMore);
        setMediaCursor(res.nextCursor);
      } catch (err: unknown) {
        if (!cursor) {
          setMediaError(getApiErrorMessage(err, 'Không thể tải danh sách file phương tiện.'));
          setSharedMedia([]);
        } else {
          showErrorAlert('Không thể tải thêm', err, 'Vui lòng thử lại.');
        }
      } finally {
        setMediaLoading(false);
        setMediaLoadingMore(false);
      }
    },
    [conversationId]
  );

  const loadSharedLinks = useCallback(
    async (cursor?: string) => {
      if (cursor) {
        setLinksLoadingMore(true);
      } else {
        setLinksLoading(true);
        setLinksError(null);
      }
      try {
        const res = await chatService.listConversationLinks(conversationId, {
          cursor,
          limit: 30,
        });
        setSharedLinks((prev) => {
          if (!cursor) return res.links;
          const existingIds = new Set(prev.map((item) => item.messageId));
          const additions = res.links.filter((item) => !existingIds.has(item.messageId));
          return [...prev, ...additions];
        });
        setLinksHasMore(res.hasMore);
        setLinksCursor(res.nextCursor);
      } catch (err: unknown) {
        if (!cursor) {
          setLinksError(getApiErrorMessage(err, 'Không thể tải danh sách liên kết đã chia sẻ.'));
          setSharedLinks([]);
        } else {
          showErrorAlert('Không thể tải thêm liên kết', err, 'Vui lòng thử lại.');
        }
      } finally {
        setLinksLoading(false);
        setLinksLoadingMore(false);
      }
    },
    [conversationId]
  );

  const handleOpenMediaModal = () => {
    setMediaTab('media');
    setMediaModalVisible(true);
    void loadSharedMedia(mediaFilter);
  };

  const handleChangeMediaFilter = (nextFilter: 'all' | 'image' | 'video') => {
    setMediaFilter(nextFilter);
    void loadSharedMedia(nextFilter);
  };

  const handleOpenRenameModal = () => {
    setDraftGroupName(displayName);
    setRenameModalVisible(true);
  };

  const handleSaveGroupName = async (clearAvatar = false) => {
    if (savingGroupMeta) return;
    const trimmedName = draftGroupName.trim();

    if (trimmedName.length > 255) {
      Alert.alert('Tên quá dài', 'Tên đoạn chat quá dài, vui lòng nhập ngắn hơn.');
      return;
    }

    const payload: { name?: string; avt_url?: string | null } = {};
    if (trimmedName && trimmedName !== displayName) {
      payload.name = trimmedName;
    }
    if (clearAvatar) {
      payload.avt_url = null;
    }

    if (payload.name === undefined && payload.avt_url === undefined) {
      setRenameModalVisible(false);
      return;
    }

    setSavingGroupMeta(true);
    try {
      const updated = await chatService.updateConversation(conversationId, payload);
      setConversation(updated);
      setRenameModalVisible(false);
      showToast('Đã cập nhật thông tin đoạn chat');
    } catch (err: unknown) {
      showErrorAlert('Không thể cập nhật', err, 'Vui lòng thử lại sau.');
    } finally {
      setSavingGroupMeta(false);
    }
  };

  const handleChangeGroupImage = async () => {
    if (!effectiveTripId || !canManageGroup) return;
    if (renameModalVisible) {
      setRenameModalVisible(false);
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });
      if (picked.canceled || !picked.assets?.[0]) return;
      setSavingGroupMeta(true);
      const asset = picked.assets[0];
      const url = await tripService.uploadTripImage(
        effectiveTripId,
        asset.uri,
        asset.mimeType || 'image/jpeg',
        asset.fileSize
      );
      setTrip((prev) => (prev ? { ...prev, coverImage: url } : prev));
      let convSyncFailed = false;
      try {
        await chatService.updateConversation(conversationId, { avt_url: url });
        setConversation((prev) => (prev ? { ...prev, avt_url: url } : prev));
      } catch (convErr: unknown) {
        convSyncFailed = true;
        showErrorAlert(
          'Chưa cập nhật được ảnh đại diện đoạn chat',
          convErr,
          'Ảnh bìa chuyến đi đã đổi nhưng chưa đồng bộ sang đoạn chat.'
        );
      }
      if (!convSyncFailed) {
        showToast('Đã cập nhật ảnh đại diện nhóm');
      }
    } catch (err: unknown) {
      showErrorAlert('Không thể đổi ảnh', err, 'Vui lòng thử lại sau.');
    } finally {
      setSavingGroupMeta(false);
    }
  };

  const handleOpenInviteModal = async () => {
    setInviteModalVisible(true);
    setLoadingFriends(true);
    try {
      const res = await friendService.getFriends();
      const memberSet = new Set(members.map((m) => String(m.userId || '').toLowerCase()));
      setFriends(res.friends.filter((f) => !memberSet.has(String(f.userId || '').toLowerCase())));
    } catch (err: unknown) {
      setFriends([]);
      showErrorAlert('Không thể tải danh sách bạn bè', err, 'Vui lòng thử lại sau.');
    } finally {
      setLoadingFriends(false);
    }
  };

  const handleInviteFriend = async (friendId: string) => {
    if (!effectiveTripId || invitingUserId) return;
    setInvitingUserId(friendId);
    try {
      await tripService.inviteTripMember(effectiveTripId, friendId);
      setFriends((prev) => prev.filter((f) => f.userId !== friendId));
      showToast('Đã gửi lời mời tham gia');
    } catch (err: unknown) {
      showErrorAlert('Không thể mời thành viên', err, 'Vui lòng thử lại sau.');
    } finally {
      setInvitingUserId(null);
    }
  };

  const handleOpenNicknameModal = () => {
    const me = members.find((m) => isSameId(m.userId, currentUserId));
    setDraftMyNickname(me?.nickname || '');
    setNicknameModalVisible(true);
  };

  const handleSaveMyNickname = async () => {
    if (!effectiveTripId || !currentUserId || savingNickname) return;
    const trimmedNickname = draftMyNickname.trim();
    if (!trimmedNickname) {
      Alert.alert('Thiếu biệt danh', 'Vui lòng nhập biệt danh trước khi lưu.');
      return;
    }
    setSavingNickname(true);
    try {
      await tripService.updateTripMember(effectiveTripId, currentUserId, {
        nickname: trimmedNickname,
      });
      await loadDetails();
      setNicknameModalVisible(false);
      showToast('Đã cập nhật biệt danh');
    } catch (err: unknown) {
      showErrorAlert('Không thể đổi biệt danh', err, 'Vui lòng thử lại sau.');
    } finally {
      setSavingNickname(false);
    }
  };

  const handleShareInviteLink = async () => {
    if (!effectiveTripId) return;
    if (!canCreateInviteLink && !trip?.inviteCode) {
      Alert.alert('Chưa có quyền', 'Bạn chưa có quyền tạo liên kết mời.');
      return;
    }
    setLoadingInviteLink(true);
    try {
      const code = trip?.inviteCode || (await tripService.getOrCreateInviteLink(effectiveTripId));
      if (!code) {
        Alert.alert('Chưa có mã mời', 'Không thể lấy mã mời lúc này.');
        return;
      }
      await Share.share({
        message: `Tham gia hành trình "${displayName}" trên Road2D với mã mời: ${code}`,
      });
    } catch (err: unknown) {
      showErrorAlert('Không thể tạo liên kết mời', err, 'Vui lòng thử lại.');
    } finally {
      setLoadingInviteLink(false);
    }
  };

  const handleToggleMute = async () => {
    if (togglingMute) return;
    setTogglingMute(true);
    try {
      const nextMute = isMuted ? null : new Date(Date.now() + 8 * 3600 * 1000).toISOString();
      const updated = await chatService.updateMutePreferences(conversationId, nextMute);
      setConversation(updated);
      showToast(nextMute ? 'Đã tắt thông báo đoạn chat' : 'Đã bật lại thông báo');
    } catch (err: unknown) {
      showErrorAlert('Không thể cập nhật thông báo', err, 'Vui lòng thử lại.');
    } finally {
      setTogglingMute(false);
    }
  };

  const handleConfirmLeaveGroup = () => {
    if (!effectiveTripId || leavingTrip) return;
    Alert.alert(
      'Rời khỏi đoạn chat',
      'Đoạn chat gắn liền với chuyến đi. Khi rời đi, bạn sẽ rời khỏi cả chuyến đi và không thể xem tin nhắn nhóm nữa.',
      [
        { text: 'Huỷ', style: 'cancel' },
        {
          text: 'Rời khỏi',
          style: 'destructive',
          onPress: async () => {
            setLeavingTrip(true);
            try {
              await useTripStore.getState().leaveTrip(effectiveTripId);
              navigation.popToTop();
            } catch (err: unknown) {
              showErrorAlert('Không thể rời nhóm', err, 'Vui lòng thử lại.');
            } finally {
              setLeavingTrip(false);
            }
          },
        },
      ]
    );
  };

  const groupAvatarUri = conversation?.avt_url || trip?.coverImage || '';
  const avatarOne = members[0]?.avatar;
  const avatarTwo = members[1]?.avatar;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <StatusBar barStyle="dark-content" />

      {/* Top Bar */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={22} color={colors.heading} />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          Thông tin đoạn chat
        </Text>
        <View style={{ width: 34 }} />
      </View>

      {loading ? (
        <ListLoadingState message="Đang tải thông tin đoạn chat..." count={3} />
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
          {/* Avatar Cluster & Group Identity */}
          <View style={styles.identitySection}>
            {groupAvatarUri ? (
              <ResilientImage
                uri={groupAvatarUri}
                containerStyle={styles.singleGroupAvatar}
                style={styles.stackImg}
                fallback={
                  <View style={[styles.stackImg, styles.stackFallback]}>
                    <Text style={styles.stackFallbackText}>
                      {(displayName.charAt(0) || 'R').toUpperCase()}
                    </Text>
                  </View>
                }
              />
            ) : (
              <View style={styles.stackedAvatars}>
                <View style={[styles.stackCircleBack, styles.stackFallback]}>
                  {avatarTwo ? (
                    <ResilientImage
                      uri={avatarTwo}
                      style={styles.stackImg}
                      fallback={
                        <Text style={styles.stackFallbackText}>
                          {(members[1]?.name?.charAt(0) || 'D').toUpperCase()}
                        </Text>
                      }
                    />
                  ) : (
                    <Text style={styles.stackFallbackText}>
                      {(members[1]?.name?.charAt(0) || 'D').toUpperCase()}
                    </Text>
                  )}
                </View>
                <View style={[styles.stackCircleFront, styles.stackFallback]}>
                  {avatarOne ? (
                    <ResilientImage
                      uri={avatarOne}
                      style={styles.stackImg}
                      fallback={
                        <Text style={styles.stackFallbackText}>
                          {(displayName.charAt(0) || 'R').toUpperCase()}
                        </Text>
                      }
                    />
                  ) : (
                    <Text style={styles.stackFallbackText}>
                      {(displayName.charAt(0) || 'R').toUpperCase()}
                    </Text>
                  )}
                </View>
              </View>
            )}

            <Text style={styles.groupName} numberOfLines={2}>
              {displayName}
            </Text>

            <View style={styles.statusPill}>
              <View style={styles.statusDot} />
              <Text style={styles.statusPillText}>{activeCount} thành viên đang hoạt động</Text>
            </View>

            <TouchableOpacity onPress={handleOpenRenameModal} activeOpacity={0.75}>
              <Text style={styles.renameActionLink}>
                {canManageGroup ? 'Đổi tên hoặc ảnh' : 'Đổi tên đoạn chat'}
              </Text>
            </TouchableOpacity>

            {/* Quick Actions Row — ẩn Thêm / Biệt danh khi chuyến không còn ở trạng thái PLANNING */}
            <View style={styles.quickActionGrid}>
              {isTripPlanning ? (
                <TouchableOpacity style={styles.quickCircleItem} onPress={handleOpenInviteModal}>
                  <View style={styles.quickCircleBtn}>
                    <Ionicons name="person-add-outline" size={20} color={colors.heading} />
                  </View>
                  <Text style={styles.quickCircleLabel} numberOfLines={1}>
                    Thêm
                  </Text>
                </TouchableOpacity>
              ) : null}

              {isTripPlanning ? (
                <TouchableOpacity style={styles.quickCircleItem} onPress={handleOpenNicknameModal}>
                  <View style={styles.quickCircleBtn}>
                    <Ionicons name="pricetag-outline" size={20} color={colors.heading} />
                  </View>
                  <Text style={styles.quickCircleLabel} numberOfLines={1}>
                    Biệt danh
                  </Text>
                </TouchableOpacity>
              ) : null}

              <TouchableOpacity
                style={styles.quickCircleItem}
                onPress={() => setSearchModalVisible(true)}
              >
                <View style={styles.quickCircleBtn}>
                  <Ionicons name="search-outline" size={20} color={colors.heading} />
                </View>
                <Text style={styles.quickCircleLabel} numberOfLines={1}>
                  Tìm kiếm
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.quickCircleItem}
                onPress={() => setPollsModalVisible(true)}
              >
                <View style={styles.quickCircleBtn}>
                  <Ionicons name="stats-chart-outline" size={20} color={colors.heading} />
                </View>
                <Text style={styles.quickCircleLabel} numberOfLines={1}>
                  Bình chọn
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Section 1: Thông tin về đoạn chat */}
          <Text style={styles.groupHeading}>Thông tin về đoạn chat</Text>
          <View style={styles.groupCard}>
            <TouchableOpacity
              style={styles.menuItemRow}
              onPress={handleOpenMediaModal}
            >
              <Ionicons name="images-outline" size={21} color={colors.heading} style={styles.menuIcon} />
              <Text style={styles.menuItemText} numberOfLines={1}>
                File phương tiện và liên kết
              </Text>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.menuItemRow, isTripCompleted && styles.menuItemRowLast]}
              onPress={() => {
                if (effectiveTripId) {
                  navigation.navigate('TeamRoster', { tripId: effectiveTripId });
                }
              }}
            >
              <Ionicons name="people-outline" size={21} color={colors.heading} style={styles.menuIcon} />
              <Text style={styles.menuItemText} numberOfLines={1}>
                Xem thành viên trong đoạn chat ({activeCount})
              </Text>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </TouchableOpacity>

            {!isTripCompleted ? (
              <TouchableOpacity
                style={[styles.menuItemRow, styles.menuItemRowLast]}
                onPress={handleShareInviteLink}
                disabled={loadingInviteLink}
              >
                <Ionicons name="link-outline" size={21} color={colors.heading} style={styles.menuIcon} />
                <Text style={styles.menuItemText} numberOfLines={1}>
                  Liên kết mời tham gia
                </Text>
                {loadingInviteLink ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                )}
              </TouchableOpacity>
            ) : null}
          </View>

          {/* Section 2: Hành động */}
          <Text style={styles.groupHeading}>Hành động</Text>
          <View style={styles.groupCard}>
            <View style={styles.menuItemRow}>
              <Ionicons
                name={isMuted ? 'notifications-off-outline' : 'notifications-outline'}
                size={21}
                color={colors.heading}
                style={styles.menuIcon}
              />
              <Text style={styles.menuItemText} numberOfLines={1}>
                Tắt thông báo về đoạn chat
              </Text>
              <Switch
                value={isMuted}
                onValueChange={handleToggleMute}
                disabled={togglingMute}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor="#FFFFFF"
              />
            </View>

            <TouchableOpacity
              style={styles.menuItemRow}
              onPress={() => {
                if (effectiveTripId) {
                  navigation.navigate('TripDetails', { tripId: effectiveTripId });
                }
              }}
            >
              <Ionicons name="map-outline" size={21} color={colors.heading} style={styles.menuIcon} />
              <Text style={styles.menuItemText} numberOfLines={1}>
                Xem chi tiết chuyến đi
              </Text>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.menuItemRow, !isTripPlanning && styles.menuItemRowLast]}
              onPress={() => {
                const prefilledMembers = members
                  .filter((m) => m.userId && !isSameId(m.userId, currentUserId))
                  .map((m) => ({
                    userId: m.userId,
                    username: m.username || m.name,
                    name: m.name,
                    avatar: m.avatar,
                  }));
                navigation.navigate('CreateTrip', { initialMembers: prefilledMembers });
              }}
            >
              <Ionicons name="compass-outline" size={21} color={colors.heading} style={styles.menuIcon} />
              <Text style={styles.menuItemText} numberOfLines={1}>
                Tạo nhanh chuyến đi mới với nhóm
              </Text>
              <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
            </TouchableOpacity>

            {isTripPlanning ? (
              <TouchableOpacity
                style={[styles.menuItemRow, styles.menuItemRowLast]}
                onPress={handleConfirmLeaveGroup}
                disabled={leavingTrip}
              >
                <Ionicons name="exit-outline" size={21} color={colors.danger} style={styles.menuIcon} />
                <Text style={[styles.menuItemText, { color: colors.danger }]} numberOfLines={1}>
                  Rời khỏi đoạn chat
                </Text>
                {leavingTrip ? <ActivityIndicator size="small" color={colors.danger} /> : null}
              </TouchableOpacity>
            ) : null}
          </View>
        </ScrollView>
      )}

      {/* Modal Đổi tên hoặc ảnh nhóm */}
      <Modal
        visible={renameModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!savingGroupMeta) setRenameModalVisible(false);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalOverlay}
        >
          <View style={[styles.modalSheet, isKeyboardVisible && styles.modalSheetKeyboardOpen]}>
            <View style={[styles.modalHeader, isKeyboardVisible && { marginBottom: 8 }]}>
              <Text style={styles.modalTitle}>
                {canManageGroup ? 'Đổi tên hoặc ảnh nhóm' : 'Đổi tên đoạn chat'}
              </Text>
              <TouchableOpacity
                onPress={() => !savingGroupMeta && setRenameModalVisible(false)}
                disabled={savingGroupMeta}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              bounces={false}
              overScrollMode="never"
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
            >
              {canManageGroup && !isKeyboardVisible ? (
                <TouchableOpacity
                  style={styles.changePhotoBtn}
                  onPress={handleChangeGroupImage}
                  disabled={savingGroupMeta}
                >
                  <Ionicons name="image-outline" size={18} color={colors.primary} style={{ marginRight: 8 }} />
                  <Text style={styles.changePhotoBtnText}>Cập nhật ảnh bìa chuyến đi</Text>
                </TouchableOpacity>
              ) : null}

              <Text style={styles.fieldLabel}>Tên đoạn chat</Text>
              <TextInput
                style={styles.modalInput}
                value={draftGroupName}
                onChangeText={setDraftGroupName}
                placeholder="Nhập tên đoạn chat..."
                placeholderTextColor={colors.textMuted}
                maxLength={255}
              />

              {conversation?.avt_url ? (
                <TouchableOpacity
                  style={styles.clearAvatarLinkBtn}
                  onPress={() => void handleSaveGroupName(true)}
                  disabled={savingGroupMeta}
                >
                  <Text style={styles.clearAvatarLinkText}>Xoá ảnh đại diện đoạn chat hiện tại</Text>
                </TouchableOpacity>
              ) : null}

              <TouchableOpacity
                style={[styles.primaryBtn, savingGroupMeta && { opacity: 0.65 }]}
                onPress={() => void handleSaveGroupName()}
                disabled={savingGroupMeta}
              >
                {savingGroupMeta ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>Lưu thông tin đoạn chat</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal Thêm thành viên (Mời bạn bè) */}
      <Modal
        visible={inviteModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setInviteModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Thêm thành viên vào nhóm</Text>
              <TouchableOpacity
                onPress={() => setInviteModalVisible(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 340 }}>
              {loadingFriends ? (
                <ListLoadingState message="Đang tải danh sách bạn bè..." count={2} />
              ) : friends.length === 0 ? (
                <Text style={styles.emptyModalText}>
                  Không còn bạn bè nào chưa tham gia nhóm này.
                </Text>
              ) : (
                friends.map((f) => (
                  <View key={f.userId} style={styles.listRowItem}>
                    <TouchableOpacity
                      style={{ flex: 1, flexDirection: 'row', alignItems: 'center', marginRight: 10 }}
                      activeOpacity={0.75}
                      onPress={() => openDetailsUserProfile(f, 'invite')}
                    >
                      <Avatar
                        uri={f.avatarUrl || f.avatar || null}
                        name={f.username || 'B'}
                        size="sm"
                        style={{ marginRight: 10, flexShrink: 0 }}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.rowTitle} numberOfLines={1}>@{f.username}</Text>
                        <Text style={styles.rowSub} numberOfLines={1}>Bạn bè</Text>
                      </View>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.inviteChipBtn}
                      disabled={invitingUserId === f.userId}
                      onPress={() => handleInviteFriend(f.userId)}
                    >
                      {invitingUserId === f.userId ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.inviteChipBtnText}>Mời</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                ))
              )}
            </ScrollView>
          </View>
        </View>
        <AppToast inModal active={inviteModalVisible} />
      </Modal>

      {/* Modal Biệt danh thành viên */}
      <Modal
        visible={nicknameModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setNicknameModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalOverlay}
        >
          <View style={[styles.modalSheet, isKeyboardVisible && styles.modalSheetKeyboardOpen]}>
            <View style={[styles.modalHeader, isKeyboardVisible && { marginBottom: 8 }]}>
              <Text style={styles.modalTitle}>Biệt danh trong đoạn chat</Text>
              <TouchableOpacity
                onPress={() => setNicknameModalVisible(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <Text style={styles.fieldLabel}>Biệt danh của bạn</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
              <TextInput
                style={[styles.modalInput, { flex: 1, marginBottom: 0 }]}
                value={draftMyNickname}
                onChangeText={setDraftMyNickname}
                placeholder="Nhập biệt danh hiển thị trong nhóm"
                placeholderTextColor={colors.textMuted}
              />
              <TouchableOpacity
                style={[styles.inviteChipBtn, { paddingHorizontal: 16, justifyContent: 'center' }]}
                onPress={handleSaveMyNickname}
                disabled={savingNickname}
              >
                {savingNickname ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.inviteChipBtnText}>Lưu</Text>
                )}
              </TouchableOpacity>
            </View>

            <ScrollView
              style={{ maxHeight: isKeyboardVisible ? 120 : 260, marginTop: 8 }}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
            >
              {members.map((m) => (
                <TouchableOpacity
                  key={m.userId}
                  style={styles.listRowItem}
                  activeOpacity={m.userId ? 0.75 : 1}
                  disabled={!m.userId}
                  onPress={() => openDetailsUserProfile(m, 'nickname')}
                >
                  <Avatar
                    uri={m.avatar || null}
                    name={m.nickname || m.username || m.name || 'R'}
                    size="sm"
                    style={{ marginRight: 10, flexShrink: 0 }}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {m.nickname || m.username || m.name}
                    </Text>
                    <Text style={styles.rowSub} numberOfLines={1}>
                      {m.nickname ? `Tên gốc: ${m.username || m.name}` : 'Chưa đặt biệt danh'}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={15} color={colors.textMuted} />
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal Tìm kiếm tin nhắn đã tải */}
      <Modal
        visible={searchModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setSearchModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalOverlay}
        >
          <View style={[styles.modalSheet, isKeyboardVisible && styles.modalSheetKeyboardOpen]}>
            <View style={[styles.modalHeader, isKeyboardVisible && { marginBottom: 8 }]}>
              <Text style={styles.modalTitle}>Tìm kiếm tin nhắn</Text>
              <TouchableOpacity
                onPress={() => setSearchModalVisible(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <TextInput
              style={styles.modalInput}
              placeholder="Nhập nội dung cần tìm..."
              placeholderTextColor={colors.textMuted}
              value={searchQuery}
              onChangeText={setSearchQuery}
              autoFocus
            />
            <ScrollView
              style={{ maxHeight: isKeyboardVisible ? 150 : 280, marginTop: 10 }}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
            >
              {!searchQuery.trim() ? (
                <Text style={styles.emptyModalText}>Nhập từ khoá để lọc tin nhắn.</Text>
              ) : filteredMessages.length === 0 ? (
                <Text style={styles.emptyModalText}>Không có tin nhắn phù hợp.</Text>
              ) : (
                filteredMessages.map((m) => (
                  <View key={m.id} style={styles.listRowItem}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle} numberOfLines={3}>{m.text}</Text>
                      <Text style={styles.rowSub}>
                        {formatShortDateTime(m.createdTime)}
                      </Text>
                    </View>
                  </View>
                ))
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal File phương tiện và liên kết */}
      <Modal
        visible={mediaModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (previewGallery) {
            setPreviewGallery(null);
            return;
          }
          setMediaModalVisible(false);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalSheet, styles.mediaModalSheet]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>File phương tiện & Liên kết</Text>
              <TouchableOpacity
                onPress={() => setMediaModalVisible(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <View style={styles.mediaTabRow}>
              <TouchableOpacity
                style={[styles.mediaTabBtn, mediaTab === 'media' && styles.mediaTabBtnActive]}
                onPress={() => setMediaTab('media')}
              >
                <Text style={[styles.mediaTabText, mediaTab === 'media' && styles.mediaTabTextActive]}>
                  File phương tiện
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.mediaTabBtn, mediaTab === 'links' && styles.mediaTabBtnActive]}
                onPress={() => {
                  setMediaTab('links');
                  if (sharedLinks.length === 0 && !linksLoading) {
                    void loadSharedLinks();
                  }
                }}
              >
                <Text style={[styles.mediaTabText, mediaTab === 'links' && styles.mediaTabTextActive]}>
                  {sharedLinks.length > 0 ? `Liên kết (${sharedLinks.length})` : 'Liên kết'}
                </Text>
              </TouchableOpacity>
            </View>

            {mediaTab === 'media' ? (
              <View style={styles.mediaFilterRow}>
                {(
                  [
                    { key: 'all', label: 'Tất cả' },
                    { key: 'image', label: 'Ảnh' },
                    { key: 'video', label: 'Video' },
                  ] as Array<{ key: 'all' | 'image' | 'video'; label: string }>
                ).map((f) => {
                  const active = mediaFilter === f.key;
                  return (
                    <TouchableOpacity
                      key={f.key}
                      style={[styles.mediaFilterChip, active && styles.mediaFilterChipActive]}
                      onPress={() => handleChangeMediaFilter(f.key)}
                    >
                      <Text
                        style={[
                          styles.mediaFilterChipText,
                          active && styles.mediaFilterChipTextActive,
                        ]}
                      >
                        {f.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}

            <ScrollView
              style={{ flex: 1, marginTop: 10 }}
              contentContainerStyle={{ paddingBottom: 24 }}
              showsVerticalScrollIndicator={false}
              bounces={false}
              overScrollMode="never"
              nestedScrollEnabled
            >
              {mediaTab === 'media' ? (
                mediaLoading ? (
                  <ListLoadingState message="Đang tải ảnh và video..." count={2} />
                ) : mediaError ? (
                  <EmptyState
                    icon="alert-circle-outline"
                    title="Không thể tải phương tiện"
                    subtitle={mediaError}
                    actionLabel="Thử lại"
                    onAction={() => void loadSharedMedia(mediaFilter)}
                  />
                ) : sharedMedia.length === 0 ? (
                  <EmptyState
                    icon="images-outline"
                    title="Chưa có file phương tiện nào"
                    subtitle={
                      mediaFilter === 'image'
                        ? 'Chưa có ảnh nào được chia sẻ trong đoạn chat này.'
                        : mediaFilter === 'video'
                          ? 'Chưa có video nào được chia sẻ trong đoạn chat này.'
                          : 'Ảnh và video bạn bè chia sẻ trong đoạn chat sẽ xuất hiện tại đây.'
                    }
                  />
                ) : (
                  <>
                    <View style={styles.sharedMediaGrid}>
                      {sharedMedia.map((item, idx) => {
                        const isVideo = item.contentType?.startsWith('video/');
                        return (
                          <TouchableOpacity
                            key={`${item.messageId}_${item.assetId}`}
                            style={styles.sharedMediaTile}
                            activeOpacity={0.85}
                            onPress={() =>
                              setPreviewGallery({
                                assets: sharedMedia.map((m) => ({
                                  url: m.url,
                                  assetId: m.assetId,
                                  contentType: m.contentType,
                                  subtitle: `${m.senderUsername || 'Thành viên'} - ${formatShortDateTime(m.createdTime)}`,
                                })),
                                index: idx,
                              })
                            }
                          >
                            {isVideo ? (
                              <View style={styles.sharedVideoTile}>
                                <Ionicons name="play-circle" size={30} color="#FFFFFF" />
                                <Text style={styles.sharedVideoLabel} numberOfLines={1}>
                                  Video
                                </Text>
                              </View>
                            ) : (
                              <ResilientImage
                                uri={item.url}
                                assetId={item.assetId}
                                style={styles.sharedMediaImg}
                                resizeMode="cover"
                                compact
                              />
                            )}
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    {mediaHasMore && mediaCursor ? (
                      <TouchableOpacity
                        style={styles.loadMoreMediaBtn}
                        onPress={() => void loadSharedMedia(mediaFilter, mediaCursor)}
                        disabled={mediaLoadingMore}
                      >
                        {mediaLoadingMore ? (
                          <ActivityIndicator size="small" color={colors.primary} />
                        ) : (
                          <Text style={styles.loadMoreMediaText}>Tải thêm ảnh / video</Text>
                        )}
                      </TouchableOpacity>
                    ) : null}
                  </>
                )
              ) : linksLoading ? (
                <ListLoadingState message="Đang tải danh sách liên kết..." count={2} />
              ) : linksError ? (
                <EmptyState
                  icon="alert-circle-outline"
                  title="Không thể tải liên kết"
                  subtitle={linksError}
                  actionLabel="Thử lại"
                  onAction={() => void loadSharedLinks()}
                />
              ) : sharedLinks.length === 0 ? (
                <EmptyState
                  icon="link-outline"
                  title="Chưa có liên kết nào"
                  subtitle="Các liên kết được chia sẻ trong đoạn chat sẽ hiển thị tại đây."
                />
              ) : (
                <>
                  {sharedLinks.flatMap((item) =>
                    (item.urls || []).map((url, idx) => {
                      const senderLabel = item.senderUsername ? `@${item.senderUsername}` : 'Thành viên';
                      const timeLabel = formatShortDateTime(item.createdTime);
                      const showCaption = Boolean(item.text && item.text.trim() !== url.trim());
                      return (
                        <TouchableOpacity
                          key={`${item.messageId}_${idx}`}
                          style={styles.listRowItem}
                          activeOpacity={0.75}
                          onPress={() => {
                            const normalizedUrl = /^https?:\/\//i.test(url) ? url : `https://${url}`;
                            Linking.openURL(normalizedUrl).catch(() => {
                              Alert.alert(
                                'Không thể mở liên kết',
                                'Đường dẫn không hợp lệ hoặc không thể mở trên thiết bị.'
                              );
                            });
                          }}
                        >
                          <Ionicons
                            name="link-outline"
                            size={18}
                            color={colors.primary}
                            style={{ marginRight: 10 }}
                          />
                          <View style={{ flex: 1 }}>
                            <Text style={styles.rowTitle} numberOfLines={2}>
                              {url}
                            </Text>
                            {showCaption ? (
                              <Text style={styles.rowSub} numberOfLines={2}>
                                {item.text.trim()}
                              </Text>
                            ) : null}
                            <View style={styles.metaRow}>
                              <Text style={[styles.rowSub, styles.metaSender]} numberOfLines={1}>
                                {senderLabel}
                              </Text>
                              <Text style={styles.rowSub} numberOfLines={1}>
                                {`${timeLabel}${item.editedAt ? ' (Đã sửa)' : ''}`}
                              </Text>
                            </View>
                          </View>
                          <Ionicons
                            name="open-outline"
                            size={16}
                            color={colors.textMuted}
                            style={{ marginLeft: 8 }}
                          />
                        </TouchableOpacity>
                      );
                    })
                  )}

                  {linksHasMore && linksCursor ? (
                    <TouchableOpacity
                      style={styles.loadMoreMediaBtn}
                      onPress={() => void loadSharedLinks(linksCursor)}
                      disabled={linksLoadingMore}
                    >
                      {linksLoadingMore ? (
                        <ActivityIndicator size="small" color={colors.primary} />
                      ) : (
                        <Text style={styles.loadMoreMediaText}>Tải thêm liên kết</Text>
                      )}
                    </TouchableOpacity>
                  ) : null}
                </>
              )}
            </ScrollView>
          </View>
        </View>

        <MediaLightboxModal
          inline
          assets={previewGallery?.assets}
          initialIndex={previewGallery?.index ?? 0}
          onClose={() => setPreviewGallery(null)}
        />
      </Modal>

      {/* Modal Danh sách bình chọn trong đoạn chat */}
      <Modal
        visible={pollsModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setPollsModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Bình chọn trong đoạn chat ({polls.length})</Text>
              <TouchableOpacity
                onPress={() => setPollsModalVisible(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 340 }}>
              {polls.length === 0 ? (
                <Text style={styles.emptyModalText}>Chưa có cuộc bình chọn nào trong nhóm.</Text>
              ) : (
                polls.map((p) => {
                  const isExpiredOpen = p.status === 'open' && Boolean(p.isExpired);
                  const statusLabel =
                    p.status === 'open'
                      ? isExpiredOpen
                        ? 'Đã hết hạn'
                        : 'Đang mở'
                      : p.status === 'closed'
                        ? 'Đã đóng'
                        : 'Đã huỷ';
                  return (
                    <View key={p.id} style={styles.pollSummaryCard}>
                      <Text style={styles.rowTitle} numberOfLines={2}>
                        {p.question}
                      </Text>
                      <View style={styles.pollMetaRow}>
                        <View
                          style={[
                            styles.pollStatusPill,
                            p.status === 'open' && !isExpiredOpen && styles.pollStatusPillOpen,
                          ]}
                        >
                          <Text
                            style={[
                              styles.pollStatusPillText,
                              p.status === 'open' && !isExpiredOpen && styles.pollStatusPillTextOpen,
                            ]}
                            numberOfLines={1}
                          >
                            {statusLabel}
                          </Text>
                        </View>
                        <Text style={styles.rowSub} numberOfLines={1}>
                          {p.totalVotes} lượt chọn
                        </Text>
                      </View>
                    </View>
                  );
                })
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <UserProfileModal
        visible={profileModal.visible}
        userId={profileModal.userId}
        fallbackUsername={profileModal.username}
        fallbackDisplayName={profileModal.displayName}
        fallbackAvatarUrl={profileModal.avatarUrl}
        onClose={(opts) => {
          setProfileModal({ visible: false, userId: null });
          const src = reopenModalRef.current;
          reopenModalRef.current = null;
          if (!opts?.navigating && src) {
            const delay = Platform.OS === 'ios' ? 220 : 0;
            if (profileTimerRef.current) clearTimeout(profileTimerRef.current);
            profileTimerRef.current = setTimeout(() => {
              if (src === 'invite') setInviteModalVisible(true);
              else setNicknameModalVisible(true);
            }, delay);
          }
        }}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: colors.background,
  },
  backBtn: { padding: 6 },
  headerTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.heading,
    flex: 1,
    textAlign: 'center',
    marginHorizontal: 8,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingBottom: 36,
  },
  identitySection: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 20,
  },
  singleGroupAvatar: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  stackedAvatars: {
    width: 96,
    height: 84,
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stackCircleBack: {
    position: 'absolute',
    top: 2,
    right: 6,
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 2,
    borderColor: colors.background,
    overflow: 'hidden',
  },
  stackCircleFront: {
    position: 'absolute',
    bottom: 2,
    left: 8,
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2.5,
    borderColor: colors.background,
    overflow: 'hidden',
  },
  stackImg: { width: '100%', height: '100%' },
  stackFallback: {
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stackFallbackText: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '800',
  },
  groupName: {
    fontSize: 21,
    fontWeight: '800',
    color: colors.heading,
    textAlign: 'center',
    marginTop: 12,
    paddingHorizontal: 12,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: 12,
    paddingVertical: 5,
    marginTop: 8,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.success,
    marginRight: 6,
  },
  statusPillText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  renameActionLink: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primary,
    marginTop: 10,
  },
  quickActionGrid: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    width: '100%',
    marginTop: 20,
    gap: 8,
  },
  quickCircleItem: {
    flex: 1,
    alignItems: 'center',
  },
  quickCircleBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
    overflow: 'hidden',
  },
  quickCircleLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  groupHeading: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textSecondary,
    marginTop: 10,
    marginBottom: 8,
    marginLeft: 4,
  },
  groupCard: {
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.borderLight,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
    overflow: 'hidden',
    marginBottom: 14,
  },
  menuItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  menuItemRowLast: {
    borderBottomWidth: 0,
  },
  menuIcon: {
    marginRight: 14,
  },
  menuItemText: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '600',
    color: colors.heading,
    marginRight: 8,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: Platform.OS === 'ios' ? 34 : 22,
    maxHeight: '85%',
    overflow: 'hidden',
  },
  modalSheetKeyboardOpen: {
    paddingBottom: 12,
    maxHeight: '92%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.heading,
    flex: 1,
    marginRight: 10,
  },
  changePhotoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: 12,
    paddingVertical: 11,
    marginBottom: 14,
  },
  changePhotoBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primary,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.heading,
    marginBottom: 6,
  },
  modalInput: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.textPrimary,
    marginBottom: 14,
  },
  primaryBtn: {
    backgroundColor: colors.primary,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  emptyModalText: {
    fontSize: 13.5,
    color: colors.textSecondary,
    textAlign: 'center',
    paddingVertical: 22,
  },
  listRowItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  rowTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.heading,
  },
  rowSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 2,
  },
  metaSender: {
    flexShrink: 1,
    fontWeight: '600',
  },
  pollMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 6,
  },
  pollStatusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: colors.cardBg,
    overflow: 'hidden',
  },
  pollStatusPillOpen: {
    backgroundColor: colors.border,
  },
  pollStatusPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  pollStatusPillTextOpen: {
    color: colors.primaryDark,
  },
  inviteChipBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    overflow: 'hidden',
  },
  inviteChipBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  pollSummaryCard: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: 12,
    marginBottom: 10,
    overflow: 'hidden',
  },
  mediaTabRow: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 4,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  mediaTabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mediaTabBtnActive: {
    backgroundColor: colors.primary,
  },
  mediaTabText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  mediaTabTextActive: {
    color: '#FFFFFF',
  },
  mediaModalSheet: {
    height: '86%',
    maxHeight: '92%',
  },
  clearAvatarLinkBtn: {
    alignSelf: 'flex-start',
    marginBottom: 12,
    paddingVertical: 4,
  },
  clearAvatarLinkText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.danger,
  },
  mediaFilterRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  mediaFilterChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    overflow: 'hidden',
  },
  mediaFilterChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  mediaFilterChipText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  mediaFilterChipTextActive: {
    color: '#FFFFFF',
  },
  sharedMediaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  sharedMediaTile: {
    width: '31.8%',
    aspectRatio: 1,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  sharedMediaImg: {
    width: '100%',
    height: '100%',
  },
  sharedVideoTile: {
    flex: 1,
    backgroundColor: '#2A1D15',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 6,
  },
  sharedVideoLabel: {
    marginTop: 4,
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
  },
  loadMoreMediaBtn: {
    marginTop: 14,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  loadMoreMediaText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.primary,
  },
});

export default ConversationDetailsScreen;
