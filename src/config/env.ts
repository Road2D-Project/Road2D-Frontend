/**
 * env.ts — Cấu hình runtime đọc từ biến EXPO_PUBLIC_*.
 */
function normalizeApiBaseUrl(raw?: string): string {
  let base = (raw || 'http://192.168.1.162:8080/v1').trim();
  if (!/^https?:\/\//i.test(base)) {
    base = `http://${base}`;
  }
  base = base.replace(/\/+$/, '');
  if (base.endsWith('/api/v1')) {
    base = base.replace(/\/api\/v1$/, '/v1');
  } else if (!base.endsWith('/v1')) {
    base = `${base}/v1`;
  }
  return base;
}

export const API_BASE_URL: string = normalizeApiBaseUrl(
  process.env.EXPO_PUBLIC_API_URL
);

export const GOONG_MAP_KEY: string =
  process.env.EXPO_PUBLIC_GOONG_MAP_KEY || '';

export const PLAYGROUND_KEY: string =
  process.env.EXPO_PUBLIC_PLAYGROUND_KEY || '';
