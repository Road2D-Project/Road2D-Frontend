import { create } from 'zustand';
import tripService from '../services/api/tripService';
import { registerOnForceLogout } from '../services/api';
import { getTripErrorMessage } from '../utils/tripError';
import { isSameId } from '../utils/idUtils';
import type { CreateTripPayload, Trip } from '../types';

export interface TripState {
  trips: Trip[];
  loading: boolean;
  hasFetched: boolean;
  error: string | null;
  /** ID trip đang diễn ra (ACTIVE / STAY) lấy trực tiếp từ Backend */
  activeTripId: string | null;
  /** Danh sách ID các trip đã hoàn thành (COMPLETED) lấy trực tiếp từ Backend */
  completedTripIds: string[];
  /** Trip vừa tạo / đang xem (dùng truyền sang TeamRoster, LiveTracking) */
  currentTripId: string | null;

  fetchTrips: () => Promise<void>;
  getTripById: (id: string) => Promise<Trip | undefined>;
  createTrip: (payload: CreateTripPayload) => Promise<Trip>;
  leaveTrip: (id: string) => Promise<void>;
  deleteTrip: (id: string) => Promise<void>;
  setCurrentTrip: (id: string | null) => void;
  startTrip: (id: string) => Promise<void>;
  completeTrip: (id: string) => Promise<void>;
  stopTripMidway: (id: string) => Promise<void>;
  updateTripStatus: (id: string, status: Trip['status']) => Promise<void>;
  setTripHidden: (id: string, hidden: boolean) => Promise<void>;
  removeTripMember: (tripId: string, userId: string) => void;
  reset: () => void;
}

/**
 * Chuẩn hoá trạng thái từ backend về format đồng bộ:
 * - ACTIVE: chuyến đang diễn ra (hoặc stay)
 * - PLANNING: chuyến đi sắp tới (hoặc locked)
 * - COMPLETED: chuyến đã đi / hoàn thành
 */
function normalizeTripStatus(rawStatus?: string): Trip['status'] {
  const s = (rawStatus || 'PLANNING').toString().toUpperCase();
  if (s === 'STAY') return 'STAY';
  if (s === 'ACTIVE') return 'ACTIVE';
  if (s === 'COMPLETED') return 'COMPLETED';
  if (s === 'LOCKED') return 'LOCKED';
  if (s === 'CANCELLED') return 'CANCELLED';
  return 'PLANNING';
}

function isLiveTripStatus(rawStatus?: string): boolean {
  const s = normalizeTripStatus(rawStatus);
  return s === 'ACTIVE' || s === 'STAY';
}

/**
 * Sắp xếp danh sách trip:
 * 1. Các chuyến có tag ACTIVE / STAY đẩy lên đầu trang chủ
 * 2. Các chuyến PLANNING / LOCKED (chuyến đi sắp tới)
 * 3. Các chuyến COMPLETED (chuyến đã đi)
 */
function sortTrips(trips: Trip[]): Trip[] {
  return [...trips].sort((a, b) => {
    const getPriority = (status?: string) => {
      const s = normalizeTripStatus(status);
      if (s === 'ACTIVE' || s === 'STAY') return 1;
      if (s === 'PLANNING' || s === 'LOCKED') return 2;
      if (s === 'COMPLETED') return 3;
      return 4;
    };

    const pA = getPriority(a.status);
    const pB = getPriority(b.status);

    if (pA !== pB) {
      return pA - pB;
    }

    // Nếu cùng là chuyến sắp tới (PLANNING): sắp theo ngày khởi hành gần nhất
    if (pA === 2) {
      const timeA = a.startAt ? new Date(a.startAt).getTime() : Infinity;
      const timeB = b.startAt ? new Date(b.startAt).getTime() : Infinity;
      return timeA - timeB;
    }

    // Nếu cùng là chuyến đã đi (COMPLETED): sắp theo chuyến mới nhất
    if (pA === 3) {
      const timeA = a.startAt ? new Date(a.startAt).getTime() : 0;
      const timeB = b.startAt ? new Date(b.startAt).getTime() : 0;
      return timeB - timeA;
    }

    return 0;
  });
}

export const useTripStore = create<TripState>()((set, get) => ({
  trips: [],
  loading: true,
  hasFetched: false,
  error: null,
  activeTripId: null,
  completedTripIds: [],
  currentTripId: null,

  fetchTrips: async () => {
    set({ loading: true, error: null });
    try {
      // 1. Chỉ fetch trạng thái từ Backend (lấy cả chuyến đã ẩn để hiện tab Đã ẩn)
      let rawTrips: Trip[];
      try {
        rawTrips = await tripService.getTrips({ hidden: 'include' });
      } catch (innerErr: unknown) {
        const status = (innerErr as { response?: { status?: number } })?.response?.status;
        if (status === 400) {
          rawTrips = await tripService.getTrips();
        } else {
          throw innerErr;
        }
      }

      // 2. Chuẩn hoá trạng thái từ Backend
      const mappedTrips: Trip[] = (rawTrips || []).map((t) => ({
        ...t,
        status: normalizeTripStatus(t.status),
      }));

      // 3. Sắp xếp: ACTIVE lên đầu, PLANNING ở giữa, COMPLETED ở cuối
      const sorted = sortTrips(mappedTrips);

      const activeTrip = sorted.find((t) => isLiveTripStatus(t.status));
      const activeTripId = activeTrip ? activeTrip.id : null;
      const completedTripIds = sorted
        .filter((t) => normalizeTripStatus(t.status) === 'COMPLETED')
        .map((t) => t.id);

      set({
        trips: sorted,
        activeTripId,
        completedTripIds,
        loading: false,
        hasFetched: true,
      });
    } catch (e: unknown) {
      set({
        loading: false,
        hasFetched: true,
        error: getTripErrorMessage(e, 'Không thể tải danh sách chuyến đi.'),
      });
    }
  },

  getTripById: async (id: string) => {
    try {
      const trip = await tripService.getTripById(id);
      if (trip) {
        const normalizedTrip: Trip = {
          ...trip,
          status: normalizeTripStatus(trip.status),
        };

        set((s) => {
          const exists = s.trips.some((t) => isSameId(t.id, id));
          const newTrips = exists
            ? s.trips.map((t) => (isSameId(t.id, id) ? normalizedTrip : t))
            : [normalizedTrip, ...s.trips];

          const sorted = sortTrips(newTrips);
          const activeTrip = sorted.find((t) => isLiveTripStatus(t.status));

          return {
            trips: sorted,
            activeTripId: activeTrip ? activeTrip.id : null,
            completedTripIds: sorted
              .filter((t) => normalizeTripStatus(t.status) === 'COMPLETED')
              .map((t) => t.id),
          };
        });

        return normalizedTrip;
      }
      return trip;
    } catch {
      return undefined;
    }
  },

  createTrip: async (payload) => {
    const trip = await tripService.createTrip(payload);
    const normalizedTrip: Trip = {
      ...trip,
      status: normalizeTripStatus(trip.status),
    };
    set((s) => {
      const deduped = s.trips.filter((t) => !isSameId(t.id, normalizedTrip.id));
      const sorted = sortTrips([normalizedTrip, ...deduped]);
      return {
        trips: sorted,
        currentTripId: trip.id,
      };
    });
    return trip;
  },

  leaveTrip: async (id: string) => {
    await tripService.leaveTrip(id);
    set((s) => {
      const remaining = s.trips.filter((t) => t.id !== id);
      const activeTrip = remaining.find((t) => normalizeTripStatus(t.status) === 'ACTIVE');
      return {
        trips: remaining,
        currentTripId: s.currentTripId === id ? null : s.currentTripId,
        activeTripId: activeTrip ? activeTrip.id : null,
        completedTripIds: s.completedTripIds.filter((cid) => cid !== id),
      };
    });
  },

  deleteTrip: async (id: string) => {
    await tripService.deleteTrip(id);
    set((s) => {
      const remaining = s.trips.filter((t) => t.id !== id);
      const activeTrip = remaining.find((t) => normalizeTripStatus(t.status) === 'ACTIVE');
      return {
        trips: remaining,
        currentTripId: s.currentTripId === id ? null : s.currentTripId,
        activeTripId: activeTrip ? activeTrip.id : null,
        completedTripIds: s.completedTripIds.filter((cid) => cid !== id),
      };
    });
  },

  setCurrentTrip: (id) => set({ currentTripId: id }),

  startTrip: async (id: string) => {
    // Luôn kiểm tra dữ liệu mới nhất từ Backend trước khi xuất phát
    // (phòng trường hợp trip ẩn hoặc trưởng đoàn khác vừa kích hoạt chuyến khác)
    const freshTrips = await tripService
      .getTrips({ hidden: 'include' })
      .catch(() => get().trips);
    const existingActive = freshTrips.find(
      (t) => isLiveTripStatus(t.status) && !isSameId(t.id, id)
    );
    if (existingActive) {
      const sortedFresh = sortTrips(
        freshTrips.map((t) => ({ ...t, status: normalizeTripStatus(t.status) }))
      );
      set({
        trips: sortedFresh,
        activeTripId: existingActive.id,
        completedTripIds: sortedFresh
          .filter((t) => normalizeTripStatus(t.status) === 'COMPLETED')
          .map((t) => t.id),
      });
      throw new Error(
        `Bạn đang có chuyến đi "${existingActive.name}" đang diễn ra. Mỗi thời điểm chỉ được phép có 1 chuyến đi hoạt động. Vui lòng hoàn thành chuyến đi đó trước khi bắt đầu chuyến mới!`
      );
    }

    // Gọi API Backend để bắt đầu chuyến đi
    await tripService.startTrip(id);

    // Cập nhật in-memory state ngay lập tức, hoàn toàn không lưu AsyncStorage
    set((s) => {
      const updated = s.trips.map((t) =>
        t.id === id ? { ...t, status: 'ACTIVE' as const } : t
      );
      const sorted = sortTrips(updated);
      return {
        trips: sorted,
        activeTripId: id,
        completedTripIds: s.completedTripIds.filter((cid) => cid !== id),
      };
    });
  },

  completeTrip: async (id: string) => {
    // Gọi API Backend để hoàn tất chuyến đi; ném lỗi nếu thất bại để UI xử lý trung thực
    await tripService.completeTrip(id);

    // Cập nhật in-memory state ngay lập tức sau khi server xác nhận
    set((s) => {
      const updated = s.trips.map((t) =>
        t.id === id ? { ...t, status: 'COMPLETED' as const } : t
      );
      const sorted = sortTrips(updated);
      const activeTrip = sorted.find((t) => normalizeTripStatus(t.status) === 'ACTIVE');
      return {
        trips: sorted,
        activeTripId: activeTrip ? activeTrip.id : null,
        completedTripIds: Array.from(new Set([...s.completedTripIds, id])),
      };
    });
  },

  stopTripMidway: async (id: string) => {
    await get().completeTrip(id);
  },

  updateTripStatus: async (id: string, status: Trip['status']) => {
    const norm = normalizeTripStatus(status);
    if (norm === 'ACTIVE') {
      await get().startTrip(id);
    } else if (norm === 'COMPLETED') {
      await get().completeTrip(id);
    } else {
      set((s) => {
        const updated = s.trips.map((t) => (t.id === id ? { ...t, status: norm } : t));
        return { trips: sortTrips(updated) };
      });
    }
  },

  removeTripMember: (tripId, userId) =>
    set({
      trips: get().trips.map((t) => {
        if (t.id !== tripId) return t;
        const newMembers = (t.members || []).filter((m) => m.userId !== userId);
        return {
          ...t,
          members: newMembers,
          currentMembers: newMembers.length,
        };
      }),
    }),

  setTripHidden: async (id: string, hidden: boolean) => {
    await tripService.setTripHidden(id, hidden);
    set((s) => ({
      trips: s.trips.map((t) => (t.id === id ? { ...t, hidden } : t)),
    }));
  },

  reset: () =>
    set({
      trips: [],
      currentTripId: null,
      error: null,
      loading: false,
      hasFetched: false,
      activeTripId: null,
      completedTripIds: [],
    }),
}));

// Tự động reset store khi phiên đăng nhập bị thu hồi (tránh require cycle)
registerOnForceLogout(() => useTripStore.getState().reset());

/** Selector tiện dụng */
export const selectUpcomingTrips = (s: TripState) =>
  s.trips.filter((t) => {
    const st = normalizeTripStatus(t.status);
    return st === 'PLANNING' || st === 'LOCKED';
  });

export const selectActiveTrip = (s: TripState) =>
  s.trips.find((t) => isLiveTripStatus(t.status));

export const selectPastTrips = (s: TripState) =>
  s.trips.filter((t) => {
    const st = normalizeTripStatus(t.status);
    return st === 'COMPLETED';
  });

