import { Alert, Linking } from 'react-native';

export interface SharedLocationPayload {
  name: string;
  address?: string;
  lat: number;
  lng: number;
}

const LOCATION_MARKER_PREFIX = 'Vị trí đã chia sẻ:';
const GOOGLE_MAPS_QUERY_REGEX =
  /https?:\/\/(?:www\.)?(?:google\.com\/maps|maps\.google\.com)\/?\?[^\s]*q=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/i;

/**
 * Mã hoá vị trí thành tin nhắn văn bản chuẩn để gửi qua API chat hiện có
 * (vẫn đọc tốt ngay cả trên thiết bị khác hoặc Swagger/web).
 */
export function encodeLocationMessage(loc: SharedLocationPayload): string {
  const latStr = loc.lat.toFixed(6);
  const lngStr = loc.lng.toFixed(6);
  const cleanName = (loc.name || 'Vị trí hiện tại').replace(/[\r\n]+/g, ' ').trim();
  const cleanAddr = (loc.address || '').replace(/[\r\n]+/g, ' ').trim();
  const lines = [`${LOCATION_MARKER_PREFIX} ${cleanName}`];
  if (cleanAddr && cleanAddr.toLowerCase() !== cleanName.toLowerCase()) {
    lines.push(cleanAddr);
  }
  lines.push(`https://maps.google.com/?q=${latStr},${lngStr}`);
  return lines.join('\n');
}

/**
 * Nhận diện và tách dữ liệu vị trí từ tin nhắn văn bản.
 */
export function parseLocationMessage(text?: string | null): SharedLocationPayload | null {
  if (!text || typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith(LOCATION_MARKER_PREFIX)) return null;

  const coordMatch = trimmed.match(GOOGLE_MAPS_QUERY_REGEX);
  if (!coordMatch) return null;

  const lat = Number.parseFloat(coordMatch[1]);
  const lng = Number.parseFloat(coordMatch[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const rawName = (lines[0] || '').slice(LOCATION_MARKER_PREFIX.length).trim();
  const secondLine = lines[1] && !GOOGLE_MAPS_QUERY_REGEX.test(lines[1]) ? lines[1] : undefined;

  return {
    name: rawName || 'Vị trí đã chia sẻ',
    address: secondLine,
    lat,
    lng,
  };
}

/**
 * Mở toạ độ trong ứng dụng bản đồ mặc định của thiết bị.
 */
export async function openLocationInMaps(lat: number, lng: number, label?: string): Promise<void> {
  const safeLabel = encodeURIComponent(label || 'Vị trí đã chia sẻ');
  const url = `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}(${safeLabel})`;
  try {
    const canOpen = await Linking.canOpenURL(url);
    if (canOpen) {
      await Linking.openURL(url);
    } else {
      Alert.alert('Không thể mở bản đồ', 'Thiết bị chưa hỗ trợ mở liên kết bản đồ.');
    }
  } catch {
    Alert.alert('Không thể mở bản đồ', 'Vui lòng thử lại sau.');
  }
}
