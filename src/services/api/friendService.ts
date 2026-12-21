/**
 * friendService.ts
 * API service cho các chức năng bạn bè:
 * - Lấy danh sách bạn bè (GET /v1/friends)
 * - Tìm kiếm người dùng (GET /v1/friends/search)
 * - Quản lý lời mời kết bạn (GET/POST/DELETE /v1/friends/requests)
 * - Hủy kết bạn (DELETE /v1/friends/:userId)
 */

import apiClient from './index';

// ─── Interfaces ──────────────────────────────────────────────────────────────

export interface FriendItem {
  userId: string;
  username: string;
  avatar?: string;
}

export interface FriendListResponse {
  count: number;
  friends: FriendItem[];
}

export type FriendRelation = 'none' | 'outgoing' | 'incoming' | 'friends';

export interface FriendSearchHit {
  userId: string;
  username: string;
  relation: FriendRelation;
  avatar?: string;
}

export interface FriendSearchResponse {
  users: FriendSearchHit[];
}

export type FriendStatus = 'pending' | 'accepted' | 'rejected';

export interface FriendRequestItem {
  userId: string;
  username: string;
  status: FriendStatus;
  avatar?: string;
}

export interface FriendRequestListResponse {
  count?: number;
  requests: FriendRequestItem[];
}

function buildAvatarFallback(username?: string): string {
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(username || 'User')}&background=CD8554&color=fff`;
}

// ─── Service ─────────────────────────────────────────────────────────────────

const friendService = {
  /**
   * Lấy danh sách bạn bè đã kết bạn.
   * GET /v1/friends?q=...
   */
  getFriends: async (query?: string): Promise<FriendListResponse> => {
    const params = query && query.trim() ? { q: query.trim() } : {};
    const res = await apiClient.get<any>('/friends', { params });
    const rawFriends: FriendItem[] = Array.isArray(res.data?.friends)
      ? res.data.friends
      : Array.isArray(res.data)
        ? res.data
        : [];
    const friends = rawFriends.map((f) => ({
      ...f,
      avatar: f.avatar || buildAvatarFallback(f.username),
    }));
    return {
      count: res.data?.count ?? friends.length,
      friends,
    };
  },

  /**
   * Tìm kiếm người dùng theo username.
   * GET /v1/friends/search?q=...
   */
  searchUsers: async (query: string): Promise<FriendSearchResponse> => {
    if (!query || !query.trim()) {
      return { users: [] };
    }
    const res = await apiClient.get<any>('/friends/search', {
      params: { q: query.trim() },
    });
    const rawUsers: FriendSearchHit[] = Array.isArray(res.data?.users)
      ? res.data.users
      : Array.isArray(res.data)
        ? res.data
        : [];
    return {
      users: rawUsers.map((u) => ({
        ...u,
        avatar: u.avatar || buildAvatarFallback(u.username),
      })),
    };
  },

  /**
   * Lấy danh sách lời mời kết bạn (box = 'in' | 'out').
   * GET /v1/friends/requests?box=...
   */
  getFriendRequests: async (box: 'in' | 'out' = 'in'): Promise<FriendRequestListResponse> => {
    const res = await apiClient.get<any>('/friends/requests', {
      params: { box },
    });
    const rawReqs: FriendRequestItem[] = Array.isArray(res.data?.requests)
      ? res.data.requests
      : Array.isArray(res.data)
        ? res.data
        : [];
    const requests = rawReqs.map((r) => ({
      ...r,
      avatar: r.avatar || buildAvatarFallback(r.username),
    }));
    return {
      count: requests.length,
      requests,
    };
  },

  /**
   * Gửi lời mời kết bạn.
   * POST /v1/friends/requests/:userId
   */
  sendFriendRequest: async (targetUserId: string): Promise<FriendRequestItem> => {
    const res = await apiClient.post<FriendRequestItem>(`/friends/requests/${targetUserId}`);
    return res.data;
  },

  /**
   * Phản hồi lời mời kết bạn (action: 'accept' | 'reject').
   * POST /v1/friends/requests/:userId/respond?action=...
   */
  respondFriendRequest: async (
    requesterUserId: string,
    action: 'accept' | 'reject'
  ): Promise<FriendRequestItem> => {
    const res = await apiClient.post<FriendRequestItem>(
      `/friends/requests/${requesterUserId}/respond`,
      null,
      { params: { action } }
    );
    return res.data;
  },

  /**
   * Hủy lời mời kết bạn đã gửi.
   * DELETE /v1/friends/requests/:userId
   */
  cancelFriendRequest: async (targetUserId: string): Promise<void> => {
    await apiClient.delete(`/friends/requests/${targetUserId}`);
  },

  /**
   * Hủy kết bạn (Unfriend).
   * DELETE /v1/friends/:userId
   */
  unfriend: async (targetUserId: string): Promise<void> => {
    await apiClient.delete(`/friends/${targetUserId}`);
  },
};

export default friendService;
