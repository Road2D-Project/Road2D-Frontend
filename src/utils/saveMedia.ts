import { Alert } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import assetService from '../services/api/assetService';

export interface SaveMediaInput {
  url: string;
  assetId?: string;
  contentType?: string;
}

export type SaveMediaResult = 'saved' | 'denied';

function inferExtension(url: string, contentType?: string): string {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('png')) return 'png';
  if (ct.includes('webp')) return 'webp';
  if (ct.includes('gif')) return 'gif';
  if (ct.includes('quicktime') || ct.includes('mov')) return 'mov';
  if (ct.includes('video/')) return 'mp4';
  if (ct.includes('jpeg') || ct.includes('jpg')) return 'jpg';

  const cleanPath = (url.split('?')[0] || '').toLowerCase();
  const match = cleanPath.match(/\.(jpg|jpeg|png|webp|gif|mp4|mov)$/);
  if (match) return match[1] === 'jpeg' ? 'jpg' : match[1];
  return 'jpg';
}

/**
 * Tải ảnh hoặc video từ URL (tự làm mới presigned URL qua assetId nếu hết hạn)
 * và lưu trực tiếp vào thư viện ảnh trên thiết bị.
 */
export async function saveMediaToGallery(
  input: SaveMediaInput
): Promise<SaveMediaResult> {
  const url = (input.url || '').trim();
  if (!url) {
    throw new Error('Đường dẫn tệp phương tiện không hợp lệ.');
  }

  // Chỉ xin quyền ghi vào thư viện ảnh (writeOnly = true)
  const permission = await MediaLibrary.requestPermissionsAsync(true);
  if (!permission.granted) {
    Alert.alert(
      'Cần quyền truy cập thư viện',
      'Vui lòng cấp quyền lưu ảnh và video vào thư viện trong Cài đặt của thiết bị.'
    );
    return 'denied';
  }

  // Nếu là tệp local (chọn từ máy nhưng chưa đăng) thì lưu trực tiếp
  if (url.startsWith('file://') || url.startsWith('ph://') || url.startsWith('content://')) {
    await MediaLibrary.saveToLibraryAsync(url);
    return 'saved';
  }

  const ext = inferExtension(url, input.contentType);
  const tempFile = new File(
    Paths.cache,
    `road2d_${Date.now()}_${Math.floor(Math.random() * 10000)}.${ext}`
  );

  try {
    let downloaded: File;
    try {
      downloaded = await File.downloadFileAsync(url, tempFile, { idempotent: true });
    } catch (downloadErr: unknown) {
      if (!input.assetId) {
        throw downloadErr;
      }
      const meta = await assetService.getAsset(input.assetId);
      if (!meta?.url) {
        throw downloadErr;
      }
      downloaded = await File.downloadFileAsync(meta.url, tempFile, { idempotent: true });
    }

    await MediaLibrary.saveToLibraryAsync(downloaded.uri);
    return 'saved';
  } finally {
    try {
      if (tempFile.exists) {
        tempFile.delete();
      }
    } catch {
      // Bỏ qua lỗi dọn tệp tạm trong cache
    }
  }
}
