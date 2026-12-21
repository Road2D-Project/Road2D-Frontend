import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Image,
  ActivityIndicator,
  RefreshControl,
  StatusBar,
  Platform,
  Modal,
  Alert,
  Share,
  KeyboardAvoidingView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather, Ionicons } from '@expo/vector-icons';
import { ListLoadingState } from '../../components/common/LoadingScreen';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { GroupsScreenNavigationProp, GroupsRouteProp } from '../../types/navigation';
import groupService, {
  GroupItem,
  GroupMemberItem,
  GroupInvitationItem,
  GroupRole,
} from '../../services/api/groupService';
import friendService, { FriendItem } from '../../services/api/friendService';
import { useAuthStore } from '../../store/useAuthStore';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';
import { colors } from '../../theme/colors';
import {
  copyOrShareErrorReport,
  getApiErrorMessage,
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

const MAX_GROUP_POLICY_LENGTH = 4000;

type GroupTab = 'mine' | 'join' | 'invitations';
type ActiveGroupModal = 'none' | 'detail' | 'form' | 'nickname' | 'invite';

const ROLE_LABELS: Record<GroupRole, string> = {
  owner: 'Trưởng nhóm',
  admin: 'Quản trị viên',
  member: 'Thành viên',
};

const GroupsScreen = () => {
  const navigation = useNavigation<GroupsScreenNavigationProp>();
  const route = useRoute<GroupsRouteProp>();
  const initialGroupId = route.params?.initialGroupId;
  const currentUserId = useAuthStore((s) => s.user?.id);
  const handledInitialGroupRef = useRef<string | null>(null);
  const { isKeyboardVisible } = useKeyboardHeight();

  const [activeTab, setActiveTab] = useState<GroupTab>('mine');
  const [myGroups, setMyGroups] = useState<GroupItem[]>([]);
  const [invitations, setInvitations] = useState<GroupInvitationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [groupsError, setGroupsError] = useState<string | null>(null);
  const [invitationsError, setInvitationsError] = useState<string | null>(null);

  // Single active modal state (prevents iOS nested <Modal> freeze)
  const [activeModal, setActiveModal] = useState<ActiveGroupModal>('none');

  // Create / Edit Group Form state
  const [editingGroup, setEditingGroup] = useState<GroupItem | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupPolicy, setGroupPolicy] = useState('');
  const [submittingForm, setSubmittingForm] = useState(false);

  // Group Detail & Members state
  const [selectedGroup, setSelectedGroup] = useState<GroupItem | null>(null);
  const [groupMembers, setGroupMembers] = useState<GroupMemberItem[]>([]);
  const [groupJoinReqs, setGroupJoinReqs] = useState<GroupInvitationItem[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [joinReqsError, setJoinReqsError] = useState<string | null>(null);
  const [actionLoadingKey, setActionLoadingKey] = useState<string | null>(null);

  // Invite friend to group state
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [loadingInviteFriends, setLoadingInviteFriends] = useState(false);
  const [inviteFriendsError, setInviteFriendsError] = useState<string | null>(null);
  const [invitedUserIds, setInvitedUserIds] = useState<string[]>([]);
  const [invitingUserId, setInvitingUserId] = useState<string | null>(null);

  const [nicknameInput, setNicknameInput] = useState('');
  const [savingNickname, setSavingNickname] = useState(false);
  const [joinByIdInput, setJoinByIdInput] = useState('');
  const [joinMessageInput, setJoinMessageInput] = useState('');
  const [joiningById, setJoiningById] = useState(false);

  const resolveMyRole = useCallback(
    (group: GroupItem | null, members: GroupMemberItem[]): GroupRole | undefined => {
      if (!group) return undefined;
      if (group.myRole) return group.myRole;
      const selfMember = members.find((m) => m.userId === currentUserId);
      if (selfMember) return selfMember.role;
      return group.ownerId === currentUserId ? 'owner' : undefined;
    },
    [currentUserId]
  );

  const closeAllDetailModals = useCallback(() => {
    setActiveModal('none');
    setEditingGroup(null);
    setSelectedGroup(null);
  }, []);

  const closeFormModal = useCallback(() => {
    if (editingGroup && selectedGroup) {
      setActiveModal('detail');
    } else {
      setActiveModal('none');
    }
    setEditingGroup(null);
  }, [editingGroup, selectedGroup]);

  const fetchAllGroupsData = useCallback(async () => {
    setGroupsError(null);
    setInvitationsError(null);
    try {
      const [mineRes, invsRes] = await Promise.allSettled([
        groupService.listMyGroups(),
        groupService.listMyGroupInvitations(),
      ]);

      if (mineRes.status === 'fulfilled') {
        setMyGroups(mineRes.value);
      } else {
        setGroupsError(getApiErrorMessage(mineRes.reason, 'Không thể tải danh sách hội nhóm.'));
      }

      if (invsRes.status === 'fulfilled') {
        setInvitations(invsRes.value);
      } else {
        setInvitationsError(
          getApiErrorMessage(invsRes.reason, 'Không thể tải danh sách lời mời vào nhóm.')
        );
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchAllGroupsData();
  }, [fetchAllGroupsData]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    fetchAllGroupsData();
  }, [fetchAllGroupsData]);

  const openGroupDetail = useCallback(
    async (group: GroupItem) => {
      setSelectedGroup(group);
      setActiveModal('detail');
      setLoadingDetail(true);
      setDetailError(null);
      setMembersError(null);
      setJoinReqsError(null);
      setGroupMembers([]);
      setGroupJoinReqs([]);
      try {
        const [detailRes, membersRes] = await Promise.allSettled([
          groupService.getGroupById(group.id),
          groupService.listGroupMembers(group.id),
        ]);

        let resolvedGroup = group;
        if (detailRes.status === 'fulfilled') {
          resolvedGroup = detailRes.value;
          setSelectedGroup(resolvedGroup);
        } else {
          setDetailError(getApiErrorMessage(detailRes.reason, 'Không thể tải chi tiết nhóm.'));
        }

        let resolvedMembers: GroupMemberItem[] = [];
        if (membersRes.status === 'fulfilled') {
          resolvedMembers = membersRes.value;
          setGroupMembers(resolvedMembers);
        } else {
          setMembersError(
            getApiErrorMessage(membersRes.reason, 'Không thể tải danh sách thành viên.')
          );
        }

        const role = resolveMyRole(resolvedGroup, resolvedMembers);
        if (role === 'owner' || role === 'admin') {
          try {
            const reqs = await groupService.listGroupJoinRequests(group.id);
            setGroupJoinReqs(reqs);
          } catch (reqErr: unknown) {
            setJoinReqsError(
              getApiErrorMessage(reqErr, 'Không thể tải danh sách yêu cầu xin vào nhóm.')
            );
          }
        }
      } finally {
        setLoadingDetail(false);
      }
    },
    [resolveMyRole]
  );

  useEffect(() => {
    if (loading || !initialGroupId || handledInitialGroupRef.current === initialGroupId) {
      return;
    }
    handledInitialGroupRef.current = initialGroupId;
    const matched = myGroups.find((g) => g.id === initialGroupId);
    openGroupDetail(
      matched ?? {
        id: initialGroupId,
        name: 'Chi tiết nhóm',
        description: '',
        policy: '',
        ownerId: '',
      }
    );
  }, [loading, initialGroupId, myGroups, openGroupDetail]);

  const handleShareGroupCode = useCallback(async (group: GroupItem) => {
    try {
      await Share.share({
        message: `Tham gia hội nhóm "${group.name}" trên Road2D bằng mã nhóm (UUID): ${group.id}`,
        title: `Mã nhóm ${group.name}`,
      });
    } catch {
      // Người dùng huỷ chia sẻ
    }
  }, []);

  const handleOpenCreateModal = () => {
    setEditingGroup(null);
    setGroupName('');
    setGroupDesc('');
    setGroupPolicy('');
    setActiveModal('form');
  };

  const handleOpenEditModal = (group: GroupItem) => {
    setEditingGroup(group);
    setGroupName(group.name);
    setGroupDesc(group.description || '');
    setGroupPolicy(group.policy || '');
    setActiveModal('form');
  };

  const handleSaveGroup = async () => {
    if (!groupName.trim()) {
      Alert.alert('Thiếu thông tin', 'Vui lòng nhập tên hội nhóm.');
      return;
    }
    if (groupPolicy.trim().length > MAX_GROUP_POLICY_LENGTH) {
      Alert.alert('Quy tắc quá dài', `Quy tắc nhóm không được vượt quá ${MAX_GROUP_POLICY_LENGTH} ký tự.`);
      return;
    }
    setSubmittingForm(true);
    try {
      if (editingGroup) {
        const updated = await groupService.updateGroup(editingGroup.id, {
          name: groupName.trim(),
          description: groupDesc.trim(),
          policy: groupPolicy.trim(),
        });
        setSelectedGroup(updated);
        setEditingGroup(null);
        setActiveModal('detail');
      } else {
        await groupService.createGroup({
          name: groupName.trim(),
          description: groupDesc.trim(),
          policy: groupPolicy.trim(),
        });
        setActiveModal('none');
      }
      await fetchAllGroupsData();
    } catch (err: unknown) {
      showErrorAlert('Không thể lưu thông tin nhóm', err, 'Không thể lưu thông tin nhóm.');
    } finally {
      setSubmittingForm(false);
    }
  };

  const handleDeleteGroup = (group: GroupItem) => {
    Alert.alert('Xoá hội nhóm', `Bạn có chắc chắn muốn xoá nhóm "${group.name}" không?`, [
      { text: 'Huỷ', style: 'cancel' },
      {
        text: 'Xoá nhóm',
        style: 'destructive',
        onPress: async () => {
          setActionLoadingKey('delete');
          try {
            await groupService.deleteGroup(group.id);
            closeAllDetailModals();
            await fetchAllGroupsData();
          } catch (err: unknown) {
            showErrorAlert('Không thể xoá nhóm', err, 'Không thể xoá nhóm.');
          } finally {
            setActionLoadingKey(null);
          }
        },
      },
    ]);
  };

  const handleLeaveGroup = (group: GroupItem, isOwner: boolean) => {
    if (isOwner && !membersError && groupMembers.length <= 1) {
      Alert.alert(
        'Không thể rời nhóm',
        'Bạn là thành viên duy nhất của nhóm nên không thể chuyển quyền trưởng nhóm. Vui lòng mời thêm thành viên hoặc dùng nút Xoá nhóm.'
      );
      return;
    }

    const confirmMessage = isOwner
      ? `Khi bạn rời nhóm "${group.name}", quyền trưởng nhóm sẽ được chuyển cho quản trị viên hoặc thành viên tham gia sớm nhất. Bạn có chắc chắn muốn rời nhóm không?`
      : `Bạn có chắc chắn muốn rời khỏi "${group.name}" không?`;

    Alert.alert('Rời nhóm', confirmMessage, [
      { text: 'Huỷ', style: 'cancel' },
      {
        text: 'Rời nhóm',
        style: 'destructive',
        onPress: async () => {
          setActionLoadingKey('leave');
          try {
            await groupService.leaveGroup(group.id);
            closeAllDetailModals();
            await fetchAllGroupsData();
          } catch (err: unknown) {
            showErrorAlert('Không thể rời nhóm', err, 'Không thể rời nhóm.');
          } finally {
            setActionLoadingKey(null);
          }
        },
      },
    ]);
  };

  const handleJoinGroupById = async () => {
    const cleanId = joinByIdInput.trim();
    if (!cleanId) {
      Alert.alert('Thiếu mã nhóm', 'Vui lòng nhập Mã nhóm (UUID) bạn muốn xin tham gia.');
      return;
    }
    setJoiningById(true);
    try {
      await groupService.requestJoinGroup(cleanId, joinMessageInput);
      setJoinByIdInput('');
      setJoinMessageInput('');
      Alert.alert('Đã gửi yêu cầu', 'Yêu cầu tham gia hội nhóm đã được gửi tới Trưởng nhóm / Quản trị viên.');
      await fetchAllGroupsData();
    } catch (err: unknown) {
      showErrorAlert(
        'Không thể tham gia',
        err,
        'Mã nhóm không hợp lệ hoặc bạn đã gửi yêu cầu trước đó.'
      );
    } finally {
      setJoiningById(false);
    }
  };

  const handleRespondInvitation = async (groupId: string, action: 'accept' | 'reject') => {
    const key = `inv-${groupId}`;
    setActionLoadingKey(key);
    try {
      await groupService.respondGroupInvitation(groupId, action);
      setInvitations((prev) => prev.filter((i) => i.groupId !== groupId));
      await fetchAllGroupsData();
    } catch (err: unknown) {
      showErrorAlert('Không thể phản hồi lời mời', err, 'Không thể phản hồi lời mời.');
    } finally {
      setActionLoadingKey(null);
    }
  };

  const handleRespondJoinRequest = async (userId: string, action: 'accept' | 'reject') => {
    if (!selectedGroup) return;
    const key = `req-${userId}`;
    setActionLoadingKey(key);
    try {
      await groupService.respondGroupJoinRequest(selectedGroup.id, userId, action);
      setGroupJoinReqs((prev) => prev.filter((r) => r.userId !== userId));
      try {
        const updatedMembers = await groupService.listGroupMembers(selectedGroup.id);
        setGroupMembers(updatedMembers);
        setMembersError(null);
      } catch (memberErr: unknown) {
        setMembersError(getApiErrorMessage(memberErr, 'Không thể cập nhật danh sách thành viên.'));
      }
    } catch (err: unknown) {
      showErrorAlert('Không thể duyệt yêu cầu', err, 'Không thể duyệt yêu cầu.');
    } finally {
      setActionLoadingKey(null);
    }
  };

  const handleKickMember = (member: GroupMemberItem) => {
    if (!selectedGroup) return;
    Alert.alert('Xoá thành viên', `Xoá @${member.userName} khỏi nhóm?`, [
      { text: 'Huỷ', style: 'cancel' },
      {
        text: 'Xoá',
        style: 'destructive',
        onPress: async () => {
          const key = `kick-${member.userId}`;
          setActionLoadingKey(key);
          try {
            await groupService.kickGroupMember(selectedGroup.id, member.userId);
            setGroupMembers((prev) => prev.filter((m) => m.userId !== member.userId));
          } catch (err: unknown) {
            showErrorAlert('Không thể xoá thành viên', err, 'Không thể xoá thành viên.');
          } finally {
            setActionLoadingKey(null);
          }
        },
      },
    ]);
  };

  const handleUpdateMyNickname = async () => {
    if (!selectedGroup || !currentUserId || !nicknameInput.trim()) return;
    setSavingNickname(true);
    try {
      await groupService.updateMemberNickname(selectedGroup.id, currentUserId, nicknameInput.trim());
      setActiveModal('detail');
      try {
        const updatedMembers = await groupService.listGroupMembers(selectedGroup.id);
        setGroupMembers(updatedMembers);
        setMembersError(null);
      } catch (memberErr: unknown) {
        setMembersError(getApiErrorMessage(memberErr, 'Không thể tải lại danh sách thành viên.'));
      }
    } catch (err: unknown) {
      showErrorAlert('Không thể cập nhật biệt danh', err, 'Không thể cập nhật biệt danh.');
    } finally {
      setSavingNickname(false);
    }
  };

  const loadInviteFriends = useCallback(async () => {
    setLoadingInviteFriends(true);
    setInviteFriendsError(null);
    try {
      const res = await friendService.getFriends();
      setFriends(res.friends || []);
    } catch (err: unknown) {
      setFriends([]);
      setInviteFriendsError(getApiErrorMessage(err, 'Không thể tải danh sách bạn bè.'));
    } finally {
      setLoadingInviteFriends(false);
    }
  }, []);

  const handleOpenInviteFriend = async () => {
    setInvitedUserIds([]);
    setActiveModal('invite');
    await loadInviteFriends();
  };

  const handleModalRequestClose = useCallback(() => {
    if (activeModal === 'form') {
      closeFormModal();
    } else if (activeModal === 'nickname' || activeModal === 'invite') {
      setActiveModal('detail');
    } else {
      closeAllDetailModals();
    }
  }, [activeModal, closeFormModal, closeAllDetailModals]);

  const handleInviteFriendToGroup = async (friendId: string, friendName: string) => {
    if (!selectedGroup) return;
    setInvitingUserId(friendId);
    try {
      await groupService.inviteMemberToGroup(selectedGroup.id, friendId);
      setInvitedUserIds((prev) => (prev.includes(friendId) ? prev : [...prev, friendId]));
      Alert.alert('Đã mời', `Đã gửi lời mời tham gia nhóm tới @${friendName}.`);
    } catch (err: unknown) {
      showErrorAlert('Không thể mời thành viên', err, 'Không thể mời thành viên này.');
    } finally {
      setInvitingUserId(null);
    }
  };

  const selectedMyRole = resolveMyRole(selectedGroup, groupMembers);
  const isSelectedOwner = selectedMyRole === 'owner';
  const isSelectedAdminOrOwner = selectedMyRole === 'owner' || selectedMyRole === 'admin';

  const memberUserIds = new Set(groupMembers.map((m) => m.userId));
  const invitableFriends = friends.filter((f) => !memberUserIds.has(f.userId));

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />

      {/* Header */}
      <View style={[styles.header, isKeyboardVisible && { paddingVertical: 8 }]}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Feather name="arrow-left" size={22} color={C.heading} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Hội Nhóm Phượt</Text>
        <TouchableOpacity style={styles.addBtn} onPress={handleOpenCreateModal}>
          <Feather name="plus" size={20} color="#FFF" />
        </TouchableOpacity>
      </View>

      {/* Tabs */}
      <View style={[styles.tabsRow, isKeyboardVisible && { marginTop: 6, marginBottom: 4 }]}>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'mine' && styles.tabBtnActive]}
          onPress={() => setActiveTab('mine')}
        >
          <Text
            style={[styles.tabBtnText, activeTab === 'mine' && styles.tabBtnTextActive]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
          >
            Nhóm của tôi ({myGroups.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'join' && styles.tabBtnActive]}
          onPress={() => setActiveTab('join')}
        >
          <Text
            style={[styles.tabBtnText, activeTab === 'join' && styles.tabBtnTextActive]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
          >
            Xin vào nhóm
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'invitations' && styles.tabBtnActive]}
          onPress={() => setActiveTab('invitations')}
        >
          <Text
            style={[styles.tabBtnText, activeTab === 'invitations' && styles.tabBtnTextActive]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
          >
            Lời mời ({invitations.length})
          </Text>
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[C.primary]} />}
        >
        {loading ? (
          <ListLoadingState message="Đang tải danh sách nhóm..." count={3} />
        ) : activeTab === 'invitations' ? (
          invitationsError ? (
            <View style={styles.emptyBox}>
              <Ionicons name="alert-circle-outline" size={36} color={C.danger} />
              <Text style={styles.emptyTitle}>Không thể tải lời mời</Text>
              <Text style={styles.emptySub}>{invitationsError}</Text>
              <TouchableOpacity
                style={styles.createCtaBtn}
                onPress={() => {
                  setLoading(true);
                  fetchAllGroupsData();
                }}
              >
                <Text style={styles.createCtaText}>Thử lại</Text>
              </TouchableOpacity>
            </View>
          ) : invitations.length === 0 ? (
            <View style={styles.emptyBox}>
              <Ionicons name="mail-open-outline" size={36} color={C.primary} />
              <Text style={styles.emptyTitle}>Chưa có lời mời vào nhóm</Text>
              <Text style={styles.emptySub}>Khi bạn bè mời bạn vào hội nhóm, lời mời sẽ hiển thị ở đây.</Text>
            </View>
          ) : (
            invitations.map((inv) => {
              const busy = actionLoadingKey === `inv-${inv.groupId}`;
              return (
                <View key={inv.groupId} style={styles.groupCard}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.groupName}>{inv.groupName}</Text>
                    <Text style={styles.groupDesc}>
                      Người mời: @{inv.invitorName || 'Thành viên'}
                    </Text>
                  </View>
                  <View style={styles.rowGap}>
                    <TouchableOpacity
                      style={[styles.primarySmallBtn, busy && { opacity: 0.6 }]}
                      disabled={busy}
                      onPress={() => handleRespondInvitation(inv.groupId, 'accept')}
                    >
                      <Text style={styles.primarySmallBtnText}>Tham gia</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.secondarySmallBtn, busy && { opacity: 0.6 }]}
                      disabled={busy}
                      onPress={() => handleRespondInvitation(inv.groupId, 'reject')}
                    >
                      <Text style={styles.secondarySmallBtnText}>Từ chối</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })
          )
        ) : activeTab === 'join' ? (
          <View style={[styles.groupCard, { flexDirection: 'column', alignItems: 'stretch' }]}>
            <Text style={[styles.groupName, { marginBottom: 4 }]}>Tham gia nhóm bằng Mã nhóm (UUID)</Text>
            <Text style={[styles.groupDesc, { marginTop: 0, marginBottom: 12 }]}>
              Nhập Mã nhóm (UUID) do Trưởng nhóm hoặc Quản trị viên chia sẻ để gửi yêu cầu xin gia nhập. Yêu cầu sẽ được duyệt trước khi bạn trở thành thành viên.
            </Text>
            <View style={styles.rowGap}>
              <TextInput
                style={[styles.input, { flex: 1, paddingVertical: 8 }]}
                placeholder="Dán mã nhóm (UUID)..."
                placeholderTextColor="#A0938C"
                value={joinByIdInput}
                onChangeText={setJoinByIdInput}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <TouchableOpacity
                style={[styles.primarySmallBtn, { paddingVertical: 10, paddingHorizontal: 16 }]}
                disabled={joiningById}
                onPress={handleJoinGroupById}
              >
                {joiningById ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.primarySmallBtnText}>Xin vào</Text>
                )}
              </TouchableOpacity>
            </View>
            <TextInput
              style={[styles.input, { marginTop: 10, minHeight: 68, textAlignVertical: 'top' }]}
              placeholder="Lời giới thiệu ngắn gửi Trưởng nhóm (không bắt buộc, tối đa 500 ký tự)..."
              placeholderTextColor="#A0938C"
              multiline
              maxLength={500}
              value={joinMessageInput}
              onChangeText={setJoinMessageInput}
            />
          </View>
        ) : groupsError ? (
          <View style={styles.emptyBox}>
            <Ionicons name="alert-circle-outline" size={36} color={C.danger} />
            <Text style={styles.emptyTitle}>Không thể tải hội nhóm</Text>
            <Text selectable style={styles.emptySub}>{groupsError}</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
              <TouchableOpacity
                style={styles.createCtaBtn}
                onPress={() => {
                  setLoading(true);
                  fetchAllGroupsData();
                }}
              >
                <Text style={styles.createCtaText}>Thử lại</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.secondarySmallBtn, { justifyContent: 'center', paddingHorizontal: 14 }]}
                onPress={() => {
                  void copyOrShareErrorReport('Không thể tải hội nhóm', groupsError);
                }}
              >
                <Text style={styles.secondarySmallBtnText}>Sao chép lỗi</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : myGroups.length === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons name="people-circle-outline" size={40} color={C.primary} />
            <Text style={styles.emptyTitle}>Chưa có hội nhóm nào</Text>
            <Text style={styles.emptySub}>
              Tạo hội nhóm mới hoặc xin tham gia nhóm bằng mã nhóm (UUID) để kết nối cùng đồng đội.
            </Text>
            <TouchableOpacity style={styles.createCtaBtn} onPress={handleOpenCreateModal}>
              <Text style={styles.createCtaText}>Tạo hội nhóm ngay</Text>
            </TouchableOpacity>
          </View>
        ) : (
          myGroups.map((g) => (
            <TouchableOpacity
              key={g.id}
              style={styles.groupCard}
              activeOpacity={0.85}
              onPress={() => openGroupDetail(g)}
            >
              <View style={styles.groupIconWrap}>
                <Ionicons name="people" size={22} color={C.primary} />
              </View>
              <View style={{ flex: 1, marginRight: 10 }}>
                <View style={styles.rowBetween}>
                  <Text style={styles.groupName} numberOfLines={1}>{g.name}</Text>
                  {g.myRole ? (
                    <View style={styles.rolePill}>
                      <Text style={styles.rolePillText} numberOfLines={1}>
                        {ROLE_LABELS[g.myRole]}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.groupDesc} numberOfLines={2}>
                  {g.description || 'Hội nhóm thành viên Road2D'}
                </Text>
              </View>
              <Feather name="chevron-right" size={18} color={C.sub} />
            </TouchableOpacity>
          ))
        )}
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Single Modal container — ensures at most one <Modal> is mounted on iOS */}
      <Modal
        visible={activeModal !== 'none'}
        transparent
        animationType="slide"
        onRequestClose={handleModalRequestClose}
      >
        <View style={styles.modalOverlay}>
          {activeModal === 'form' && (
            <KeyboardAvoidingView
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
              style={{ width: '100%' }}
            >
              <View
                style={[
                  styles.sheetBox,
                  { maxHeight: isKeyboardVisible ? '94%' : '88%' },
                  isKeyboardVisible && { paddingBottom: 12 },
                ]}
              >
                <View style={styles.rowBetween}>
                  <Text style={styles.sheetTitle} numberOfLines={1}>
                    {editingGroup ? 'Chỉnh sửa hội nhóm' : 'Tạo hội nhóm mới'}
                  </Text>
                  <TouchableOpacity onPress={closeFormModal}>
                    <Ionicons name="close" size={24} color={C.sub} />
                  </TouchableOpacity>
                </View>

                <ScrollView
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  keyboardDismissMode="on-drag"
                >
                  <Text style={[styles.fieldLabel, isKeyboardVisible && { marginTop: 8 }]}>
                    Tên hội nhóm
                  </Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Ví dụ: CLB Phượt Tây Bắc"
                    placeholderTextColor="#A0938C"
                    value={groupName}
                    onChangeText={setGroupName}
                  />

                  <Text style={[styles.fieldLabel, isKeyboardVisible && { marginTop: 8 }]}>
                    Mô tả nhóm
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      { height: isKeyboardVisible ? 60 : 76, textAlignVertical: 'top' },
                    ]}
                    placeholder="Giới thiệu mục đích hoạt động của nhóm..."
                    placeholderTextColor="#A0938C"
                    multiline
                    value={groupDesc}
                    onChangeText={setGroupDesc}
                  />

                  <Text style={[styles.fieldLabel, isKeyboardVisible && { marginTop: 8 }]}>
                    Quy tắc nhóm (không bắt buộc)
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      { height: isKeyboardVisible ? 64 : 84, textAlignVertical: 'top' },
                    ]}
                    placeholder="Ví dụ: Tuân thủ luật giao thông, luôn đi theo đội hình..."
                    placeholderTextColor="#A0938C"
                    multiline
                    maxLength={MAX_GROUP_POLICY_LENGTH}
                    value={groupPolicy}
                    onChangeText={setGroupPolicy}
                  />

                  <TouchableOpacity
                    style={[styles.submitBtn, submittingForm && { opacity: 0.7 }]}
                    disabled={submittingForm}
                    onPress={handleSaveGroup}
                  >
                    {submittingForm ? (
                      <ActivityIndicator size="small" color="#FFF" />
                    ) : (
                      <Text style={styles.submitBtnText}>
                        {editingGroup ? 'Lưu thay đổi' : 'Tạo nhóm'}
                      </Text>
                    )}
                  </TouchableOpacity>
                </ScrollView>
              </View>
            </KeyboardAvoidingView>
          )}

          {activeModal === 'detail' && selectedGroup && (
            <View style={[styles.sheetBox, { maxHeight: '88%' }]}>
              <View style={styles.rowBetween}>
                <Text style={styles.sheetTitle} numberOfLines={1}>
                  {selectedGroup.name}
                </Text>
                <TouchableOpacity onPress={closeAllDetailModals}>
                  <Ionicons name="close" size={24} color={C.sub} />
                </TouchableOpacity>
              </View>
              <Text style={styles.groupDesc}>{selectedGroup.description || 'Hội nhóm Road2D'}</Text>

              <View style={styles.uuidBox}>
                <View style={{ flex: 1, marginRight: 10 }}>
                  <Text style={styles.uuidLabel}>Mã nhóm (UUID)</Text>
                  <Text style={styles.uuidValue} selectable numberOfLines={1} ellipsizeMode="middle">
                    {selectedGroup.id}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.shareUuidBtn}
                  onPress={() => handleShareGroupCode(selectedGroup)}
                >
                  <Ionicons name="share-social-outline" size={15} color="#FFF" />
                  <Text style={styles.shareUuidBtnText}>Chia sẻ mã nhóm</Text>
                </TouchableOpacity>
              </View>

              {selectedGroup.policy?.trim() ? (
                <View style={styles.policyBox}>
                  <Text style={styles.policyBoxTitle}>Quy tắc nhóm</Text>
                  <Text style={styles.policyBoxText}>{selectedGroup.policy.trim()}</Text>
                </View>
              ) : null}

              {detailError ? (
                <View style={styles.inlineErrorBox}>
                  <Text style={styles.inlineErrorText}>{detailError}</Text>
                  <TouchableOpacity onPress={() => openGroupDetail(selectedGroup)}>
                    <Text style={styles.inlineRetryText}>Thử lại</Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              {/* Action buttons */}
              <View style={[styles.rowGap, { marginVertical: 12, flexWrap: 'wrap' }]}>
                {isSelectedAdminOrOwner && (
                  <TouchableOpacity style={styles.primarySmallBtn} onPress={handleOpenInviteFriend}>
                    <Text style={styles.primarySmallBtnText}>Mời bạn bè</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.secondarySmallBtn}
                  onPress={() => {
                    const me = groupMembers.find((m) => m.userId === currentUserId);
                    setNicknameInput(me?.nickname || '');
                    setActiveModal('nickname');
                  }}
                >
                  <Text style={styles.secondarySmallBtnText}>Đổi biệt danh</Text>
                </TouchableOpacity>
                {isSelectedAdminOrOwner && (
                  <TouchableOpacity
                    style={styles.secondarySmallBtn}
                    onPress={() => handleOpenEditModal(selectedGroup)}
                  >
                    <Text style={styles.secondarySmallBtnText}>Sửa nhóm</Text>
                  </TouchableOpacity>
                )}
                {isSelectedOwner && (
                  <TouchableOpacity
                    style={[
                      styles.secondarySmallBtn,
                      { borderColor: C.danger },
                      actionLoadingKey === 'delete' && { opacity: 0.6 },
                    ]}
                    disabled={actionLoadingKey === 'delete'}
                    onPress={() => handleDeleteGroup(selectedGroup)}
                  >
                    {actionLoadingKey === 'delete' ? (
                      <ActivityIndicator size="small" color={C.danger} />
                    ) : (
                      <Text style={[styles.secondarySmallBtnText, { color: C.danger }]}>Xoá nhóm</Text>
                    )}
                  </TouchableOpacity>
                )}
                {selectedMyRole && (
                  <TouchableOpacity
                    style={[
                      styles.secondarySmallBtn,
                      { borderColor: C.danger },
                      actionLoadingKey === 'leave' && { opacity: 0.6 },
                    ]}
                    disabled={actionLoadingKey === 'leave'}
                    onPress={() => handleLeaveGroup(selectedGroup, isSelectedOwner)}
                  >
                    {actionLoadingKey === 'leave' ? (
                      <ActivityIndicator size="small" color={C.danger} />
                    ) : (
                      <Text style={[styles.secondarySmallBtnText, { color: C.danger }]}>Rời nhóm</Text>
                    )}
                  </TouchableOpacity>
                )}
              </View>

              {loadingDetail ? (
                <ActivityIndicator size="small" color={C.primary} style={{ marginVertical: 20 }} />
              ) : (
                <ScrollView style={{ maxHeight: 400 }} showsVerticalScrollIndicator={false}>
                  {/* Yêu cầu chờ duyệt */}
                  {isSelectedAdminOrOwner && joinReqsError ? (
                    <View style={styles.inlineErrorBox}>
                      <Text selectable style={styles.inlineErrorText}>{joinReqsError}</Text>
                      <View style={{ flexDirection: 'row', gap: 14 }}>
                        <TouchableOpacity onPress={() => openGroupDetail(selectedGroup)}>
                          <Text style={styles.inlineRetryText}>Thử lại</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => {
                            void copyOrShareErrorReport('Lỗi tải yêu cầu tham gia nhóm', joinReqsError);
                          }}
                        >
                          <Text style={styles.inlineRetryText}>Sao chép lỗi</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : groupJoinReqs.length > 0 ? (
                    <View style={{ marginBottom: 14 }}>
                      <Text style={styles.sectionHeader}>
                        Yêu cầu xin vào nhóm ({groupJoinReqs.length})
                      </Text>
                      {groupJoinReqs.map((req) => {
                        const busy = actionLoadingKey === `req-${req.userId}`;
                        return (
                          <View key={req.userId} style={styles.memberRow}>
                            <View style={{ flex: 1, marginRight: 8 }}>
                              <Text style={styles.memberName} numberOfLines={1}>
                                @{req.userName}
                              </Text>
                              {req.message?.trim() ? (
                                <Text style={styles.joinIntroText}>
                                  {`Lời nhắn: "${req.message.trim()}"`}
                                </Text>
                              ) : null}
                            </View>
                            <View style={styles.rowGap}>
                              <TouchableOpacity
                                style={[styles.primarySmallBtn, busy && { opacity: 0.6 }]}
                                disabled={busy}
                                onPress={() => handleRespondJoinRequest(req.userId, 'accept')}
                              >
                                <Text style={styles.primarySmallBtnText}>Duyệt</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.secondarySmallBtn, busy && { opacity: 0.6 }]}
                                disabled={busy}
                                onPress={() => handleRespondJoinRequest(req.userId, 'reject')}
                              >
                                <Text style={styles.secondarySmallBtnText}>Từ chối</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  ) : null}

                  {/* Danh sách thành viên */}
                  <Text style={styles.sectionHeader}>
                    Thành viên nhóm ({groupMembers.length})
                  </Text>
                  {membersError ? (
                    <View style={styles.inlineErrorBox}>
                      <Text selectable style={styles.inlineErrorText}>{membersError}</Text>
                      <View style={{ flexDirection: 'row', gap: 14 }}>
                        <TouchableOpacity onPress={() => openGroupDetail(selectedGroup)}>
                          <Text style={styles.inlineRetryText}>Thử lại</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => {
                            void copyOrShareErrorReport('Lỗi tải thành viên nhóm', membersError);
                          }}
                        >
                          <Text style={styles.inlineRetryText}>Sao chép lỗi</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : (
                    groupMembers.map((m) => {
                      const canKick =
                        m.userId !== currentUserId &&
                        ((isSelectedOwner && m.role !== 'owner') ||
                          (selectedMyRole === 'admin' && m.role === 'member'));
                      return (
                        <View key={m.userId} style={styles.memberRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.memberName}>
                              {m.nickname || m.userName} (@{m.userName})
                            </Text>
                            <Text style={styles.memberRole}>{ROLE_LABELS[m.role]}</Text>
                          </View>
                          {canKick && (
                            <TouchableOpacity
                              disabled={actionLoadingKey === `kick-${m.userId}`}
                              onPress={() => handleKickMember(m)}
                            >
                              <Ionicons name="person-remove-outline" size={18} color={C.danger} />
                            </TouchableOpacity>
                          )}
                        </View>
                      );
                    })
                  )}
                </ScrollView>
              )}
            </View>
          )}

          {activeModal === 'nickname' && (
            <KeyboardAvoidingView
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
              style={{ width: '100%' }}
            >
              <View style={[styles.sheetBox, isKeyboardVisible && { paddingBottom: 12 }]}>
                <Text style={styles.sheetTitle}>Đổi biệt danh trong nhóm</Text>
                <TextInput
                  style={[styles.input, { marginTop: 12 }]}
                  placeholder="Nhập biệt danh mới..."
                  placeholderTextColor="#A0938C"
                  value={nicknameInput}
                  onChangeText={setNicknameInput}
                />
                <View style={[styles.rowGap, { marginTop: 14 }]}>
                  <TouchableOpacity
                    style={[styles.secondarySmallBtn, { flex: 1, alignItems: 'center', paddingVertical: 12 }]}
                    onPress={() => setActiveModal('detail')}
                  >
                    <Text style={styles.secondarySmallBtnText}>Huỷ</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.primarySmallBtn, { flex: 1, alignItems: 'center', paddingVertical: 12 }, savingNickname && { opacity: 0.7 }]}
                    disabled={savingNickname}
                    onPress={handleUpdateMyNickname}
                  >
                    {savingNickname ? (
                      <ActivityIndicator size="small" color="#FFF" />
                    ) : (
                      <Text style={styles.primarySmallBtnText}>Lưu biệt danh</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            </KeyboardAvoidingView>
          )}

          {activeModal === 'invite' && (
            <View style={[styles.sheetBox, { maxHeight: '75%' }]}>
              <View style={styles.rowBetween}>
                <Text style={styles.sheetTitle}>Mời bạn bè vào nhóm</Text>
                <TouchableOpacity onPress={() => setActiveModal('detail')}>
                  <Ionicons name="close" size={24} color={C.sub} />
                </TouchableOpacity>
              </View>
              <ScrollView style={{ marginTop: 12 }}>
                {loadingInviteFriends ? (
                  <View style={styles.centerBox}>
                    <ActivityIndicator size="small" color={C.primary} />
                    <Text style={styles.loadingText}>Đang tải danh sách bạn bè...</Text>
                  </View>
                ) : inviteFriendsError ? (
                  <View style={styles.inlineErrorBox}>
                    <Text selectable style={styles.inlineErrorText}>{inviteFriendsError}</Text>
                    <View style={{ flexDirection: 'row', gap: 14 }}>
                      <TouchableOpacity onPress={loadInviteFriends}>
                        <Text style={styles.inlineRetryText}>Thử lại</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => {
                          void copyOrShareErrorReport('Lỗi tải bạn bè mời vào nhóm', inviteFriendsError);
                        }}
                      >
                        <Text style={styles.inlineRetryText}>Sao chép lỗi</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : friends.length === 0 ? (
                  <Text style={styles.groupDesc}>Bạn chưa có bạn bè nào trong danh sách.</Text>
                ) : invitableFriends.length === 0 ? (
                  <Text style={styles.groupDesc}>Tất cả bạn bè của bạn đã là thành viên của nhóm này.</Text>
                ) : (
                  invitableFriends.map((f) => {
                    const alreadyInvited = invitedUserIds.includes(f.userId);
                    const isInviting = invitingUserId === f.userId;
                    return (
                      <View key={f.userId} style={styles.memberRow}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                          <Image source={{ uri: f.avatar }} style={{ width: 36, height: 36, borderRadius: 18, marginRight: 10 }} />
                          <Text style={styles.memberName}>@{f.username}</Text>
                        </View>
                        <TouchableOpacity
                          style={[
                            alreadyInvited ? styles.secondarySmallBtn : styles.primarySmallBtn,
                            (isInviting || alreadyInvited) && { opacity: 0.7 },
                          ]}
                          disabled={isInviting || alreadyInvited}
                          onPress={() => handleInviteFriendToGroup(f.userId, f.username)}
                        >
                          {isInviting ? (
                            <ActivityIndicator size="small" color="#FFF" />
                          ) : (
                            <Text
                              style={
                                alreadyInvited
                                  ? styles.secondarySmallBtnText
                                  : styles.primarySmallBtnText
                              }
                            >
                              {alreadyInvited ? 'Đã mời' : 'Mời'}
                            </Text>
                          )}
                        </TouchableOpacity>
                      </View>
                    );
                  })
                )}
              </ScrollView>
            </View>
          )}
        </View>
      </Modal>
    </SafeAreaView>
  );
};

export default GroupsScreen;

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
  addBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: C.primary,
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
    fontSize: 12,
    fontWeight: '600',
    color: C.sub,
  },
  tabBtnTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  listContent: {
    paddingHorizontal: 20,
    paddingTop: 10,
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
  emptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: C.heading,
    marginTop: 10,
    marginBottom: 6,
  },
  emptySub: {
    fontSize: 13,
    color: C.sub,
    textAlign: 'center',
    lineHeight: 18,
  },
  createCtaBtn: {
    marginTop: 16,
    backgroundColor: C.primary,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
  },
  createCtaText: {
    color: '#FFF',
    fontWeight: '700',
    fontSize: 13,
  },
  groupCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.card,
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: C.borderLight,
    overflow: 'hidden',
  },
  groupIconWrap: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#FAF5EE',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  groupName: {
    fontSize: 15.5,
    fontWeight: '800',
    color: C.heading,
    flex: 1,
  },
  groupDesc: {
    fontSize: 13,
    color: C.sub,
    marginTop: 4,
  },
  rolePill: {
    backgroundColor: '#FAF5EE',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.border,
    marginLeft: 6,
  },
  rolePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: C.primaryDark,
  },
  policyBox: {
    marginTop: 10,
    backgroundColor: '#FAF5EE',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: C.borderLight,
  },
  uuidBox: {
    marginTop: 10,
    backgroundColor: '#FAF5EE',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: C.borderLight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  uuidLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: C.sub,
    marginBottom: 2,
  },
  uuidValue: {
    fontSize: 12,
    fontWeight: '600',
    color: C.heading,
  },
  shareUuidBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: C.primary,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  shareUuidBtnText: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '700',
  },
  policyBoxTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: C.heading,
    marginBottom: 4,
  },
  policyBoxText: {
    fontSize: 13,
    color: C.sub,
    lineHeight: 18,
  },
  inlineErrorBox: {
    marginTop: 8,
    marginBottom: 8,
    backgroundColor: '#FFEBEE',
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  inlineErrorText: {
    flex: 1,
    fontSize: 12.5,
    color: C.danger,
    lineHeight: 18,
  },
  inlineRetryText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: C.primaryDark,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowGap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  primarySmallBtn: {
    backgroundColor: C.primary,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  primarySmallBtnText: {
    color: '#FFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  secondarySmallBtn: {
    backgroundColor: '#FAF5EE',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
  },
  secondarySmallBtnText: {
    color: C.heading,
    fontSize: 12.5,
    fontWeight: '600',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  sheetBox: {
    backgroundColor: C.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: Platform.OS === 'ios' ? 34 : 22,
    overflow: 'hidden',
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: C.heading,
    flex: 1,
    marginRight: 8,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: C.heading,
    marginTop: 14,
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
  submitBtn: {
    marginTop: 20,
    backgroundColor: C.primary,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  submitBtnText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
  },
  sectionHeader: {
    fontSize: 12,
    fontWeight: '800',
    color: C.sub,
    marginTop: 10,
    marginBottom: 8,
    letterSpacing: 0.5,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: C.borderLight,
  },
  memberName: {
    fontSize: 14,
    fontWeight: '700',
    color: C.heading,
  },
  memberRole: {
    fontSize: 12,
    color: C.sub,
    marginTop: 2,
  },
  joinIntroText: {
    fontSize: 12,
    color: C.sub,
    fontStyle: 'italic',
    marginTop: 3,
    lineHeight: 17,
  },
});
