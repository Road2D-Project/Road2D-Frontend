import apiClient from './index';
import type { TrackingSOSItem, TrackingSOSType, TrackingSOSStatus } from '../../types/tracking';

export type { TrackingSOSItem, TrackingSOSType, TrackingSOSStatus };

export interface SOSListResponse {
  items: TrackingSOSItem[];
  limit: number;
  offset: number;
}

export function isSOSCurrentlyActive(
  sos?: TrackingSOSItem | null,
  nowMs = Date.now()
): boolean {
  if (!sos) return false;
  if (sos.status !== 'active' || sos.closedAt) return false;
  const endMs = Date.parse(sos.endAt);
  return Number.isFinite(endMs) && endMs > nowMs;
}

export function getSOSTypeLabel(sosType?: string): string {
  switch (String(sosType || '').toLowerCase()) {
    case 'breakdown':
      return 'Hỏng xe';
    case 'accident':
      return 'Tai nạn';
    case 'health':
      return 'Vấn đề sức khoẻ';
    default:
      return 'Khẩn cấp';
  }
}

const sosService = {
  /** POST /v1/trips/:tripId/sos */
  createSOS: async (
    tripId: string,
    payload: {
      clientMessageId: string;
      sosType: TrackingSOSType;
      durationSeconds?: number | null;
    }
  ): Promise<TrackingSOSItem> => {
    const res = await apiClient.post<TrackingSOSItem>(`/trips/${tripId}/sos`, {
      clientMessageId: payload.clientMessageId,
      sosType: payload.sosType,
      ...(payload.durationSeconds !== undefined ? { durationSeconds: payload.durationSeconds } : {}),
    });
    return res.data;
  },

  /** PATCH /v1/trips/:tripId/sos/:sosId (resolve) */
  resolveSOS: async (
    tripId: string,
    sosId: string,
    expectedVersion: number
  ): Promise<TrackingSOSItem> => {
    const res = await apiClient.patch<TrackingSOSItem>(`/trips/${tripId}/sos/${sosId}`, {
      action: 'resolve',
      expectedVersion,
    });
    return res.data;
  },

  /** PATCH /v1/trips/:tripId/sos/:sosId (extend) */
  extendSOS: async (
    tripId: string,
    sosId: string,
    expectedVersion: number,
    durationSeconds?: number | null
  ): Promise<TrackingSOSItem> => {
    const res = await apiClient.patch<TrackingSOSItem>(`/trips/${tripId}/sos/${sosId}`, {
      action: 'extend',
      expectedVersion,
      ...(durationSeconds != null ? { durationSeconds } : {}),
    });
    return res.data;
  },

  /** GET /v1/trips/:tripId/sos?status=...&limit=...&offset=... */
  listSOS: async (
    tripId: string,
    opts: {
      status?: 'active' | 'expired' | 'resolved' | 'replaced';
      limit?: number;
      offset?: number;
    } = {}
  ): Promise<SOSListResponse> => {
    const params: Record<string, string | number> = {
      limit: Math.min(100, Math.max(1, opts.limit ?? 50)),
      offset: Math.max(0, opts.offset ?? 0),
    };
    if (opts.status) {
      params.status = opts.status;
    }
    const res = await apiClient.get<Partial<SOSListResponse>>(`/trips/${tripId}/sos`, {
      params,
    });
    return {
      items: Array.isArray(res.data?.items) ? res.data.items : [],
      limit: typeof res.data?.limit === 'number' ? res.data.limit : params.limit as number,
      offset: typeof res.data?.offset === 'number' ? res.data.offset : params.offset as number,
    };
  },
};

export default sosService;
