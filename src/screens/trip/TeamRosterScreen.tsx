import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  Platform,
  StatusBar,
  Modal,
  ActivityIndicator,
  RefreshControl,
  TextInput,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather, Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList, TeamRosterRouteProp } from '../../types/navigation';
import { useTripStore } from '../../store/useTripStore';
import { useAuthStore } from '../../store/useAuthStore';
import tripService from '../../services/api/tripService';
import friendService, { FriendItem } from '../../services/api/friendService';
import { runtimeBlockedChatUsersByTrip } from '../../services/storage/runtimeCache';
import { getTripErrorMessage } from '../../utils/tripError';
import { colors } from '../../theme/colors';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'TeamRoster'>;

const TeamRosterScreen = () => {
  const navigation = useNavigation<NavigationProp>();
  const route = useRoute<TeamRosterRouteProp>();
  const tripId = route.params?.tripId;

  const currentUserId = useAuthStore((s) => s.user?.id);
  const trip = useTripStore((s) => s.trips.find((t) => t.id === tripId));

  const [members, setMembers] = useState<any[]>(trip?.members || []);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Danh sách các user bị chặn chat trong chuyến đi (lưu trong runtimeCache theo tripId để không mất khi thoát màn hình)
  const [blockedChatUsers, setBlockedChatUsers] = useState<Set<string>>(() => {
    if (tripId && runtimeBlockedChatUsersByTrip.has(tripId)) {
      return new Set(runtimeBlockedChatUsersByTrip.get(tripId)!);
    }
    return new Set();
  });

  // Modal mời thêm bạn bè & đổi biệt danh trong chuyến đi
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [friendsList, setFriendsList] = useState<FriendItem[]>([]);
  const [totalFriendsCount, setTotalFriendsCount] = useState(0);
  const [invitingUserIds, setInvitingUserIds] = useState<string[]>([]);
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [showNicknameModal, setShowNicknameModal] = useState(false);
  const [nicknameText, setNicknameText] = useState('');

  // Thành viên đang được chọn để mở menu 3 chấm
  const [selectedMember, setSelectedMember] = useState<any | null>(null);
  const [showActionModal, setShowActionModal] = useState(false);

  // Modal xác nhận thao tác (phong cách ScanQR)
  const [confirmModal, setConfirmModal] = useState<{
    visible: boolean;
    type: 'kick' | 'mute' | 'success' | 'error';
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

  const fetchMembers = useCallback(async () => {
    if (!tripId) return;
    try {
      const list = await tripService.getTripMembers(tripId);
      if (Array.isArray(list) && list.length > 0) {
        setMembers(list);
      } else if (trip?.members && trip.members.length > 0) {
        setMembers(trip.members);
      }
    } catch {
      if (trip?.members) {
        setMembers(trip.members);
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

  // Kiểm tra quyền Trưởng đoàn hoặc Phó đoàn (Admin) của người dùng hiện tại
  const isLeader =
    trip?.leaderId === currentUserId ||
    trip?.myRole === 'leader' ||
    (trip?.myRole as string) === 'LEADER' ||
    members.find((m) => m.userId === currentUserId)?.role === 'LEADER';
  const isAdmin =
    trip?.myRole === 'admin' ||
    (trip?.myRole as string) === 'ADMIN' ||
    String(members.find((m) => m.userId === currentUserId)?.role || '').toUpperCase() === 'ADMIN';
  const isRosterLocked = trip?.status === 'ACTIVE' || trip?.status === 'STAY';

  // Mở menu 3 chấm cho thành viên
  const handleOpenMemberMenu = (member: any) => {
    setSelectedMember(member);
    setShowActionModal(true);
  };

  // Toggle chặn chat thành viên
  const handleToggleBlockChat = () => {
    if (!selectedMember) return;
    const isCurrentlyBlocked = blockedChatUsers.has(selectedMember.userId);
    setShowActionModal(false);

    setBlockedChatUsers((prev) => {
      const next = new Set(prev);
      if (isCurrentlyBlocked) {
        next.delete(selectedMember.userId);
      } else {
        next.add(selectedMember.userId);
      }
      if (tripId) {
        runtimeBlockedChatUsersByTrip.set(tripId, next);
      }
      return next;
    });

    setConfirmModal({
      visible: true,
      type: 'success',
      title: isCurrentlyBlocked ? 'Đã mở chặn chat' : 'Đã chặn chat',
      message: isCurrentlyBlocked
        ? `Thành viên ${selectedMember.name} đã có thể gửi tin nhắn trong nhóm chat.`
        : `Thành viên ${selectedMember.name} đã bị chặn gửi tin nhắn trong nhóm chat của chuyến đi.`,
      confirmText: 'Đóng',
    });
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
      message: `Bạn có chắc chắn muốn kick "${memberToKick.name || 'thành viên này'}" khỏi chuyến đi này không? Thành viên này sẽ không thể theo dõi hành trình cùng đoàn.`,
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

  const handleToggleAdminRole = async () => {
    if (!selectedMember || !tripId) return;
    const isCurrentlyAdmin =
      String(selectedMember.role || '').toUpperCase() === 'ADMIN';
    const nextRole: 'admin' | 'member' = isCurrentlyAdmin ? 'member' : 'admin';
    setShowActionModal(false);
    setIsActionLoading(true);
    try {
      await tripService.updateTripMember(tripId, selectedMember.userId, {
        role: nextRole,
      });
      await fetchMembers();
      useTripStore.getState().fetchTrips().catch(() => {});
      setConfirmModal({
        visible: true,
        type: 'success',
        title: nextRole === 'admin' ? 'Đã thăng cấp Phó đoàn' : 'Đã chuyển về Thành viên',
        message:
          nextRole === 'admin'
            ? `${selectedMember.name} đã được cấp quyền Quản trị viên (Phó đoàn) của chuyến đi.`
            : `${selectedMember.name} đã được chuyển về vai trò Thành viên.`,
        confirmText: 'Đóng',
      });
    } catch (err: unknown) {
      setConfirmModal({
        visible: true,
        type: 'error',
        title: 'Lỗi phân quyền',
        message: getTripErrorMessage(err, 'Không thể cập nhật vai trò thành viên.'),
        confirmText: 'Đóng',
      });
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleSaveMyNickname = async () => {
    if (!tripId || !currentUserId || !nicknameText.trim()) return;
    setIsActionLoading(true);
    try {
      await tripService.updateTripMember(tripId, currentUserId, {
        nickname: nicknameText.trim(),
      });
      setShowNicknameModal(false);
      await fetchMembers();
      useTripStore.getState().fetchTrips().catch(() => {});
    } catch (err: unknown) {
      Alert.alert('Lỗi', getTripErrorMessage(err, 'Không thể cập nhật biệt danh.'));
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleOpenInviteFriendsModal = async () => {
    if (isRosterLocked) {
      Alert.alert('Đội hình đang khoá', 'Đội hình đã bị khoá trong lúc chuyến đi đang diễn ra.');
      return;
    }
    setShowInviteModal(true);
    setLoadingFriends(true);
    try {
      const res = await friendService.getFriends();
      const allFriends = res.friends || [];
      setTotalFriendsCount(allFriends.length);
      const memberIds = new Set(members.map((m) => m.userId));
      setFriendsList(allFriends.filter((f) => !memberIds.has(f.userId)));
    } catch {
      setTotalFriendsCount(0);
      setFriendsList([]);
    } finally {
      setLoadingFriends(false);
    }
  };

  const handleInviteFriendToTrip = async (friend: FriendItem) => {
    if (!tripId || invitingUserIds.includes(friend.userId)) return;
    setInvitingUserIds((prev) => [...prev, friend.userId]);
    try {
      await tripService.inviteTripMember(tripId, friend.userId);
      Alert.alert('Đã gửi lời mời', `Đã mời @${friend.username} tham gia chuyến đi.`);
      setFriendsList((prev) => prev.filter((f) => f.userId !== friend.userId));
      await fetchMembers();
    } catch (err: unknown) {
      Alert.alert('Thông báo', getTripErrorMessage(err, 'Không thể mời người dùng này.'));
    } finally {
      setInvitingUserIds((prev) => prev.filter((id) => id !== friend.userId));
    }
  };

  const maxMembers = trip?.maxMembers || 15;

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />

      {/* Header Bar */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backButton} onPress={() => navigation.goBack()}>
          <Feather name="arrow-left" size={24} color={colors.heading} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>
          Thành viên đoàn ({members.length}/{maxMembers})
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <TouchableOpacity
            style={styles.actionBtn}
            onPress={() => {
              const me = members.find((m) => m.userId === currentUserId);
              setNicknameText(me?.nickname || me?.name || '');
              setShowNicknameModal(true);
            }}
          >
            <Feather name="edit-2" size={17} color={colors.primary} />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionBtn, isRosterLocked && { opacity: 0.45 }]}
            onPress={handleOpenInviteFriendsModal}
          >
            <Feather name="user-plus" size={18} color={colors.primary} />
          </TouchableOpacity>
        </View>
      </View>

      {isRosterLocked && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            marginHorizontal: 16,
            marginTop: 8,
            paddingHorizontal: 12,
            paddingVertical: 10,
            borderRadius: 12,
            backgroundColor: '#FFF8E1',
            borderWidth: 1,
            borderColor: '#FFE082',
          }}
        >
          <Ionicons name="lock-closed-outline" size={16} color={colors.warning} />
          <Text style={{ flex: 1, fontSize: 12.5, color: colors.heading, fontWeight: '600' }}>
            Đội hình đã bị khoá trong lúc chuyến đi đang diễn ra. Không thể mời, xoá hoặc đổi vai trò thành viên.
          </Text>
        </View>
      )}

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.container}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primary]} />}
      >
        {loading && members.length === 0 ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={styles.loadingText}>Đang tải danh sách thành viên...</Text>
          </View>
        ) : members.length === 0 ? (
          <View style={styles.centerBox}>
            <View style={styles.emptyIconCircle}>
              <Feather name="users" size={36} color={colors.primary} />
            </View>
            <Text style={styles.emptyTitle}>Chưa có thành viên nào</Text>
            <Text style={styles.emptySub}>Chưa có ai tham gia chuyến đi này.</Text>
          </View>
        ) : (
          members.map((member, index) => {
            const rawRole = String(member.role || '').toUpperCase();
            const isMemberLeader =
              rawRole === 'LEADER' ||
              member.userId === trip?.leaderId;
            const isMemberAdmin = !isMemberLeader && rawRole === 'ADMIN';
            const isMe = member.userId === currentUserId;
            const isChatBlocked = blockedChatUsers.has(member.userId);

            return (
              <View key={member.userId || `member-${index}`} style={styles.memberCard}>
                {/* Avatar */}
                <Image
                  source={{
                    uri:
                      member.avatar ||
                      `https://ui-avatars.com/api/?name=${encodeURIComponent(
                        member.name || 'User'
                      )}&background=CD8554&color=fff`,
                  }}
                  style={styles.memberAvatar}
                />

                {/* Info */}
                <View style={styles.memberInfo}>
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
                        isMemberLeader || isMemberAdmin
                          ? styles.leaderRolePill
                          : styles.memberRolePill,
                      ]}
                    >
                      <Text
                        style={
                          isMemberLeader || isMemberAdmin
                            ? styles.leaderRolePillText
                            : styles.memberRolePillText
                        }
                      >
                        {isMemberLeader
                          ? 'Trưởng đoàn'
                          : isMemberAdmin
                            ? 'Phó đoàn (Admin)'
                            : 'Thành viên'}
                      </Text>
                    </View>

                    {/* Badge Chặn chat nếu có */}
                    {isChatBlocked && (
                      <View style={styles.blockedPill}>
                        <Ionicons name="chatbubble-ellipses-outline" size={11} color={colors.warning} />
                        <Text style={styles.blockedPillText}>Đã chặn chat</Text>
                      </View>
                    )}
                  </View>
                </View>

                {/* Nút 3 chấm dọc: Hiển thị thao tác cho Trưởng đoàn hoặc Phó đoàn (trên thành viên thường) */}
                {(isLeader || (isAdmin && !isMemberAdmin)) && !isMemberLeader && !isMe ? (
                  <TouchableOpacity
                    style={styles.actionBtn}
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
                <Image
                  source={{
                    uri:
                      selectedMember.avatar ||
                      `https://ui-avatars.com/api/?name=${encodeURIComponent(
                        selectedMember.name || 'User'
                      )}&background=CD8554&color=fff`,
                  }}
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

            {/* Tuỳ chọn 0: Phân quyền Phó đoàn (Admin) — Chỉ Trưởng đoàn mới được thay đổi vai trò */}
            {isLeader && !isRosterLocked && (
              <TouchableOpacity style={styles.actionModalItem} onPress={handleToggleAdminRole}>
                <Ionicons
                  name="shield-checkmark-outline"
                  size={20}
                  color={colors.primary}
                  style={{ marginRight: 12 }}
                />
                <Text style={styles.actionModalItemText}>
                  {selectedMember && String(selectedMember.role || '').toUpperCase() === 'ADMIN'
                    ? 'Hạ quyền Phó đoàn về Thành viên'
                    : 'Cấp quyền Phó đoàn (Admin)'}
                </Text>
              </TouchableOpacity>
            )}

            {/* Tuỳ chọn 1: Chặn chat / Bỏ chặn chat */}
            <TouchableOpacity style={styles.actionModalItem} onPress={handleToggleBlockChat}>
              <Ionicons
                name={selectedMember && blockedChatUsers.has(selectedMember.userId) ? 'chatbubbles-outline' : 'chatbubble-ellipses-outline'}
                size={20}
                color={colors.heading}
                style={{ marginRight: 12 }}
              />
              <Text style={styles.actionModalItemText}>
                {selectedMember && blockedChatUsers.has(selectedMember.userId)
                  ? 'Bỏ chặn chat thành viên'
                  : 'Chặn chat thành viên'}
              </Text>
            </TouchableOpacity>

            {/* Tuỳ chọn 2: Xoá thành viên khỏi đoàn (Kick) */}
            {!isRosterLocked && (
              <TouchableOpacity style={styles.actionModalItem} onPress={handleConfirmKick}>
                <Ionicons name="person-remove-outline" size={20} color={colors.danger} style={{ marginRight: 12 }} />
                <Text style={[styles.actionModalItemText, { color: colors.danger }]}>
                  Xoá khỏi đoàn (Kick)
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
            <Text style={styles.customModalMessage}>{confirmModal.message}</Text>

            <View style={styles.customModalButtonColumn}>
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
        onRequestClose={() => setShowNicknameModal(false)}
      >
        <View style={styles.customModalOverlay}>
          <View style={styles.customModalBox}>
            <Text style={styles.customModalTitle}>Đổi biệt danh trong đoàn</Text>
            <TextInput
              style={{
                width: '100%',
                backgroundColor: '#FAF5EE',
                borderRadius: 12,
                borderWidth: 1,
                borderColor: colors.border,
                paddingHorizontal: 14,
                paddingVertical: 10,
                fontSize: 14,
                color: colors.textPrimary,
                marginVertical: 14,
              }}
              value={nicknameText}
              onChangeText={setNicknameText}
              placeholder="Nhập biệt danh hiển thị trong đoàn..."
              placeholderTextColor="#A0938C"
            />
            <View style={styles.customModalButtonColumn}>
              <TouchableOpacity
                style={[styles.customModalPrimaryBtn, { backgroundColor: colors.primary }]}
                disabled={isActionLoading}
                onPress={handleSaveMyNickname}
              >
                <Text style={styles.customModalPrimaryBtnText}>Lưu biệt danh</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.customModalSecondaryBtn}
                onPress={() => setShowNicknameModal(false)}
              >
                <Text style={styles.customModalSecondaryBtnText}>Huỷ</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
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
              <ActivityIndicator size="small" color={colors.primary} style={{ marginVertical: 20 }} />
            ) : friendsList.length === 0 ? (
              <Text style={styles.customModalMessage}>
                {totalFriendsCount > 0
                  ? 'Tất cả bạn bè của bạn đã có mặt trong đoàn.'
                  : 'Bạn chưa có bạn bè nào.'}
              </Text>
            ) : (
              <ScrollView style={{ maxHeight: 340 }}>
                {friendsList.map((f) => {
                  const alreadyInTrip = members.some((m) => m.userId === f.userId);
                  const isInviting = invitingUserIds.includes(f.userId);
                  return (
                    <View key={f.userId} style={styles.actionModalItem}>
                      <Image
                        source={{
                          uri:
                            f.avatar ||
                            `https://ui-avatars.com/api/?name=${encodeURIComponent(
                              f.username || 'User'
                            )}&background=CD8554&color=fff`,
                        }}
                        style={styles.actionModalAvatar}
                      />
                      <Text style={[styles.actionModalName, { flex: 1 }]}>@{f.username}</Text>
                      {alreadyInTrip ? (
                        <Text style={{ fontSize: 12, color: colors.textSecondary, fontWeight: '600' }}>
                          Đã trong đoàn
                        </Text>
                      ) : (
                        <TouchableOpacity
                          style={{
                            backgroundColor: colors.primary,
                            paddingHorizontal: 14,
                            paddingVertical: 7,
                            borderRadius: 10,
                            opacity: isInviting ? 0.6 : 1,
                          }}
                          disabled={isInviting}
                          onPress={() => handleInviteFriendToTrip(f)}
                        >
                          {isInviting ? (
                            <ActivityIndicator size="small" color="#FFF" />
                          ) : (
                            <Text style={{ color: '#FFF', fontSize: 12.5, fontWeight: '700' }}>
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
      </Modal>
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
  headerTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.heading,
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
  loadingText: {
    marginTop: 10,
    fontSize: 13,
    color: colors.textSecondary,
    fontWeight: '500',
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
  },
  meTag: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
    marginLeft: 6,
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
  blockedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF8E1',
    borderWidth: 1,
    borderColor: '#FFE082',
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 8,
    gap: 3,
  },
  blockedPillText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#E65100',
  },
  actionBtn: {
    width: 36,
    height: 36,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 18,
    backgroundColor: '#FAF5EE',
    marginLeft: 8,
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
  },
  customModalSecondaryBtnText: {
    color: colors.heading,
    fontSize: 15,
    fontWeight: '600',
  },
});

export default TeamRosterScreen;
