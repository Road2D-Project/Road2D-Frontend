import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Platform,
  StatusBar,
  Modal,
  ActivityIndicator,
  RefreshControl,
  TextInput,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Dimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather, Ionicons } from '@expo/vector-icons';
import { ListLoadingState } from '../../components/common/LoadingScreen';
import { EmptyState } from '../../components/common/EmptyState';
import { AppToast } from '../../components/common/AppToast';
import { UserProfileModal } from '../../components/common/UserProfileModal';
import { Avatar } from '../../components/ui/Avatar';
import { showToast } from '../../store/useToastStore';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList, TeamRosterRouteProp } from '../../types/navigation';
import { useTripStore } from '../../store/useTripStore';
import { useAuthStore } from '../../store/useAuthStore';
import tripService from '../../services/api/tripService';
import friendService, { FriendItem } from '../../services/api/friendService';
import { getTripErrorMessage, showTripErrorAlert } from '../../utils/tripError';
import { copyOrShareErrorReport } from '../../utils/apiError';
import { colors } from '../../theme/colors';
import { isSameId } from '../../utils/idUtils';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'TeamRoster'>;

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

function isSameUserId(a?: string | null, b?: string | null): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

const TeamRosterScreen = () => {
  const navigation = useNavigation<NavigationProp>();
  const route = useRoute<TeamRosterRouteProp>();
  const tripId = route.params?.tripId;

  const currentUserId = useAuthStore((s) => s.user?.id);
  const trip = useTripStore((s) => s.trips.find((t) => t.id === tripId));

  const [members, setMembers] = useState<any[]>(trip?.members || []);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Modal mời thêm bạn bè & đổi biệt danh trong chuyến đi
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [friendsList, setFriendsList] = useState<FriendItem[]>([]);
  const [totalFriendsCount, setTotalFriendsCount] = useState(0);
  const [invitingUserIds, setInvitingUserIds] = useState<string[]>([]);
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [showNicknameModal, setShowNicknameModal] = useState(false);
  const [nicknameTargetMember, setNicknameTargetMember] = useState<any | null>(null);
  const [nicknameText, setNicknameText] = useState('');

  // Thành viên đang được chọn để mở menu 3 chấm
  const [selectedMember, setSelectedMember] = useState<any | null>(null);
  const [showActionModal, setShowActionModal] = useState(false);

  // UserProfileModal state (iOS-safe close/reopen quanh Invite modal)
  const [profileModal, setProfileModal] = useState<{
    visible: boolean;
    userId: string | null;
    username?: string;
    displayName?: string;
    avatarUrl?: string | null;
  }>({ visible: false, userId: null });
  const reopenInviteModalRef = React.useRef(false);
  const profileTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (profileTimerRef.current) clearTimeout(profileTimerRef.current);
    };
  }, []);

  const openUserProfile = (
    target: { userId?: string; username?: string; nickname?: string; name?: string; avatar?: string; avatarUrl?: string },
    fromInviteModal = false
  ) => {
    if (!target.userId) return;
    if (fromInviteModal) {
      reopenInviteModalRef.current = true;
      setShowInviteModal(false);
    } else {
      reopenInviteModalRef.current = false;
    }
    const delay = fromInviteModal && Platform.OS === 'ios' ? 220 : 0;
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

  // Modal xác nhận thao tác (phong cách ScanQR)
  const [confirmModal, setConfirmModal] = useState<{
    visible: boolean;
    type: 'kick' | 'success' | 'error';
    title: string;
    message: string;
    confirmText: string;
    onConfirm?: () => void;
  }>({
    visible: false,
    type: 'kick',
    title: '',
    message: '',
    confirmText: 'Đồng ý',
  });

  const [isActionLoading, setIsActionLoading] = useState(false);
  const [membersLoadError, setMembersLoadError] = useState<string | null>(null);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates?.height ?? 260);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const isKeyboardVisible = keyboardHeight > 0;

  const fetchMembers = useCallback(async () => {
    if (!tripId) return;
    setMembersLoadError(null);
    try {
      const list = await tripService.getTripMembers(tripId);
      if (Array.isArray(list) && list.length > 0) {
        setMembers(list);
      } else if (trip?.members && trip.members.length > 0) {
        setMembers(trip.members);
      } else {
        setMembers([]);
      }
    } catch (err: unknown) {
      if (trip?.members && trip.members.length > 0) {
        setMembers(trip.members);
      } else {
        setMembersLoadError(getTripErrorMessage(err, 'Không thể tải danh sách thành viên.'));
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [tripId, trip?.members]);

  useEffect(() => {
    setLoading(true);
    fetchMembers();
  }, [fetchMembers]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    fetchMembers();
  }, [fetchMembers]);

  // Kiểm tra quyền Trưởng đoàn của người dùng hiện tại (admin từ BE được coi như Thành viên)
  const isLeader =
    isSameUserId(trip?.leaderId, currentUserId) ||
    String(trip?.myRole || '').toLowerCase() === 'leader' ||
    members.some(
      (m) =>
        isSameUserId(m.userId, currentUserId) &&
        String(m.role || '').toLowerCase() === 'leader'
    );
  const statusUpper = String(trip?.status || '').toUpperCase();
  const isRosterLocked =
    statusUpper === 'ACTIVE' ||
    statusUpper === 'STAY' ||
    statusUpper === 'LOCKED' ||
    statusUpper === 'COMPLETED' ||
    statusUpper === 'CANCELLED';

  // Mở menu 3 chấm cho thành viên
  const handleOpenMemberMenu = (member: any) => {
    setSelectedMember(member);
    setShowActionModal(true);
  };

  // Mở modal đổi biệt danh từ menu 3 chấm
  const handleOpenMemberNicknameModal = () => {
    if (!selectedMember) return;
    const target = selectedMember;
    setShowActionModal(false);
    setNicknameTargetMember(target);
    setNicknameText(target.nickname || target.name || '');
    setShowNicknameModal(true);
  };

  // Xác nhận Kick thành viên khỏi đoàn
  const handleConfirmKick = () => {
    if (!selectedMember || !tripId) return;
    const memberToKick = selectedMember;
    setShowActionModal(false);

    setConfirmModal({
      visible: true,
      type: 'kick',
      title: 'Xoá thành viên khỏi đoàn?',
      message: `Bạn có chắc chắn muốn xoá "${memberToKick.name || 'thành viên này'}" khỏi chuyến đi này không? Thành viên này sẽ không thể theo dõi hành trình cùng đoàn.`,
      confirmText: 'Xoá thành viên',
      onConfirm: async () => {
        setIsActionLoading(true);
        try {
          await tripService.kickMember(tripId, memberToKick.userId);
          // 1. Cập nhật ngay lập tức danh sách và số lượng ở màn hình hiện tại
          setMembers((prev) => prev.filter((m) => m.userId !== memberToKick.userId));
          // 2. Cập nhật store để các màn hình khác (TripDetailsScreen, HomeScreen) đồng bộ ngay
          useTripStore.getState().removeTripMember(tripId, memberToKick.userId);
          // 3. Đóng modal ngay khi xong để người dùng nhìn thấy danh sách và số lượng mới ngay
          setConfirmModal((prev) => ({ ...prev, visible: false }));
          showToast('Đã xoá thành viên khỏi đoàn');
        } catch (err: unknown) {
          setConfirmModal({
            visible: true,
            type: 'error',
            title: 'Lỗi',
            message: getTripErrorMessage(err, 'Không thể xoá thành viên khỏi đoàn.'),
            confirmText: 'Đóng',
          });
        } finally {
          setIsActionLoading(false);
        }
      },
    });
  };

  const handleSaveNickname = async () => {
    const targetId = nicknameTargetMember?.userId || currentUserId;
    if (!tripId || !targetId || !nicknameText.trim()) return;
    setIsActionLoading(true);
    try {
      await tripService.updateTripMember(tripId, targetId, {
        nickname: nicknameText.trim(),
      });
      setShowNicknameModal(false);
      setNicknameTargetMember(null);
      await fetchMembers();
      let syncFailed = false;
      try {
        await useTripStore.getState().fetchTrips();
      } catch (syncErr: unknown) {
        syncFailed = true;
        showTripErrorAlert('Đã lưu biệt danh', syncErr, 'Đã đổi biệt danh nhưng chưa thể cập nhật lại danh sách chuyến đi.');
      }
      if (!syncFailed) {
        showToast('Đã cập nhật biệt danh');
      }
    } catch (err: unknown) {
      showTripErrorAlert('Không thể đổi biệt danh', err, 'Không thể cập nhật biệt danh.');
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleOpenInviteFriendsModal = async () => {
    if (isRosterLocked) {
      Alert.alert('Đội hình đang khoá', 'Đội hình đã bị khoá ở trạng thái hiện tại.');
      return;
    }
    setShowInviteModal(true);
    setLoadingFriends(true);
    try {
      const res = await friendService.getFriends();
      const allFriends = res.friends || [];
      setTotalFriendsCount(allFriends.length);
      const memberIds = new Set(members.map((m) => String(m.userId || '').toLowerCase()));
      setFriendsList(allFriends.filter((f) => !memberIds.has(String(f.userId || '').toLowerCase())));
    } catch (err: unknown) {
      setTotalFriendsCount(0);
      setFriendsList([]);
      showTripErrorAlert('Không thể tải danh sách bạn bè', err, 'Vui lòng thử lại sau.');
    } finally {
      setLoadingFriends(false);
    }
  };

  const handleInviteFriendToTrip = async (friend: FriendItem) => {
    if (!tripId || invitingUserIds.includes(friend.userId)) return;
    setInvitingUserIds((prev) => [...prev, friend.userId]);
    try {
      await tripService.inviteTripMember(tripId, friend.userId);
      showToast(`Đã gửi lời mời tới @${friend.username}`);
      setFriendsList((prev) => prev.filter((f) => f.userId !== friend.userId));
      await fetchMembers();
    } catch (err: unknown) {
      showTripErrorAlert('Không thể mời thành viên', err, 'Không thể mời người dùng này.');
    } finally {
      setInvitingUserIds((prev) => prev.filter((id) => id !== friend.userId));
    }
  };

  const maxMembers = trip?.maxMembers || 15;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <StatusBar barStyle="dark-content" />

      {/* Header Bar */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backButton} onPress={() => navigation.goBack()}>
          <Feather name="arrow-left" size={24} color={colors.heading} />
        </TouchableOpacity>
        <Text style={styles.headerTitleCentered} numberOfLines={1}>
          Thành viên đoàn ({members.length}/{maxMembers})
        </Text>
        <View style={styles.headerRightActions}>
          {!isRosterLocked && (
            <TouchableOpacity
              style={styles.actionBtn}
              onPress={() => {
                const me = members.find((m) => isSameUserId(m.userId, currentUserId));
                setNicknameTargetMember(me || null);
                setNicknameText(me?.nickname || me?.name || '');
                setShowNicknameModal(true);
              }}
            >
              <Feather name="edit-2" size={17} color={colors.primary} />
            </TouchableOpacity>
          )}
          {isLeader && !isRosterLocked && (
            <TouchableOpacity
              style={styles.actionBtn}
              onPress={handleOpenInviteFriendsModal}
            >
              <Feather name="user-plus" size={18} color={colors.primary} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {isRosterLocked && (
        <View style={styles.rosterLockedBanner}>
          <Ionicons name="lock-closed-outline" size={16} color={colors.primaryDark} />
          <Text style={styles.rosterLockedText}>
            Đội hình đã bị khoá ở trạng thái hiện tại. Không thể mời, xoá hoặc đổi biệt danh thành viên.
          </Text>
        </View>
      )}

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.container}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primary]} />}
      >
        {loading && members.length === 0 ? (
          <ListLoadingState message="Đang tải danh sách thành viên..." count={3} />
        ) : membersLoadError && members.length === 0 ? (
          <EmptyState
            icon="cloud-offline-outline"
            title="Không thể tải thành viên"
            subtitle={membersLoadError}
            actionLabel="Thử lại"
            onAction={onRefresh}
          />
        ) : members.length === 0 ? (
          <EmptyState
            icon="people-outline"
            title="Chưa có thành viên nào"
            subtitle="Chưa có ai tham gia chuyến đi này."
          />
        ) : (
          members.map((member, index) => {
            const rawRole = String(member.role || '').toUpperCase();
            const isMemberLeader =
              rawRole === 'LEADER' ||
              isSameId(member.userId, trip?.leaderId);
            const isMe = isSameId(member.userId, currentUserId);

            return (
              <View key={member.userId || `member-${index}`} style={styles.memberCard}>
                <TouchableOpacity
                  activeOpacity={member.userId ? 0.75 : 1}
                  disabled={!member.userId}
                  onPress={() => openUserProfile(member)}
                >
                  <Avatar
                    uri={member.avatar || null}
                    name={member.name || member.username || 'Thành viên'}
                    size="md"
                    style={styles.memberAvatar}
                  />
                </TouchableOpacity>

                {/* Info */}
                <TouchableOpacity
                  style={styles.memberInfo}
                  activeOpacity={member.userId ? 0.75 : 1}
                  disabled={!member.userId}
                  onPress={() => openUserProfile(member)}
                >
                  <View style={styles.nameRow}>
                    <Text style={styles.memberName} numberOfLines={1}>
                      {member.name || member.username || 'Thành viên'}
                    </Text>
                    {isMe && <Text style={styles.meTag}>(Bạn)</Text>}
                  </View>

                  <View style={styles.badgeRow}>
                    {/* Badge Vai trò */}
                    <View
                      style={[
                        styles.rolePill,
                        isMemberLeader
                          ? styles.leaderRolePill
                          : styles.memberRolePill,
                      ]}
                    >
                      <Text
                        style={
                          isMemberLeader
                            ? styles.leaderRolePillText
                            : styles.memberRolePillText
                        }
                      >
                        {isMemberLeader ? 'Trưởng đoàn' : 'Thành viên'}
                      </Text>
                    </View>
                  </View>
                </TouchableOpacity>

                {/* Nút 3 chấm dọc: chỉ hiện cho Trưởng đoàn thao tác trên thành viên khác (đổi biệt danh cá nhân dùng nút bút trên header) */}
                {!isRosterLocked && isLeader && !isMemberLeader && !isMe ? (
                  <TouchableOpacity
                    style={[styles.actionBtn, { marginLeft: 8 }]}
                    onPress={() => handleOpenMemberMenu(member)}
                    activeOpacity={0.7}
                  >
                    <Feather name="more-vertical" size={20} color={colors.heading} />
                  </TouchableOpacity>
                ) : (
                  <View style={{ width: 28 }} />
                )}
              </View>
            );
          })
        )}

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* ── Modal Menu 3 Chấm Dọc cho Trưởng đoàn ───────────────────────── */}
      <Modal visible={showActionModal} transparent animationType="fade" onRequestClose={() => setShowActionModal(false)}>
        <TouchableOpacity
          style={styles.actionModalOverlay}
          activeOpacity={1}
          onPress={() => setShowActionModal(false)}
        >
          <View style={styles.actionModalBox}>
            <View style={styles.actionModalIndicator} />

            {/* Thông tin thành viên đang chọn */}
            {selectedMember && (
              <View style={styles.actionModalHeader}>
                <Avatar
                  uri={selectedMember.avatar || null}
                  name={selectedMember.name || selectedMember.username || 'Thành viên'}
                  size="md"
                  style={styles.actionModalAvatar}
                />
                <View style={{ flex: 1 }}>
                  <Text style={styles.actionModalName} numberOfLines={1}>
                    {selectedMember.name || 'Thành viên'}
                  </Text>
                  <Text style={styles.actionModalSub}>Quản lý thành viên chuyến đi</Text>
                </View>
              </View>
            )}

            {/* Tuỳ chọn đổi biệt danh: Backend chỉ cho phép thành viên tự đổi biệt danh của chính mình */}
            {selectedMember && isSameUserId(selectedMember.userId, currentUserId) ? (
              <TouchableOpacity
                style={[styles.actionModalItem, isActionLoading && { opacity: 0.6 }]}
                disabled={isActionLoading}
                onPress={handleOpenMemberNicknameModal}
              >
                <Feather
                  name="edit-2"
                  size={18}
                  color={colors.primary}
                  style={{ marginRight: 12 }}
                />
                <Text style={styles.actionModalItemText}>Đổi biệt danh của bạn</Text>
              </TouchableOpacity>
            ) : null}

            {/* Tuỳ chọn 2: Xoá thành viên khỏi đoàn */}
            {!isRosterLocked &&
              selectedMember &&
              !isSameId(selectedMember.userId, currentUserId) &&
              String(selectedMember.role || '').toUpperCase() !== 'LEADER' &&
              isLeader && (
                <TouchableOpacity
                  style={[styles.actionModalItem, isActionLoading && { opacity: 0.6 }]}
                  disabled={isActionLoading}
                  onPress={handleConfirmKick}
                >
                  <Ionicons name="person-remove-outline" size={20} color={colors.danger} style={{ marginRight: 12 }} />
                  <Text style={[styles.actionModalItemText, { color: colors.danger }]}>
                    Xoá khỏi đoàn
                  </Text>
                </TouchableOpacity>
              )}

            {/* Nút Đóng */}
            <TouchableOpacity
              style={[styles.actionModalItem, { borderBottomWidth: 0, marginTop: 4 }]}
              onPress={() => setShowActionModal(false)}
            >
              <Ionicons name="close" size={20} color={colors.textSecondary} style={{ marginRight: 12 }} />
              <Text style={[styles.actionModalItemText, { color: colors.textSecondary }]}>Đóng</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Modal Cảnh Báo Custom (ScanQR Style) ─────────────────────────── */}
      <Modal
        visible={confirmModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmModal((prev) => ({ ...prev, visible: false }))}
      >
        <View style={styles.customModalOverlay}>
          <View style={styles.customModalBox}>
            <View
              style={[
                styles.customModalIconWrap,
                confirmModal.type === 'kick' || confirmModal.type === 'error'
                  ? styles.customModalIconDanger
                  : styles.customModalIconNotice,
              ]}
            >
              <Ionicons
                name={
                  confirmModal.type === 'success'
                    ? 'checkmark-circle'
                    : confirmModal.type === 'kick'
                      ? 'person-remove-outline'
                      : 'information-circle'
                }
                size={44}
                color={
                  confirmModal.type === 'kick' || confirmModal.type === 'error'
                    ? colors.danger
                    : confirmModal.type === 'success'
                      ? colors.success
                      : colors.primary
                }
              />
            </View>

            <Text style={styles.customModalTitle}>{confirmModal.title}</Text>
            <Text selectable style={styles.customModalMessage}>{confirmModal.message}</Text>

            <View style={styles.customModalButtonColumn}>
              {confirmModal.type === 'error' && (
                <TouchableOpacity
                  style={styles.customModalSecondaryBtn}
                  onPress={() => {
                    void copyOrShareErrorReport(confirmModal.title, confirmModal.message);
                  }}
                >
                  <Text style={styles.customModalSecondaryBtnText}>Sao chép / Gửi lỗi</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={[
                  styles.customModalPrimaryBtn,
                  confirmModal.type === 'kick' || confirmModal.type === 'error'
                    ? { backgroundColor: colors.danger }
                    : { backgroundColor: colors.primary },
                  isActionLoading && { opacity: 0.7 },
                ]}
                disabled={isActionLoading}
                onPress={() => {
                  if (confirmModal.onConfirm) {
                    confirmModal.onConfirm();
                  } else {
                    setConfirmModal((prev) => ({ ...prev, visible: false }));
                  }
                }}
              >
                {isActionLoading ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.customModalPrimaryBtnText}>{confirmModal.confirmText}</Text>
                )}
              </TouchableOpacity>

              {confirmModal.type !== 'success' && confirmModal.type !== 'error' && (
                <TouchableOpacity
                  style={styles.customModalSecondaryBtn}
                  onPress={() => setConfirmModal((prev) => ({ ...prev, visible: false }))}
                >
                  <Text style={styles.customModalSecondaryBtnText}>Quay lại</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </View>
      </Modal>

      {/* ── Modal Đổi Biệt Danh Trong Chuyến Đi ─────────────────────────── */}
      <Modal
        visible={showNicknameModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setShowNicknameModal(false);
          setNicknameTargetMember(null);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[
            styles.customModalOverlay,
            isKeyboardVisible && styles.customModalOverlayKeyboard,
          ]}
        >
          <View
            style={[
              styles.customModalBox,
              isKeyboardVisible && {
                paddingVertical: 16,
                maxHeight: Math.max(240, SCREEN_HEIGHT - keyboardHeight - 40),
              },
            ]}
          >
            <ScrollView
              style={styles.nicknameModalScroll}
              contentContainerStyle={styles.nicknameModalScrollContent}
              bounces={false}
              overScrollMode="never"
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <Text
                style={[
                  styles.customModalTitle,
                  isKeyboardVisible && styles.customModalTitleCompact,
                ]}
              >
                Đổi biệt danh trong đoàn
              </Text>
              <TextInput
                style={[
                  styles.nicknameInput,
                  isKeyboardVisible && { marginVertical: 10 },
                ]}
                value={nicknameText}
                onChangeText={setNicknameText}
                placeholder="Nhập biệt danh hiển thị trong đoàn..."
                placeholderTextColor={colors.textMuted}
                returnKeyType="done"
                onSubmitEditing={handleSaveNickname}
              />
              <View style={styles.customModalButtonColumn}>
                <TouchableOpacity
                  style={[styles.customModalPrimaryBtn, { backgroundColor: colors.primary }, isActionLoading && { opacity: 0.7 }]}
                  disabled={isActionLoading}
                  onPress={handleSaveNickname}
                >
                  {isActionLoading ? (
                    <ActivityIndicator size="small" color={colors.textLight} />
                  ) : (
                    <Text
                      style={styles.customModalPrimaryBtnText}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      allowFontScaling={false}
                    >
                      Lưu biệt danh
                    </Text>
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.customModalSecondaryBtn}
                  onPress={() => {
                    setShowNicknameModal(false);
                    setNicknameTargetMember(null);
                  }}
                >
                  <Text
                    style={styles.customModalSecondaryBtnText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    allowFontScaling={false}
                  >
                    Huỷ
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── Modal Mời Thêm Bạn Bè Vào Chuyến Đi ─────────────────────────── */}
      <Modal
        visible={showInviteModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowInviteModal(false)}
      >
        <View style={styles.actionModalOverlay}>
          <View style={[styles.actionModalBox, { maxHeight: '78%' }]}>
            <View style={styles.actionModalIndicator} />
            <Text style={[styles.customModalTitle, { marginBottom: 12 }]}>
              Mời thêm bạn bè vào đoàn
            </Text>
            {loadingFriends ? (
              <ListLoadingState message="Đang tải danh sách bạn bè..." count={2} />
            ) : friendsList.length === 0 ? (
              <Text style={styles.customModalMessage}>
                {totalFriendsCount > 0
                  ? 'Tất cả bạn bè của bạn đã có mặt trong đoàn.'
                  : 'Bạn chưa có bạn bè nào.'}
              </Text>
            ) : (
              <ScrollView style={{ maxHeight: 340 }}>
                {friendsList.map((f) => {
                  const alreadyInTrip = members.some((m) => isSameId(m.userId, f.userId));
                  const isInviting = invitingUserIds.includes(f.userId);
                  return (
                    <View key={f.userId} style={styles.actionModalItem}>
                      <TouchableOpacity
                        style={{ flex: 1, flexDirection: 'row', alignItems: 'center', marginRight: 8 }}
                        activeOpacity={0.75}
                        onPress={() => openUserProfile(f, true)}
                      >
                        <Avatar
                          uri={f.avatar || null}
                          name={f.username || 'User'}
                          size="md"
                          style={styles.actionModalAvatar}
                        />
                        <Text style={[styles.actionModalName, { flex: 1 }]} numberOfLines={1}>
                          @{f.username}
                        </Text>
                      </TouchableOpacity>
                      {alreadyInTrip ? (
                        <Text style={styles.alreadyInTripText}>
                          Đã trong đoàn
                        </Text>
                      ) : (
                        <TouchableOpacity
                          style={[styles.inviteFriendBtn, isInviting && { opacity: 0.6 }]}
                          disabled={isInviting}
                          onPress={() => handleInviteFriendToTrip(f)}
                        >
                          {isInviting ? (
                            <ActivityIndicator size="small" color={colors.textLight} />
                          ) : (
                            <Text
                              style={styles.inviteFriendBtnText}
                              numberOfLines={1}
                              adjustsFontSizeToFit
                              allowFontScaling={false}
                            >
                              Mời
                            </Text>
                          )}
                        </TouchableOpacity>
                      )}
                    </View>
                  );
                })}
              </ScrollView>
            )}
            <TouchableOpacity
              style={[styles.customModalSecondaryBtn, { marginTop: 14 }]}
              onPress={() => setShowInviteModal(false)}
            >
              <Text style={styles.customModalSecondaryBtnText}>Đóng</Text>
            </TouchableOpacity>
          </View>
        </View>
        <AppToast inModal active={showInviteModal} />
      </Modal>

      <UserProfileModal
        visible={profileModal.visible}
        userId={profileModal.userId}
        fallbackUsername={profileModal.username}
        fallbackDisplayName={profileModal.displayName}
        fallbackAvatarUrl={profileModal.avatarUrl}
        onClose={(opts) => {
          setProfileModal({ visible: false, userId: null });
          const shouldReopen = reopenInviteModalRef.current;
          reopenInviteModalRef.current = false;
          if (!opts?.navigating && shouldReopen) {
            const delay = Platform.OS === 'ios' ? 220 : 0;
            if (profileTimerRef.current) clearTimeout(profileTimerRef.current);
            profileTimerRef.current = setTimeout(() => setShowInviteModal(true), delay);
          }
        }}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: colors.background,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  backButton: {
    width: 38,
    height: 38,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitleCentered: {
    flex: 1,
    textAlign: 'center',
    marginHorizontal: 8,
    fontSize: 17,
    fontWeight: '800',
    color: colors.heading,
  },
  headerRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rosterLockedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  rosterLockedText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.heading,
    fontWeight: '600',
  },
  retryBtn: {
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.primary,
    overflow: 'hidden',
  },
  retryBtnText: {
    color: colors.textLight,
    fontSize: 14,
    fontWeight: '700',
  },
  container: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 24,
  },
  centerBox: {
    paddingVertical: 60,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyIconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: '#FAF5EE',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 4,
  },
  emptySub: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
  },

  // Member Card
  memberCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 4,
    elevation: 1,
    overflow: 'hidden',
  },
  memberAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: 12,
  },
  memberInfo: {
    flex: 1,
    justifyContent: 'center',
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  memberName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.heading,
    flexShrink: 1,
  },
  meTag: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
    marginLeft: 6,
    flexShrink: 0,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rolePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    alignSelf: 'flex-start',
  },
  leaderRolePill: {
    backgroundColor: '#FDF0E6',
    borderWidth: 1,
    borderColor: colors.primary,
  },
  leaderRolePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  memberRolePill: {
    backgroundColor: '#FAF5EE',
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  memberRolePillText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  actionBtn: {
    width: 36,
    height: 36,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 18,
    backgroundColor: '#FAF5EE',
  },

  // Action Bottom Modal
  actionModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'flex-end',
  },
  actionModalBox: {
    backgroundColor: '#FFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 34 : 20,
    paddingHorizontal: 20,
    overflow: 'hidden',
  },
  actionModalIndicator: {
    width: 36,
    height: 4,
    backgroundColor: '#E0D5CC',
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 16,
  },
  actionModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
    marginBottom: 4,
  },
  actionModalAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: 12,
  },
  actionModalName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.heading,
  },
  actionModalSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  actionModalItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  actionModalItemText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.heading,
  },

  // ScanQR Style Custom Modal
  customModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  customModalOverlayKeyboard: {
    justifyContent: 'flex-end',
    paddingBottom: 16,
  },
  customModalBox: {
    backgroundColor: colors.card,
    borderRadius: 24,
    paddingVertical: 26,
    paddingHorizontal: 22,
    alignItems: 'center',
    width: '100%',
    maxWidth: 340,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  nicknameModalScroll: {
    width: '100%',
  },
  nicknameModalScrollContent: {
    alignItems: 'center',
  },
  nicknameInput: {
    width: '100%',
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    lineHeight: 20,
    color: colors.textPrimary,
    marginVertical: 14,
    overflow: 'hidden',
  },
  alreadyInTripText: {
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  inviteFriendBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 10,
    overflow: 'hidden',
  },
  inviteFriendBtnText: {
    color: colors.textLight,
    fontSize: 12.5,
    fontWeight: '700',
  },
  customModalIconWrap: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  customModalIconNotice: {
    backgroundColor: '#FDF1E8',
  },
  customModalIconDanger: {
    backgroundColor: '#FFEBEE',
  },
  customModalTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: colors.heading,
    textAlign: 'center',
    marginBottom: 8,
  },
  customModalTitleCompact: {
    fontSize: 15,
    marginBottom: 4,
  },
  customModalMessage: {
    fontSize: 14.5,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: 22,
  },
  customModalButtonColumn: {
    width: '100%',
    gap: 10,
  },
  customModalPrimaryBtn: {
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    overflow: 'hidden',
  },
  customModalPrimaryBtnText: {
    color: '#FFF',
    fontSize: 15.5,
    fontWeight: '700',
  },
  customModalSecondaryBtn: {
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F5ECE3',
    width: '100%',
    overflow: 'hidden',
  },
  customModalSecondaryBtnText: {
    color: colors.heading,
    fontSize: 15,
    fontWeight: '600',
  },
});

export default TeamRosterScreen;
