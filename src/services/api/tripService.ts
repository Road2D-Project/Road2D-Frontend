/**
 * tripService.ts — API chuyến đi đầy đủ khớp 100% với Road2D-Backend (module/trip/controller/TripController.go).
 */
import apiClient from './index';
import planningService from './planningService';
import { USE_MOCK } from '../../config/env';
import { useAuthStore } from '../../store/useAuthStore';
import { MOCK_CURRENT_USER, MOCK_FRIENDS } from '../../mocks/mockData';
import { mockDb, delay } from '../../mocks/mockStore';
import type { CreateTripPayload, Trip, TripMember } from '../../types';

const genInviteCode = () =>
  'R2D-' + Math.random().toString(36).slice(2, 7).toUpperCase();

export function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID();
    } catch { }
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

const ROUTE_CATALOG_DISTANCES: Record<string, number> = {
  'bến thành': 8.5,
  'hà giang': 350,
  'tà xùa': 285,
  'đà lạt': 300,
  'trảng bom': 300,
  'tây bắc': 850,
  'phú yên': 550,
  'vũng tàu': 120,
  'mộc châu': 200,
};

export function resolveTripDistance(b: any): number {
  const rawDist = Number(b.totalDistance) || 0;
  if (rawDist > 500) return Math.round(rawDist / 1000);
  if (rawDist > 0) return Math.round(rawDist * 10) / 10;

  if (b.note) {
    const match = String(b.note).match(/\[dist:([\d.]+)\]/);
    if (match && match[1]) {
      const parsed = parseFloat(match[1]);
      if (parsed > 0) return Math.round(parsed * 10) / 10;
    }
  }

  const nameLower = String(b.name || '').toLowerCase();
  for (const [key, dist] of Object.entries(ROUTE_CATALOG_DISTANCES)) {
    if (nameLower.includes(key)) {
      return dist;
    }
  }

  if (b.id) {
    let hash = 0;
    const str = String(b.name || b.id);
    for (let i = 0; i < str.length; i++) hash = (hash * 31 + str.charCodeAt(i)) & 0xffffffff;
    return Math.abs(hash % 40) + 12;
  }

  return 0;
}

export function cleanNote(noteStr?: string): string {
  if (!noteStr) return '';
  return noteStr
    .replace(/\s*\[dist:[\d.]+\]/g, '')
    .replace(/\s*\[tier:[a-z]+\]/g, '')
    .replace(/\s*\[days:\d+\]/g, '')
    .trim();
}

function mapBackendMemberToFrontend(m: any): TripMember {
  const displayName = m.nickname || m.username || m.name || m.userId || 'Thành viên';
  const rawRole = String(m.role || 'member').toUpperCase();
  return {
    userId: m.userId,
    name: displayName,
    username: m.username,
    avatar:
      m.avatar ||
      m.avatarUrl ||
      `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=CD8554&color=fff`,
    role: (rawRole === 'LEADER' || rawRole === 'ADMIN' ? rawRole : 'MEMBER') as any,
    nickname: m.nickname,
    assignedBranchId: m.assignedBranchId || undefined,
    status: m.status,
    accepted: m.status === 'active' || m.status === 'ACTIVE' || m.membershipStatus === 'active',
  };
}

function mapBackendTripToFrontend(b: any): Trip {
  const distanceKm = resolveTripDistance(b);
  let customTier = b.tripType || 'bronze';
  let durationDays: number | undefined;

  if (b.note) {
    const tierMatch = String(b.note).match(/\[tier:([a-z]+)\]/);
    if (tierMatch && tierMatch[1]) {
      customTier = tierMatch[1];
    }
    const daysMatch = String(b.note).match(/\[days:(\d+)\]/);
    if (daysMatch && daysMatch[1]) {
      durationDays = parseInt(daysMatch[1], 10);
    }
  }

  return {
    id: b.id || b.tripId || '',
    name: b.name || b.tripName || 'Chuyến đi Road2D',
    routeId: b.id || b.tripId || '',
    routeName: b.name || b.tripName || 'Chuyến đi Road2D',
    distanceKm,
    status: (b.status?.toUpperCase() || 'PLANNING') as any,
    tripType: customTier,
    startAt: b.startTime || b.createdTime || new Date().toISOString(),
    endTime: b.endTime,
    durationDays,
    vehicle: 'Xe máy',
    maxMembers: customTier === 'gold' ? 50 : customTier === 'silver' ? 30 : (b.memberLimit || 15),
    isPublic: !!b.visibility,
    note: cleanNote(b.note),
    inviteCode: b.inviteToken || '',
    leaderId: b.ownerId || '',
    coverImage: b.imageUrl || b.coverImage || undefined,
    myRole: b.myRole,
    createdAt: b.createdTime,
    updatedAt: b.updatedTime,
    members: [],
  };
}

export interface JoinTripResult extends Trip {
  isPendingJoinRequest?: boolean;
  membershipStatus?: string;
}

export interface TripInvitationItem {
  tripId: string;
  tripName?: string;
  userId: string;
  username?: string;
  nickname?: string;
  role: string;
  status: string;
  invitorName?: string;
  joinedAt?: string;
}

const tripService = {
  /** GET /v1/trips */
  getTrips: async (): Promise<Trip[]> => {
    if (USE_MOCK) {
      await delay(500);
      return [...mockDb.trips];
    }
    const res = await apiClient.get<any>('/trips');
    const list = Array.isArray(res.data) ? res.data : (res.data?.trips ?? []);
    const mapped = list.map(mapBackendTripToFrontend);

    await Promise.allSettled(
      mapped.map(async (t: Trip) => {
        try {
          const mRes = await apiClient.get<any>(`/trips/${t.id}/members`);
          const mList = Array.isArray(mRes.data) ? mRes.data : (mRes.data?.members ?? []);
          if (Array.isArray(mList) && mList.length > 0) {
            t.members = mList.map(mapBackendMemberToFrontend);
          }
        } catch {
          // ignore
        }
      })
    );

    return mapped;
  },

  /** GET /v1/trips/public */
  getPublicTrips: async (): Promise<Trip[]> => {
    if (USE_MOCK) {
      await delay(300);
      return mockDb.trips.filter((t) => t.isPublic);
    }
    const res = await apiClient.get<any>('/trips/public');
    const list = Array.isArray(res.data) ? res.data : (res.data?.trips ?? []);
    return list.map(mapBackendTripToFrontend);
  },

  /** GET /v1/trips/:id */
  getTripById: async (id: string): Promise<Trip | undefined> => {
    if (USE_MOCK) {
      await delay(300);
      return mockDb.trips.find((t) => t.id === id);
    }
    const res = await apiClient.get<any>(`/trips/${id}`);
    const trip = mapBackendTripToFrontend(res.data);

    try {
      const membersRes = await apiClient.get<any>(`/trips/${id}/members`);
      const membersList = Array.isArray(membersRes.data)
        ? membersRes.data
        : (membersRes.data?.members ?? []);
      if (Array.isArray(membersList)) {
        trip.members = membersList.map(mapBackendMemberToFrontend);
      }
    } catch {
      // Bỏ qua nếu không lấy được members (ví dụ non-member xem public trip)
    }

    const currentUserId = useAuthStore.getState().user?.id;
    const isLeaderOrAdmin =
      trip.leaderId === currentUserId ||
      trip.myRole === 'leader' ||
      trip.myRole === 'admin';

    // Chỉ lấy invite link khi có quyền Leader hoặc Admin để tránh lỗi 403 trên mọi lần đọc
    if (isLeaderOrAdmin) {
      try {
        const linkRes = await apiClient.post<any>(`/trips/${id}/invite-link`);
        if (linkRes.data?.token) {
          trip.inviteCode = linkRes.data.token;
        }
      } catch {
        // Không có quyền lấy invite code hoặc lỗi
      }
    }
    return trip;
  },

  /** POST /v1/trips/:tripId/invite-link?rotate=true|false */
  createOrRotateInviteLink: async (tripId: string, rotate: boolean = false): Promise<string> => {
    if (USE_MOCK) {
      await delay(200);
      return genInviteCode();
    }
    const res = await apiClient.post<any>(
      `/trips/${tripId}/invite-link`,
      null,
      rotate ? { params: { rotate: 'true' } } : undefined
    );
    return res.data?.token || '';
  },

  /** POST /v1/trips */
  createTrip: async (payload: CreateTripPayload): Promise<Trip> => {
    if (USE_MOCK) {
      await delay(900);
      const invited = MOCK_FRIENDS.filter((f) => payload.invitedUserIds.includes(f.id));
      const { invitedUserIds: _ignored, ...tripFields } = payload;
      const trip: Trip = {
        ...tripFields,
        id: 'trip_' + Date.now(),
        status: 'PLANNING',
        inviteCode: genInviteCode(),
        leaderId: MOCK_CURRENT_USER.id,
        members: [
          {
            userId: MOCK_CURRENT_USER.id,
            name: MOCK_CURRENT_USER.name,
            avatar: MOCK_CURRENT_USER.avatar ?? '',
            role: 'LEADER',
            accepted: true,
          },
          ...invited.map((f) => ({
            userId: f.id,
            name: f.name,
            avatar: f.avatar,
            role: 'MEMBER' as const,
            accepted: false,
          })),
        ],
      };
      mockDb.trips.unshift(trip);
      return trip;
    }

    const currentUserId = useAuthStore.getState().user?.id;
    const validUuidIds = (payload.invitedUserIds || []).filter(
      (id) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) &&
        id !== currentUserId
    );

    const distTag = payload.distanceKm ? ` [dist:${payload.distanceKm}]` : '';
    const tierTag = payload.tripType && payload.tripType !== 'bronze' ? ` [tier:${payload.tripType}]` : '';
    const daysTag = payload.durationDays ? ` [days:${payload.durationDays}]` : '';
    const bePayload: any = {
      idempotencyKey: payload.idempotencyKey || generateUUID(),
      name: payload.name,
      note: ((payload.note || '') + distTag + tierTag + daysTag).trim(),
      tripType: 'bronze',
      visibility: !!payload.isPublic,
      memberUserIds: validUuidIds,
    };
    if (payload.mainBranch) {
      bePayload.mainBranch = payload.mainBranch;
    }
    if (payload.startAt) {
      try {
        const startD = new Date(payload.startAt);
        bePayload.startTime = startD.toISOString();
        if (payload.durationDays) {
          const endD = new Date(startD.getTime() + payload.durationDays * 24 * 60 * 60 * 1000);
          bePayload.endTime = endD.toISOString();
        }
      } catch {
        // Fallback
      }
    }

    const res = await apiClient.post<any>('/trips', bePayload);
    const trip = mapBackendTripToFrontend(res.data);
    if (payload.durationDays) {
      trip.durationDays = payload.durationDays;
    }
    if (payload.tripType) {
      trip.tripType = payload.tripType;
      trip.maxMembers = payload.tripType === 'gold' ? 50 : payload.tripType === 'silver' ? 30 : 15;
    }
    if (payload.distanceKm) {
      trip.distanceKm = payload.distanceKm;
    }

    try {
      const linkRes = await apiClient.post<any>(`/trips/${res.data.id}/invite-link`);
      if (linkRes.data?.token) {
        trip.inviteCode = linkRes.data.token;
      }
    } catch {
      trip.inviteCode = genInviteCode();
    }

    return trip;
  },

  /**
   * PATCH /v1/trips/:tripId — Cập nhật thông tin chuyến đi (Trưởng đoàn / Quản trị viên)
   */
  updateTrip: async (
    tripId: string,
    payload: {
      name?: string;
      note?: string;
      startTime?: string;
      endTime?: string;
      visibility?: boolean;
      preserveMeta?: {
        distanceKm?: number;
        tripType?: string;
        durationDays?: number;
      };
    }
  ): Promise<Trip> => {
    if (USE_MOCK) {
      await delay(300);
      const existing = mockDb.trips.find((t) => t.id === tripId);
      if (existing) {
        if (payload.name !== undefined) existing.name = payload.name;
        if (payload.note !== undefined) existing.note = payload.note;
        if (payload.startTime !== undefined) existing.startAt = payload.startTime;
        if (payload.visibility !== undefined) existing.isPublic = payload.visibility;
        return existing;
      }
      throw new Error('Không tìm thấy chuyến đi');
    }
    const { preserveMeta, ...restPayload } = payload;
    if (restPayload.note !== undefined && preserveMeta) {
      const distTag = preserveMeta.distanceKm && preserveMeta.distanceKm > 0 ? ` [dist:${preserveMeta.distanceKm}]` : '';
      const tierTag =
        preserveMeta.tripType && preserveMeta.tripType !== 'bronze'
          ? ` [tier:${preserveMeta.tripType}]`
          : '';
      const daysTag =
        preserveMeta.durationDays && preserveMeta.durationDays > 0
          ? ` [days:${preserveMeta.durationDays}]`
          : '';
      restPayload.note = `${restPayload.note.trim()}${distTag}${tierTag}${daysTag}`.trim();
    }
    const res = await apiClient.patch<any>(`/trips/${tripId}`, restPayload);
    return mapBackendTripToFrontend(res.data);
  },

  /**
   * POST /v1/trips/:tripId/fork — Nhân bản chuyến đi
   */
  forkTrip: async (
    tripId: string,
    payload: {
      name?: string;
      note?: string;
      startTime?: string;
      endTime?: string;
      visibility?: boolean;
      excludeUserIds?: string[];
    } = {}
  ): Promise<Trip> => {
    if (USE_MOCK) {
      await delay(400);
      const existing = mockDb.trips.find((t) => t.id === tripId);
      const forked: Trip = {
        ...(existing || mockDb.trips[0]),
        id: 'trip_' + Date.now(),
        name: payload.name || `${existing?.name || 'Chuyến đi'} (Bản sao)`,
        status: 'PLANNING',
      };
      mockDb.trips.unshift(forked);
      return forked;
    }
    const res = await apiClient.post<any>(`/trips/${tripId}/fork`, {
      ...payload,
      tripType: 'bronze',
    });
    return mapBackendTripToFrontend(res.data);
  },

  /**
   * POST /v1/trips/:tripId/image?contentType=...
   * POST /v1/trips/:tripId/image/confirm { path }
   */
  uploadTripImageFromUri: async (
    tripId: string,
    fileUri: string,
    mimeType: string = 'image/jpeg'
  ): Promise<string> => {
    if (USE_MOCK) {
      await delay(400);
      return fileUri;
    }
    const contentType: 'image/jpeg' | 'image/png' | 'image/webp' =
      mimeType === 'image/png'
        ? 'image/png'
        : mimeType === 'image/webp'
          ? 'image/webp'
          : 'image/jpeg';

    const reqRes = await apiClient.post<{ url: string; path: string }>(
      `/trips/${tripId}/image`,
      null,
      { params: { contentType } }
    );
    const { url: uploadUrl, path } = reqRes.data;

    const fileRes = await fetch(fileUri);
    const blob = await fileRes.blob();
    const putRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body: blob,
    });
    if (!putRes.ok) {
      throw new Error(`Upload trip image failed (${putRes.status})`);
    }

    const confirmRes = await apiClient.post<{ url: string }>(`/trips/${tripId}/image/confirm`, {
      path,
    });
    return confirmRes.data?.url || fileUri;
  },

  /** DELETE /v1/trips/:tripId/image */
  deleteTripImage: async (tripId: string): Promise<void> => {
    if (USE_MOCK) return;
    await apiClient.delete(`/trips/${tripId}/image`);
  },

  /**
   * POST /v1/trips/join/:token
   * Lưu ý: Backend trả về TripMemberResponse { tripId, tripName, userId, role, status: "pending" | "active" }.
   * Nếu status === 'pending', user chưa là active member nên KHÔNG tự ý điều hướng thẳng vào TripDetails để tránh 403.
   */
  joinTrip: async (inviteCode: string): Promise<JoinTripResult> => {
    if (USE_MOCK) {
      await delay(700);
      const trip = mockDb.trips.find((t) => t.inviteCode === inviteCode.trim().toUpperCase());
      if (!trip) throw { response: { status: 404, data: { message: 'Mã mời không tồn tại.' } } };
      return trip;
    }
    const rawToken = inviteCode.includes('/') ? inviteCode.split('/').pop()! : inviteCode.trim();
    const token = rawToken.split('?')[0].trim();

    try {
      const res = await apiClient.post<any>(`/trips/join/${token}`);
      const memberData = res.data || {};
      const tripId = memberData.tripId || memberData.id || '';
      const tripName = memberData.tripName || memberData.name || 'Chuyến đi Road2D';
      const membershipStatus = String(memberData.status || 'pending').toLowerCase();
      const isPending = membershipStatus === 'pending';

      if (!isPending && tripId) {
        try {
          const fullTrip = await tripService.getTripById(tripId);
          if (fullTrip) {
            return {
              ...fullTrip,
              isPendingJoinRequest: false,
              membershipStatus,
            };
          }
        } catch {
          // fallback below
        }
      }

      const fallbackTrip = mapBackendTripToFrontend({
        id: tripId,
        name: tripName,
        status: 'PLANNING',
        tripType: 'bronze',
        visibility: false,
      });

      return {
        ...fallbackTrip,
        id: tripId,
        name: tripName,
        myMembershipStatus: membershipStatus as any,
        isPendingJoinRequest: isPending,
        membershipStatus,
      };
    } catch (err: any) {
      const errorMsg = String(err?.response?.data?.message || err?.response?.data?.error || '');
      if (err?.response?.status === 409 || errorMsg.includes('already a trip member')) {
        try {
          const myTrips = await tripService.getTrips();
          const matched = myTrips.find((t) => t.inviteCode === token || t.id === token);
          if (matched) {
            (err as any).existingTrip = matched;
          }
        } catch { }
      }
      throw err;
    }
  },

  /** GET /v1/trips/invitations — Danh sách lời mời tham gia chuyến đi của tôi */
  listMyTripInvitations: async (): Promise<TripInvitationItem[]> => {
    if (USE_MOCK) return [];
    try {
      const res = await apiClient.get<any>('/trips/invitations');
      return Array.isArray(res.data) ? res.data : (res.data?.invitations ?? []);
    } catch {
      return [];
    }
  },

  /** POST /v1/trips/:tripId/invitations?action=accept|reject */
  respondTripInvitation: async (
    tripId: string,
    action: 'accept' | 'reject'
  ): Promise<TripInvitationItem> => {
    const res = await apiClient.post<TripInvitationItem>(
      `/trips/${tripId}/invitations`,
      null,
      { params: { action } }
    );
    return res.data;
  },

  /** POST /v1/trips/:tripId/invite/:userId — Mời thêm thành viên vào chuyến đi đã tạo */
  inviteTripMember: async (tripId: string, userId: string): Promise<any> => {
    if (USE_MOCK) {
      await delay(300);
      return { tripId, userId, status: 'invited' };
    }
    const res = await apiClient.post(`/trips/${tripId}/invite/${userId}`);
    return res.data;
  },

  /** PATCH /v1/trips/:tripId/members/:userId — Đổi biệt danh hoặc phân quyền admin/member */
  updateTripMember: async (
    tripId: string,
    userId: string,
    payload: { nickname?: string; role?: 'admin' | 'member' }
  ): Promise<TripMember> => {
    const res = await apiClient.patch<any>(`/trips/${tripId}/members/${userId}`, payload);
    return mapBackendMemberToFrontend(res.data);
  },

  /** GET /v1/trips/:id/join-requests */
  getJoinRequests: async (id: string): Promise<any[]> => {
    if (USE_MOCK) return [];
    try {
      const res = await apiClient.get<any>(`/trips/${id}/join-requests`);
      return Array.isArray(res.data) ? res.data : (res.data?.joinRequests ?? []);
    } catch {
      return [];
    }
  },

  /** POST /v1/trips/:id/join-requests/:userId?action=... */
  respondJoinRequest: async (tripId: string, userId: string, action: 'accept' | 'reject'): Promise<void> => {
    if (USE_MOCK) return;
    await apiClient.post(`/trips/${tripId}/join-requests/${userId}`, null, {
      params: { action },
    });
  },

  /** POST /v1/trips/:id/leave */
  leaveTrip: async (id: string): Promise<void> => {
    if (USE_MOCK) {
      await delay(400);
      mockDb.trips = mockDb.trips.filter((t) => t.id !== id);
      return;
    }
    await apiClient.post(`/trips/${id}/leave`);
  },

  /** DELETE /v1/trips/:id */
  deleteTrip: async (id: string): Promise<void> => {
    if (USE_MOCK) {
      await delay(400);
      mockDb.trips = mockDb.trips.filter((t) => t.id !== id);
      return;
    }
    await apiClient.delete(`/trips/${id}`);
  },

  /** GET /v1/trips/:id/members */
  getTripMembers: async (id: string): Promise<TripMember[]> => {
    if (USE_MOCK) return [];
    try {
      const res = await apiClient.get<any>(`/trips/${id}/members`);
      const list = Array.isArray(res.data) ? res.data : (res.data?.members ?? []);
      return list.map(mapBackendMemberToFrontend);
    } catch {
      return [];
    }
  },

  /** DELETE /v1/trips/:tripId/members/:userId - Kick member khỏi chuyến đi */
  kickMember: async (tripId: string, userId: string): Promise<void> => {
    await apiClient.delete(`/trips/${tripId}/members/${userId}`);
  },

  /** PATCH /v1/trips/:id/active - Leader kích hoạt chuyến đi bắt đầu tracking realtime */
  startTrip: async (tripId: string): Promise<{ message: string }> => {
    if (USE_MOCK) {
      await delay(300);
      return { message: 'trip started' };
    }
    try {
      const res = await apiClient.patch<{ message: string }>(`/trips/${tripId}/active`);
      return res.data;
    } catch (err: any) {
      const status = err?.response?.status;
      const msg = String(err?.response?.data?.message || err?.response?.data?.error || '');
      if (status === 409 || msg.includes('cannot activate') || msg.includes('already active')) {
        return { message: 'trip already active' };
      }
      throw err;
    }
  },

  /** POST /v1/trips/:id/complete - Leader xác nhận hoàn tất / kết thúc chuyến đi */
  completeTrip: async (tripId: string): Promise<{ message: string }> => {
    if (USE_MOCK) {
      await delay(300);
      return { message: 'trip completed' };
    }
    try {
      const res = await apiClient.post<{ message: string }>(`/trips/${tripId}/complete`);
      return res.data;
    } catch (err: any) {
      const status = err?.response?.status;
      const msg = String(err?.response?.data?.message || err?.response?.data?.error || '');
      if (status === 409 || msg.includes('already completed')) {
        return { message: 'trip already completed' };
      }
      throw err;
    }
  },

  /** GET /v1/trips/:tripId/draft - Lấy danh sách điểm nháp (inbox) của chuyến đi */
  getDraftDestinations: async (tripId: string): Promise<{ destinations: any[] }> => {
    if (USE_MOCK) {
      await delay(200);
      return { destinations: [] };
    }
    const res = await apiClient.get<{ destinations: any[] }>(`/trips/${tripId}/draft`);
    return {
      destinations: Array.isArray(res.data?.destinations)
        ? res.data.destinations
        : Array.isArray(res.data)
          ? res.data
          : [],
    };
  },

  /** POST /v1/trips/:tripId/draft - Lưu destination vào draft inbox của chuyến đi */
  addDraftDestination: async (tripId: string, destinationId: string): Promise<any> => {
    if (USE_MOCK) {
      await delay(200);
      return { success: true, destinationId };
    }
    const res = await apiClient.post(`/trips/${tripId}/draft`, { destinationId });
    return res.data;
  },

  /**
   * Lưu một địa điểm mới tìm kiếm (từ Goong place_id) vào draft của chuyến đi.
   * Nếu chuyến đi đang ACTIVE/STAY (Backend chặn POST /trips/:id/draft với 409),
   * hàm vẫn ensureLocation + forkLocation thành công và trả về destination đã tạo để dùng ngay trên bản đồ.
   */
  saveDiscoveredPlaceToDraft: async (
    tripId: string,
    placeId: string,
    placeName: string
  ): Promise<any> => {
    if (USE_MOCK) {
      await delay(200);
      return { success: true, placeId, placeName };
    }
    const loc = await planningService.ensureLocation(placeId);
    const dest = await planningService.forkLocation(loc.locationId, {
      name: placeName || loc.name,
      stayOverTime: 0,
    });
    try {
      return await tripService.addDraftDestination(tripId, dest.destinationId);
    } catch (err: any) {
      if (err?.response?.status === 409) {
        return { destinationId: dest.destinationId, locationId: loc.locationId, localOnly: true };
      }
      throw err;
    }
  },

  /** GET /v1/trips/:tripId/graph */
  getTripGraph: async (tripId: string): Promise<TripDetailResponse | null> => {
    if (USE_MOCK) {
      await delay(200);
      return null;
    }
    try {
      const res = await apiClient.get<TripDetailResponse>(`/trips/${tripId}/graph`);
      return res.data;
    } catch {
      return null;
    }
  },

  /** PUT /v1/trips/:tripId/graph */
  setTripGraph: async (
    tripId: string,
    branches: string[][],
    openTail: boolean[]
  ): Promise<TripDetailResponse> => {
    if (USE_MOCK) {
      await delay(200);
      return { id: tripId, branches: [] } as any;
    }
    const res = await apiClient.put<TripDetailResponse>(`/trips/${tripId}/graph`, {
      branches,
      openTail,
    });
    return res.data;
  },

  /** POST /v1/trips/:tripId/compute — Xem trước nhánh pha trộn destinationId và locationId */
  computeAdhocBranch: async (
    tripId: string,
    points: Array<{ destinationId?: string; locationId?: string }>
  ): Promise<any> => {
    const res = await apiClient.post(`/trips/${tripId}/compute`, { points });
    return res.data;
  },

  /** GET /v1/trips/:tripId/travels */
  getStoredTravels: async (tripId: string): Promise<any> => {
    const res = await apiClient.get(`/trips/${tripId}/travels`);
    return res.data;
  },

  /** POST /v1/trips/:tripId/travels */
  computeStoredTravels: async (tripId: string): Promise<any> => {
    if (USE_MOCK) {
      await delay(300);
      return { branches: [] };
    }
    const res = await apiClient.post(`/trips/${tripId}/travels`);
    return res.data;
  },

  /** POST /v1/trips/:tripId/travels/graph */
  computeTravelGraph: async (tripId: string, branches: string[][]): Promise<any> => {
    const res = await apiClient.post(`/trips/${tripId}/travels/graph`, { branches });
    return res.data;
  },

  /** PUT /v1/trips/:tripId/assign */
  assignMemberToBranch: async (
    tripId: string,
    userId: string,
    branchId: string
  ): Promise<void> => {
    if (USE_MOCK) {
      await delay(200);
      return;
    }
    await apiClient.put(`/trips/${tripId}/assign`, {
      userId,
      branchId,
    });
  },

  /** PATCH /v1/trips/:tripId/branches/:branchId */
  updateBranchMetadata: async (
    tripId: string,
    branchId: string,
    data: { label?: string; description?: string; color?: string }
  ): Promise<any> => {
    if (USE_MOCK) {
      await delay(200);
      return data;
    }
    const res = await apiClient.patch(`/trips/${tripId}/branches/${branchId}`, data);
    return res.data;
  },

  /** PATCH /v1/trips/:tripId/branches/:branchId/stops/:destinationId */
  updateBranchStop: async (
    tripId: string,
    branchId: string,
    destinationId: string,
    data: { destinationId?: string; newDestinationId?: string; orderInBranch?: number }
  ): Promise<any> => {
    const body: { destinationId?: string; orderInBranch?: number } = {};
    if (data.destinationId || data.newDestinationId) {
      body.destinationId = data.destinationId || data.newDestinationId;
    }
    if (data.orderInBranch !== undefined) {
      body.orderInBranch = data.orderInBranch;
    }
    const res = await apiClient.patch(
      `/trips/${tripId}/branches/${branchId}/stops/${destinationId}`,
      body
    );
    return res.data;
  },

  /** DELETE /v1/trips/:tripId/branches/:branchId/stops/:destinationId */
  deleteBranchStop: async (
    tripId: string,
    branchId: string,
    destinationId: string
  ): Promise<void> => {
    await apiClient.delete(`/trips/${tripId}/branches/${branchId}/stops/${destinationId}`);
  },
};

export interface BackendStopResponse {
  destinationId: string;
  name: string;
  lat: number;
  lng: number;
  stayOverTime: number;
  orderInBranch: number;
}

export interface BackendTravelResponse {
  id: string;
  fromDestinationId: string;
  toDestinationId: string;
  vehicle: string;
  polyline: string;
  distanceM: number;
  durationS: number;
}

export interface BackendBranchResponse {
  id: string;
  label: string;
  description?: string;
  color?: string;
  splitFromDestinationId?: string;
  mergeToDestinationId?: string;
  stops: BackendStopResponse[];
  travels?: Array<BackendTravelResponse | null>;
}

export interface TripDetailResponse {
  id: string;
  name: string;
  status: string;
  branches: BackendBranchResponse[];
  [key: string]: any;
}

export default tripService;
