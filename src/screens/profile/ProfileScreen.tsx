import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  StatusBar,
  Platform,
  Modal,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import type { ProfileScreenNavigationProp } from '../../types/navigation';
import { useAuthStore } from '../../store/useAuthStore';
import { useTripStore } from '../../store/useTripStore';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';
import { clearRuntimeCache } from '../../services/storage/runtimeCache';
import { clearGoongCaches } from '../../services/api/goongMapService';
import { colors } from '../../theme/colors';
import { ListLoadingState } from '../../components/common/LoadingScreen';
import { AppToast } from '../../components/common/AppToast';
import { EmptyState } from '../../components/common/EmptyState';
import { showToast } from '../../store/useToastStore';
import { CardScrimGradient, TerracottaCoverGradient } from '../../components/common/SvgGradientOverlay';
import { ResilientImage } from '../../components/common/ResilientImage';
import { Avatar } from '../../components/ui/Avatar';
import { UserProfileModal } from '../../components/common/UserProfileModal';
import { isSameId } from '../../utils/idUtils';
import authService from '../../services/api/authService';
import friendService from '../../services/api/friendService';
import socialService, { FollowItem } from '../../services/api/socialService';
import tokenStorage from '../../services/storage/tokenStorage';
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

interface SosContactItem {
  id: string;
  name: string;
  phone: string;
}

const getSosStorageKey = (userId?: string) => `@road2d_sos_contacts_${userId || 'default'}`;

const ProfileScreen = () => {
  const navigation = useNavigation<ProfileScreenNavigationProp>();

  const user = useAuthStore((s) => s.user);
  const updateUser = useAuthStore((s) => s.updateUser);
  const trips = useTripStore((s) => s.trips);
  const fetchTrips = useTripStore((s) => s.fetchTrips);
  const { isKeyboardVisible } = useKeyboardHeight();

  const [friendsCount, setFriendsCount] = useState<number | null>(null);
  const [followerCount, setFollowerCount] = useState<number | null>(
    typeof user?.followerCount === 'number' ? user.followerCount : null
  );
  const [followingCount, setFollowingCount] = useState<number | null>(
    typeof user?.followingCount === 'number' ? user.followingCount : null
  );
  const [isLoadingProfile, setIsLoadingProfile] = useState(true);
  const [friendsCountError, setFriendsCountError] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);

  // Edit Profile Modal (đồng bộ trực tiếp lên Backend PATCH /v1/auth/user/me)
  const [showEditModal, setShowEditModal] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [editNickname, setEditNickname] = useState(
    user?.displayName || user?.nickname || user?.name || ''
  );
  const [editBio, setEditBio] = useState(user?.bio || '');
  const [editVehicle, setEditVehicle] = useState(user?.vehicleName || user?.vehicle || '');
  const [editVehicleId, setEditVehicleId] = useState(user?.vehicleNote ?? user?.vehicleId ?? '');

  // Followers / Following Searchable Modal
  const [followModalVisible, setFollowModalVisible] = useState(false);
  const [followTab, setFollowTab] = useState<'followers' | 'following'>('followers');
  const [followSearch, setFollowSearch] = useState('');
  const [followItems, setFollowItems] = useState<FollowItem[]>([]);
  const [followLoading, setFollowLoading] = useState(false);
  const [followLoadingMore, setFollowLoadingMore] = useState(false);
  const [followHasMore, setFollowHasMore] = useState(false);
  const [followCursor, setFollowCursor] = useState<string | undefined>(undefined);
  const [followError, setFollowError] = useState<string | null>(null);
  const [myFollowingIds, setMyFollowingIds] = useState<Record<string, boolean>>({});
  const [busyFollowUserId, setBusyFollowUserId] = useState<string | null>(null);
  const followSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const followReqIdRef = useRef(0);
  const reopenFollowModalRef = useRef(false);
  const openUserTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // UserProfileModal state (khi bấm vào avatar/tên người khác trong danh sách theo dõi)
  const [selectedUserModal, setSelectedUserModal] = useState<{
    visible: boolean;
    userId: string | null;
    username?: string;
    displayName?: string;
    avatarUrl?: string | null;
  }>({ visible: false, userId: null });

  // SOS Emergency Contacts Modal (trống mặc định cho tài khoản mới, lưu riêng theo user)
  const [showSosModal, setShowSosModal] = useState(false);
  const [sosContacts, setSosContacts] = useState<SosContactItem[]>([]);
  const [newSosName, setNewSosName] = useState('');
  const [newSosPhone, setNewSosPhone] = useState('');

  useEffect(() => {
    return () => {
      if (followSearchTimerRef.current) {
        clearTimeout(followSearchTimerRef.current);
      }
      if (openUserTimerRef.current) {
        clearTimeout(openUserTimerRef.current);
      }
    };
  }, []);

  const fetchFollowList = useCallback(
    async (
      tab: 'followers' | 'following',
      query: string,
      cursor?: string
    ) => {
      if (!user?.id) return;
      const reqId = ++followReqIdRef.current;
      if (cursor) {
        setFollowLoadingMore(true);
      } else {
        setFollowLoading(true);
        setFollowError(null);
      }
      try {
        const res =
          tab === 'followers'
            ? await socialService.getFollowers(user.id, cursor, 20, query)
            : await socialService.getFollowing(user.id, cursor, 20, query);
        if (reqId !== followReqIdRef.current) return;
        setFollowItems((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setFollowHasMore(res.hasMore);
        setFollowCursor(res.nextCursor);
        if (tab === 'following') {
          setMyFollowingIds((prev) => {
            const next = { ...prev };
            res.items.forEach((item) => {
              if (item.user?.id) next[item.user.id] = true;
            });
            return next;
          });
        } else if (!cursor) {
          socialService
            .getFollowing(user.id, undefined, 50)
            .then((followingPage) => {
              const next: Record<string, boolean> = {};
              followingPage.items.forEach((it) => {
                if (it.user?.id) next[it.user.id] = true;
              });
              setMyFollowingIds(next);
            })
            .catch(() => { });
        }
      } catch (err: unknown) {
        if (reqId !== followReqIdRef.current) return;
        if (!cursor) {
          setFollowItems([]);
          setFollowError(getApiErrorMessage(err, 'Không thể tải danh sách theo dõi.'));
        } else {
          showErrorAlert('Không thể tải thêm', err, 'Vui lòng thử lại.');
        }
      } finally {
        if (reqId === followReqIdRef.current) {
          setFollowLoading(false);
          setFollowLoadingMore(false);
        }
      }
    },
    [user?.id]
  );

  const openFollowModal = (tab: 'followers' | 'following') => {
    setFollowTab(tab);
    setFollowSearch('');
    setFollowCursor(undefined);
    setFollowHasMore(false);
    setFollowModalVisible(true);
    void fetchFollowList(tab, '');
  };

  const handleFollowTabChange = (nextTab: 'followers' | 'following') => {
    if (nextTab === followTab) return;
    if (followSearchTimerRef.current) {
      clearTimeout(followSearchTimerRef.current);
      followSearchTimerRef.current = null;
    }
    setFollowTab(nextTab);
    setFollowItems([]);
    setFollowCursor(undefined);
    setFollowHasMore(false);
    void fetchFollowList(nextTab, followSearch);
  };

  const handleFollowSearchChange = (text: string) => {
    setFollowSearch(text);
    if (followSearchTimerRef.current) {
      clearTimeout(followSearchTimerRef.current);
    }
    followSearchTimerRef.current = setTimeout(() => {
      setFollowCursor(undefined);
      setFollowHasMore(false);
      void fetchFollowList(followTab, text);
    }, 320);
  };

  const handleToggleFollowInList = async (targetUserId: string) => {
    if (!targetUserId || isSameId(targetUserId, user?.id) || busyFollowUserId) return;
    const isFollowing = Boolean(myFollowingIds[targetUserId]);
    setBusyFollowUserId(targetUserId);
    try {
      if (isFollowing) {
        await socialService.unfollowUser(targetUserId);
        setMyFollowingIds((prev) => ({ ...prev, [targetUserId]: false }));
        setFollowingCount((c) => (typeof c === 'number' ? Math.max(0, c - 1) : c));
        if (followTab === 'following') {
          setFollowItems((prev) => prev.filter((item) => item.user.id !== targetUserId));
        }
        showToast('Đã bỏ theo dõi');
      } else {
        await socialService.followUser(targetUserId);
        setMyFollowingIds((prev) => ({ ...prev, [targetUserId]: true }));
        setFollowingCount((c) => (typeof c === 'number' ? c + 1 : c));
        showToast('Đã theo dõi');
      }
    } catch (err: unknown) {
      showErrorAlert('Không thể cập nhật theo dõi', err, 'Vui lòng thử lại.');
    } finally {
      setBusyFollowUserId(null);
    }
  };

  // Sync user from Backend `/auth/user/me` & friends count
  useFocusEffect(
    useCallback(() => {
      let isMounted = true;
      setIsLoadingProfile(true);
      fetchTrips();

      AsyncStorage.getItem(getSosStorageKey(user?.id))
        .then((raw) => {
          if (!isMounted) return;
          if (!raw) {
            setSosContacts([]);
            return;
          }
          const parsed = JSON.parse(raw);
          setSosContacts(Array.isArray(parsed) ? parsed : []);
        })
        .catch(() => { });

      const meReq = authService
        .getMe()
        .then((me) => {
          if (!isMounted) return;
          setFollowerCount(me.followerCount);
          setFollowingCount(me.followingCount);
          updateUser({
            id: me.id,
            username: me.username,
            displayName: me.displayName,
            name: me.displayName || me.username,
            nickname: me.displayName || me.username,
            bio: me.bio,
            vehicleName: me.vehicleName,
            vehicle: me.vehicleName,
            vehicleNote: me.vehicleNote ?? '',
            vehicleId: me.vehicleNote ?? '',
            email: me.email,
            numberPhone: me.numberPhone,
            phone: me.numberPhone || undefined,
            avatar: me.avatarUrl || '',
            avatarUrl: me.avatarUrl,
            coverUrl: me.coverUrl,
            followerCount: me.followerCount,
            followingCount: me.followingCount,
          });
        })
        .catch(() => {
          // Giữ thông tin hồ sơ hiện có trong store nếu chưa đồng bộ được
        });

      const friendsReq = friendService
        .getFriends()
        .then((res) => {
          if (!isMounted) return;
          setFriendsCount(res.count ?? res.friends.length);
          setFriendsCountError(false);
        })
        .catch(() => {
          if (!isMounted) return;
          setFriendsCountError(true);
        });

      Promise.allSettled([meReq, friendsReq]).finally(() => {
        if (isMounted) setIsLoadingProfile(false);
      });

      return () => {
        isMounted = false;
      };
    }, [fetchTrips, updateUser, user?.id])
  );

  // Thống kê thực tế từ danh sách chuyến đi đã hoàn thành
  const totalKm = useMemo(() => {
    return Math.round(
      trips
        .filter((t) => t.status === 'COMPLETED')
        .reduce((acc, t) => acc + (t.distanceKm || 0), 0)
    );
  }, [trips]);

  const recentTrips = useMemo(() => {
    return trips.filter((t) => !t.hidden).slice(0, 6);
  }, [trips]);

  const displayName =
    user?.displayName || user?.nickname || user?.name || user?.username || 'Thành viên Road2D';
  const displayUsername = user?.username ? `@${user.username}` : '';
  const profileBio = user?.bio?.trim() || '';
  const profileVehicle = (user?.vehicleName ?? user?.vehicle ?? '').trim();
  const profileVehicleNote = (user?.vehicleNote ?? user?.vehicleId ?? '').trim();
  const hasVehicleInfo = Boolean(profileVehicle || profileVehicleNote);
  const avatarUri = user?.avatarUrl || (user?.avatar && user.avatar.startsWith('http') ? user.avatar : '');
  const displayAvatar = avatarUri;

  const openEditProfileModal = () => {
    setEditNickname(user?.displayName || user?.nickname || user?.name || '');
    setEditBio(profileBio);
    setEditVehicle(profileVehicle);
    setEditVehicleId(profileVehicleNote);
    setShowEditModal(true);
  };

  const handleOpenFollowUserProfile = (targetUser: FollowItem['user']) => {
    if (!targetUser?.id) return;
    if (isSameId(targetUser.id, user?.id)) return;
    reopenFollowModalRef.current = true;
    setFollowModalVisible(false);
    if (openUserTimerRef.current) clearTimeout(openUserTimerRef.current);
    const delay = Platform.OS === 'ios' ? 220 : 0;
    openUserTimerRef.current = setTimeout(() => {
      setSelectedUserModal({
        visible: true,
        userId: targetUser.id,
        username: targetUser.username,
        displayName: targetUser.displayName,
        avatarUrl: targetUser.avatarUrl ?? null,
      });
    }, delay);
  };

  const handleCloseUserModal = (opts?: { navigating?: boolean }) => {
    setSelectedUserModal({ visible: false, userId: null });
    const shouldReopen = reopenFollowModalRef.current;
    reopenFollowModalRef.current = false;
    if (!opts?.navigating && shouldReopen) {
      const delay = Platform.OS === 'ios' ? 220 : 0;
      if (openUserTimerRef.current) clearTimeout(openUserTimerRef.current);
      openUserTimerRef.current = setTimeout(() => {
        setFollowModalVisible(true);
      }, delay);
    }
    authService
      .getMe()
      .then((me) => {
        setFollowerCount(me.followerCount);
        setFollowingCount(me.followingCount);
      })
      .catch(() => { });
  };

  // Upload Avatar thật lên Backend Object Storage (chờ modal Edit đóng hẳn trên iOS)
  const handlePickAndUploadAvatar = async () => {
    if (showEditModal) {
      setShowEditModal(false);
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Thiếu quyền truy cập', 'Vui lòng cấp quyền thư viện ảnh để đổi ảnh đại diện.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.72,
      });
      if (result.canceled || !result.assets?.[0]?.uri) return;
      const asset = result.assets[0];

      setUploadingAvatar(true);
      const uploadedUrl = await authService.uploadAvatarFromUri(
        asset.uri,
        asset.mimeType || 'image/jpeg',
        asset.fileSize
      );
      updateUser({ avatar: uploadedUrl, avatarUrl: uploadedUrl });
      showToast('Đã cập nhật ảnh đại diện');
    } catch (err: unknown) {
      showErrorAlert(
        'Không thể cập nhật ảnh đại diện',
        err,
        'Không thể tải ảnh lên lúc này.'
      );
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleDeleteAvatar = () => {
    Alert.alert(
      'Xoá ảnh đại diện',
      'Bạn có chắc chắn muốn gỡ ảnh đại diện hiện tại không?',
      [
        { text: 'Huỷ', style: 'cancel' },
        {
          text: 'Xoá',
          style: 'destructive',
          onPress: async () => {
            try {
              setUploadingAvatar(true);
              await authService.deleteAvatar();
              updateUser({ avatar: '', avatarUrl: undefined });
              showToast('Đã gỡ ảnh đại diện');
            } catch (err: unknown) {
              showErrorAlert('Lỗi xoá ảnh đại diện', err, 'Không thể xoá ảnh đại diện.');
            } finally {
              setUploadingAvatar(false);
            }
          },
        },
      ]
    );
  };

  const handleSaveProfile = async () => {
    if (savingProfile) return;
    const cleanDisplayName = editNickname.trim();
    const cleanBio = editBio.trim();
    const cleanVehicle = editVehicle.trim();
    const cleanVehicleNote = editVehicleId.trim();

    if (cleanDisplayName.length > 100) {
      Alert.alert('Tên hiển thị quá dài', 'Tên hiển thị tối đa 100 ký tự.');
      return;
    }
    if (cleanBio.length > 500) {
      Alert.alert('Giới thiệu quá dài', 'Phần giới thiệu bản thân tối đa 500 ký tự.');
      return;
    }
    if (cleanVehicle.length > 100) {
      Alert.alert('Tên phương tiện quá dài', 'Tên phương tiện tối đa 100 ký tự.');
      return;
    }
    if (cleanVehicleNote.length > 200) {
      Alert.alert('Ghi chú xe quá dài', 'Biển số hoặc ghi chú xe tối đa 200 ký tự.');
      return;
    }

    setSavingProfile(true);
    try {
      const updated = await authService.updateProfile({
        displayName: cleanDisplayName,
        bio: cleanBio,
        vehicleName: cleanVehicle,
        vehicleNote: cleanVehicleNote,
      });
      setFollowerCount(updated.followerCount);
      setFollowingCount(updated.followingCount);
      updateUser({
        id: updated.id,
        username: updated.username,
        displayName: updated.displayName,
        name: updated.displayName || updated.username,
        nickname: updated.displayName || updated.username,
        bio: updated.bio,
        vehicleName: updated.vehicleName,
        vehicle: updated.vehicleName,
        vehicleNote: updated.vehicleNote ?? '',
        vehicleId: updated.vehicleNote ?? '',
        email: updated.email,
        numberPhone: updated.numberPhone,
        phone: updated.numberPhone || undefined,
        avatar: updated.avatarUrl || '',
        avatarUrl: updated.avatarUrl,
        coverUrl: updated.coverUrl,
        followerCount: updated.followerCount,
        followingCount: updated.followingCount,
      });
      setShowEditModal(false);
      showToast('Đã lưu hồ sơ cá nhân');
    } catch (err: unknown) {
      showErrorAlert('Không thể lưu hồ sơ', err, 'Vui lòng thử lại sau.');
    } finally {
      setSavingProfile(false);
    }
  };

  const persistSosContacts = async (next: SosContactItem[]) => {
    setSosContacts(next);
    try {
      await AsyncStorage.setItem(getSosStorageKey(user?.id), JSON.stringify(next));
    } catch {
      // ignore storage error
    }
  };

  const handleAddSosContact = () => {
    if (!newSosName.trim() || !newSosPhone.trim()) {
      Alert.alert('Thiếu thông tin', 'Vui lòng nhập đầy đủ tên và số điện thoại liên hệ.');
      return;
    }
    const next = [
      ...sosContacts,
      { id: String(Date.now()), name: newSosName.trim(), phone: newSosPhone.trim() },
    ];
    void persistSosContacts(next);
    setNewSosName('');
    setNewSosPhone('');
    showToast('Đã thêm liên hệ khẩn cấp');
  };

  const handleDeleteSosContact = (contact: SosContactItem) => {
    Alert.alert(
      'Xoá liên hệ SOS',
      `Bạn có chắc chắn muốn xoá "${contact.name}" khỏi danh bạ khẩn cấp không?`,
      [
        { text: 'Huỷ', style: 'cancel' },
        {
          text: 'Xoá',
          style: 'destructive',
          onPress: () => {
            const next = sosContacts.filter((item) => item.id !== contact.id);
            void persistSosContacts(next);
            showToast('Đã xoá liên hệ khẩn cấp');
          },
        },
      ]
    );
  };

  // Đăng xuất chuẩn: Thu hồi RefreshToken trên Backend trước khi xoá token ở máy
  const handleLogout = async () => {
    let serverLogoutError: unknown = null;
    try {
      const refreshToken = await tokenStorage.getRefreshToken();
      if (refreshToken) {
        await authService.logout(refreshToken);
      }
    } catch (err: unknown) {
      serverLogoutError = err;
    } finally {
      await tokenStorage.clearTokens();
      useAuthStore.getState().logout();
      useTripStore.getState().reset();
      clearRuntimeCache();
      clearGoongCaches();
    }
    if (serverLogoutError && getApiStatus(serverLogoutError) !== undefined) {
      const logoutErrMsg = getApiErrorMessage(serverLogoutError);
      Alert.alert(
        'Đã đăng xuất trên thiết bị',
        `Phiên đăng nhập trên thiết bị đã được xoá, nhưng hệ thống phản hồi lỗi:\n\n${logoutErrMsg}`,
        [
          {
            text: 'Sao chép / Gửi lỗi',
            onPress: () => {
              void copyOrShareErrorReport('Lỗi thu hồi phiên đăng xuất', logoutErrMsg);
            },
          },
          { text: 'Đóng', style: 'cancel' },
        ]
      );
    }
  };

  const handlePickAndUploadCover = async () => {
    if (uploadingCover) return;
    const performUpload = async () => {
      try {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) {
          Alert.alert('Thiếu quyền truy cập', 'Vui lòng cấp quyền thư viện ảnh để đổi ảnh bìa.');
          return;
        }
        const picked = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          allowsEditing: true,
          aspect: [16, 9],
          quality: 0.72,
        });
        if (picked.canceled || !picked.assets?.[0]?.uri) return;
        const asset = picked.assets[0];
        setUploadingCover(true);
        const url = await authService.uploadCoverFromUri(
          asset.uri,
          asset.mimeType || 'image/jpeg',
          asset.fileSize
        );
        updateUser({ coverUrl: url });
        showToast('Đã cập nhật ảnh bìa hồ sơ');
      } catch (err: unknown) {
        showErrorAlert('Lỗi tải ảnh bìa', err, 'Không thể cập nhật ảnh bìa hồ sơ.');
      } finally {
        setUploadingCover(false);
      }
    };

    if (user?.coverUrl) {
      Alert.alert('Ảnh bìa hồ sơ', 'Bạn muốn thay đổi hay gỡ ảnh bìa hiện tại?', [
        { text: 'Chọn ảnh bìa mới', onPress: () => { void performUpload(); } },
        {
          text: 'Gỡ ảnh bìa',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setUploadingCover(true);
              try {
                await authService.deleteCover();
                updateUser({ coverUrl: undefined });
                showToast('Đã gỡ ảnh bìa hồ sơ');
              } catch (err: unknown) {
                showErrorAlert('Lỗi gỡ ảnh bìa', err, 'Không thể gỡ ảnh bìa hồ sơ.');
              } finally {
                setUploadingCover(false);
              }
            })();
          },
        },
        { text: 'Huỷ', style: 'cancel' },
      ]);
      return;
    }

    await performUpload();
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <StatusBar barStyle="dark-content" />
      <ScrollView showsVerticalScrollIndicator={false} bounces={false}>
        {/* Cover Banner: hiển thị ảnh bìa thật từ R2 (coverUrl) hoặc gradient SVG editorial */}
        <View style={styles.coverContainer}>
          {user?.coverUrl ? (
            <ResilientImage
              uri={user.coverUrl}
              style={StyleSheet.absoluteFill}
              containerStyle={StyleSheet.absoluteFill}
              overlay={
                <CardScrimGradient
                  id="profileCoverScrim"
                  opacityTop={0.14}
                  opacityMid={0.22}
                  opacityBottom={0.48}
                />
              }
              fallback={<TerracottaCoverGradient variant="profile" id="profileCoverGrad" />}
            />
          ) : (
            <TerracottaCoverGradient variant="profile" id="profileCoverGrad" />
          )}
          <TouchableOpacity
            style={[styles.coverEditBtn, uploadingCover && { opacity: 0.7 }]}
            disabled={uploadingCover}
            onPress={() => void handlePickAndUploadCover()}
            activeOpacity={0.8}
          >
            {uploadingCover ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Ionicons name="camera-outline" size={14} color="#FFFFFF" />
            )}
            <Text style={styles.coverEditBtnText} numberOfLines={1} allowFontScaling={false}>
              {uploadingCover ? 'Đang tải...' : 'Đổi ảnh bìa'}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.body}>
          {/* Avatar overlapping cover cleanly; Username & Info nằm thoáng dưới ảnh bìa */}
          <View style={styles.avatarRow}>
            <TouchableOpacity
              style={styles.avatarContainer}
              onPress={handlePickAndUploadAvatar}
              disabled={uploadingAvatar}
              activeOpacity={0.85}
            >
              <Avatar
                uri={displayAvatar || null}
                name={displayName || user?.username || 'R'}
                size="lg"
                style={styles.avatar}
              />
              <View style={styles.levelBadge}>
                {uploadingAvatar ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Ionicons name="camera" size={11} color="#FFFFFF" />
                )}
              </View>
            </TouchableOpacity>

            <View style={styles.nameBlock}>
              <Text style={styles.name} numberOfLines={1} ellipsizeMode="tail">
                {displayName}
              </Text>
              {displayUsername ? (
                <Text style={styles.username} numberOfLines={1} ellipsizeMode="tail">
                  {displayUsername}
                </Text>
              ) : null}
              {user?.email ? (
                <Text style={styles.emailSub} numberOfLines={1} ellipsizeMode="tail">
                  {user.email}
                </Text>
              ) : null}
            </View>
          </View>

          <Text style={profileBio ? styles.bio : styles.bioPlaceholder}>
            {profileBio || 'Chưa có thông tin giới thiệu bản thân'}
          </Text>

          {isLoadingProfile && friendsCount === null ? (
            <ListLoadingState message="Đang tải hồ sơ..." withSkeleton={false} />
          ) : null}

          {/* Social Stats Card (1 hàng gọn gàng) */}
          <View style={styles.metricsCard}>
            <View style={styles.metricsTopRow}>
              <TouchableOpacity
                style={styles.metricsSocialItem}
                onPress={() => openFollowModal('followers')}
                activeOpacity={0.75}
              >
                <Text style={styles.statValue}>
                  {followerCount === null ? '-' : followerCount}
                </Text>
                <Text style={styles.statLabel} numberOfLines={1}>
                  Người theo dõi
                </Text>
              </TouchableOpacity>
              <View style={styles.statDivider} />
              <TouchableOpacity
                style={styles.metricsSocialItem}
                onPress={() => openFollowModal('following')}
                activeOpacity={0.75}
              >
                <Text style={styles.statValue}>
                  {followingCount === null ? '-' : followingCount}
                </Text>
                <Text style={styles.statLabel} numberOfLines={1}>
                  Đang theo dõi
                </Text>
              </TouchableOpacity>
              <View style={styles.statDivider} />
              <TouchableOpacity
                style={styles.metricsSocialItem}
                onPress={() => navigation.navigate('Friends')}
                activeOpacity={0.75}
              >
                <Text style={styles.statValue}>
                  {friendsCountError || friendsCount === null ? '-' : friendsCount}
                </Text>
                <Text style={styles.statLabel} numberOfLines={1}>
                  Bạn bè
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Action buttons (đặt trên thẻ chuyến đi / km / loại xe) */}
          <View style={styles.actionsRow}>
            <TouchableOpacity
              style={styles.editBtn}
              onPress={openEditProfileModal}
              activeOpacity={0.85}
            >
              <Ionicons name="pencil-outline" size={15} color={colors.textLight} />
              <Text style={styles.editBtnText} numberOfLines={1} allowFontScaling={false}>
                Chỉnh sửa
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.followBtn}
              onPress={() => navigation.navigate('Friends', { initialTab: 'search' })}
              activeOpacity={0.82}
              accessibilityLabel="Tìm bạn bè"
            >
              <Ionicons name="person-add-outline" size={17} color={C.primary} />
            </TouchableOpacity>
          </View>

          {/* Gộp Chuyến đi + Km đã đi + Loại xe vào 1 thẻ gọn */}
          <View style={styles.rideVehicleCard}>
            <View style={styles.rideStatsRow}>
              <TouchableOpacity
                style={styles.rideStatItem}
                onPress={() => navigation.navigate('AllUpcomingTrips')}
                activeOpacity={0.75}
              >
                <View style={styles.rideStatIconWrap}>
                  <Ionicons name="map-outline" size={14} color={C.primary} />
                </View>
                <View style={styles.rideStatTextCol}>
                  <Text style={styles.metricsRideValue} numberOfLines={1}>
                    {trips.filter((t) => !t.hidden).length}
                  </Text>
                  <Text style={styles.metricsRideLabel} numberOfLines={1}>
                    Chuyến đi
                  </Text>
                </View>
              </TouchableOpacity>

              <View style={styles.rideStatVerticalDivider} />

              <TouchableOpacity
                style={styles.rideStatItem}
                onPress={() => navigation.navigate('TripHistory', { initialTab: 'completed' })}
                activeOpacity={0.75}
              >
                <View style={styles.rideStatIconWrap}>
                  <Ionicons name="speedometer-outline" size={14} color={C.primary} />
                </View>
                <View style={styles.rideStatTextCol}>
                  <Text style={styles.metricsRideValue} numberOfLines={1}>
                    {totalKm.toLocaleString()} km
                  </Text>
                  <Text style={styles.metricsRideLabel} numberOfLines={1}>
                    Km đã đi
                  </Text>
                </View>
              </TouchableOpacity>
            </View>

            <View style={styles.metricsHorizontalDivider} />

            <TouchableOpacity
              style={styles.vehicleRowInner}
              activeOpacity={0.8}
              onPress={openEditProfileModal}
            >
              <View style={styles.vehicleIconWrap}>
                <MaterialCommunityIcons name="motorbike" size={18} color={C.primary} />
              </View>
              <View style={styles.vehicleInfoCol}>
                <Text style={styles.vehicleName} numberOfLines={1}>
                  {hasVehicleInfo ? profileVehicle || 'Chưa nhập tên xe' : 'Chưa cập nhật phương tiện'}
                </Text>
                <Text style={styles.vehicleId} numberOfLines={1}>
                  {hasVehicleInfo
                    ? profileVehicleNote || 'Phương tiện cá nhân'
                    : 'Bấm để cập nhật thông tin xe'}
                </Text>
              </View>
              <Text style={styles.changeVehicle} numberOfLines={1}>
                {hasVehicleInfo ? 'Đổi xe' : 'Thêm xe'}
              </Text>
              <Ionicons name="chevron-forward" size={14} color={C.primary} style={styles.vehicleChevron} />
            </TouchableOpacity>
          </View>

          {/* Recent trips */}
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle} numberOfLines={1}>Chuyến đi của bạn</Text>
              {recentTrips.length > 0 && (
                <TouchableOpacity onPress={() => navigation.navigate('AllUpcomingTrips')}>
                  <Text style={styles.seeAll} numberOfLines={1}>Xem tất cả</Text>
                </TouchableOpacity>
              )}
            </View>
            {recentTrips.length === 0 ? (
              <Text style={styles.emptyTripsHint}>
                Bạn chưa tham gia chuyến đi nào. Hãy tạo chuyến đi mới.
              </Text>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {recentTrips.map((trip) => (
                  <TouchableOpacity
                    key={trip.id}
                    style={styles.tripCard}
                    onPress={() => navigation.navigate('TripDetails', { tripId: trip.id })}
                  >
                    <View style={styles.tripImageWrap}>
                      {trip.coverImage ? (
                        <ResilientImage
                          uri={trip.coverImage}
                          style={styles.tripImage}
                          containerStyle={StyleSheet.absoluteFill}
                          overlay={
                            <CardScrimGradient
                              id={`profTripScrim_${trip.id}`}
                              opacityTop={0.12}
                              opacityMid={0.22}
                              opacityBottom={0.72}
                            />
                          }
                          fallback={
                            <TerracottaCoverGradient variant="route" id={`profTripGrad_${trip.id}`} />
                          }
                        />
                      ) : (
                        <TerracottaCoverGradient variant="route" id={`profTripGrad_${trip.id}`} />
                      )}
                    </View>
                    <Text style={styles.tripName} numberOfLines={1}>
                      {trip.name}
                    </Text>
                    <Text style={styles.tripKm} numberOfLines={1}>
                      {trip.distanceKm > 0 ? `${trip.distanceKm} km` : 'Chưa tính lộ trình'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </View>

          {/* Menu */}
          <View style={styles.menuContainer}>
            <Text style={styles.menuTitle}>Tài khoản & Cộng đồng</Text>

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('TripHistory', { initialTab: 'completed' })}
            >
              <View style={styles.menuItemLeft}>
                <View style={styles.menuIconWrap}>
                  <Ionicons name="bookmark-outline" size={20} color={C.primary} />
                </View>
                <Text style={styles.menuText} numberOfLines={1}>Lịch sử chuyến đi</Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={C.border} />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('Notification')}
            >
              <View style={styles.menuItemLeft}>
                <View style={styles.menuIconWrap}>
                  <Ionicons name="notifications-outline" size={20} color={C.primary} />
                </View>
                <Text style={styles.menuText} numberOfLines={1}>Thông báo</Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={C.border} />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => setShowSosModal(true)}
            >
              <View style={styles.menuItemLeft}>
                <View style={styles.menuIconWrap}>
                  <Ionicons name="shield-checkmark-outline" size={20} color={C.primary} />
                </View>
                <Text style={styles.menuText} numberOfLines={1}>Danh bạ khẩn cấp SOS</Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={C.border} />
            </TouchableOpacity>

            {/* Logout */}
            <TouchableOpacity
              style={[styles.menuItem, { borderBottomWidth: 0 }]}
              onPress={() =>
                Alert.alert('Đăng xuất', 'Bạn muốn đăng xuất khỏi tài khoản trên thiết bị này?', [
                  { text: 'Huỷ', style: 'cancel' },
                  { text: 'Đăng xuất', style: 'destructive', onPress: handleLogout },
                ])
              }
            >
              <View style={styles.menuItemLeft}>
                <View style={[styles.menuIconWrap, { backgroundColor: C.dangerBg }]}>
                  <Ionicons name="log-out-outline" size={20} color={C.danger} />
                </View>
                <Text style={[styles.menuText, { color: C.danger }]} numberOfLines={1}>Đăng xuất</Text>
              </View>
            </TouchableOpacity>
          </View>

          <View style={{ height: 40 }} />
        </View>
      </ScrollView>

      {/* Modal Chỉnh sửa Hồ sơ & Phương tiện & Ảnh đại diện */}
      <Modal
        visible={showEditModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowEditModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[
            styles.modalOverlay,
            { paddingTop: isKeyboardVisible ? 20 : Platform.OS === 'ios' ? 40 : 28 },
          ]}
        >
          <View
            style={[
              styles.modalSheet,
              styles.editModalSheet,
              isKeyboardVisible && styles.modalSheetKeyboardOpen,
            ]}
          >
            <View style={[styles.modalHeader, isKeyboardVisible && { marginBottom: 8 }]}>
              <Text style={styles.modalTitle}>Chỉnh sửa hồ sơ</Text>
              <TouchableOpacity onPress={() => setShowEditModal(false)}>
                <Ionicons name="close" size={24} color={C.sub} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.editModalScroll}
              contentContainerStyle={[
                styles.editModalScrollContent,
                isKeyboardVisible && { paddingBottom: 16 },
              ]}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
              bounces={false}
              overScrollMode="never"
              nestedScrollEnabled
            >
              {!isKeyboardVisible && (
                <View style={styles.modalAvatarRow}>
                  <Avatar
                    uri={displayAvatar || null}
                    name={displayName || user?.username || 'R'}
                    size="lg"
                    style={styles.modalAvatar}
                  />
                  <View style={{ flex: 1, gap: 8 }}>
                    <TouchableOpacity
                      style={[styles.avatarActionBtn, uploadingAvatar && { opacity: 0.65 }]}
                      onPress={handlePickAndUploadAvatar}
                      disabled={uploadingAvatar}
                    >
                      <Ionicons name="image-outline" size={16} color="#FFF" />
                      <Text style={styles.avatarActionText} numberOfLines={1}>
                        {uploadingAvatar ? 'Đang tải ảnh...' : 'Tải ảnh đại diện mới'}
                      </Text>
                    </TouchableOpacity>
                    {displayAvatar ? (
                      <TouchableOpacity
                        style={[styles.avatarDeleteBtn, uploadingAvatar && { opacity: 0.65 }]}
                        onPress={handleDeleteAvatar}
                        disabled={uploadingAvatar}
                      >
                        <Text style={styles.avatarDeleteText} numberOfLines={1}>Gỡ ảnh hiện tại</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </View>
              )}

              <Text style={styles.fieldLabel}>Tên hiển thị</Text>
              <TextInput
                style={styles.input}
                value={editNickname}
                onChangeText={setEditNickname}
                maxLength={100}
                placeholder="Nhập tên hiển thị"
                placeholderTextColor={colors.textMuted}
              />

              <Text style={styles.fieldLabel}>Giới thiệu bản thân</Text>
              <TextInput
                style={[styles.input, { minHeight: 72, textAlignVertical: 'top' }]}
                value={editBio}
                onChangeText={setEditBio}
                multiline
                maxLength={500}
                placeholder="Sở thích, cung đường yêu thích"
                placeholderTextColor={colors.textMuted}
              />

              <Text style={styles.fieldLabel}>Phương tiện di chuyển</Text>
              <TextInput
                style={styles.input}
                value={editVehicle}
                onChangeText={setEditVehicle}
                maxLength={100}
                placeholder="Nhập tên xe của bạn"
                placeholderTextColor={colors.textMuted}
              />

              <Text style={styles.fieldLabel}>Biển số hoặc ghi chú xe</Text>
              <TextInput
                style={styles.input}
                value={editVehicleId}
                onChangeText={setEditVehicleId}
                maxLength={200}
                placeholder="Nhập biển số hoặc ghi chú xe"
                placeholderTextColor={colors.textMuted}
              />

              <TouchableOpacity
                style={[styles.saveModalBtn, savingProfile && { opacity: 0.65 }]}
                onPress={() => void handleSaveProfile()}
                disabled={savingProfile}
              >
                {savingProfile ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.saveModalBtnText} numberOfLines={1}>Lưu hồ sơ</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal Người theo dõi / Đang theo dõi (có tìm kiếm q) */}
      <Modal
        visible={followModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setFollowModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[
            styles.modalOverlay,
            { paddingTop: isKeyboardVisible ? 20 : Platform.OS === 'ios' ? 40 : 28 },
          ]}
        >
          <View
            style={[
              styles.modalSheet,
              styles.followModalSheet,
              isKeyboardVisible && styles.modalSheetKeyboardOpen,
            ]}
          >
            <View style={[styles.modalHeader, isKeyboardVisible && { marginBottom: 8 }]}>
              <Text style={styles.modalTitle}>Danh sách theo dõi</Text>
              <TouchableOpacity onPress={() => setFollowModalVisible(false)}>
                <Ionicons name="close" size={24} color={C.sub} />
              </TouchableOpacity>
            </View>

            <View style={styles.followModalTabs}>
              <TouchableOpacity
                style={[
                  styles.followModalTab,
                  followTab === 'followers' && styles.followModalTabActive,
                ]}
                onPress={() => handleFollowTabChange('followers')}
              >
                <Text
                  style={[
                    styles.followModalTabText,
                    followTab === 'followers' && styles.followModalTabTextActive,
                  ]}
                  numberOfLines={1}
                >
                  {`Người theo dõi${followerCount !== null ? ` (${followerCount})` : ''}`}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.followModalTab,
                  followTab === 'following' && styles.followModalTabActive,
                ]}
                onPress={() => handleFollowTabChange('following')}
              >
                <Text
                  style={[
                    styles.followModalTabText,
                    followTab === 'following' && styles.followModalTabTextActive,
                  ]}
                  numberOfLines={1}
                >
                  {`Đang theo dõi${followingCount !== null ? ` (${followingCount})` : ''}`}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.followSearchBar}>
              <Ionicons name="search-outline" size={18} color={colors.textMuted} style={{ marginRight: 8 }} />
              <TextInput
                style={styles.followSearchInput}
                value={followSearch}
                onChangeText={handleFollowSearchChange}
                placeholder="Tìm theo tên hiển thị hoặc tên tài khoản..."
                placeholderTextColor={colors.textMuted}
                maxLength={100}
              />
              {followSearch.length > 0 && (
                <TouchableOpacity onPress={() => handleFollowSearchChange('')}>
                  <Ionicons name="close-circle" size={18} color={colors.textMuted} />
                </TouchableOpacity>
              )}
            </View>

            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingBottom: 24 }}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
              bounces={false}
              overScrollMode="never"
            >
              {followLoading ? (
                <ListLoadingState message="Đang tải danh sách..." count={3} />
              ) : followError ? (
                <EmptyState
                  icon="alert-circle-outline"
                  title="Không thể tải danh sách"
                  subtitle={followError}
                  actionLabel="Thử lại"
                  onAction={() => void fetchFollowList(followTab, followSearch)}
                />
              ) : followItems.length === 0 ? (
                <EmptyState
                  icon="people-outline"
                  title={
                    followSearch.trim()
                      ? 'Không tìm thấy tài khoản phù hợp'
                      : followTab === 'followers'
                        ? 'Chưa có người theo dõi'
                        : 'Bạn chưa theo dõi ai'
                  }
                  subtitle={
                    followSearch.trim()
                      ? `Không có kết quả cho từ khoá "${followSearch.trim()}".`
                      : followTab === 'followers'
                        ? 'Khi có thành viên theo dõi bạn, danh sách sẽ hiển thị tại đây.'
                        : 'Khám phá cộng đồng để theo dõi các thành viên cùng đam mê.'
                  }
                />
              ) : (
                <>
                  {followItems.map((item) => {
                    const u = item.user;
                    const labelName = u.displayName || u.username || 'Thành viên';
                    const isFollowingThis =
                      followTab === 'following'
                        ? myFollowingIds[u.id] !== false
                        : Boolean(myFollowingIds[u.id]);
                    const isBusy = busyFollowUserId === u.id;
                    return (
                      <View key={u.id} style={styles.followRowItem}>
                        <TouchableOpacity
                          style={styles.followRowMainTap}
                          activeOpacity={0.72}
                          onPress={() => handleOpenFollowUserProfile(u)}
                        >
                          <Avatar
                            uri={u.avatarUrl || null}
                            name={labelName}
                            size="md"
                            style={styles.followRowAvatar}
                          />
                          <View style={styles.followRowIdentity}>
                            <Text style={styles.followRowName} numberOfLines={1}>
                              {labelName}
                            </Text>
                            <Text style={styles.followRowUsername} numberOfLines={1}>
                              @{u.username}
                            </Text>
                          </View>
                        </TouchableOpacity>
                        {!isSameId(u.id, user?.id) && (
                          <TouchableOpacity
                            style={[
                              isFollowingThis
                                ? styles.followRowBtnOutline
                                : styles.followRowBtnPrimary,
                              isBusy && { opacity: 0.6 },
                            ]}
                            onPress={() => void handleToggleFollowInList(u.id)}
                            disabled={isBusy}
                          >
                            {isBusy ? (
                              <ActivityIndicator
                                size="small"
                                color={isFollowingThis ? C.primary : '#FFFFFF'}
                              />
                            ) : (
                              <Text
                                style={
                                  isFollowingThis
                                    ? styles.followRowBtnOutlineText
                                    : styles.followRowBtnPrimaryText
                                }
                                numberOfLines={1}
                              >
                                {isFollowingThis ? 'Đang theo dõi' : 'Theo dõi'}
                              </Text>
                            )}
                          </TouchableOpacity>
                        )}
                      </View>
                    );
                  })}

                  {followHasMore && followCursor ? (
                    <TouchableOpacity
                      style={styles.followLoadMoreBtn}
                      onPress={() => void fetchFollowList(followTab, followSearch, followCursor)}
                      disabled={followLoadingMore}
                    >
                      {followLoadingMore ? (
                        <ActivityIndicator size="small" color={C.primary} />
                      ) : (
                        <Text style={styles.followLoadMoreText}>Tải thêm</Text>
                      )}
                    </TouchableOpacity>
                  ) : null}
                </>
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
        <AppToast inModal active={followModalVisible} />
      </Modal>

      {/* Modal Danh bạ khẩn cấp SOS */}
      <Modal
        visible={showSosModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowSosModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, isKeyboardVisible && { paddingTop: 28 }]}
        >
          <View style={[styles.modalSheet, styles.sosModalSheet, isKeyboardVisible && styles.modalSheetKeyboardOpen]}>
            <View style={[styles.modalHeader, isKeyboardVisible && { marginBottom: 8 }]}>
              <Text style={styles.modalTitle} numberOfLines={1}>Danh bạ khẩn cấp SOS</Text>
              <TouchableOpacity onPress={() => setShowSosModal(false)}>
                <Ionicons name="close" size={24} color={C.sub} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.sosModalScroll}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
              bounces={false}
              overScrollMode="never"
              contentContainerStyle={{ paddingBottom: isKeyboardVisible ? 12 : 24 }}
            >
              {!isKeyboardVisible && (
                <Text style={styles.localOnlyHint}>
                  Danh bạ SOS được lưu trên thiết bị này để tra cứu nhanh khi cần.
                </Text>
              )}

              {!isKeyboardVisible && (sosContacts.length === 0 ? (
                <Text style={styles.emptySosText}>
                  Chưa có liên hệ khẩn cấp nào. Thêm số người thân để liên hệ nhanh khi cần.
                </Text>
              ) : (
                sosContacts.map((c) => (
                  <View key={c.id} style={styles.sosItem}>
                    <View style={{ flex: 1, marginRight: 10 }}>
                      <Text style={styles.vehicleName} numberOfLines={1}>{c.name}</Text>
                      <Text style={styles.vehicleId} numberOfLines={1}>{c.phone}</Text>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <TouchableOpacity
                        onPress={() => {
                          const cleanPhone = String(c.phone || '').replace(/[^0-9+]/g, '');
                          if (cleanPhone) {
                            void Linking.openURL(`tel:${cleanPhone}`).catch(() => {
                              Alert.alert('Không thể gọi', 'Thiết bị không hỗ trợ thực hiện cuộc gọi.');
                            });
                          }
                        }}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <Ionicons name="call-outline" size={19} color={colors.success} />
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleDeleteSosContact(c)}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      >
                        <Ionicons name="trash-outline" size={18} color={C.danger} />
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              ))}

              <Text style={styles.fieldLabel}>Thêm liên hệ khẩn cấp</Text>
              <TextInput
                style={styles.input}
                placeholder="Tên người liên hệ"
                placeholderTextColor={colors.textMuted}
                value={newSosName}
                onChangeText={setNewSosName}
              />
              <TextInput
                style={[styles.input, { marginTop: 8 }]}
                placeholder="Số điện thoại"
                placeholderTextColor={colors.textMuted}
                keyboardType="phone-pad"
                value={newSosPhone}
                onChangeText={setNewSosPhone}
              />
              <TouchableOpacity style={styles.saveModalBtn} onPress={handleAddSosContact}>
                <Text style={styles.saveModalBtnText} numberOfLines={1}>Thêm vào danh bạ SOS</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
        <AppToast inModal active={showSosModal} />
      </Modal>

      <UserProfileModal
        visible={selectedUserModal.visible}
        userId={selectedUserModal.userId}
        fallbackUsername={selectedUserModal.username}
        fallbackDisplayName={selectedUserModal.displayName}
        fallbackAvatarUrl={selectedUserModal.avatarUrl}
        onClose={handleCloseUserModal}
        onFollowChanged={(targetId, isFollowing) => {
          setMyFollowingIds((prev) => ({ ...prev, [targetId]: isFollowing }));
          if (!isFollowing && followTab === 'following') {
            setFollowItems((prev) => prev.filter((item) => item.user.id !== targetId));
          }
        }}
        onFriendChanged={() => {
          friendService
            .getFriends()
            .then((res) => {
              setFriendsCount(res.count ?? res.friends.length);
              setFriendsCountError(false);
            })
            .catch(() => { });
        }}
      />
    </SafeAreaView>
  );
};

// ─── Styles ────────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: C.bg,
  },
  coverContainer: {
    width: '100%',
    height: 116,
    position: 'relative',
    backgroundColor: C.primaryDark,
    overflow: 'hidden',
  },
  coverEditBtn: {
    position: 'absolute',
    bottom: 28,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: 'rgba(0,0,0,0.34)',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
    overflow: 'hidden',
  },
  coverEditBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    includeFontPadding: false,
  },
  body: {
    backgroundColor: C.bg,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    marginTop: -20,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  avatarRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 10,
  },
  avatarContainer: {
    width: 74,
    height: 74,
    borderRadius: 37,
    borderWidth: 3,
    borderColor: C.bg,
    marginTop: -38,
    position: 'relative',
    backgroundColor: C.card,
    shadowColor: C.heading,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.22,
    shadowRadius: 6,
    elevation: 5,
  },
  avatar: { width: '100%', height: '100%', borderRadius: 34 },
  emptyTripsHint: {
    fontSize: 13,
    color: C.sub,
  },
  levelBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: C.primary,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: C.bg,
  },
  nameBlock: {
    marginLeft: 12,
    flex: 1,
    paddingTop: 4,
  },
  name: { fontSize: 18.5, fontWeight: '800', color: C.heading },
  username: { fontSize: 13, color: C.primary, fontWeight: '600', marginTop: 1 },
  emailSub: { fontSize: 12, color: C.sub, marginTop: 1 },
  bio: {
    fontSize: 13.5,
    color: C.sub,
    marginBottom: 10,
    lineHeight: 19,
  },
  bioPlaceholder: {
    fontSize: 12.5,
    color: colors.textMuted,
    fontStyle: 'italic',
    marginBottom: 10,
    lineHeight: 18,
  },
  localOnlyHint: {
    fontSize: 12,
    color: C.sub,
    backgroundColor: '#FAF5EE',
    borderRadius: 10,
    padding: 10,
    marginBottom: 4,
    lineHeight: 17,
  },
  metricsCard: {
    backgroundColor: C.card,
    borderRadius: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: colors.borderLight,
    overflow: 'hidden',
    shadowColor: C.heading,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 2,
  },
  metricsTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
  },
  metricsSocialItem: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  metricsHorizontalDivider: {
    height: 1,
    backgroundColor: colors.borderLight,
    marginHorizontal: 10,
  },
  rideVehicleCard: {
    backgroundColor: C.card,
    borderRadius: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
    overflow: 'hidden',
    shadowColor: C.heading,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 2,
  },
  rideStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    paddingHorizontal: 10,
  },
  rideStatItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 4,
  },
  rideStatIconWrap: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  rideStatTextCol: {
    flex: 1,
    minWidth: 0,
  },
  rideStatVerticalDivider: {
    width: 1,
    height: 26,
    backgroundColor: colors.borderLight,
    marginHorizontal: 8,
  },
  metricsRideValue: {
    fontSize: 15,
    fontWeight: '800',
    color: C.heading,
    lineHeight: 20,
  },
  metricsRideLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: C.sub,
  },
  statValue: { fontSize: 16.5, fontWeight: '800', color: C.heading, marginBottom: 1 },
  statLabel: { fontSize: 11, color: C.sub, fontWeight: '600' },
  statDivider: { width: 1, height: 24, backgroundColor: colors.borderLight },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
    gap: 8,
  },
  editBtn: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: C.primary,
    height: 38,
    borderRadius: 11,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    shadowColor: C.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 2,
    overflow: 'hidden',
  },
  editBtnText: { color: colors.textLight, fontWeight: '700', fontSize: 13.5, includeFontPadding: false },
  followBtn: {
    width: 42,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.card,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: C.primary,
    overflow: 'hidden',
  },
  vehicleRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  vehicleInfoCol: {
    flex: 1,
    marginLeft: 10,
    marginRight: 8,
    minWidth: 0,
  },
  vehicleIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#FDF0E6',
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  vehicleName: { fontSize: 13.5, fontWeight: '700', color: C.text },
  vehicleId: { fontSize: 11.5, color: C.sub, marginTop: 1 },
  changeVehicle: { fontSize: 12, color: C.primary, fontWeight: '600' },
  vehicleChevron: { marginLeft: 3 },
  followRowMainTap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 10,
    minWidth: 0,
  },
  followRowIdentity: {
    flex: 1,
    minWidth: 0,
  },
  sectionCard: {
    backgroundColor: C.card,
    width: '100%',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: C.border,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    gap: 8,
  },
  sectionTitle: { fontSize: 15.5, fontWeight: '800', color: C.heading, flexShrink: 1 },
  seeAll: { fontSize: 12.5, color: C.primaryDark, fontWeight: '600', flexShrink: 0 },
  tripCard: { width: 124, marginRight: 10 },
  tripImage: { width: '100%', height: '100%', borderRadius: 12 },
  tripName: { fontSize: 12.5, fontWeight: '700', color: C.text, marginBottom: 2 },
  tripKm: { fontSize: 11, color: C.sub, marginBottom: 2 },
  menuContainer: {
    backgroundColor: C.card,
    width: '100%',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: C.border,
  },
  menuTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: C.heading,
    marginBottom: 8,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F5F0EC',
  },
  menuItemLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 8 },
  menuIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#FDF0E6',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
    flexShrink: 0,
  },
  menuText: { fontSize: 15, fontWeight: '500', color: C.text, flexShrink: 1 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: C.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: Platform.OS === 'ios' ? 34 : 22,
    maxHeight: '88%',
    overflow: 'hidden',
  },
  editModalSheet: {
    height: '92%',
    maxHeight: '95%',
  },
  sosModalSheet: {
    height: '78%',
    maxHeight: '85%',
  },
  sosModalScroll: {
    flex: 1,
  },
  modalSheetKeyboardOpen: {
    paddingBottom: 12,
    maxHeight: '96%',
  },
  editModalScroll: {
    flex: 1,
  },
  editModalScrollContent: {
    paddingBottom: 36,
  },
  tripImageWrap: {
    width: '100%',
    height: 82,
    borderRadius: 12,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: colors.surface,
    marginBottom: 6,
  },
  emptySosText: {
    fontSize: 13,
    color: C.sub,
    lineHeight: 19,
    marginBottom: 10,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: C.heading,
  },
  modalAvatarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginBottom: 12,
  },
  modalAvatar: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 2,
    borderColor: C.primary,
  },
  avatarActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: C.primary,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  avatarActionText: {
    color: '#FFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  avatarDeleteBtn: {
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: '#FAF5EE',
    borderWidth: 1,
    borderColor: C.border,
  },
  avatarDeleteText: {
    color: C.sub,
    fontSize: 12,
    fontWeight: '600',
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: C.heading,
    marginTop: 10,
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#FAF5EE',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: C.text,
  },
  saveModalBtn: {
    marginTop: 18,
    backgroundColor: C.primary,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  saveModalBtnText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
  },
  sosItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F5F0EC',
  },
  followModalSheet: {
    height: '82%',
    maxHeight: '90%',
  },
  followModalTabs: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 4,
    borderWidth: 1,
    borderColor: C.borderLight,
    marginBottom: 12,
  },
  followModalTab: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  followModalTabActive: {
    backgroundColor: C.primary,
  },
  followModalTabText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: C.sub,
  },
  followModalTabTextActive: {
    color: '#FFFFFF',
  },
  followSearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAF5EE',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 12,
    height: 42,
    marginBottom: 12,
    overflow: 'hidden',
  },
  followSearchInput: {
    flex: 1,
    fontSize: 13.5,
    color: C.text,
    paddingVertical: 0,
  },
  followRowItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: C.borderLight,
  },
  followRowAvatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    marginRight: 10,
    backgroundColor: colors.surface,
  },
  followRowName: {
    fontSize: 14.5,
    fontWeight: '700',
    color: C.heading,
  },
  followRowUsername: {
    fontSize: 12,
    color: C.sub,
    marginTop: 1,
  },
  followRowBtnPrimary: {
    backgroundColor: C.primary,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    overflow: 'hidden',
  },
  followRowBtnPrimaryText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  followRowBtnOutline: {
    backgroundColor: '#FAF5EE',
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    overflow: 'hidden',
  },
  followRowBtnOutlineText: {
    color: C.heading,
    fontSize: 12,
    fontWeight: '600',
  },
  followLoadMoreBtn: {
    marginTop: 14,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: '#FAF5EE',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  followLoadMoreText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: C.primary,
  },
});

export default ProfileScreen;
