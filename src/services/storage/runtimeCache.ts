/**
 * runtimeCache.ts — Bộ nhớ RAM (In-Memory) tạm thời trong phiên chạy của ứng dụng.
 * TUYỆT ĐỐI KHÔNG lưu xuống Local Storage / AsyncStorage / disk.
 */

export interface CachedBranchItem {
  id: string;
  name: string;
  purpose?: string;
  color: string;
  memberIds?: string[];
  coords?: [number, number][];
  splitFromDestinationId?: string;
  mergeToDestinationId?: string;
  stops?: any[];
  travels?: any[];
}

export interface CachedRouteData {
  origin?: any;
  destination?: any;
  waypoints?: any[];
  polylineCoords: [number, number][];
  legs?: any[];
}

// Cache đa nhánh phụ (chỉ chứa sub-branches từ index 1 trở đi, mỗi phần tử có coords)
export const runtimeTripBranchesCache = new Map<string, CachedBranchItem[]>();

// Cache toạ độ lộ trình đã tính toán trong phiên chạy (hỗ trợ cả mảng [lng, lat][] hoặc CachedRouteData)
export const runtimeTripRouteCache = new Map<string, CachedRouteData | [number, number][]>();

/**
 * Helper đọc toạ độ polyline từ runtimeTripRouteCache an toàn cho cả 2 định dạng
 */
export function getCachedPolylineCoords(tripId: string): [number, number][] {
  const cached = runtimeTripRouteCache.get(tripId);
  if (!cached) return [];
  if (Array.isArray(cached)) {
    return cached;
  }
  if (Array.isArray(cached.polylineCoords)) {
    return cached.polylineCoords;
  }
  return [];
}

/**
 * Helper đọc object lộ trình đầy đủ từ runtimeTripRouteCache an toàn
 */
export function getCachedRouteData(tripId: string): CachedRouteData | null {
  const cached = runtimeTripRouteCache.get(tripId);
  if (!cached) return null;
  if (Array.isArray(cached)) {
    return {
      polylineCoords: cached,
      waypoints: [],
    };
  }
  return cached;
}

/**
 * Helper ghi toạ độ polyline vào runtimeTripRouteCache mà không làm mất waypoints nếu đã có
 */
export function setCachedPolylineCoords(tripId: string, coords: [number, number][]): void {
  const existing = runtimeTripRouteCache.get(tripId);
  if (existing && !Array.isArray(existing)) {
    runtimeTripRouteCache.set(tripId, {
      ...existing,
      polylineCoords: coords,
    });
  } else {
    runtimeTripRouteCache.set(tripId, {
      polylineCoords: coords,
      waypoints: [],
    });
  }
}

// Tập hợp ID các chuyến đi đã bấm tạo chuyến về trong phiên chạy
export const runtimeCreatedReturnTripIds = new Set<string>();

// Tập hợp ID các chuyến đi tạm ẩn hoặc lưu trữ trong phiên chạy
export const runtimeHiddenTripIds = new Set<string>();
export const runtimeArchivedTripIds = new Set<string>();

// Danh sách thành viên bị chặn chat theo từng tripId trong phiên chạy
export const runtimeBlockedChatUsersByTrip = new Map<string, Set<string>>();

/** Xoá sạch toàn bộ bộ nhớ đệm phiên chạy khi người dùng đăng xuất hoặc hết phiên. */
export function clearRuntimeCache(): void {
  runtimeTripBranchesCache.clear();
  runtimeTripRouteCache.clear();
  runtimeCreatedReturnTripIds.clear();
  runtimeHiddenTripIds.clear();
  runtimeArchivedTripIds.clear();
  runtimeBlockedChatUsersByTrip.clear();
}
