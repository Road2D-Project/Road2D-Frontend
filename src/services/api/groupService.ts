/**
 * groupService.ts
 * API service cho toàn bộ chức năng Hội Nhóm (module/group/controller/GroupController.go):
 * - CRUD nhóm (POST/GET/PATCH/DELETE /v1/groups)
 * - Danh sách nhóm của tôi (GET /v1/groups/mine)
 * - Thành viên nhóm, đổi biệt danh, kick, rời nhóm (/v1/groups/:groupId/members)
 * - Lời mời vào nhóm & phản hồi lời mời (/v1/groups/invitations)
 * - Yêu cầu xin tham gia nhóm & duyệt yêu cầu (/v1/groups/:groupId/join-requests)
 */

import apiClient from './index';
import { USE_MOCK } from '../../config/env';
import { delay } from '../../mocks/mockStore';

export type GroupRole = 'owner' | 'admin' | 'member';
export type GroupPolicy = 'public' | 'approval' | 'private';

export interface GroupItem {
  id: string;
  name: string;
  description: string;
  policy: string;
  ownerId: string;
  myRole?: GroupRole;
  createdTime?: string;
  updatedTime?: string;
}

export interface GroupMemberItem {
  userId: string;
  userName: string;
  nickname: string;
  role: GroupRole;
  status: string;
  invitorName?: string;
  joinedAt?: string;
}

export interface GroupInvitationItem {
  groupId: string;
  groupName: string;
  userId: string;
  userName: string;
  userRole?: string;
  status: string;
  invitorName?: string;
}

export interface CreateGroupPayload {
  name: string;
  description?: string;
  policy?: string;
  adminUsernames?: string[];
}

export interface UpdateGroupPayload {
  name?: string;
  description?: string;
  policy?: string;
}

const MOCK_GROUPS: GroupItem[] = [
  {
    id: 'g1000000-0000-0000-0000-000000000001',
    name: 'Hội Phượt Tây Bắc Road2D',
    description: 'Nhóm kết nối anh em đam mê chinh phục tứ đại đỉnh đèo Tây Bắc.',
    policy: 'public',
    ownerId: 'u_dev',
    myRole: 'owner',
    createdTime: new Date().toISOString(),
  },
];

const groupService = {
  /** GET /v1/groups */
  listGroups: async (): Promise<GroupItem[]> => {
    if (USE_MOCK) {
      await delay(300);
      return MOCK_GROUPS;
    }
    const res = await apiClient.get<any>('/groups');
    return Array.isArray(res.data?.groups)
      ? res.data.groups
      : Array.isArray(res.data)
        ? res.data
        : [];
  },

  /** GET /v1/groups/mine */
  listMyGroups: async (): Promise<GroupItem[]> => {
    if (USE_MOCK) {
      await delay(300);
      return MOCK_GROUPS;
    }
    const res = await apiClient.get<any>('/groups/mine');
    return Array.isArray(res.data?.groups)
      ? res.data.groups
      : Array.isArray(res.data)
        ? res.data
        : [];
  },

  /** GET /v1/groups/:groupId */
  getGroupById: async (groupId: string): Promise<GroupItem> => {
    if (USE_MOCK) {
      await delay(200);
      return MOCK_GROUPS[0];
    }
    const res = await apiClient.get<GroupItem>(`/groups/${groupId}`);
    return res.data;
  },

  /** POST /v1/groups */
  createGroup: async (payload: CreateGroupPayload): Promise<GroupItem> => {
    if (USE_MOCK) {
      await delay(400);
      const created: GroupItem = {
        id: 'g_' + Date.now(),
        name: payload.name,
        description: payload.description || '',
        policy: payload.policy || 'public',
        ownerId: 'u_dev',
        myRole: 'owner',
        createdTime: new Date().toISOString(),
      };
      MOCK_GROUPS.unshift(created);
      return created;
    }
    const res = await apiClient.post<GroupItem>('/groups', {
      name: payload.name.trim(),
      description: payload.description?.trim() || '',
      policy: payload.policy || 'public',
      adminUsernames: payload.adminUsernames || [],
    });
    return res.data;
  },

  /** PATCH /v1/groups/:groupId */
  updateGroup: async (groupId: string, payload: UpdateGroupPayload): Promise<GroupItem> => {
    if (USE_MOCK) {
      await delay(300);
      return { ...MOCK_GROUPS[0], ...payload };
    }
    const res = await apiClient.patch<GroupItem>(`/groups/${groupId}`, payload);
    return res.data;
  },

  /** DELETE /v1/groups/:groupId */
  deleteGroup: async (groupId: string): Promise<void> => {
    if (USE_MOCK) {
      await delay(300);
      return;
    }
    await apiClient.delete(`/groups/${groupId}`);
  },

  /** GET /v1/groups/:groupId/members */
  listGroupMembers: async (groupId: string): Promise<GroupMemberItem[]> => {
    if (USE_MOCK) {
      await delay(200);
      return [];
    }
    const res = await apiClient.get<any>(`/groups/${groupId}/members`);
    return Array.isArray(res.data?.members)
      ? res.data.members
      : Array.isArray(res.data)
        ? res.data
        : [];
  },

  /** PATCH /v1/groups/:groupId/members/:userId */
  updateMemberNickname: async (
    groupId: string,
    userId: string,
    nickname: string
  ): Promise<GroupMemberItem> => {
    if (USE_MOCK) {
      await delay(200);
      return {
        userId,
        userName: userId,
        nickname: nickname.trim(),
        role: 'member',
        status: 'active',
      };
    }
    const res = await apiClient.patch<GroupMemberItem>(`/groups/${groupId}/members/${userId}`, {
      nickname: nickname.trim(),
    });
    return res.data;
  },

  /** DELETE /v1/groups/:groupId/members/:userId */
  kickGroupMember: async (groupId: string, userId: string): Promise<void> => {
    if (USE_MOCK) {
      await delay(200);
      return;
    }
    await apiClient.delete(`/groups/${groupId}/members/${userId}`);
  },

  /** POST /v1/groups/:groupId/invite/:userId */
  inviteMemberToGroup: async (groupId: string, userId: string): Promise<GroupInvitationItem> => {
    if (USE_MOCK) {
      await delay(200);
      return {
        groupId,
        groupName: MOCK_GROUPS[0]?.name || 'Hội nhóm Road2D',
        userId,
        userName: userId,
        status: 'invited',
      };
    }
    const res = await apiClient.post<GroupInvitationItem>(`/groups/${groupId}/invite/${userId}`);
    return res.data;
  },

  /** GET /v1/groups/invitations */
  listMyGroupInvitations: async (): Promise<GroupInvitationItem[]> => {
    if (USE_MOCK) return [];
    const res = await apiClient.get<any>('/groups/invitations');
    return Array.isArray(res.data?.invitations)
      ? res.data.invitations
      : Array.isArray(res.data)
        ? res.data
        : [];
  },

  /** POST /v1/groups/:groupId/invitations?action=accept|reject */
  respondGroupInvitation: async (
    groupId: string,
    action: 'accept' | 'reject'
  ): Promise<GroupInvitationItem> => {
    if (USE_MOCK) {
      await delay(200);
      return {
        groupId,
        groupName: MOCK_GROUPS[0]?.name || 'Hội nhóm Road2D',
        userId: 'u_dev',
        userName: 'u_dev',
        status: action === 'accept' ? 'active' : 'rejected',
      };
    }
    const res = await apiClient.post<GroupInvitationItem>(
      `/groups/${groupId}/invitations`,
      null,
      { params: { action } }
    );
    return res.data;
  },

  /** POST /v1/groups/:groupId/join */
  requestJoinGroup: async (groupId: string): Promise<GroupInvitationItem> => {
    if (USE_MOCK) {
      await delay(200);
      return {
        groupId,
        groupName: MOCK_GROUPS[0]?.name || 'Hội nhóm Road2D',
        userId: 'u_dev',
        userName: 'u_dev',
        status: 'pending',
      };
    }
    const res = await apiClient.post<GroupInvitationItem>(`/groups/${groupId}/join`);
    return res.data;
  },

  /** POST /v1/groups/:groupId/leave */
  leaveGroup: async (groupId: string): Promise<void> => {
    if (USE_MOCK) {
      await delay(200);
      return;
    }
    await apiClient.post(`/groups/${groupId}/leave`);
  },

  /** GET /v1/groups/:groupId/join-requests */
  listGroupJoinRequests: async (groupId: string): Promise<GroupInvitationItem[]> => {
    if (USE_MOCK) return [];
    const res = await apiClient.get<any>(`/groups/${groupId}/join-requests`);
    return Array.isArray(res.data?.joinRequests)
      ? res.data.joinRequests
      : Array.isArray(res.data)
        ? res.data
        : [];
  },

  /** POST /v1/groups/:groupId/join-requests/:userId?action=accept|reject */
  respondGroupJoinRequest: async (
    groupId: string,
    userId: string,
    action: 'accept' | 'reject'
  ): Promise<GroupInvitationItem> => {
    if (USE_MOCK) {
      await delay(200);
      return {
        groupId,
        groupName: MOCK_GROUPS[0]?.name || 'Hội nhóm Road2D',
        userId,
        userName: userId,
        status: action === 'accept' ? 'active' : 'rejected',
      };
    }
    const res = await apiClient.post<GroupInvitationItem>(
      `/groups/${groupId}/join-requests/${userId}`,
      null,
      { params: { action } }
    );
    return res.data;
  },
};

export default groupService;
