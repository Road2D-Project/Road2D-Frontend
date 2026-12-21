import { Platform } from 'react-native';
import apiClient from './index';

export type AssetAccessSupport = 'POST' | 'COMMENT' | 'MESSAGE';

export type AssetStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'READY'
  | 'REJECTED'
  | 'CONFIRMED'
  | 'DELETING'
  | 'DELETED';

export interface UploadAssetInput {
  uri: string;
  name: string;
  contentType: string;
  sizeBytes?: number;
}

export interface UploadAssetOptions {
  conversationId?: string;
}

export interface UploadedAssetResult {
  assetId: string;
  contentType: string;
  assetName: string;
  sizeBytes: number;
  status: AssetStatus;
  url?: string;
  urlExpiresAt?: string;
}

export interface AssetMetadataResponse {
  assetId: string;
  assetName: string;
  contentType: string;
  sizeBytes: number;
  status: AssetStatus;
  url?: string;
  urlExpiresAt?: string;
  rejectionReason?: string;
  createdTime: string;
}

interface UploadSignResponse {
  url: string;
  path: string;
  method: string;
  headers: Record<string, string>;
  expiresAt: string;
  AssetId?: string;
  assetId?: string;
}

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const VIDEO_MIMES = new Set(['video/mp4', 'video/webm']);
const AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp4',
  'audio/aac',
  'audio/ogg',
  'audio/webm',
  'audio/wav',
]);

export const MAX_IMAGE_BYTES = 50_000_000;
export const MAX_VIDEO_BYTES = 25_000_000;
export const MAX_AUDIO_BYTES = 5_000_000;
export const MAX_CHAT_MEDIA_FILES = 6;
export const MAX_CHAT_TOTAL_BYTES = 100_000_000;
export const MAX_POST_TOTAL_BYTES = 100_000_000;

const INSPECTION_POLL_INTERVAL_MS = 1200;
const MAX_INSPECTION_POLLS = 38; // ~45 giây chờ ProcessingWorker (chu kỳ 2s) kiểm duyệt file

const waitMs = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Chuẩn hoá MIME type từ extension khi thiết bị không trả kèm contentType.
 */
export function inferMimeTypeFromFileName(fileName: string, fallback = 'image/jpeg'): string {
  const lower = (fileName || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.aac')) return 'audio/aac';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  return fallback;
}

function sanitizeAssetName(rawName: string, contentType: string): string {
  const cleaned = (rawName || '')
    .replace(/[/\\\0\r\n]/g, '_')
    .trim();
  if (cleaned.length > 0) {
    return cleaned.slice(0, 240);
  }
  const ext = contentType.split('/')[1]?.replace('jpeg', 'jpg') || 'bin';
  return `media_${Date.now()}.${ext}`;
}

function formatRejectionMessage(assetName: string, reason?: string): string {
  if (!reason || reason === 'invalid_media') {
    return `Tệp "${assetName}" không đạt kiểm duyệt định dạng, kích thước hoặc thời lượng cho phép.`;
  }
  return `Tệp "${assetName}" bị từ chối kiểm duyệt (${reason}).`;
}

export function validateAssetAgainstBackendPolicy(
  contentType: string,
  sizeBytes: number,
  support: AssetAccessSupport
): void {
  const normalized = (contentType || '').toLowerCase().split(';')[0].trim();

  const isImage = IMAGE_MIMES.has(normalized);
  const isVideo = VIDEO_MIMES.has(normalized);
  const isAudio = AUDIO_MIMES.has(normalized);

  if (support === 'POST' || support === 'COMMENT') {
    if (!isImage && !isVideo) {
      throw new Error('Bài viết và bình luận chỉ hỗ trợ ảnh (PNG, JPG, WebP) hoặc video (MP4, WebM).');
    }
  } else if (!isImage && !isVideo && !isAudio) {
    throw new Error(
      'Tin nhắn chỉ hỗ trợ ảnh (PNG, JPG, WebP) hoặc video (MP4, WebM) đúng định dạng máy chủ.'
    );
  }

  if (sizeBytes <= 0) {
    throw new Error(
      `Không thể đọc kích thước tệp đã chọn.\n\n[Chẩn đoán: CLIENT_POLICY | POST /v1/assets/upload (type=${normalized}, sizeBytes=${sizeBytes}) | Raw: "invalid_size_bytes"]`
    );
  }
  const actualMb = (sizeBytes / 1_000_000).toFixed(2);
  if (isImage && sizeBytes > MAX_IMAGE_BYTES) {
    throw new Error(
      `Ảnh nặng ${actualMb} MB, vượt quá giới hạn tối đa 50 MB (50.000.000 bytes) của máy chủ. Vui lòng chọn ảnh nhẹ hơn hoặc cắt bớt trước khi gửi.\n\n[Chẩn đoán: CLIENT_POLICY | POST /v1/assets/upload | Sent: type=${normalized}, sizeBytes=${sizeBytes}, limit=${MAX_IMAGE_BYTES} (MediaPolicy.MaxImageBytes) | Raw: "image_exceeds_50mb_policy"]`
    );
  }
  if (isVideo && sizeBytes > MAX_VIDEO_BYTES) {
    throw new Error(
      `Video nặng ${actualMb} MB, vượt quá giới hạn tối đa 25 MB (25.000.000 bytes) của máy chủ.\n\n[Chẩn đoán: CLIENT_POLICY | POST /v1/assets/upload | Sent: type=${normalized}, sizeBytes=${sizeBytes}, limit=${MAX_VIDEO_BYTES} | Raw: "video_exceeds_25mb_policy"]`
    );
  }
  if (isAudio && sizeBytes > MAX_AUDIO_BYTES) {
    throw new Error(
      `Tệp âm thanh nặng ${actualMb} MB, vượt quá giới hạn tối đa 5 MB (5.000.000 bytes) của máy chủ.\n\n[Chẩn đoán: CLIENT_POLICY | POST /v1/assets/upload | Sent: type=${normalized}, sizeBytes=${sizeBytes}, limit=${MAX_AUDIO_BYTES} | Raw: "audio_exceeds_5mb_policy"]`
    );
  }
}

export interface PresignedUploadTarget {
  url: string;
  path?: string;
  method?: string;
  headers?: Record<string, string>;
  expiresAt?: string;
}

/**
 * Đọc Blob thực tế từ URI thiết bị và tính chính xác byte length để khớp với presigned Content-Length của Backend.
 */
export async function readLocalMediaBlob(
  uri: string,
  knownSizeBytes?: number
): Promise<{ blob: Blob; sizeBytes: number }> {
  const fileRes = await fetch(uri);
  const blob = await fileRes.blob();
  let sizeBytes = blob.size;
  if (!sizeBytes || sizeBytes <= 0) {
    try {
      const buffer = await blob.arrayBuffer();
      sizeBytes = buffer.byteLength;
    } catch {
      sizeBytes = 0;
    }
  }
  if ((!sizeBytes || sizeBytes <= 0) && knownSizeBytes && knownSizeBytes > 0) {
    sizeBytes = knownSizeBytes;
  }
  return { blob, sizeBytes };
}

/**
 * Tải Blob trực tiếp lên Cloudflare R2 bằng fetch thuần (không qua apiClient) kèm đầy đủ signed headers.
 */
export async function putBlobToPresignedUrl(
  signed: PresignedUploadTarget,
  blob: Blob,
  fallbackContentType: string,
  itemLabel: string,
  diagMeta: string
): Promise<void> {
  const putHeaders: Record<string, string> = {};
  if (signed.headers) {
    for (const [k, v] of Object.entries(signed.headers)) {
      if (Platform.OS === 'web' && k.toLowerCase() === 'content-length') {
        continue;
      }
      putHeaders[k] = v;
    }
  }
  if (!putHeaders['Content-Type'] && !putHeaders['content-type']) {
    putHeaders['Content-Type'] = fallbackContentType;
  }

  const putRes = await fetch(signed.url, {
    method: signed.method || 'PUT',
    headers: putHeaders,
    body: blob,
  });

  if (!putRes.ok) {
    const hostMatch = signed.url.match(/^https?:\/\/([^/?#]+)/i);
    const storageHost = hostMatch ? hostMatch[1] : 'object-storage';
    const rawBody = await putRes.text().catch(() => '');
    const snippet = rawBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    throw new Error(
      `Không thể tải ${itemLabel} lên kho lưu trữ (HTTP ${putRes.status}).\n\n[Chẩn đoán: R2_PUT HTTP ${putRes.status} | PUT ${storageHost} | Sent: ${diagMeta} | Raw: "${snippet || putRes.statusText || 'put_failed'}"]`
    );
  }
}

const assetService = {
  /**
   * Luồng tải media trực tiếp lên Cloudflare R2 gồm 4 bước chuẩn Backend mới:
   * 1. POST /v1/assets/upload -> nhận presigned staging PUT URL & AssetId (kèm conversationId nếu access_support=message)
   * 2. PUT <signed.url> với binary blob (không qua apiClient để giữ nguyên chữ ký R2)
   * 3. POST /v1/assets/:assetsId/confirm -> kích hoạt worker kiểm duyệt (trả 202 PROCESSING hoặc 200 READY)
   * 4. Poll GET /v1/assets/:assetsId cho tới khi status === READY (hoặc REJECTED) mới cho phép gắn vào Post/Comment/Message
   */
  uploadAsset: async (
    input: UploadAssetInput,
    support: AssetAccessSupport,
    options?: UploadAssetOptions
  ): Promise<UploadedAssetResult> => {
    if (support === 'MESSAGE' && !options?.conversationId) {
      throw new Error('Thiếu mã cuộc trò chuyện để tải ảnh hoặc video lên.');
    }

    const { blob, sizeBytes: actualBlobSize } = await readLocalMediaBlob(
      input.uri,
      input.sizeBytes
    );

    const rawMime = (input.contentType || blob.type || inferMimeTypeFromFileName(input.name)).toLowerCase();
    const contentType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime.split(';')[0].trim();
    const sizeBytes = actualBlobSize;
    const assetName = sanitizeAssetName(input.name, contentType);

    validateAssetAgainstBackendPolicy(contentType, sizeBytes, support);

    const requestBody: Record<string, unknown> = {
      contentType,
      assetName,
      sizeBytes,
      access_support: support.toLowerCase(),
    };
    if (support === 'MESSAGE' && options?.conversationId) {
      requestBody.conversationId = options.conversationId;
    }

    const signRes = await apiClient.post<UploadSignResponse>('/assets/upload', requestBody);

    const signed = signRes.data;
    const assetId = signed.AssetId || signed.assetId;
    if (!signed?.url || !assetId) {
      throw new Error(
        `Máy chủ không trả về thông tin tải lên hợp lệ.\n\n[Chẩn đoán: ASSET_SIGN_INVALID | POST /v1/assets/upload | Sent: assetName=${assetName}, access_support=${support.toLowerCase()}, contentType=${contentType}, sizeBytes=${sizeBytes} | Raw: "missing url or assetId"]`
      );
    }

    await putBlobToPresignedUrl(
      signed,
      blob,
      contentType,
      `"${assetName}"`,
      `assetSupport=${support.toLowerCase()}, contentType=${contentType}, size=${sizeBytes}B`
    );

    const confirmRes = await apiClient.post<AssetMetadataResponse>(`/assets/${assetId}/confirm`);
    let latestMeta = confirmRes.data;

    if (latestMeta?.status === 'REJECTED') {
      throw new Error(formatRejectionMessage(assetName, latestMeta.rejectionReason));
    }

    if (latestMeta?.status !== 'READY') {
      let attempts = 0;
      while (attempts < MAX_INSPECTION_POLLS) {
        await waitMs(INSPECTION_POLL_INTERVAL_MS);
        attempts += 1;
        latestMeta = await assetService.getAsset(assetId);
        if (latestMeta?.status === 'READY') {
          break;
        }
        if (latestMeta?.status === 'REJECTED') {
          throw new Error(formatRejectionMessage(assetName, latestMeta.rejectionReason));
        }
        if (latestMeta?.status === 'DELETED' || latestMeta?.status === 'DELETING') {
          throw new Error(`Tệp "${assetName}" không còn khả dụng. Vui lòng chọn lại.`);
        }
      }
    }

    if (latestMeta?.status !== 'READY') {
      throw new Error(
        `Tệp "${assetName}" đang được hệ thống kiểm duyệt lâu hơn dự kiến. Vui lòng thử lại sau ít phút.`
      );
    }

    return {
      assetId,
      contentType: latestMeta.contentType || contentType,
      assetName: latestMeta.assetName || assetName,
      sizeBytes: latestMeta.sizeBytes || sizeBytes,
      status: latestMeta.status,
      url: latestMeta.url,
      urlExpiresAt: latestMeta.urlExpiresAt,
    };
  },

  getAsset: async (assetId: string): Promise<AssetMetadataResponse> => {
    const res = await apiClient.get<AssetMetadataResponse>(`/assets/${assetId}`);
    return res.data;
  },

  deleteUnclaimedAsset: async (assetId: string): Promise<void> => {
    await apiClient.delete(`/assets/${assetId}`);
  },
};

export default assetService;
