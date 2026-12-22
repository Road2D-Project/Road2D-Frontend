/**
 * apiError.ts
 * Chuẩn hoá đọc lỗi từ Road2D-Backend (share.ErrorResponse: { status, message, errors? })
 * và mã lỗi HTTP phổ biến sang thông báo tiếng Việt rõ ràng, kèm khối [Chẩn đoán: ...]
 * và tiện ích sao chép/chia sẻ lỗi trên điện thoại demo.
 */

import { Alert, Share } from 'react-native';
import { API_BASE_URL } from '../config/env';

export const DIAGNOSTIC_MARKER = '[Chẩn đoán:';

interface BackendErrorPayload {
  status?: number;
  message?: string;
  error?: string;
  detail?: string;
  errors?: Record<string, unknown>;
}

interface HttpConfigLike {
  method?: string;
  url?: string;
  baseURL?: string;
  params?: Record<string, unknown>;
  data?: unknown;
}

interface HttpErrorLike {
  isAxiosError?: boolean;
  code?: string;
  message?: string;
  diagnosticContext?: string;
  config?: HttpConfigLike;
  response?: {
    status?: number;
    data?: BackendErrorPayload | string;
  };
}

const DEFAULT_FALLBACK_MESSAGE = 'Đã có lỗi xảy ra. Vui lòng thử lại.';
const NETWORK_ERROR_MESSAGE = 'Không thể kết nối tới máy chủ. Vui lòng kiểm tra mạng và thử lại.';
const TIMEOUT_ERROR_MESSAGE = 'Kết nối quá thời gian chờ. Vui lòng thử lại sau.';

const SECRET_KEY_REGEX = /password|token|secret|key|auth|otp|pin|credential/i;
const SAFE_SCALAR_KEYS = new Set([
  'action',
  'access_support',
  'tier',
  'role',
  'status',
  'contentType',
  'sizeBytes',
  'purpose',
  'vote',
  'type',
  'limit',
]);

const STATUS_FALLBACK_MESSAGES: Record<number, string> = {
  400: 'Dữ liệu không hợp lệ, vui lòng kiểm tra lại.',
  401: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.',
  403: 'Bạn không có quyền thực hiện thao tác này.',
  404: 'Không tìm thấy dữ liệu yêu cầu.',
  409: 'Thao tác bị xung đột với trạng thái hiện tại.',
  410: 'Dữ liệu đồng bộ đã cũ, vui lòng tải lại trang.',
  413: 'Tệp hoặc dữ liệu gửi lên vượt quá dung lượng cho phép.',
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

export const KNOWN_BACKEND_MESSAGES: Record<string, string> = {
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
  'unsupported content type': 'Định dạng tệp không được hỗ trợ.',
  'sizebytes must be a positive integer':
    'Không xác định được kích thước tệp hợp lệ (sizeBytes phải > 0) khi xin quyền tải ảnh lên máy chủ.',
  'invalid image path': 'Đường dẫn ảnh tải lên không hợp lệ.',
  'invalid invite token': 'Mã mời không hợp lệ. Vui lòng kiểm tra lại mã mời (định dạng UUID).',
  'invalid storage object path': 'Đường dẫn tệp lưu trữ không hợp lệ.',
  'r2 storage is not configured':
    'Kho lưu trữ ảnh (R2) phía máy chủ chưa được cấu hình. Vui lòng bổ sung đủ 4 biến R2_* vào file .env của Backend rồi khởi động lại server.',
  'invalid media configuration':
    'Cấu hình giới hạn tệp phương tiện phía máy chủ chưa hợp lệ.',
  'storage sign request failed':
    'Không thể tạo đường dẫn tải ảnh từ kho lưu trữ, vui lòng thử lại.',
  'storage metadata request failed':
    'Không thể kiểm tra tệp trên kho lưu trữ, vui lòng thử lại.',
  'storage delete request failed':
    'Không thể xoá tệp cũ trên kho lưu trữ, vui lòng thử lại.',
  'invalid media path': 'Đường dẫn tệp phương tiện không hợp lệ.',
  'file not uploaded': 'Ảnh chưa được tải lên thành công. Vui lòng thử lại.',
  'asset upload quota exceeded':
    'Bạn đã đạt giới hạn số lượng hoặc dung lượng tệp tải lên. Vui lòng thử lại sau.',
  'asset not found': 'Không tìm thấy tệp phương tiện hoặc bạn không có quyền truy cập.',
  'asset state conflict': 'Tệp phương tiện đang được xử lý hoặc ở trạng thái không hợp lệ.',
  'media failed byte, format, codec or duration inspection':
    'Tệp phương tiện không đạt kiểm duyệt định dạng, kích thước hoặc thời lượng cho phép.',
  'media inspector unavailable':
    'Hệ thống kiểm duyệt phương tiện tạm thời gián đoạn, vui lòng thử lại sau.',
  'uploaded file does not match declared content type or size':
    'Dung lượng hoặc định dạng tệp tải lên không khớp với thông tin đã khai báo.',
  'invalid asset input': 'Thông tin tệp phương tiện gửi lên không hợp lệ.',
  'invalid_media': 'Tệp ảnh hoặc video không hợp lệ hoặc vượt quá giới hạn hệ thống.',
  'post media integration is not available':
    'Không thể tải ảnh/video đính kèm vì kho lưu trữ (R2) phía máy chủ chưa sẵn sàng hoặc chưa được cấu hình trong .env của Backend.',
  'profile images temporarily unavailable':
    'Không thể tải ảnh đại diện lúc này vì kho lưu trữ ảnh (R2) phía máy chủ chưa sẵn sàng hoặc chưa cấu hình biến R2_* trong .env.',
  'invalid trip preferences': 'Tuỳ chọn hiển thị chuyến đi không hợp lệ.',
  'hidden must be true or false': 'Giá trị ẩn/hiện chuyến đi không hợp lệ.',
  'could not update or list personal trips':
    'Không thể cập nhật hoặc tải danh sách chuyến đi cá nhân lúc này.',
  'social temporarily unavailable':
    'Dịch vụ cộng đồng tạm thời gặp sự cố khi truy vấn dữ liệu từ máy chủ.',
  'chat temporarily unavailable':
    'Dịch vụ trò chuyện tạm thời gặp sự cố khi xử lý yêu cầu.',
  'authentication temporarily unavailable':
    'Dịch vụ xác thực đang tạm gián đoạn trên máy chủ, vui lòng thử lại.',
  'session validation unavailable':
    'Không thể kiểm tra phiên đăng nhập trên máy chủ, vui lòng thử lại.',
  'goong_playground_key is not set': 'Máy chủ chưa cấu hình khoá Goong Map.',
  'profile request too large': 'Dữ liệu hồ sơ gửi lên vượt quá dung lượng cho phép.',
  'invalid profile request': 'Dữ liệu cập nhật hồ sơ không hợp lệ.',
  'profile temporarily unavailable':
    'Dịch vụ hồ sơ cá nhân tạm thời gián đoạn, vui lòng thử lại.',
  'invalid profile: supply at least one string or null; displayname/vehiclename max 100, bio max 500, vehiclenote max 200 characters':
    'Thông tin hồ sơ không hợp lệ (tên hiển thị và tên xe tối đa 100 ký tự, giới thiệu tối đa 500 ký tự, ghi chú xe tối đa 200 ký tự).',
  'message must be text with at most 500 characters': 'Lời giới thiệu tối đa 500 ký tự.',
  'expected one json object': 'Định dạng dữ liệu gửi lên không hợp lệ.',
  'invalid query': 'Tham số truy vấn không hợp lệ hoặc trang dữ liệu đã hết hạn.',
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

function sanitizeInlineText(input: string, maxLen: number = 140): string {
  const collapsed = input.replace(/\s+/g, ' ').replace(/"/g, "'").trim();
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, maxLen - 3)}...`;
}

function extractHostFromUrl(rawUrl?: string): string {
  const candidate = (rawUrl || API_BASE_URL || '').trim();
  const match = candidate.match(/^https?:\/\/([^/?#]+)/i);
  return match ? match[1] : '';
}

function buildCleanPathAndQuery(config?: HttpConfigLike): string {
  if (!config?.url && !config?.method) return '';
  const rawUrl = String(config?.url || '').trim();
  const rawBase = String(config?.baseURL || '').trim();

  // Trích phần path của baseURL (ví dụ "/v1") để ghép với endpoint tương đối
  let basePath = '';
  if (rawBase) {
    const strippedBase = rawBase.replace(/^https?:\/\/[^/?#]+/i, '');
    basePath = strippedBase.replace(/\/+$/, '');
  }

  let pathOnly = rawUrl.replace(/^https?:\/\/[^/?#]+/i, '');
  if (pathOnly && !pathOnly.startsWith('/')) {
    pathOnly = `/${pathOnly}`;
  }

  // Nếu path chưa chứa basePath (ví dụ /trips thay vì /v1/trips), ghép vào để dev dễ đối chiếu router
  let fullPath = pathOnly || basePath || '/';
  if (basePath && !fullPath.startsWith(`${basePath}/`) && fullPath !== basePath) {
    fullPath = `${basePath}${fullPath}`;
  }

  // Che token trong path reset-password/<token> hoặc user/reset-password/<token>
  fullPath = fullPath.replace(
    /(\/auth\/(?:user\/)?reset-password\/)([^/?#]+)/i,
    '$1<hidden>'
  );

  // Che param nhạy cảm nếu đã gắn sẵn vào query của url
  fullPath = fullPath.replace(
    /([?&])([^=&]*(?:token|password|secret|key|auth|otp)[^=&]*)=([^&]*)/gi,
    '$1$2=<hidden>'
  );

  // Nối thêm config.params nếu có
  const params = config?.params;
  if (params && typeof params === 'object') {
    const queryPairs: string[] = [];
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null || v === '') continue;
      if (SECRET_KEY_REGEX.test(k)) {
        queryPairs.push(`${k}=<hidden>`);
      } else {
        const strVal = sanitizeInlineText(String(v), 32);
        queryPairs.push(`${k}=${strVal}`);
      }
    }
    if (queryPairs.length > 0) {
      const sep = fullPath.includes('?') ? '&' : '?';
      fullPath = `${fullPath}${sep}${queryPairs.join('&')}`;
    }
  }

  const method = (config?.method || 'GET').toUpperCase();
  return `${method} ${fullPath}`;
}

function summarizeSentData(data: unknown): string {
  if (data === undefined || data === null || data === '') return '';
  if (typeof FormData !== 'undefined' && data instanceof FormData) {
    return 'FormData';
  }
  let parsed: unknown = data;
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return `body(${trimmed.length}B)`;
      }
    } else {
      return `body(${trimmed.length}B)`;
    }
  }
  if (Array.isArray(parsed)) {
    return `array[${parsed.length}]`;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return '';
  }

  const parts: string[] = [];
  const entries = Object.entries(parsed as Record<string, unknown>);
  for (let i = 0; i < entries.length && i < 6; i++) {
    const [k, v] = entries[i];
    if (v === undefined) continue;
    if (SECRET_KEY_REGEX.test(k)) {
      parts.push(`${k}=<hidden>`);
    } else if (Array.isArray(v)) {
      parts.push(`${k}[${v.length}]`);
    } else if (
      SAFE_SCALAR_KEYS.has(k) &&
      (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
    ) {
      parts.push(`${k}=${sanitizeInlineText(String(v), 24)}`);
    } else if (typeof v === 'boolean' || typeof v === 'number') {
      parts.push(`${k}=${v}`);
    } else {
      parts.push(k);
    }
  }
  if (entries.length > 6) {
    parts.push(`+${entries.length - 6} fields`);
  }
  const summary = parts.join(', ');
  return summary.length > 96 ? `${summary.slice(0, 93)}...` : summary;
}

export function extractRawBackendMessage(err: unknown): string {
  const httpErr = asHttpError(err);
  const data = httpErr?.response?.data;
  if (typeof data === 'object' && data !== null) {
    const msg = data.message || data.error || data.detail;
    if (typeof msg === 'string' && msg.trim()) {
      return msg.trim();
    }
  }
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (
      trimmed &&
      !trimmed.toLowerCase().startsWith('<!doctype') &&
      !trimmed.toLowerCase().startsWith('<html')
    ) {
      return trimmed;
    }
  }
  return '';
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

/**
 * Tạo chuỗi chuẩn [Chẩn đoán: ...] (chỉ dùng dấu "|" ASCII để tương thích quy chuẩn UI).
 */
export function formatDiagnosticTag(err: unknown, context?: string): string {
  const httpErr = asHttpError(err);
  const status = getApiStatus(err);
  const endpoint = buildCleanPathAndQuery(httpErr?.config) || context || httpErr?.diagnosticContext || '';
  const rawBackend = extractRawBackendMessage(err);
  const fieldErrors = getApiFieldErrors(err);
  const fieldEntries = Object.entries(fieldErrors);
  const sentSummary = summarizeSentData(httpErr?.config?.data);

  if (!httpErr && typeof err !== 'string' && !(err instanceof Error) && !context) {
    return '';
  }

  const parts: string[] = [];

  if (status !== undefined) {
    parts.push(`HTTP ${status}`);
  } else if (httpErr?.code) {
    parts.push(httpErr.code);
  } else if (endpoint || err instanceof Error) {
    parts.push('CLIENT_ERR');
  }

  if (endpoint) {
    parts.push(endpoint);
  }

  if (rawBackend) {
    parts.push(`BE: "${sanitizeInlineText(rawBackend, 140)}"`);
  } else if (!httpErr?.response && err instanceof Error && err.message.trim()) {
    const cleanErrMsg = err.message.split(DIAGNOSTIC_MARKER)[0].trim();
    if (cleanErrMsg) {
      parts.push(`Raw: "${sanitizeInlineText(cleanErrMsg, 120)}"`);
    }
  }

  if (fieldEntries.length > 0) {
    const joinedFields = fieldEntries
      .map(([k, v]) => `${k}=${sanitizeInlineText(v, 50)}`)
      .join(', ');
    parts.push(`Fields: ${sanitizeInlineText(joinedFields, 130)}`);
  }

  if (sentSummary) {
    parts.push(`Sent: ${sentSummary}`);
  }

  if (status === undefined || status >= 500 || status === 404) {
    const host = extractHostFromUrl(httpErr?.config?.baseURL);
    if (host) {
      parts.push(`Host: ${host}`);
    }
  }

  if (parts.length === 0) {
    return '';
  }
  return `${DIAGNOSTIC_MARKER} ${parts.join(' | ')}]`;
}

/**
 * Gắn khối [Chẩn đoán: ...] vào cuối thông báo lỗi (chống gắn trùng 2 lần).
 */
export function appendDiagnosticTag(
  userMessage: string,
  err: unknown,
  context?: string
): string {
  const cleanMsg = (userMessage || DEFAULT_FALLBACK_MESSAGE).trim();
  if (cleanMsg.includes(DIAGNOSTIC_MARKER)) {
    return cleanMsg;
  }

  // Nếu Error được ném từ service (như R2_PUT) đã mang sẵn tag [Chẩn đoán: ...]
  if (err instanceof Error && err.message.includes(DIAGNOSTIC_MARKER)) {
    const idx = err.message.indexOf(DIAGNOSTIC_MARKER);
    const existingTag = err.message.slice(idx).trim();
    if (existingTag) {
      return `${cleanMsg}\n\n${existingTag}`;
    }
  }

  const tag = formatDiagnosticTag(err, context);
  return tag ? `${cleanMsg}\n\n${tag}` : cleanMsg;
}

/**
 * Tách thông báo lỗi thành phần mô tả tiếng Việt và khối [Chẩn đoán: ...] riêng để render UI gọn gàng.
 */
export function splitDiagnosticMessage(fullMessage: string): {
  summary: string;
  diagnostic: string | null;
} {
  const text = (fullMessage || '').trim();
  const idx = text.indexOf(DIAGNOSTIC_MARKER);
  if (idx === -1) {
    return { summary: text, diagnostic: null };
  }
  const summary = text.slice(0, idx).trim();
  const diagnostic = text.slice(idx).trim();
  return { summary: summary || DEFAULT_FALLBACK_MESSAGE, diagnostic };
}

/**
 * Mở hộp thoại Chia sẻ / Sao chép hệ thống trên iOS & Android Expo Go (không cần native module ngoài).
 */
export async function copyOrShareErrorReport(title: string, message: string): Promise<void> {
  try {
    const body = `[Road2D Báo lỗi] ${title}\n${message.trim()}`;
    await Share.share({
      title: `Báo lỗi Road2D: ${title}`,
      message: body,
    });
  } catch {
    // Người dùng huỷ hộp thoại chia sẻ
  }
}

export function getApiErrorMessage(
  err: unknown,
  fallback?: string,
  context?: string
): string {
  const httpErr = asHttpError(err);
  const status = getApiStatus(err);

  if (!httpErr?.response) {
    let summary = fallback || DEFAULT_FALLBACK_MESSAGE;
    const rawMsg = err instanceof Error ? err.message.trim() : '';
    const lowerRaw = rawMsg.toLowerCase();

    if (httpErr?.code === 'ECONNABORTED' || lowerRaw.includes('timeout of')) {
      summary = TIMEOUT_ERROR_MESSAGE;
    } else if (
      httpErr?.isAxiosError ||
      httpErr?.code === 'ERR_NETWORK' ||
      lowerRaw === 'network error'
    ) {
      summary = NETWORK_ERROR_MESSAGE;
    } else if (rawMsg) {
      if (rawMsg.includes(DIAGNOSTIC_MARKER)) {
        return rawMsg;
      }
      summary = rawMsg;
    }

    return appendDiagnosticTag(summary, err, context);
  }

  if (status === 429 || status === 502) {
    return appendDiagnosticTag(STATUS_FALLBACK_MESSAGES[status], err, context);
  }

  const rawMessage = extractRawBackendMessage(err);

  if (rawMessage) {
    const normalized = rawMessage.toLowerCase();
    if (KNOWN_BACKEND_MESSAGES[normalized]) {
      return appendDiagnosticTag(KNOWN_BACKEND_MESSAGES[normalized], err, context);
    }
    if (
      normalized.includes('duplicate key') ||
      normalized.includes('unique constraint') ||
      normalized.includes('sqlstate 23505')
    ) {
      return appendDiagnosticTag('Tên đăng nhập hoặc email đã tồn tại.', err, context);
    }
    if (!GENERIC_BACKEND_MESSAGES.has(normalized)) {
      return appendDiagnosticTag(rawMessage, err, context);
    }
  }

  const fieldErrors = getApiFieldErrors(err);
  const fieldValues = Object.values(fieldErrors);
  if (fieldValues.length > 0) {
    return appendDiagnosticTag(fieldValues.join('; '), err, context);
  }

  if (status !== undefined && STATUS_FALLBACK_MESSAGES[status]) {
    return appendDiagnosticTag(STATUS_FALLBACK_MESSAGES[status], err, context);
  }

  return appendDiagnosticTag(fallback || DEFAULT_FALLBACK_MESSAGE, err, context);
}

/**
 * Hiển thị Alert lỗi có sẵn khối [Chẩn đoán: ...] và nút 1-chạm "Sao chép / Gửi lỗi".
 */
export function showErrorAlert(
  title: string,
  err: unknown,
  fallback?: string,
  context?: string
): void {
  const message =
    typeof err === 'string'
      ? err
      : getApiErrorMessage(err, fallback, context);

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
