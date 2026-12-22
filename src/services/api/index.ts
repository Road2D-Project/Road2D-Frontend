import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import tokenStorage from '../storage/tokenStorage';
import { clearRuntimeCache } from '../storage/runtimeCache';
import { clearGoongCaches } from './goongMapService';
import { useAuthStore } from '../../store/useAuthStore';
import { API_BASE_URL } from '../../config/env';
import { decodeHtmlEntitiesInPayload } from '../../utils/htmlEntities';

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor - attach token
apiClient.interceptors.request.use(
  async (config) => {
    const token = await tokenStorage.getAccessToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error),
);

// ─── Response interceptor: 401 → refresh token → retry, fail → logout ───────

type RetriableConfig = InternalAxiosRequestConfig & {
  _retry?: boolean;
  _transientRetryCount?: number;
};

const PERMANENT_503_SUBSTRINGS = [
  'r2 storage is not configured',
  'invalid media configuration',
  'goong_playground_key is not set',
  'post media integration is not available',
  'profile images temporarily unavailable',
  'asset temporarily unavailable',
  'social temporarily unavailable',
];

function isPermanentServiceConfigError(error: AxiosError): boolean {
  const data = error.response?.data as { message?: unknown; error?: unknown } | undefined;
  const raw = [data?.message, data?.error]
    .filter((v): v is string => typeof v === 'string')
    .join(' ')
    .toLowerCase();
  if (!raw) return false;
  return PERMANENT_503_SUBSTRINGS.some((sub) => raw.includes(sub));
}

const waitMs = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

let isRefreshing = false;
/** Các request gặp 401 trong lúc đang refresh sẽ xếp hàng chờ token mới. */
let waiters: Array<(token: string | null) => void> = [];

const flushWaiters = (token: string | null) => {
  waiters.forEach((cb) => cb(token));
  waiters = [];
};

let onForceLogoutCallbacks: Array<() => void> = [];
export const registerOnForceLogout = (cb: () => void) => {
  onForceLogoutCallbacks.push(cb);
};

/** Xoá toàn bộ phiên đăng nhập → AppNavigator (auth guard) sẽ đưa về Login. */
const forceLogout = async () => {
  await tokenStorage.clearTokens();
  clearRuntimeCache();
  clearGoongCaches();
  useAuthStore.getState().logout();
  onForceLogoutCallbacks.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore
    }
  });
};

const SKIP_REFRESH_PATHS = [
  '/auth/user/login',
  '/auth/user/refresh',
  '/auth/user/logout',
  '/auth/user/register',
  '/auth/user/reset-password',
];

apiClient.interceptors.response.use(
  (response) => {
    if (response?.data) {
      response.data = decodeHtmlEntitiesInPayload(response.data);
    }
    return response;
  },
  async (error: AxiosError) => {
    if (error?.response?.data) {
      error.response.data = decodeHtmlEntitiesInPayload(error.response.data);
    }
    const original = error.config as RetriableConfig | undefined;

    // Auto-retry an toàn tối đa 2 lần cho GET khi gặp lỗi 502/503/504 tạm thời hoặc mạng thoáng qua.
    // Bỏ qua ngay nếu là lỗi cấu hình cố định (ví dụ BE thiếu biến R2_*) để không bắt người dùng chờ vô ích.
    const status = error.response?.status;
    const isSafeGet = Boolean(original) && (original?.method || 'get').toLowerCase() === 'get';
    const isTransientStatus =
      (status === 502 || status === 503 || status === 504) &&
      !isPermanentServiceConfigError(error);
    const isTransientNetwork =
      !error.response && (error.code === 'ERR_NETWORK' || error.code === 'ECONNABORTED');
    const retryCount = original?._transientRetryCount ?? 0;

    if (
      original &&
      isSafeGet &&
      error.code !== 'ERR_CANCELED' &&
      !SKIP_REFRESH_PATHS.some((path) => original.url?.includes(path)) &&
      retryCount < 2 &&
      (isTransientStatus || isTransientNetwork)
    ) {
      const nextAttempt = retryCount + 1;
      original._transientRetryCount = nextAttempt;
      await waitMs(nextAttempt === 1 ? 600 : 1500);
      return apiClient(original);
    }

    if (error.response?.status !== 401 || !original || original._retry) {
      return Promise.reject(error);
    }
    // Không refresh cho chính các endpoint auth (tránh vòng lặp)
    if (SKIP_REFRESH_PATHS.some((path) => original.url?.includes(path))) {
      return Promise.reject(error);
    }

    original._retry = true;

    // Đang có request khác refresh → chờ kết quả rồi retry
    if (isRefreshing) {
      return new Promise((resolve, reject) => {
        waiters.push((token) => {
          if (!token) return reject(error);
          original.headers.Authorization = `Bearer ${token}`;
          resolve(apiClient(original));
        });
      });
    }

    isRefreshing = true;
    try {
      const refreshToken = await tokenStorage.getRefreshToken();
      if (!refreshToken) throw new Error('NO_REFRESH_TOKEN');

      // Dùng axios thuần (không qua apiClient) để tránh interceptor lặp.
      const res = await axios.post<{
        access_token?: string;
        accessToken?: string;
        refresh_token?: string;
        refreshToken?: string;
        data?: {
          access_token?: string;
          accessToken?: string;
          refresh_token?: string;
          refreshToken?: string;
        };
      }>(
        `${API_BASE_URL}/auth/user/refresh`,
        { refreshToken },
      );
      const payload = res.data?.data ?? res.data;
      const newAccess = payload?.accessToken || payload?.access_token;
      const newRefresh = payload?.refreshToken || payload?.refresh_token || refreshToken;
      if (!newAccess) throw new Error('EMPTY_REFRESH_RESPONSE');
      await tokenStorage.saveTokens(newAccess, newRefresh);

      flushWaiters(newAccess);
      original.headers.Authorization = `Bearer ${newAccess}`;
      return apiClient(original);
    } catch (refreshErr) {
      flushWaiters(null);
      await forceLogout();
      return Promise.reject(refreshErr);
    } finally {
      isRefreshing = false;
    }
  },
);

export { forceLogout };
export default apiClient;
