/**
 * apiError.ts
 * Chuẩn hoá đọc lỗi từ Road2D-Backend (share.ErrorResponse: { status, message, errors? })
 * và mã lỗi HTTP phổ biến sang thông báo tiếng Việt rõ ràng.
 */

interface BackendErrorPayload {
  status?: number;
  message?: string;
  errors?: Record<string, unknown>;
}

interface HttpErrorLike {
  isAxiosError?: boolean;
  code?: string;
  message?: string;
  response?: {
    status?: number;
    data?: BackendErrorPayload | string;
  };
}

const DEFAULT_FALLBACK_MESSAGE = 'Đã có lỗi xảy ra. Vui lòng thử lại.';
const NETWORK_ERROR_MESSAGE = 'Không thể kết nối tới máy chủ. Vui lòng kiểm tra mạng và thử lại.';
const TIMEOUT_ERROR_MESSAGE = 'Kết nối quá thời gian chờ. Vui lòng thử lại sau.';

const STATUS_FALLBACK_MESSAGES: Record<number, string> = {
  400: 'Dữ liệu không hợp lệ, vui lòng kiểm tra lại.',
  401: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.',
  403: 'Bạn không có quyền thực hiện thao tác này.',
  404: 'Không tìm thấy dữ liệu yêu cầu.',
  409: 'Thao tác bị xung đột với trạng thái hiện tại.',
  429: 'Thao tác quá nhanh, vui lòng thử lại sau.',
  500: 'Máy chủ gặp sự cố, vui lòng thử lại sau.',
  502: 'Không thể kết nối tới dịch vụ máy chủ, vui lòng thử lại sau.',
  503: 'Dịch vụ tạm thời bận, vui lòng thử lại sau.',
};

const GENERIC_BACKEND_MESSAGES = new Set([
  'bad request',
  'unauthorized',
  'forbidden',
  'not found',
  'conflict',
  'too many requests',
  'internal server error',
  'bad gateway',
  'service unavailable',
  'validation failed',
  'rate limiter temporarily unavailable',
]);

const KNOWN_BACKEND_MESSAGES: Record<string, string> = {
  'cannot send a friend request to yourself': 'Không thể gửi lời mời kết bạn cho chính mình.',
  'users are already friends': 'Hai bạn đã là bạn bè.',
  'friend request already sent': 'Bạn đã gửi lời mời kết bạn cho người này trước đó.',
  'friend request not found': 'Không tìm thấy lời mời kết bạn.',
  'only the invited user can answer this request': 'Chỉ người nhận lời mời mới có thể phản hồi yêu cầu này.',
  'users are not friends': 'Hai người hiện không phải là bạn bè.',
  'user not found': 'Không tìm thấy người dùng.',
  'search query is required': 'Vui lòng nhập từ khoá tìm kiếm.',
  'search query is too long': 'Từ khoá tìm kiếm quá dài.',
  'invalid userid': 'Mã người dùng không hợp lệ.',
  'invalid user id': 'Mã người dùng không hợp lệ.',
  'group not found': 'Không tìm thấy hội nhóm.',
  'invalid groupid': 'Mã hội nhóm (UUID) không hợp lệ.',
  'user is not an active group member': 'Bạn không phải là thành viên hoạt động của nhóm này.',
  'admin user not found': 'Không tìm thấy tài khoản quản trị viên.',
  'no fields to update': 'Không có thông tin nào thay đổi để cập nhật.',
  'cannot invite yourself': 'Không thể tự mời chính mình vào nhóm.',
  'user is already a group member': 'Người dùng này đã là thành viên của nhóm.',
  'user is already invited to this group': 'Người dùng này đã được mời vào nhóm trước đó.',
  'user already has a pending join request': 'Đã có yêu cầu xin tham gia nhóm đang chờ duyệt.',
  'invitation not found': 'Không tìm thấy lời mời vào nhóm.',
  'membership is not a pending invitation': 'Lời mời vào nhóm không còn ở trạng thái chờ.',
  'join request not found': 'Không tìm thấy yêu cầu tham gia nhóm.',
  'membership is not a pending join request': 'Yêu cầu tham gia nhóm không còn ở trạng thái chờ duyệt.',
  'at least 2 group member (include creator) are needed to join':
    'Nhóm cần ít nhất 2 thành viên (bao gồm trưởng nhóm) để thực hiện thao tác này.',
  'no admin or member to transfer ownership to':
    'Bạn là thành viên duy nhất nên không thể chuyển quyền trưởng nhóm. Vui lòng mời thêm thành viên hoặc xoá nhóm.',
  'cannot kick the group owner': 'Không thể xoá trưởng nhóm.',
  'cannot kick yourself': 'Không thể tự xoá chính mình khỏi nhóm.',
  'insufficient role to kick this member': 'Bạn không đủ quyền để xoá thành viên này.',
  'can only update your own nickname': 'Bạn chỉ có thể đổi biệt danh của chính mình.',
  'unsupported content type': 'Định dạng ảnh không được hỗ trợ (chỉ chấp nhận JPEG, PNG, WebP).',
  'invalid image path': 'Đường dẫn ảnh tải lên không hợp lệ.',
  'invalid storage object path': 'Đường dẫn tệp lưu trữ không hợp lệ.',
  'file not uploaded': 'Ảnh chưa được tải lên thành công. Vui lòng thử lại.',
};

function asHttpError(err: unknown): HttpErrorLike | null {
  if (typeof err !== 'object' || err === null) {
    return null;
  }
  return err as HttpErrorLike;
}

function getPayload(err: unknown): BackendErrorPayload | undefined {
  const httpErr = asHttpError(err);
  const data = httpErr?.response?.data;
  if (typeof data === 'object' && data !== null) {
    return data;
  }
  return undefined;
}

export function getApiStatus(err: unknown): number | undefined {
  const httpErr = asHttpError(err);
  if (typeof httpErr?.response?.status === 'number') {
    return httpErr.response.status;
  }
  const payload = getPayload(err);
  if (typeof payload?.status === 'number') {
    return payload.status;
  }
  return undefined;
}

export function getApiFieldErrors(err: unknown): Record<string, string> {
  const payload = getPayload(err);
  const rawErrors = payload?.errors;
  if (!rawErrors || typeof rawErrors !== 'object') {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawErrors)) {
    if (typeof value === 'string' && value.trim()) {
      result[key] = value.trim();
    }
  }
  return result;
}

export function getApiErrorMessage(err: unknown, fallback?: string): string {
  const httpErr = asHttpError(err);
  const status = getApiStatus(err);

  if (!httpErr?.response) {
    if (httpErr?.code === 'ECONNABORTED') {
      return TIMEOUT_ERROR_MESSAGE;
    }
    if (httpErr?.isAxiosError || httpErr?.code === 'ERR_NETWORK') {
      return NETWORK_ERROR_MESSAGE;
    }
    if (err instanceof Error && err.message.trim()) {
      return err.message.trim();
    }
    return fallback || DEFAULT_FALLBACK_MESSAGE;
  }

  if (status === 429 || status === 502 || status === 503) {
    return STATUS_FALLBACK_MESSAGES[status];
  }

  const payload = getPayload(err);
  const rawMessage = typeof payload?.message === 'string' ? payload.message.trim() : '';

  if (rawMessage) {
    const normalized = rawMessage.toLowerCase();
    if (KNOWN_BACKEND_MESSAGES[normalized]) {
      return KNOWN_BACKEND_MESSAGES[normalized];
    }
    if (
      normalized.includes('duplicate key') ||
      normalized.includes('unique constraint') ||
      normalized.includes('sqlstate 23505')
    ) {
      return 'Tên đăng nhập hoặc email đã tồn tại.';
    }
    if (!GENERIC_BACKEND_MESSAGES.has(normalized)) {
      return rawMessage;
    }
  }

  const fieldErrors = getApiFieldErrors(err);
  const fieldValues = Object.values(fieldErrors);
  if (fieldValues.length > 0) {
    return fieldValues.join('; ');
  }

  if (status !== undefined && STATUS_FALLBACK_MESSAGES[status]) {
    return STATUS_FALLBACK_MESSAGES[status];
  }

  return fallback || DEFAULT_FALLBACK_MESSAGE;
}
