/**
 * authService.ts
 * API calls cho toàn bộ auth flow:
 *   - Username/password login & register
 *   - Profile getMe, getUserById, avatar presigned upload/confirm/delete
 *   - Refresh token, logout, forget/reset password
 */

import apiClient from './index';
import {
  MAX_IMAGE_BYTES,
  PresignedUploadTarget,
  putBlobToPresignedUrl,
  readLocalMediaBlob,
} from './assetService';
import { decodeHtmlEntities, decodeOptionalHtmlEntities } from '../../utils/htmlEntities';

// ─── Request / Response types ────────────────────────────────────────────────

export interface LoginRequest {
  username: string;
  password: string;
}

export interface RegisterRequest {
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
}

export interface LoginResponse {
  data: {
    access_token: string;
    refresh_token: string;
  };
}

export interface UserProfile {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  vehicleName: string;
  vehicleNote?: string;
  email?: string;
  numberPhone?: string;
  avatarUrl?: string;
  coverUrl?: string;
  followerCount: number;
  followingCount: number;
  viewerIsFollowing: boolean;
  created_at: string;
  updated_at?: string;
}

export interface UpdateUserProfilePayload {
  displayName?: string | null;
  bio?: string | null;
  vehicleName?: string | null;
  vehicleNote?: string | null;
}

function mapBackendUserProfile(u: any): UserProfile {
  const username = decodeHtmlEntities(u?.username || '');
  const displayName = decodeHtmlEntities(u?.displayName || username);
  const vehicleNote =
    typeof u?.vehicleNote === 'string'
      ? decodeHtmlEntities(u.vehicleNote)
      : undefined;
  return {
    id: u?.id || '',
    username,
    displayName,
    bio: decodeHtmlEntities(u?.bio || ''),
    vehicleName: decodeHtmlEntities(u?.vehicleName || ''),
    vehicleNote,
    email: typeof u?.email === 'string' && u.email ? u.email : undefined,
    numberPhone: decodeOptionalHtmlEntities(u?.numberPhone || u?.phone || ''),
    avatarUrl: u?.avatarUrl || u?.avatar || undefined,
    coverUrl: typeof u?.coverUrl === 'string' && u.coverUrl ? u.coverUrl : undefined,
    followerCount: typeof u?.followerCount === 'number' ? u.followerCount : 0,
    followingCount: typeof u?.followingCount === 'number' ? u.followingCount : 0,
    viewerIsFollowing: Boolean(u?.viewerIsFollowing),
    created_at: u?.createdTime || u?.createdAt || u?.created_at || new Date().toISOString(),
    updated_at: u?.updatedTime || u?.updatedAt || u?.updated_at,
  };
}

// ─── Service ─────────────────────────────────────────────────────────────────

const authService = {
  /**
   * Đăng nhập bằng username + password.
   * POST /auth/user/login
   */
  login: async (payload: LoginRequest): Promise<LoginResponse> => {
    const response = await apiClient.post<any>('/auth/user/login', payload);
    const d = response.data?.data || response.data;
    return {
      data: {
        access_token: d?.accessToken || d?.access_token || '',
        refresh_token: d?.refreshToken || d?.refresh_token || '',
      },
    };
  },

  /**
   * Đăng ký tài khoản mới bằng username + email + password.
   * POST /auth/user/register
   */
  register: async (payload: RegisterRequest): Promise<{ userId: string }> => {
    const cleanUser = payload.username.trim();
    const cleanEmail = payload.email.trim();
    const response = await apiClient.post<any>('/auth/user/register', {
      username: cleanUser,
      email: cleanEmail,
      password: payload.password,
      confirmPassword: payload.confirmPassword,
    });
    return {
      userId: response.data?.userId || response.data?.data?.id || response.data?.id || '',
    };
  },

  /**
   * Lấy thông tin user đang đăng nhập.
   * GET /auth/user/me
   */
  getMe: async (): Promise<UserProfile> => {
    const response = await apiClient.get<any>('/auth/user/me');
    return mapBackendUserProfile(response.data);
  },

  /**
   * Cập nhật thông tin hồ sơ người dùng hiện tại.
   * PATCH /auth/user/me -> 204, sau đó refetch GET /auth/user/me.
   */
  updateProfile: async (payload: UpdateUserProfilePayload): Promise<UserProfile> => {
    const body: UpdateUserProfilePayload = {};
    if (payload.displayName !== undefined) body.displayName = payload.displayName;
    if (payload.bio !== undefined) body.bio = payload.bio;
    if (payload.vehicleName !== undefined) body.vehicleName = payload.vehicleName;
    if (payload.vehicleNote !== undefined) body.vehicleNote = payload.vehicleNote;
    await apiClient.patch('/auth/user/me', body);
    return authService.getMe();
  },

  /**
   * Lấy thông tin hồ sơ người dùng theo ID.
   * GET /auth/user/:id
   */
  getUserById: async (userId: string): Promise<UserProfile> => {
    const res = await apiClient.get<any>(`/auth/user/${userId}`);
    return mapBackendUserProfile(res.data);
  },

  /**
   * Xin presigned URL để upload avatar.
   * POST /auth/user/avatar?contentType=image/jpeg|image/png|image/webp&sizeBytes=...
   */
  requestAvatarUpload: async (
    contentType: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg',
    sizeBytes: number
  ): Promise<PresignedUploadTarget & { path: string }> => {
    const res = await apiClient.post<PresignedUploadTarget & { path: string }>(
      '/auth/user/avatar',
      null,
      { params: { contentType, sizeBytes } }
    );
    return res.data;
  },

  /**
   * Confirm avatar upload on Object Storage.
   * POST /auth/user/avatar/confirm { path }
   */
  confirmAvatarUpload: async (path: string): Promise<{ url: string }> => {
    const res = await apiClient.post<{ url: string }>('/auth/user/avatar/confirm', { path });
    return res.data;
  },

  /**
   * Tiện ích upload ảnh avatar từ URI trên thiết bị lên presigned URL và confirm với Backend.
   */
  uploadAvatarFromUri: async (
    fileUri: string,
    mimeType: string = 'image/jpeg',
    knownSizeBytes?: number
  ): Promise<string> => {
    const normalizedType: 'image/jpeg' | 'image/png' | 'image/webp' =
      mimeType === 'image/png'
        ? 'image/png'
        : mimeType === 'image/webp'
          ? 'image/webp'
          : 'image/jpeg';

    const { blob, sizeBytes } = await readLocalMediaBlob(fileUri, knownSizeBytes);
    if (!sizeBytes || sizeBytes <= 0) {
      throw new Error(
        `Không thể đọc dung lượng tệp ảnh đại diện đã chọn.\n\n[Chẩn đoán: CLIENT_POLICY | POST /v1/auth/user/avatar (contentType=${normalizedType}, sizeBytes=${sizeBytes}) | Raw: "invalid_size_bytes"]`
      );
    }
    if (sizeBytes > MAX_IMAGE_BYTES) {
      const actualMb = (sizeBytes / 1_000_000).toFixed(2);
      throw new Error(
        `Ảnh đại diện nặng ${actualMb} MB, vượt quá giới hạn tối đa 50 MB (50.000.000 bytes) của máy chủ.\n\n[Chẩn đoán: CLIENT_POLICY | POST /v1/auth/user/avatar (contentType=${normalizedType}, sizeBytes=${sizeBytes}, limit=${MAX_IMAGE_BYTES}) | Raw: "image_exceeds_50mb_policy"]`
      );
    }

    const signed = await authService.requestAvatarUpload(normalizedType, sizeBytes);

    await putBlobToPresignedUrl(
      signed,
      blob,
      normalizedType,
      'ảnh đại diện',
      `avatar ${normalizedType}, size=${sizeBytes}B`
    );

    const confirmed = await authService.confirmAvatarUpload(signed.path);
    return confirmed.url || fileUri;
  },

  /**
   * Xoá avatar hiện tại.
   * DELETE /auth/user/avatar
   */
  deleteAvatar: async (): Promise<void> => {
    await apiClient.delete('/auth/user/avatar');
  },

  /**
   * Xin presigned URL để upload ảnh bìa hồ sơ.
   * POST /auth/user/cover?contentType=image/jpeg|image/png|image/webp&sizeBytes=...
   */
  requestCoverUpload: async (
    contentType: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg',
    sizeBytes: number
  ): Promise<PresignedUploadTarget & { path: string }> => {
    const res = await apiClient.post<PresignedUploadTarget & { path: string }>(
      '/auth/user/cover',
      null,
      { params: { contentType, sizeBytes } }
    );
    return res.data;
  },

  /**
   * Confirm cover upload on Object Storage.
   * POST /auth/user/cover/confirm { path }
   */
  confirmCoverUpload: async (path: string): Promise<{ url: string }> => {
    const res = await apiClient.post<{ url: string }>('/auth/user/cover/confirm', { path });
    return res.data;
  },

  /**
   * Tiện ích upload ảnh bìa hồ sơ từ URI trên thiết bị lên R2 và confirm với Backend.
   */
  uploadCoverFromUri: async (
    fileUri: string,
    mimeType: string = 'image/jpeg',
    knownSizeBytes?: number
  ): Promise<string> => {
    const normalizedType: 'image/jpeg' | 'image/png' | 'image/webp' =
      mimeType === 'image/png'
        ? 'image/png'
        : mimeType === 'image/webp'
          ? 'image/webp'
          : 'image/jpeg';

    const { blob, sizeBytes } = await readLocalMediaBlob(fileUri, knownSizeBytes);
    if (!sizeBytes || sizeBytes <= 0) {
      throw new Error(
        `Không thể đọc dung lượng tệp ảnh bìa đã chọn.\n\n[Chẩn đoán: CLIENT_POLICY | POST /v1/auth/user/cover (contentType=${normalizedType}, sizeBytes=${sizeBytes}) | Raw: "invalid_size_bytes"]`
      );
    }
    if (sizeBytes > MAX_IMAGE_BYTES) {
      const actualMb = (sizeBytes / 1_000_000).toFixed(2);
      throw new Error(
        `Ảnh bìa nặng ${actualMb} MB, vượt quá giới hạn tối đa 50 MB (50.000.000 bytes).\n\n[Chẩn đoán: CLIENT_POLICY | POST /v1/auth/user/cover (contentType=${normalizedType}, sizeBytes=${sizeBytes}, limit=${MAX_IMAGE_BYTES}) | Raw: "image_exceeds_50mb_policy"]`
      );
    }

    const signed = await authService.requestCoverUpload(normalizedType, sizeBytes);

    await putBlobToPresignedUrl(
      signed,
      blob,
      normalizedType,
      'ảnh bìa hồ sơ',
      `cover ${normalizedType}, size=${sizeBytes}B`
    );

    const confirmed = await authService.confirmCoverUpload(signed.path);
    return confirmed.url || fileUri;
  },

  /**
   * Xoá ảnh bìa hồ sơ hiện tại.
   * DELETE /auth/user/cover
   */
  deleteCover: async (): Promise<void> => {
    await apiClient.delete('/auth/user/cover');
  },

  /**
   * Đăng xuất — revoke refresh token.
   * POST /auth/user/logout
   */
  logout: async (refreshToken: string): Promise<void> => {
    if (!refreshToken) return;
    await apiClient.post('/auth/user/logout', { refreshToken });
  },

  /**
   * Refresh access token.
   * POST /auth/user/refresh
   */
  refreshToken: async (
    refreshToken: string
  ): Promise<{ access_token: string; refresh_token?: string }> => {
    const response = await apiClient.post<any>('/auth/user/refresh', { refreshToken });
    return {
      access_token: response.data?.accessToken || response.data?.access_token || '',
      refresh_token: response.data?.refreshToken || response.data?.refresh_token || undefined,
    };
  },

  /**
   * Quên mật khẩu — gửi mail reset link.
   * POST /auth/user/forget-password
   * Backend ForgetPasswordRequest yêu cầu JSON field `mail`
   */
  forgetPassword: async (email: string): Promise<{ message?: string }> => {
    const cleanMail = email.trim();
    const res = await apiClient.post('/auth/user/forget-password', { mail: cleanMail });
    return res.data;
  },

  /**
   * Đặt lại mật khẩu bằng resetToken.
   * POST /auth/user/reset-password/:resetToken
   */
  resetPassword: async (
    resetToken: string,
    password: string,
    confirmPassword: string
  ): Promise<{ message?: string }> => {
    const raw = resetToken.trim();
    const cleanToken = raw.includes('/reset-password/')
      ? raw.split('/reset-password/').pop()!.split('?')[0].trim()
      : raw.includes('/')
        ? raw.split('/').pop()!.split('?')[0].trim()
        : raw;
    const res = await apiClient.post(`/auth/user/reset-password/${encodeURIComponent(cleanToken)}`, {
      password,
      confirm_password: confirmPassword,
    });
    return res.data;
  },
};

export default authService;
