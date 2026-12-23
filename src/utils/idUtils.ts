/**
 * idUtils.ts — Helper chuẩn hoá so sánh UUID, vai trò, trạng thái chuyến đi và lọc placeId giả.
 * Dùng thống nhất toàn app để tránh lỗi phân biệt hoa/thường và rò UUID/pin_/rev_ sang Goong API.
 */
export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isSameId(a?: string | null, b?: string | null): boolean {
  const left = String(a || '').trim().toLowerCase();
  const right = String(b || '').trim().toLowerCase();
  return left.length > 0 && left === right;
}

export function isLeaderRole(role?: string | null): boolean {
  return String(role || '').trim().toLowerCase() === 'leader';
}

export function isLeaderOrAdminRole(role?: string | null): boolean {
  const r = String(role || '').trim().toLowerCase();
  return r === 'leader' || r === 'admin';
}

export function normalizeTripStatus(status?: string | null): string {
  return String(status || '').trim().toUpperCase();
}

export function isInvalidGoongPlaceId(raw?: string | null): boolean {
  const id = String(raw || '').trim();
  return (
    !id ||
    UUID_REGEX.test(id) ||
    id.startsWith('rev_') ||
    id.startsWith('origin_') ||
    id.startsWith('dest_') ||
    id.startsWith('stop_') ||
    id.startsWith('loc_') ||
    id.startsWith('pin_') ||
    id.startsWith('ep_')
  );
}
