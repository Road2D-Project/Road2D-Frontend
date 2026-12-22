/**
 * tripError.ts — Chuẩn hoá lỗi từ Road2D-Backend (module/trip & module/maps) sang tiếng Việt rõ ràng,
 * kèm khối [Chẩn đoán: ...] và hộp thoại có nút "Sao chép / Gửi lỗi" cho điện thoại demo.
 */

import { Alert } from 'react-native';
import {
  appendDiagnosticTag,
  copyOrShareErrorReport,
  DIAGNOSTIC_MARKER,
  extractRawBackendMessage,
  getApiErrorMessage,
  getApiFieldErrors,
  getApiStatus,
} from './apiError';

interface AxiosLikeError {
  message?: string;
  code?: string;
  isAxiosError?: boolean;
  response?: {
    status?: number;
    data?: {
      message?: string;
      error?: string;
      detail?: string;
    };
  };
}

function extractErrorMeta(err: unknown): {
  status?: number;
  raw: string;
  lower: string;
  code?: string;
  hasResponse: boolean;
} {
  if (!err || typeof err !== 'object') {
    const raw = typeof err === 'string' ? err : '';
    return { status: undefined, raw, lower: raw.toLowerCase(), hasResponse: false };
  }
  const e = err as AxiosLikeError;
  const status = getApiStatus(err);
  const dataMsg = extractRawBackendMessage(err);
  const raw = String(dataMsg || e.message || '').trim();
  return {
    status,
    raw,
    lower: raw.toLowerCase(),
    code: e.code,
    hasResponse: Boolean(e.response),
  };
}

export function isRosterLockedError(err: unknown): boolean {
  const { status, lower } = extractErrorMeta(err);
  return (
    status === 409 &&
    (lower.includes('trip roster can only change') ||
      lower.includes('trip roster is locked') ||
      lower.includes('roster is locked'))
  );
}

export function isIdempotencyConflictError(err: unknown): boolean {
  const { status, lower } = extractErrorMeta(err);
  return (
    status === 409 &&
    (lower.includes('idempotency') || lower.includes('already used for a different trip'))
  );
}

export function isPlanningConflictError(err: unknown): boolean {
  const { status, lower } = extractErrorMeta(err);
  return (
    status === 409 &&
    (lower.includes('planning data changed') ||
      lower.includes('destination is still used') ||
      lower.includes('destination is not editing'))
  );
}

function resolveTripSummaryMessage(
  err: unknown,
  fallback: string
): string {
  const { status, raw, lower, code, hasResponse } = extractErrorMeta(err);

  if (err instanceof Error && err.message.includes(DIAGNOSTIC_MARKER)) {
    return err.message;
  }

  // 409 Conflict mappings
  if (isRosterLockedError(err)) {
    return 'Đội hình đã bị khoá trong lúc chuyến đi đang diễn ra.';
  }
  if (isIdempotencyConflictError(err)) {
    return 'Yêu cầu tạo chuyến trùng khóa nhưng khác nội dung. Vui lòng thử lại.';
  }
  if (status === 409 && lower.includes('member limit')) {
    return 'Chuyến đi đã đạt giới hạn số lượng thành viên.';
  }
  if (isPlanningConflictError(err)) {
    return 'Điểm đến đang được sử dụng hoặc có thay đổi đồng thời. Vui lòng thử lại.';
  }
  if (lower.includes('trip is not active') || (status === 409 && lower.includes('not active'))) {
    return 'Chuyến đi hiện không ở trạng thái đang diễn ra.';
  }
  if (lower.includes('already completed')) {
    return 'Chuyến đi này đã hoàn thành trước đó.';
  }
  if (lower.includes('cannot be activated') || lower.includes('cannot activate')) {
    return 'Chuyến đi hiện không thể xuất phát ở trạng thái này.';
  }
  if (status === 409 && lower.includes('already a trip member')) {
    return 'Bạn đã là thành viên của chuyến đi này.';
  }
  if (status === 409 && lower.includes('already invited')) {
    return 'Người dùng này đã được mời tham gia chuyến đi.';
  }
  if (status === 409 && lower.includes('pending join request')) {
    return 'Yêu cầu tham gia đang chờ Trưởng đoàn duyệt.';
  }
  if (status === 409 && lower.includes('no member to transfer leadership')) {
    return 'Cần có thành viên khác để chuyển quyền Trưởng đoàn trước khi rời chuyến.';
  }

  // 403 Forbidden mappings
  if (status === 403 && (lower.includes('destination access denied') || lower.includes('destination forbidden'))) {
    return 'Bạn không có quyền chỉnh sửa điểm đến này.';
  }
  if (status === 403 && lower.includes('accepted friend')) {
    return 'Tất cả thành viên được chọn phải là bạn bè đã kết bạn với bạn.';
  }
  if (status === 403 && lower.includes('not an active trip member')) {
    return 'Bạn không phải thành viên đang hoạt động của chuyến đi này.';
  }
  if (status === 403 && lower.includes('cannot kick the trip leader')) {
    return 'Không thể xoá Trưởng đoàn khỏi chuyến đi.';
  }
  if (status === 403 && lower.includes('cannot kick yourself')) {
    return 'Bạn không thể tự xoá chính mình khỏi chuyến đi.';
  }
  if (status === 403 && (lower.includes('insufficient trip role') || lower.includes('insufficient role'))) {
    return 'Bạn không đủ quyền hạn để thực hiện thao tác này.';
  }
  if (status === 403 && lower.includes('only update your own nickname')) {
    return 'Hiện tại máy chủ chỉ cho phép mỗi thành viên tự đổi biệt danh của chính mình.';
  }
  if (status === 403 && lower.includes('cannot change the leader role')) {
    return 'Không thể thay đổi vai trò của Trưởng đoàn.';
  }
  if (status === 403) {
    return 'Bạn không có quyền thực hiện thao tác này.';
  }

  // 400 Bad Request mappings
  if (lower.includes('invalid invite token')) {
    return 'Mã mời không hợp lệ. Vui lòng kiểm tra lại mã mời (định dạng UUID).';
  }
  if (lower.includes('at least one member besides the leader')) {
    return 'Chuyến đi cần có ít nhất 1 bạn bè cùng tham gia.';
  }
  if (lower.includes('member limit policy is not set')) {
    return 'Loại chuyến đi hiện không hợp lệ. Vui lòng thử lại.';
  }
  if (lower.includes('color must be a hex code')) {
    return 'Mã màu nhánh không hợp lệ. Vui lòng chọn màu theo định dạng #RRGGBB.';
  }
  if (lower.includes('invalid trip graph')) {
    return 'Cấu trúc lộ trình không hợp lệ hoặc chuyến đi không còn ở trạng thái lập kế hoạch.';
  }
  if (lower.includes('draft branch is excluded')) {
    return 'Không thể thực hiện thao tác tuyến đường trên danh sách điểm nháp.';
  }
  if (lower.includes('goong_playground_key is not set')) {
    return 'Máy chủ chưa cấu hình khoá Goong Map.';
  }

  // 404 Not Found
  if (status === 404 && lower.includes('invite')) {
    return 'Mã mời không tồn tại hoặc đã hết hiệu lực.';
  }
  if (status === 404 && lower.includes('trip')) {
    return 'Không tìm thấy chuyến đi này.';
  }
  if (status === 404 && lower.includes('branch stop')) {
    return 'Không tìm thấy trạm dừng này trên nhánh.';
  }
  if (status === 404 && lower.includes('branch')) {
    return 'Không tìm thấy nhánh hành trình này.';
  }

  // Rate limit / Upstream Goong / Service unavailable
  if (status === 429 || lower.includes('rate limit') || lower.includes('quota exceeded')) {
    return 'Hệ thống hoặc dịch vụ bản đồ đang quá tải yêu cầu. Vui lòng thử lại sau ít phút.';
  }
  if (status === 502) {
    return 'Dịch vụ bản đồ Goong tạm thời phản hồi lỗi. Vui lòng thử lại sau.';
  }
  if (status === 503 || lower.includes('quota unavailable')) {
    // Không nuốt message cụ thể từ Backend nếu không phải "service unavailable" chung chung
    if (lower.includes('quota unavailable')) {
      return 'Dịch vụ bản đồ hoặc hạn mức tuyến đường tạm thời không khả dụng.';
    }
    const backendDataMsg = extractRawBackendMessage(err);
    if (
      backendDataMsg &&
      backendDataMsg.toLowerCase() !== 'service unavailable' &&
      backendDataMsg.toLowerCase() !== 'rate limiter temporarily unavailable'
    ) {
      return getApiErrorMessage(err, 'Dịch vụ tạm thời gián đoạn. Vui lòng thử lại sau ít phút.');
    }
    return 'Dịch vụ tạm thời gián đoạn. Vui lòng thử lại sau ít phút.';
  }

  // Network / timeout errors
  if (!hasResponse && (code === 'ERR_NETWORK' || lower.includes('network error'))) {
    return 'Không có kết nối mạng hoặc không liên lạc được máy chủ. Vui lòng kiểm tra kết nối và thử lại.';
  }
  if (!hasResponse && (code === 'ECONNABORTED' || lower.includes('timeout'))) {
    return 'Kết nối tới máy chủ quá thời gian chờ. Vui lòng thử lại.';
  }

  // Field validation errors nếu có
  const fieldValues = Object.values(getApiFieldErrors(err));
  if (fieldValues.length > 0) {
    return fieldValues.join('; ');
  }

  if (
    raw &&
    !lower.startsWith('request failed with status code') &&
    /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(raw)
  ) {
    return raw;
  }

  return fallback;
}

export function getTripErrorMessage(
  err: unknown,
  fallback: string = 'Đã xảy ra lỗi. Vui lòng thử lại.',
  context?: string
): string {
  const resolved = resolveTripSummaryMessage(err, fallback);
  return appendDiagnosticTag(resolved, err, context);
}

/**
 * Hiển thị Alert lỗi luồng Trip có sẵn khối [Chẩn đoán: ...] và nút 1-chạm "Sao chép / Gửi lỗi".
 */
export function showTripErrorAlert(
  title: string,
  err: unknown,
  fallback?: string,
  context?: string
): void {
  const message =
    typeof err === 'string'
      ? err
      : getTripErrorMessage(err, fallback, context);

  Alert.alert(title, message, [
    {
      text: 'Sao chép / Gửi lỗi',
      onPress: () => {
        void copyOrShareErrorReport(title, message);
      },
    },
    {
      text: 'Đóng',
      style: 'cancel',
    },
  ]);
}
