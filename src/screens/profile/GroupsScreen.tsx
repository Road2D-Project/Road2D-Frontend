import React, { useState, useEffect, useCallback } from 'react';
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
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather, Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { GroupsScreenNavigationProp } from '../../types/navigation';
import groupService, {
  GroupItem,
  GroupMemberItem,
  GroupInvitationItem,
} from '../../services/api/groupService';
import friendService, { FriendItem } from '../../services/api/friendService';
import { useAuthStore } from '../../store/useAuthStore';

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
  danger: '#D32F2F',
};

type GroupTab = 'mine' | 'discover' | 'invitations';

const GroupsScreen = () => {
  const navigation = useNavigation<GroupsScreenNavigationProp>();
  const currentUserId = useAuthStore((s) => s.user?.id);

  const [activeTab, setActiveTab] = useState<GroupTab>('mine');
  const [myGroups, setMyGroups] = useState<GroupItem[]>([]);
  const [allGroups, setAllGroups] = useState<GroupItem[]>([]);
  const [invitations, setInvitations] = useState<GroupInvitationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Create / Edit Group Modal
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingGroup, setEditingGroup] = useState<GroupItem | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupPolicy, setGroupPolicy] = useState<'public' | 'approval' | 'private'>('public');
  const [submittingForm, setSubmittingForm] = useState(false);

  // Group Detail & Members Modal
  const [selectedGroup, setSelectedGroup] = useState<GroupItem | null>(null);
  const [groupMembers, setGroupMembers] = useState<GroupMemberItem[]>([]);
  const [groupJoinReqs, setGroupJoinReqs] = useState<GroupInvitationItem[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Invite friend to group modal
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [nicknameInput, setNicknameInput] = useState('');
  const [showNicknameModal, setShowNicknameModal] = useState(false);
  const [joinByIdInput, setJoinByIdInput] = useState('');
  const [joiningById, setJoiningById] = useState(false);

  const fetchAllGroupsData = useCallback(async () => {
    try {
      const [mine, all, invs] = await Promise.all([
        groupService.listMyGroups().catch(() => []),
        groupService.listGroups().catch(() => []),
        groupService.listMyGroupInvitations().catch(() => []),
      ]);
      setMyGroups(mine);
      setAllGroups(all);
      setInvitations(invs);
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

  const openGroupDetail = async (group: GroupItem) => {
    setSelectedGroup(group);
    setLoadingDetail(true);
    try {
      const [detail, members] = await Promise.all([
        groupService.getGroupById(group.id).catch(() => group),
        groupService.listGroupMembers(group.id).catch(() => []),
      ]);
      setSelectedGroup(detail);
      setGroupMembers(members);
      if (detail.myRole === 'owner' || detail.myRole === 'admin' || detail.ownerId === currentUserId) {
        const reqs = await groupService.listGroupJoinRequests(group.id).catch(() => []);
        setGroupJoinReqs(reqs);
      } else {
        setGroupJoinReqs([]);
      }
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleOpenCreateModal = () => {
    setEditingGroup(null);
    setGroupName('');
    setGroupDesc('');
    setGroupPolicy('public');
    setShowFormModal(true);
  };

  const handleOpenEditModal = (group: GroupItem) => {
    setEditingGroup(group);
    setGroupName(group.name);
    setGroupDesc(group.description || '');
    setGroupPolicy((group.policy as any) || 'public');
    setShowFormModal(true);
  };

  const handleSaveGroup = async () => {
    if (!groupName.trim()) {
      Alert.alert('Thiếu thông tin', 'Vui lòng nhập tên hội nhóm.');
      return;
    }
    setSubmittingForm(true);
    try {
      if (editingGroup) {
        const updated = await groupService.updateGroup(editingGroup.id, {
          name: groupName.trim(),
          description: groupDesc.trim(),
          policy: groupPolicy,
        });
        setSelectedGroup(updated);
      } else {
        await groupService.createGroup({
          name: groupName.trim(),
          description: groupDesc.trim(),
          policy: groupPolicy,
        });
      }
      setShowFormModal(false);
      await fetchAllGroupsData();
    } catch (err: any) {
      Alert.alert('Lỗi', err?.response?.data?.message || 'Không thể lưu thông tin nhóm.');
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
          try {
            await groupService.deleteGroup(group.id);
            setSelectedGroup(null);
            await fetchAllGroupsData();
          } catch (err: any) {
            Alert.alert('Lỗi', err?.response?.data?.message || 'Không thể xoá nhóm.');
          }
        },
      },
    ]);
  };

  const handleLeaveGroup = (group: GroupItem) => {
    Alert.alert('Rời nhóm', `Bạn có chắc chắn muốn rời khỏi "${group.name}" không?`, [
      { text: 'Huỷ', style: 'cancel' },
      {
        text: 'Rời nhóm',
        style: 'destructive',
        onPress: async () => {
          try {
            await groupService.leaveGroup(group.id);
            setSelectedGroup(null);
            await fetchAllGroupsData();
          } catch (err: any) {
            Alert.alert('Lỗi', err?.response?.data?.message || 'Không thể rời nhóm.');
          }
        },
      },
    ]);
  };

  const handleJoinGroupById = async () => {
    const cleanId = joinByIdInput.trim();
    if (!cleanId) {
      Alert.alert('Thiếu mã nhóm', 'Vui lòng nhập Mã hội nhóm (Group ID) bạn muốn xin tham gia.');
      return;
    }
    setJoiningById(true);
    try {
      await groupService.requestJoinGroup(cleanId);
      setJoinByIdInput('');
      Alert.alert('Đã gửi yêu cầu', 'Yêu cầu tham gia hội nhóm đã được gửi tới Quản trị viên nhóm.');
      await fetchAllGroupsData();
    } catch (err: any) {
      Alert.alert('Không thể tham gia', err?.response?.data?.message || 'Mã hội nhóm không hợp lệ hoặc bạn đã gửi yêu cầu trước đó.');
    } finally {
      setJoiningById(false);
    }
  };

  const handleRespondInvitation = async (groupId: string, action: 'accept' | 'reject') => {
    try {
      await groupService.respondGroupInvitation(groupId, action);
      setInvitations((prev) => prev.filter((i) => i.groupId !== groupId));
      await fetchAllGroupsData();
    } catch (err: any) {
      Alert.alert('Lỗi', err?.response?.data?.message || 'Không thể phản hồi lời mời.');
    }
  };

  const handleRespondJoinRequest = async (userId: string, action: 'accept' | 'reject') => {
    if (!selectedGroup) return;
    try {
      await groupService.respondGroupJoinRequest(selectedGroup.id, userId, action);
      setGroupJoinReqs((prev) => prev.filter((r) => r.userId !== userId));
      const updatedMembers = await groupService.listGroupMembers(selectedGroup.id);
      setGroupMembers(updatedMembers);
    } catch (err: any) {
      Alert.alert('Lỗi', err?.response?.data?.message || 'Không thể duyệt yêu cầu.');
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
          try {
            await groupService.kickGroupMember(selectedGroup.id, member.userId);
            setGroupMembers((prev) => prev.filter((m) => m.userId !== member.userId));
          } catch (err: any) {
            Alert.alert('Lỗi', err?.response?.data?.message || 'Không thể xoá thành viên.');
          }
        },
      },
    ]);
  };

  const handleUpdateMyNickname = async () => {
    if (!selectedGroup || !currentUserId || !nicknameInput.trim()) return;
    try {
      await groupService.updateMemberNickname(selectedGroup.id, currentUserId, nicknameInput.trim());
      setShowNicknameModal(false);
      const updatedMembers = await groupService.listGroupMembers(selectedGroup.id);
      setGroupMembers(updatedMembers);
    } catch (err: any) {
      Alert.alert('Lỗi', err?.response?.data?.message || 'Không thể cập nhật biệt danh.');
    }
  };

  const handleOpenInviteFriend = async () => {
    setShowInviteModal(true);
    try {
      const res = await friendService.getFriends();
      setFriends(res.friends || []);
    } catch {
      setFriends([]);
    }
  };

  const handleInviteFriendToGroup = async (friendId: string, friendName: string) => {
    if (!selectedGroup) return;
    try {
      await groupService.inviteMemberToGroup(selectedGroup.id, friendId);
      Alert.alert('Đã mời', `Đã gửi lời mời tham gia nhóm tới @${friendName}.`);
    } catch (err: any) {
      Alert.alert('Thông báo', err?.response?.data?.message || 'Không thể mời thành viên này.');
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor={C.bg} />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Feather name="arrow-left" size={22} color={C.heading} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Hội Nhóm Phượt</Text>
        <TouchableOpacity style={styles.addBtn} onPress={handleOpenCreateModal}>
          <Feather name="plus" size={20} color="#FFF" />
        </TouchableOpacity>
      </View>

      {/* Tabs */}
      <View style={styles.tabsRow}>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'mine' && styles.tabBtnActive]}
          onPress={() => setActiveTab('mine')}
        >
          <Text style={[styles.tabBtnText, activeTab === 'mine' && styles.tabBtnTextActive]}>
            Nhóm của tôi ({myGroups.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'discover' && styles.tabBtnActive]}
          onPress={() => setActiveTab('discover')}
        >
          <Text style={[styles.tabBtnText, activeTab === 'discover' && styles.tabBtnTextActive]}>
            Khám phá ({allGroups.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'invitations' && styles.tabBtnActive]}
          onPress={() => setActiveTab('invitations')}
        >
          <Text style={[styles.tabBtnText, activeTab === 'invitations' && styles.tabBtnTextActive]}>
            Lời mời ({invitations.length})
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.listContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[C.primary]} />}
      >
        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="small" color={C.primary} />
            <Text style={styles.loadingText}>Đang tải danh sách nhóm...</Text>
          </View>
        ) : activeTab === 'invitations' ? (
          invitations.length === 0 ? (
            <View style={styles.emptyBox}>
              <Ionicons name="mail-open-outline" size={36} color={C.primary} />
              <Text style={styles.emptyTitle}>Chưa có lời mời vào nhóm</Text>
              <Text style={styles.emptySub}>Khi bạn bè mời bạn vào hội nhóm, lời mời sẽ hiển thị ở đây.</Text>
            </View>
          ) : (
            invitations.map((inv) => (
              <View key={inv.groupId} style={styles.groupCard}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.groupName}>{inv.groupName}</Text>
                  <Text style={styles.groupDesc}>
                    Người mời: @{inv.invitorName || 'Thành viên'}
                  </Text>
                </View>
                <View style={styles.rowGap}>
                  <TouchableOpacity
                    style={styles.primarySmallBtn}
                    onPress={() => handleRespondInvitation(inv.groupId, 'accept')}
                  >
                    <Text style={styles.primarySmallBtnText}>Tham gia</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.secondarySmallBtn}
                    onPress={() => handleRespondInvitation(inv.groupId, 'reject')}
                  >
                    <Text style={styles.secondarySmallBtnText}>Từ chối</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )
        ) : (
          <>
            {activeTab === 'discover' && (
              <View style={[styles.groupCard, { flexDirection: 'column', alignItems: 'stretch', marginBottom: 14 }]}>
                <Text style={[styles.groupName, { marginBottom: 4 }]}>Tham gia nhóm bằng Mã Nhóm</Text>
                <Text style={[styles.groupDesc, { marginTop: 0, marginBottom: 10 }]}>
                  Nhập Group ID do Trưởng nhóm chia sẻ để gửi yêu cầu gia nhập hội nhóm.
                </Text>
                <View style={styles.rowGap}>
                  <TextInput
                    style={[styles.input, { flex: 1, paddingVertical: 8 }]}
                    placeholder="Dán mã Group ID..."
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
              </View>
            )}
            {(() => {
              const list = activeTab === 'mine' ? myGroups : allGroups;
              if (list.length === 0) {
                return (
                  <View style={styles.emptyBox}>
                    <Ionicons name="people-circle-outline" size={40} color={C.primary} />
                    <Text style={styles.emptyTitle}>Chưa có hội nhóm nào</Text>
                    <Text style={styles.emptySub}>
                      Tạo hội nhóm mới để quy tụ các thành viên cùng đam mê cung đường với bạn.
                    </Text>
                    <TouchableOpacity style={styles.createCtaBtn} onPress={handleOpenCreateModal}>
                      <Text style={styles.createCtaText}>Tạo hội nhóm ngay</Text>
                    </TouchableOpacity>
                  </View>
                );
              }
              return list.map((g) => (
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
                      <View style={styles.policyPill}>
                        <Text style={styles.policyText} numberOfLines={1}>
                          {g.policy === 'public' ? 'Công khai' : g.policy === 'approval' ? 'Cần duyệt' : g.policy === 'private' ? 'Riêng tư' : 'Hội nhóm'}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.groupDesc} numberOfLines={2}>
                      {g.description || 'Hội nhóm thành viên Road2D'}
                    </Text>
                  </View>
                  <Feather name="chevron-right" size={18} color={C.sub} />
                </TouchableOpacity>
              ));
            })()}
          </>
        )}
      </ScrollView>

      {/* Modal Tạo / Sửa Nhóm */}
      <Modal visible={showFormModal} transparent animationType="slide" onRequestClose={() => setShowFormModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.sheetBox}>
            <View style={styles.rowBetween}>
              <Text style={styles.sheetTitle}>
                {editingGroup ? 'Chỉnh sửa hội nhóm' : 'Tạo hội nhóm mới'}
              </Text>
              <TouchableOpacity onPress={() => setShowFormModal(false)}>
                <Ionicons name="close" size={24} color={C.sub} />
              </TouchableOpacity>
            </View>

            <Text style={styles.fieldLabel}>Tên hội nhóm</Text>
            <TextInput
              style={styles.input}
              placeholder="Ví dụ: CLB Phượt Tây Bắc"
              placeholderTextColor="#A0938C"
              value={groupName}
              onChangeText={setGroupName}
            />

            <Text style={styles.fieldLabel}>Mô tả nhóm</Text>
            <TextInput
              style={[styles.input, { height: 80, textAlignVertical: 'top' }]}
              placeholder="Giới thiệu mục đích hoạt động của nhóm..."
              placeholderTextColor="#A0938C"
              multiline
              value={groupDesc}
              onChangeText={setGroupDesc}
            />

            <Text style={styles.fieldLabel}>Chế độ tham gia</Text>
            <View style={styles.rowGap}>
              {(['public', 'approval', 'private'] as const).map((p) => (
                <TouchableOpacity
                  key={p}
                  style={[styles.policyOption, groupPolicy === p && styles.policyOptionActive]}
                  onPress={() => setGroupPolicy(p)}
                >
                  <Text style={[styles.policyOptionText, groupPolicy === p && styles.policyOptionTextActive]}>
                    {p === 'public' ? 'Công khai' : p === 'approval' ? 'Cần duyệt' : 'Riêng tư'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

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
          </View>
        </View>
      </Modal>

      {/* Modal Chi tiết Nhóm & Thành viên */}
      <Modal
        visible={!!selectedGroup}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedGroup(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.sheetBox, { maxHeight: '88%' }]}>
            {selectedGroup && (
              <>
                <View style={styles.rowBetween}>
                  <Text style={styles.sheetTitle} numberOfLines={1}>
                    {selectedGroup.name}
                  </Text>
                  <TouchableOpacity onPress={() => setSelectedGroup(null)}>
                    <Ionicons name="close" size={24} color={C.sub} />
                  </TouchableOpacity>
                </View>
                <Text style={styles.groupDesc}>{selectedGroup.description || 'Hội nhóm Road2D'}</Text>

                {/* Action buttons */}
                <View style={[styles.rowGap, { marginVertical: 12, flexWrap: 'wrap' }]}>
                  {(selectedGroup.ownerId === currentUserId ||
                    selectedGroup.myRole === 'owner' ||
                    selectedGroup.myRole === 'admin') && (
                      <TouchableOpacity style={styles.primarySmallBtn} onPress={handleOpenInviteFriend}>
                        <Text style={styles.primarySmallBtnText}>Mời bạn bè</Text>
                      </TouchableOpacity>
                    )}
                  <TouchableOpacity
                    style={styles.secondarySmallBtn}
                    onPress={() => {
                      const me = groupMembers.find((m) => m.userId === currentUserId);
                      setNicknameInput(me?.nickname || '');
                      setShowNicknameModal(true);
                    }}
                  >
                    <Text style={styles.secondarySmallBtnText}>Đổi biệt danh</Text>
                  </TouchableOpacity>
                  {(selectedGroup.ownerId === currentUserId || selectedGroup.myRole === 'owner') && (
                    <>
                      <TouchableOpacity
                        style={styles.secondarySmallBtn}
                        onPress={() => handleOpenEditModal(selectedGroup)}
                      >
                        <Text style={styles.secondarySmallBtnText}>Sửa nhóm</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.secondarySmallBtn, { borderColor: C.danger }]}
                        onPress={() => handleDeleteGroup(selectedGroup)}
                      >
                        <Text style={[styles.secondarySmallBtnText, { color: C.danger }]}>Xoá nhóm</Text>
                      </TouchableOpacity>
                    </>
                  )}
                  {selectedGroup.ownerId !== currentUserId && selectedGroup.myRole !== 'owner' && (
                    <TouchableOpacity
                      style={[styles.secondarySmallBtn, { borderColor: C.danger }]}
                      onPress={() => handleLeaveGroup(selectedGroup)}
                    >
                      <Text style={[styles.secondarySmallBtnText, { color: C.danger }]}>Rời nhóm</Text>
                    </TouchableOpacity>
                  )}
                </View>

                {loadingDetail ? (
                  <ActivityIndicator size="small" color={C.primary} style={{ marginVertical: 20 }} />
                ) : (
                  <ScrollView style={{ maxHeight: 400 }} showsVerticalScrollIndicator={false}>
                    {/* Yêu cầu chờ duyệt */}
                    {groupJoinReqs.length > 0 && (
                      <View style={{ marginBottom: 14 }}>
                        <Text style={styles.sectionHeader}>
                          Yêu cầu xin vào nhóm ({groupJoinReqs.length})
                        </Text>
                        {groupJoinReqs.map((req) => (
                          <View key={req.userId} style={styles.memberRow}>
                            <Text style={styles.memberName}>@{req.userName}</Text>
                            <View style={styles.rowGap}>
                              <TouchableOpacity
                                style={styles.primarySmallBtn}
                                onPress={() => handleRespondJoinRequest(req.userId, 'accept')}
                              >
                                <Text style={styles.primarySmallBtnText}>Duyệt</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={styles.secondarySmallBtn}
                                onPress={() => handleRespondJoinRequest(req.userId, 'reject')}
                              >
                                <Text style={styles.secondarySmallBtnText}>Từ chối</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        ))}
                      </View>
                    )}

                    {/* Danh sách thành viên */}
                    <Text style={styles.sectionHeader}>
                      Thành viên nhóm ({groupMembers.length})
                    </Text>
                    {groupMembers.map((m) => {
                      const canKick =
                        (selectedGroup.ownerId === currentUserId ||
                          selectedGroup.myRole === 'owner' ||
                          selectedGroup.myRole === 'admin') &&
                        m.userId !== currentUserId &&
                        m.role !== 'owner';
                      return (
                        <View key={m.userId} style={styles.memberRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.memberName}>
                              {m.nickname || m.userName} (@{m.userName})
                            </Text>
                            <Text style={styles.memberRole}>
                              {m.role === 'owner' ? 'Trưởng nhóm' : m.role === 'admin' ? 'Quản trị viên' : 'Thành viên'}
                            </Text>
                          </View>
                          {canKick && (
                            <TouchableOpacity onPress={() => handleKickMember(m)}>
                              <Ionicons name="person-remove-outline" size={18} color={C.danger} />
                            </TouchableOpacity>
                          )}
                        </View>
                      );
                    })}
                  </ScrollView>
                )}
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* Modal Đổi biệt danh trong nhóm */}
      <Modal visible={showNicknameModal} transparent animationType="fade" onRequestClose={() => setShowNicknameModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.sheetBox}>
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
                onPress={() => setShowNicknameModal(false)}
              >
                <Text style={styles.secondarySmallBtnText}>Huỷ</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.primarySmallBtn, { flex: 1, alignItems: 'center', paddingVertical: 12 }]}
                onPress={handleUpdateMyNickname}
              >
                <Text style={styles.primarySmallBtnText}>Lưu biệt danh</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal Mời bạn bè vào nhóm */}
      <Modal visible={showInviteModal} transparent animationType="fade" onRequestClose={() => setShowInviteModal(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.sheetBox, { maxHeight: '75%' }]}>
            <View style={styles.rowBetween}>
              <Text style={styles.sheetTitle}>Mời bạn bè vào nhóm</Text>
              <TouchableOpacity onPress={() => setShowInviteModal(false)}>
                <Ionicons name="close" size={24} color={C.sub} />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ marginTop: 12 }}>
              {friends.length === 0 ? (
                <Text style={styles.groupDesc}>Bạn chưa có bạn bè nào trong danh sách.</Text>
              ) : (
                friends.map((f) => (
                  <View key={f.userId} style={styles.memberRow}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                      <Image source={{ uri: f.avatar }} style={{ width: 36, height: 36, borderRadius: 18, marginRight: 10 }} />
                      <Text style={styles.memberName}>@{f.username}</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.primarySmallBtn}
                      onPress={() => handleInviteFriendToGroup(f.userId, f.username)}
                    >
                      <Text style={styles.primarySmallBtnText}>Mời</Text>
                    </TouchableOpacity>
                  </View>
                ))
              )}
            </ScrollView>
          </View>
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
    borderRadius: 12,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.borderLight,
    alignItems: 'center',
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
  policyPill: {
    backgroundColor: '#FAF5EE',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.border,
    marginLeft: 6,
  },
  policyText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: C.primaryDark,
    textTransform: 'uppercase',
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
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: C.heading,
    flex: 1,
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
  policyOption: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    backgroundColor: '#FAF5EE',
  },
  policyOptionActive: {
    backgroundColor: C.primary,
    borderColor: C.primary,
  },
  policyOptionText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: C.sub,
  },
  policyOptionTextActive: {
    color: '#FFF',
    fontWeight: '700',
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
});
