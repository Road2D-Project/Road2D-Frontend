/**
 * tripService.ts — API chuyến đi khớp với Road2D-Backend (module/trip/controller/TripController.go).
 */
import apiClient from './index';
import planningService from './planningService';
import { runtimeInviteLinkCache } from '../storage/runtimeCache';
import {
  MAX_IMAGE_BYTES,
  PresignedUploadTarget,
  putBlobToPresignedUrl,
  readLocalMediaBlob,
} from './assetService';
import { useAuthStore } from '../../store/useAuthStore';
import { getTripErrorMessage } from '../../utils/tripError';
import { decodeHtmlEntities, decodeOptionalHtmlEntities } from '../../utils/htmlEntities';
import { isSameId } from '../../utils/idUtils';
import type {
  BackendTripMemberResponse,
  BackendTripResponse,
  CreateTripPayload,
  MembershipStatus,
  Trip,
  TripMember,
  TripRole,
  TripStatus,
  TripType,
} from '../../types';

/** Bộ nhớ đệm token mời theo phiên làm việc (tự xoá khi đăng xuất qua clearRuntimeCache) */
const inviteLinkCache = runtimeInviteLinkCache;

const HEX_COLOR_REGEX = /^$|^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/;

export function isValidBranchHexColor(color: string): boolean {
  return HEX_COLOR_REGEX.test(color.trim());
}

export function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID();
    } catch {
      // Fallback bên dưới
    }
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

interface RawBackendTrip extends Partial<BackendTripResponse> {
  tripId?: string;
  tripName?: string;
  coverImage?: string;
  inviteToken?: string;
  memberCount?: number;
  members?: RawBackendMember[];
}

interface RawBackendMember extends Partial<BackendTripMemberResponse> {
  name?: string;
  avatar?: string;
  avatarUrl?: string;
  membershipStatus?: MembershipStatus;
}

export async function assignUnassignedMembersToBranch(
  tripId: string,
  branchId: string,
  members: Array<{
    userId?: string;
    id?: string;
    assignedBranchId?: string | null;
    status?: string;
  }>,
  validBranchIds?: Set<string>
): Promise<{ assignedCount: number; failedIds: string[] }> {
  const cleanBranchId = normalizeOptionalUuid(branchId);
  if (!tripId || !cleanBranchId || !Array.isArray(members) || members.length === 0) {
    return { assignedCount: 0, failedIds: [] };
  }

  const normalizedValidSet = validBranchIds
    ? new Set(Array.from(validBranchIds).map((id) => id.trim().toLowerCase()))
    : null;

  const targets = members
    .filter((m) => {
      const uid = normalizeOptionalUuid(m.userId || m.id);
      if (!uid) return false;
      const st = String(m.status || 'active').toLowerCase();
      if (st !== 'active') return false;
      const assigned = normalizeOptionalUuid(m.assignedBranchId);
      if (!assigned) return true;
      if (normalizedValidSet && !normalizedValidSet.has(assigned.toLowerCase())) return true;
      return false;
    })
    .map((m) => (m.userId || m.id)!.trim());

  const uniqueTargets = Array.from(new Set(targets));
  if (uniqueTargets.length === 0) {
    return { assignedCount: 0, failedIds: [] };
  }

  const results = await Promise.allSettled(
    uniqueTargets.map((userId) => tripService.assignMemberToBranch(tripId, userId, cleanBranchId))
  );

  let assignedCount = 0;
  const failedIds: string[] = [];
  results.forEach((r, idx) => {
    if (r.status === 'fulfilled') {
      assignedCount += 1;
    } else {
      failedIds.push(uniqueTargets[idx]);
    }
  });
  return { assignedCount, failedIds };
}

export function resolveTripDistance(b: RawBackendTrip): number {
  const rawDist = Number(b.totalDistance) || 0;
  if (rawDist > 0) {
    // Backend route.LoadDistances always returns meters.
    return Math.round((rawDist / 1000) * 10) / 10;
  }

  if (b.note) {
    const match = String(b.note).match(/\[dist:([\d.]+)\]/);
    if (match && match[1]) {
      const parsed = parseFloat(match[1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.round(parsed * 10) / 10;
      }
    }
  }

  return 0;
}

export function cleanNote(noteStr?: string): string {
  if (!noteStr) return '';
  return noteStr
    .replace(/\s*\[dist:[\d.]+\]/g, '')
    .replace(/\s*\[tier:[a-z]+\]/gi, '')
    .replace(/\s*\[days:\d+\]/g, '')
    .trim();
}

const NIL_UUID = '00000000-0000-0000-0000-000000000000';

function normalizeOptionalUuid(value?: string | null): string | undefined {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed || trimmed === NIL_UUID) {
    return undefined;
  }
  return trimmed;
}

function mapBackendMemberToFrontend(m: RawBackendMember): TripMember {
  const displayName = decodeHtmlEntities(
    m.nickname || m.username || m.name || m.userId || 'Thành viên'
  );
  const rawRole = String(m.role || 'member').toUpperCase();
  const role: TripRole =
    rawRole === 'LEADER' ? 'LEADER' : 'MEMBER';
  return {
    userId: m.userId || '',
    name: displayName,
    username: decodeOptionalHtmlEntities(m.username),
    avatar: m.avatarUrl || m.avatar || '',
    role,
    nickname: decodeOptionalHtmlEntities(m.nickname),
    assignedBranchId: normalizeOptionalUuid(m.assignedBranchId),
    status: m.status,
    accepted:
      m.status === 'active' ||
      String(m.status || '').toUpperCase() === 'ACTIVE' ||
      m.membershipStatus === 'active',
  };
}

function mapBackendTripToFrontend(b: RawBackendTrip): Trip {
  const tripId = b.id || b.tripId || '';
  const distanceKm = resolveTripDistance(b);
  const backendTripType: TripType = b.tripType || 'bronze';
  const backendMemberLimit = Number(b.memberLimit) > 0 ? Number(b.memberLimit) : 15;

  let durationDays: number | undefined;
  if (b.note) {
    const daysMatch = String(b.note).match(/\[days:(\d+)\]/);
    if (daysMatch && daysMatch[1]) {
      durationDays = parseInt(daysMatch[1], 10);
    }
  }

  const mappedMembers = Array.isArray(b.members)
    ? b.members.map(mapBackendMemberToFrontend)
    : [];
  const currentMembers =
    mappedMembers.length > 0
      ? mappedMembers.length
      : typeof b.activeMemberCount === 'number' && b.activeMemberCount >= 0
        ? b.activeMemberCount
        : typeof b.memberCount === 'number' && b.memberCount > 0
          ? b.memberCount
          : undefined;

  const viewerEndpoints: Array<{
    lat: number;
    lng: number;
    name?: string;
    id?: string;
  }> = [];
  if (b.origin) {
    viewerEndpoints.push({
      id: b.origin.destinationId,
      name: decodeHtmlEntities(b.origin.name || 'Điểm xuất phát'),
      lat: b.origin.lat,
      lng: b.origin.lng,
    });
  }
  if (
    b.destination &&
    (!b.origin || b.destination.destinationId !== b.origin.destinationId)
  ) {
    viewerEndpoints.push({
      id: b.destination.destinationId,
      name: decodeHtmlEntities(b.destination.name || 'Điểm đến'),
      lat: b.destination.lat,
      lng: b.destination.lng,
    });
  }

  const cachedInvite = tripId ? inviteLinkCache.get(tripId) : undefined;
  const decodedTripName = decodeHtmlEntities(b.name || b.tripName || 'Chuyến đi Road2D');
  const cleanedNote = cleanNote(b.note);

  return {
    id: tripId,
    name: decodedTripName,
    routeId: tripId,
    routeName: decodedTripName,
    distanceKm,
    status: (b.status?.toUpperCase() || 'PLANNING') as TripStatus,
    tripType: backendTripType,
    startAt: b.startTime || b.createdTime || new Date().toISOString(),
    endTime: b.endTime,
    durationDays,
    vehicle: 'Xe máy',
    maxMembers: backendMemberLimit,
    currentMembers,
    activeMemberCount: typeof b.activeMemberCount === 'number' ? b.activeMemberCount : undefined,
    canRequestJoin: typeof b.canRequestJoin === 'boolean' ? b.canRequestJoin : undefined,
    origin: b.origin
      ? { ...b.origin, name: decodeHtmlEntities(b.origin.name || '') }
      : b.origin ?? undefined,
    destination: b.destination
      ? { ...b.destination, name: decodeHtmlEntities(b.destination.name || '') }
      : b.destination ?? undefined,
    isPublic: !!b.visibility,
    note: cleanedNote ? decodeHtmlEntities(cleanedNote) : '',
    inviteCode: b.inviteToken || cachedInvite || '',
    leaderId: b.ownerId || '',
    coverImage: b.imageUrl || b.coverImage || undefined,
    hidden: Boolean(b.hidden),
    timePhase: b.timePhase ?? null,
    myRole: b.myRole,
    myMembershipStatus: b.myMembershipStatus ?? undefined,
    createdAt: b.createdTime,
    updatedAt: b.updatedTime,
    members: mappedMembers,
    waypoints: viewerEndpoints.length > 0 ? viewerEndpoints : undefined,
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
  avatarUrl?: string;
  role: string;
  status: string;
  invitorName?: string;
  joinedAt?: string;
}

export interface TripJoinRequestItem {
  tripId?: string;
  userId: string;
  username?: string;
  nickname?: string;
  avatarUrl?: string;
  role?: string;
  status?: string;
  joinedAt?: string;
  message?: string;
}

export interface InviteTripMemberResponse {
  tripId: string;
  tripName?: string;
  userId: string;
  username?: string;
  nickname?: string;
  role?: string;
  status: string;
}

export interface DraftDestinationsResult {
  id?: string;
  description?: string;
  color?: string;
  destinations: BackendStopResponse[];
}

export interface SaveDraftPlaceResult {
  saved: boolean;
  alreadyExists?: boolean;
  error?: string;
  destinationId?: string;
  locationId?: string;
  /** @deprecated Giữ tương thích ngược cho caller cũ; ưu tiên kiểm tra `saved` và `error` */
  localOnly?: boolean;
}

export interface BranchMetadataResponse {
  id: string;
  label: string;
  description: string;
  color: string;
  isDraft: boolean;
}

export interface StoredTravelsResponse {
  branches: BackendTravelResponse[][];
}

export interface ComputeBranchLegResponse {
  from: { name: string; destinationId?: string; locationId?: string; stayOverTime: number };
  to: { name: string; destinationId?: string; locationId?: string; stayOverTime: number };
  vehicle: string;
  polyline: string;
  distanceM: number;
  durationS: number;
}

export interface ComputeBranchResponse {
  legs: ComputeBranchLegResponse[];
}

const tripService = {
  /** Lấy nhanh invite token đã cache trong phiên mà không gọi API */
  getCachedInviteLink: (tripId: string): string | undefined => inviteLinkCache.get(tripId),

  /** GET /v1/trips — Hỗ trợ query hidden (exclude|only|include), sortBy, sortOrder */
  getTrips: async (params?: {
    hidden?: 'exclude' | 'only' | 'include';
    sortBy?: 'startTime' | 'endTime' | 'createdTime' | 'updatedTime';
    sortOrder?: 'asc' | 'desc';
  }): Promise<Trip[]> => {
    const res = await apiClient.get<{ trips?: RawBackendTrip[] } | RawBackendTrip[]>(
      '/trips',
      params ? { params } : undefined
    );
    const list = Array.isArray(res.data) ? res.data : (res.data?.trips ?? []);
    return list.map(mapBackendTripToFrontend);
  },

  /** PATCH /v1/trips/:tripId/preferences — Ẩn hoặc hiện lại chuyến đi cá nhân */
  setTripHidden: async (
    tripId: string,
    hidden: boolean
  ): Promise<{ tripId: string; hidden: boolean }> => {
    const res = await apiClient.patch<{ tripId: string; hidden: boolean }>(
      `/trips/${tripId}/preferences`,
      { hidden }
    );
    return res.data;
  },

  /** GET /v1/trips/public?q=... */
  getPublicTrips: async (q?: string): Promise<Trip[]> => {
    const trimmedQ = typeof q === 'string' ? q.trim().slice(0, 256) : '';
    const res = await apiClient.get<{ trips?: RawBackendTrip[] } | RawBackendTrip[]>(
      '/trips/public',
      trimmedQ ? { params: { q: trimmedQ } } : undefined
    );
    const list = Array.isArray(res.data) ? res.data : (res.data?.trips ?? []);
    return list.map(mapBackendTripToFrontend);
  },

  /**
   * GET /v1/trips/:id
   * Không tự động mint invite link tại đây; dùng getOrCreateInviteLink(tripId) khi Leader/Admin mở QR/Invite.
   */
  getTripById: async (id: string): Promise<Trip | undefined> => {
    const res = await apiClient.get<RawBackendTrip>(`/trips/${id}`);
    const trip = mapBackendTripToFrontend(res.data);

    const isActiveMember = Boolean(
      res.data?.myRole || res.data?.myMembershipStatus === 'active'
    );
    if (isActiveMember) {
      try {
        const membersRes = await apiClient.get<
          { members?: RawBackendMember[] } | RawBackendMember[]
        >(`/trips/${id}/members`);
        const membersList = Array.isArray(membersRes.data)
          ? membersRes.data
          : (membersRes.data?.members ?? []);
        if (Array.isArray(membersList)) {
          trip.members = membersList.map(mapBackendMemberToFrontend);
          trip.currentMembers = trip.members.length;
        }
      } catch {
        // Bỏ qua nếu không thể tải danh sách thành viên
      }
    }

    return trip;
  },

  /**
   * POST /v1/trips/:tripId/invite-link (có cache trong phiên theo tripId)
   * Chỉ gọi khi Leader/Admin mở modal QR / Chia sẻ mã mời.
   */
  getOrCreateInviteLink: async (tripId: string): Promise<string> => {
    const cached = inviteLinkCache.get(tripId);
    if (cached) return cached;

    const res = await apiClient.post<{ token?: string; joinPath?: string }>(
      `/trips/${tripId}/invite-link`
    );
    const token = res.data?.token || '';
    if (token) {
      inviteLinkCache.set(tripId, token);
    }
    return token;
  },

  /** POST /v1/trips/:tripId/invite-link?rotate=true|false */
  createOrRotateInviteLink: async (tripId: string, rotate: boolean = false): Promise<string> => {
    if (!rotate) {
      return tripService.getOrCreateInviteLink(tripId);
    }
    const res = await apiClient.post<{ token?: string; joinPath?: string }>(
      `/trips/${tripId}/invite-link`,
      null,
      { params: { rotate: 'true' } }
    );
    const token = res.data?.token || '';
    if (token) {
      inviteLinkCache.set(tripId, token);
    }
    return token;
  },

  /** POST /v1/trips — Chấp nhận cả HTTP 200 (idempotent replay) và 201 (created) */
  createTrip: async (payload: CreateTripPayload): Promise<Trip> => {
    const currentUserId = useAuthStore.getState().user?.id;
    const validUuidIds = Array.from(
      new Set(
        (payload.invitedUserIds || []).filter(
          (id) =>
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) &&
            !isSameId(id, currentUserId)
        )
      )
    ).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));

    const distTag = payload.distanceKm ? ` [dist:${payload.distanceKm}]` : '';
    const daysTag = payload.durationDays ? ` [days:${payload.durationDays}]` : '';
    const bePayload: Record<string, unknown> = {
      idempotencyKey: payload.idempotencyKey || generateUUID(),
      name: payload.name,
      note: ((payload.note || '') + distTag + daysTag).trim(),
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
        if (!Number.isNaN(startD.getTime())) {
          bePayload.startTime = startD.toISOString();
          if (payload.durationDays) {
            const endD = new Date(startD.getTime() + payload.durationDays * 24 * 60 * 60 * 1000);
            bePayload.endTime = endD.toISOString();
          }
        }
      } catch {
        // Bỏ qua nếu startAt không hợp lệ
      }
    }

    const res = await apiClient.post<RawBackendTrip>('/trips', bePayload);
    const trip = mapBackendTripToFrontend(res.data);
    if (payload.durationDays && !trip.durationDays) {
      trip.durationDays = payload.durationDays;
    }
    if (payload.distanceKm && trip.distanceKm <= 0) {
      trip.distanceKm = payload.distanceKm;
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
        durationDays?: number;
      };
    }
  ): Promise<Trip> => {
    const { preserveMeta, ...restPayload } = payload;
    if (restPayload.note !== undefined && preserveMeta) {
      const distTag =
        preserveMeta.distanceKm && preserveMeta.distanceKm > 0
          ? ` [dist:${preserveMeta.distanceKm}]`
          : '';
      const daysTag =
        preserveMeta.durationDays && preserveMeta.durationDays > 0
          ? ` [days:${preserveMeta.durationDays}]`
          : '';
      restPayload.note = `${restPayload.note.trim()}${distTag}${daysTag}`.trim();
    }
    const res = await apiClient.patch<RawBackendTrip>(`/trips/${tripId}`, restPayload);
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
    const res = await apiClient.post<RawBackendTrip>(`/trips/${tripId}/fork`, {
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
    mimeType: string = 'image/jpeg',
    knownSizeBytes?: number
  ): Promise<string> => {
    const contentType: 'image/jpeg' | 'image/png' | 'image/webp' =
      mimeType === 'image/png'
        ? 'image/png'
        : mimeType === 'image/webp'
          ? 'image/webp'
          : 'image/jpeg';

    const { blob, sizeBytes } = await readLocalMediaBlob(fileUri, knownSizeBytes);
    if (!sizeBytes || sizeBytes <= 0) {
      throw new Error(
        `Không thể đọc dung lượng ảnh bìa chuyến đi đã chọn.\n\n[Chẩn đoán: CLIENT_POLICY | POST /v1/trips/${tripId}/image (contentType=${contentType}, sizeBytes=${sizeBytes}) | Raw: "invalid_size_bytes"]`
      );
    }
    if (sizeBytes > MAX_IMAGE_BYTES) {
      const actualMb = (sizeBytes / 1_000_000).toFixed(2);
      throw new Error(
        `Ảnh bìa nặng ${actualMb} MB, vượt quá giới hạn tối đa 50 MB (50.000.000 bytes) của máy chủ.\n\n[Chẩn đoán: CLIENT_POLICY | POST /v1/trips/${tripId}/image (contentType=${contentType}, sizeBytes=${sizeBytes}, limit=${MAX_IMAGE_BYTES}) | Raw: "image_exceeds_50mb_policy"]`
      );
    }

    const reqRes = await apiClient.post<PresignedUploadTarget & { path: string }>(
      `/trips/${tripId}/image`,
      null,
      { params: { contentType, sizeBytes } }
    );
    const signed = reqRes.data;

    await putBlobToPresignedUrl(
      signed,
      blob,
      contentType,
      'ảnh bìa chuyến đi',
      `trip-image ${contentType}, tripId=${tripId}, size=${sizeBytes}B`
    );

    const confirmRes = await apiClient.post<{ url: string }>(`/trips/${tripId}/image/confirm`, {
      path: signed.path,
    });
    return confirmRes.data?.url || fileUri;
  },

  /** Alias gọn cho uploadTripImageFromUri */
  uploadTripImage: async (
    tripId: string,
    fileUri: string,
    mimeType: string = 'image/jpeg',
    knownSizeBytes?: number
  ): Promise<string> =>
    tripService.uploadTripImageFromUri(tripId, fileUri, mimeType, knownSizeBytes),

  /** DELETE /v1/trips/:tripId/image */
  deleteTripImage: async (tripId: string): Promise<void> => {
    await apiClient.delete(`/trips/${tripId}/image`);
  },

  /**
   * POST /v1/trips/:tripId/join
   * Gửi yêu cầu xin tham gia chuyến đi công khai (không cần invite token), kèm lời giới thiệu tuỳ chọn (<= 500 ký tự).
   */
  joinPublicTrip: async (tripId: string, message?: string): Promise<TripInvitationItem> => {
    const cleanMsg = (message || '').trim().slice(0, 500);
    const res = await apiClient.post<TripInvitationItem>(
      `/trips/${tripId}/join`,
      cleanMsg ? { message: cleanMsg } : {}
    );
    return {
      ...res.data,
      tripName: decodeOptionalHtmlEntities(res.data?.tripName),
      username: decodeOptionalHtmlEntities(res.data?.username),
      nickname: decodeOptionalHtmlEntities(res.data?.nickname),
    };
  },

  /**
   * POST /v1/trips/join/:token
   * Lưu ý: Backend trả về TripMemberResponse { tripId, tripName, userId, role, status: "pending" | "active" }.
   * Nếu status === 'pending', user chưa là active member nên KHÔNG tự ý điều hướng thẳng vào TripDetails để tránh 403.
   */
  joinTrip: async (inviteCode: string, message?: string): Promise<JoinTripResult> => {
    const rawToken = inviteCode.includes('/') ? inviteCode.split('/').pop()! : inviteCode.trim();
    const token = rawToken.split('?')[0].trim();
    const cleanMsg = (message || '').trim().slice(0, 500);

    try {
      const res = await apiClient.post<RawBackendMember & { id?: string; name?: string }>(
        `/trips/join/${token}`,
        cleanMsg ? { message: cleanMsg } : {}
      );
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
        status: 'planning',
        tripType: 'bronze',
        visibility: false,
      });

      return {
        ...fallbackTrip,
        id: tripId,
        name: tripName,
        myMembershipStatus: membershipStatus as MembershipStatus,
        isPendingJoinRequest: isPending,
        membershipStatus,
      };
    } catch (err: unknown) {
      const errObj = err as {
        response?: { status?: number; data?: { message?: string; error?: string } };
        existingTrip?: Trip;
      };
      const errorMsg = String(errObj?.response?.data?.message || errObj?.response?.data?.error || '');
      if (errObj?.response?.status === 409 && errorMsg.toLowerCase().includes('already a trip member')) {
        try {
          const myTrips = await tripService.getTrips();
          const matched = myTrips.find((t) => t.inviteCode === token || t.id === token);
          if (matched) {
            errObj.existingTrip = matched;
          }
        } catch {
          // ignore
        }
      }
      throw err;
    }
  },

  /** GET /v1/trips/invitations — Danh sách lời mời tham gia chuyến đi của tôi */
  listMyTripInvitations: async (): Promise<TripInvitationItem[]> => {
    const res = await apiClient.get<
      { invitations?: TripInvitationItem[] } | TripInvitationItem[]
    >('/trips/invitations');
    const list = Array.isArray(res.data) ? res.data : (res.data?.invitations ?? []);
    return list.map((item) => ({
      ...item,
      tripName: decodeOptionalHtmlEntities(item.tripName),
      username: decodeOptionalHtmlEntities(item.username),
      nickname: decodeOptionalHtmlEntities(item.nickname),
      invitorName: decodeOptionalHtmlEntities(item.invitorName),
    }));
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
  inviteTripMember: async (
    tripId: string,
    userId: string
  ): Promise<InviteTripMemberResponse> => {
    const res = await apiClient.post<InviteTripMemberResponse>(`/trips/${tripId}/invite/${userId}`);
    return res.data;
  },

  /** PATCH /v1/trips/:tripId/members/:userId — Đổi biệt danh thành viên */
  updateTripMember: async (
    tripId: string,
    userId: string,
    payload: { nickname?: string }
  ): Promise<TripMember> => {
    const res = await apiClient.patch<RawBackendMember>(
      `/trips/${tripId}/members/${userId}`,
      payload
    );
    return mapBackendMemberToFrontend(res.data);
  },

  /** GET /v1/trips/:id/join-requests */
  getJoinRequests: async (id: string): Promise<TripJoinRequestItem[]> => {
    const res = await apiClient.get<
      { joinRequests?: TripJoinRequestItem[] } | TripJoinRequestItem[]
    >(`/trips/${id}/join-requests`);
    const list = Array.isArray(res.data) ? res.data : (res.data?.joinRequests ?? []);
    return list.map((item) => ({
      ...item,
      username: decodeOptionalHtmlEntities(item.username),
      nickname: decodeOptionalHtmlEntities(item.nickname),
      message: decodeOptionalHtmlEntities(item.message),
    }));
  },

  /** POST /v1/trips/:id/join-requests/:userId?action=... */
  respondJoinRequest: async (
    tripId: string,
    userId: string,
    action: 'accept' | 'reject'
  ): Promise<void> => {
    await apiClient.post(`/trips/${tripId}/join-requests/${userId}`, null, {
      params: { action },
    });
  },

  /** POST /v1/trips/:id/leave */
  leaveTrip: async (id: string): Promise<void> => {
    await apiClient.post(`/trips/${id}/leave`);
    inviteLinkCache.delete(id);
  },

  /** DELETE /v1/trips/:id */
  deleteTrip: async (id: string): Promise<void> => {
    await apiClient.delete(`/trips/${id}`);
    inviteLinkCache.delete(id);
  },

  /** GET /v1/trips/:id/members */
  getTripMembers: async (id: string): Promise<TripMember[]> => {
    const res = await apiClient.get<
      { members?: RawBackendMember[] } | RawBackendMember[]
    >(`/trips/${id}/members`);
    const list = Array.isArray(res.data) ? res.data : (res.data?.members ?? []);
    return list.map(mapBackendMemberToFrontend);
  },

  /** DELETE /v1/trips/:tripId/members/:userId - Kick member khỏi chuyến đi */
  kickMember: async (tripId: string, userId: string): Promise<void> => {
    await apiClient.delete(`/trips/${tripId}/members/${userId}`);
  },

  /** PATCH /v1/trips/:id/active - Leader kích hoạt chuyến đi bắt đầu tracking realtime */
  startTrip: async (tripId: string): Promise<{ message: string }> => {
    try {
      const res = await apiClient.patch<{ message: string }>(`/trips/${tripId}/active`);
      return res.data;
    } catch (err: unknown) {
      const errObj = err as {
        response?: { status?: number; data?: { message?: string; error?: string } };
      };
      const msg = String(
        errObj?.response?.data?.message || errObj?.response?.data?.error || ''
      ).toLowerCase();
      if (errObj?.response?.status === 409) {
        if (msg.includes('already active')) {
          return { message: 'trip already active' };
        }
        if (msg.includes('cannot be activated')) {
          try {
            const latest = await tripService.getTripById(tripId);
            const st = String(latest?.status || '').toUpperCase();
            if (st === 'ACTIVE' || st === 'STAY') {
              return { message: 'trip already active' };
            }
          } catch {
            // Throw original error below if we cannot confirm active status
          }
        }
      }
      throw err;
    }
  },

  /** POST /v1/trips/:id/complete - Leader xác nhận hoàn tất / kết thúc chuyến đi */
  completeTrip: async (tripId: string): Promise<{ message: string }> => {
    try {
      const res = await apiClient.post<{ message: string }>(`/trips/${tripId}/complete`);
      return res.data;
    } catch (err: unknown) {
      const errObj = err as {
        response?: { status?: number; data?: { message?: string; error?: string } };
      };
      const msg = String(
        errObj?.response?.data?.message || errObj?.response?.data?.error || ''
      ).toLowerCase();
      if (errObj?.response?.status === 409 && msg.includes('already completed')) {
        return { message: 'trip already completed' };
      }
      throw err;
    }
  },

  /** GET /v1/trips/:tripId/draft - Lấy danh sách điểm nháp (inbox) của chuyến đi */
  getDraftDestinations: async (tripId: string): Promise<DraftDestinationsResult> => {
    const res = await apiClient.get<DraftDestinationsResult | BackendStopResponse[]>(
      `/trips/${tripId}/draft`
    );
    if (Array.isArray(res.data)) {
      return { destinations: res.data };
    }
    return {
      id: res.data?.id,
      description: res.data?.description,
      color: res.data?.color,
      destinations: Array.isArray(res.data?.destinations) ? res.data.destinations : [],
    };
  },

  /** POST /v1/trips/:tripId/draft - Lưu destination vào draft inbox của chuyến đi */
  addDraftDestination: async (
    tripId: string,
    destinationId: string
  ): Promise<DraftDestinationsResult> => {
    const res = await apiClient.post<DraftDestinationsResult>(`/trips/${tripId}/draft`, {
      destinationId,
    });
    return res.data;
  },

  /**
   * Lưu một địa điểm mới tìm kiếm (từ Goong place_id) vào draft của chuyến đi.
   * Trả về kết quả trung thực { saved, alreadyExists?, error? } để caller phản hồi đúng cho người dùng.
   */
  saveDiscoveredPlaceToDraft: async (
    tripId: string,
    placeId: string,
    placeName: string
  ): Promise<SaveDraftPlaceResult> => {
    const loc = await planningService.ensureLocation(placeId);
    const dest = await planningService.forkLocation(loc.locationId, {
      name: placeName || loc.name,
      stayOverTime: 0,
    });
    try {
      await tripService.addDraftDestination(tripId, dest.destinationId);
      return {
        saved: true,
        destinationId: dest.destinationId,
        locationId: loc.locationId,
      };
    } catch (err: unknown) {
      const errObj = err as {
        response?: { status?: number; data?: { message?: string; error?: string } };
      };
      const status = errObj?.response?.status;
      const msgLower = String(
        errObj?.response?.data?.message || errObj?.response?.data?.error || ''
      ).toLowerCase();
      if (status === 409 || status === 400) {
        const alreadyExists =
          msgLower.includes('already') || msgLower.includes('duplicate');
        return {
          saved: false,
          alreadyExists,
          error: getTripErrorMessage(
            err,
            'Không thể lưu điểm đến vào danh sách nháp của chuyến đi.'
          ),
          destinationId: dest.destinationId,
          locationId: loc.locationId,
          localOnly: true,
        };
      }
      throw err;
    }
  },

  /**
   * GET /v1/trips/:tripId/graph
   * Không nuốt lỗi 403/404 im lặng; rethrow để caller xử lý phù hợp.
   */
  getTripGraph: async (tripId: string): Promise<TripDetailResponse | null> => {
    const res = await apiClient.get<TripDetailResponse>(`/trips/${tripId}/graph`);
    return res.data;
  },

  /** PUT /v1/trips/:tripId/graph */
  setTripGraph: async (
    tripId: string,
    branches: string[][],
    openTail: boolean[]
  ): Promise<TripDetailResponse> => {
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
  ): Promise<ComputeBranchResponse> => {
    const res = await apiClient.post<ComputeBranchResponse>(`/trips/${tripId}/compute`, {
      points,
    });
    return res.data;
  },

  /** GET /v1/trips/:tripId/travels */
  getStoredTravels: async (tripId: string): Promise<StoredTravelsResponse> => {
    const res = await apiClient.get<StoredTravelsResponse>(`/trips/${tripId}/travels`);
    return {
      branches: Array.isArray(res.data?.branches) ? res.data.branches : [],
    };
  },

  /** POST /v1/trips/:tripId/travels */
  computeStoredTravels: async (tripId: string): Promise<StoredTravelsResponse> => {
    const res = await apiClient.post<StoredTravelsResponse>(`/trips/${tripId}/travels`);
    return {
      branches: Array.isArray(res.data?.branches) ? res.data.branches : [],
    };
  },

  /** POST /v1/trips/:tripId/travels/graph */
  computeTravelGraph: async (
    tripId: string,
    branches: string[][]
  ): Promise<StoredTravelsResponse> => {
    const res = await apiClient.post<StoredTravelsResponse>(`/trips/${tripId}/travels/graph`, {
      branches,
    });
    return {
      branches: Array.isArray(res.data?.branches) ? res.data.branches : [],
    };
  },

  /** PUT /v1/trips/:tripId/assign */
  assignMemberToBranch: async (
    tripId: string,
    userId: string,
    branchId: string
  ): Promise<void> => {
    await apiClient.put(`/trips/${tripId}/assign`, {
      userId,
      branchId,
    });
  },

  /** PATCH /v1/trips/:tripId/branches/:branchId (BE chỉ nhận description và color) */
  updateBranchMetadata: async (
    tripId: string,
    branchId: string,
    data: { description?: string; color?: string }
  ): Promise<BranchMetadataResponse> => {
    if (data.color !== undefined && data.color.trim() !== '' && !isValidBranchHexColor(data.color)) {
      throw new Error('Mã màu nhánh không hợp lệ. Vui lòng chọn màu theo định dạng #RRGGBB hoặc #RGB.');
    }
    const payload: { description?: string; color?: string } = {};
    if (data.description !== undefined) payload.description = data.description;
    if (data.color !== undefined) payload.color = data.color;
    const res = await apiClient.patch<BranchMetadataResponse>(
      `/trips/${tripId}/branches/${branchId}`,
      payload
    );
    return res.data;
  },

  /** PATCH /v1/trips/:tripId/branches/:branchId/stops/:destinationId */
  updateBranchStop: async (
    tripId: string,
    branchId: string,
    destinationId: string,
    data: { destinationId?: string; orderInBranch?: number }
  ): Promise<TripDetailResponse> => {
    const body: { destinationId?: string; orderInBranch?: number } = {};
    if (data.destinationId) {
      body.destinationId = data.destinationId;
    }
    if (data.orderInBranch !== undefined) {
      body.orderInBranch = data.orderInBranch;
    }
    const res = await apiClient.patch<TripDetailResponse>(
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
  ): Promise<TripDetailResponse> => {
    const res = await apiClient.delete<TripDetailResponse>(
      `/trips/${tripId}/branches/${branchId}/stops/${destinationId}`
    );
    return res.data;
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
  isFrozen?: boolean;
  lastComputedAt?: string;
}

export interface BackendBranchResponse {
  id: string;
  label: string;
  description?: string;
  color?: string;
  isDraft?: boolean;
  splitFromDestinationId?: string;
  mergeToDestinationId?: string;
  stops: BackendStopResponse[];
  travels?: Array<BackendTravelResponse | null>;
}

export interface PartitionedTripBranches {
  mainBranch: BackendBranchResponse | null;
  mainIndex: number;
  subBranches: Array<{ branch: BackendBranchResponse; originalIndex: number }>;
}

/**
 * Separates the real main branch from real sub-branches, ignoring draft branches
 * and 0-stop ghost rows emitted by Backend GORM bug (GraphBranches.go + no ORDER BY).
 */
export function partitionTripGraphBranches(
  branches?: BackendBranchResponse[] | null
): PartitionedTripBranches {
  const list = Array.isArray(branches) ? branches : [];
  if (list.length === 0) {
    return { mainBranch: null, mainIndex: -1, subBranches: [] };
  }

  const isNonDraft = (b: BackendBranchResponse) => !b.isDraft;
  const isMainCandidate = (b: BackendBranchResponse) =>
    isNonDraft(b) &&
    !normalizeOptionalUuid(b.splitFromDestinationId) &&
    !normalizeOptionalUuid(b.mergeToDestinationId);

  let mainIndex = list.findIndex(
    (b) => isMainCandidate(b) && Array.isArray(b.stops) && b.stops.length >= 2
  );
  if (mainIndex < 0) {
    mainIndex = list.findIndex(
      (b) => isMainCandidate(b) && Array.isArray(b.stops) && b.stops.length > 0
    );
  }
  if (mainIndex < 0) {
    mainIndex = list.findIndex(
      (b) => isNonDraft(b) && Array.isArray(b.stops) && b.stops.length >= 2
    );
  }
  if (mainIndex < 0) {
    mainIndex = 0;
  }

  const mainBranch = list[mainIndex] ?? null;
  const subBranches: Array<{ branch: BackendBranchResponse; originalIndex: number }> = [];

  list.forEach((b, originalIndex) => {
    if (originalIndex === mainIndex) return;
    if (mainBranch?.id && b.id && isSameId(b.id, mainBranch.id)) return;
    if (!isNonDraft(b)) return;
    const hasStops = Array.isArray(b.stops) && b.stops.length >= 2;
    const hasTravels = Array.isArray(b.travels) && b.travels.some(Boolean);
    if (!hasStops && !hasTravels) return;
    subBranches.push({ branch: b, originalIndex });
  });

  return { mainBranch, mainIndex, subBranches };
}

export interface TripDetailResponse {
  id: string;
  name: string;
  status: string;
  branches: BackendBranchResponse[];
  [key: string]: unknown;
}

export default tripService;
