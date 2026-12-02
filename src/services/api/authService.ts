/**
 * authService.ts
 * API calls cho toàn bộ auth flow:
 *   - Username/password login & register
 *   - Profile getMe, getUserById, avatar presigned upload/confirm/delete
 *   - Refresh token, logout, forget/reset password
 */

import apiClient from './index';
import { USE_MOCK } from '../../config/env';
import { MOCK_CURRENT_USER } from '../../mocks/mockData';
import { delay } from '../../mocks/mockStore';

// ─── Request / Response types ────────────────────────────────────────────────

export interface LoginRequest {
  username: string;
  password: string;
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
  email: string;
  numberPhone?: string;
  avatarUrl?: string;
  created_at: string;
  updated_at?: string;
}

// ─── Service ─────────────────────────────────────────────────────────────────

const authService = {
  /**
   * Đăng nhập bằng username + password.
   * POST /auth/user/login
   */
  login: async (payload: LoginRequest): Promise<LoginResponse> => {
    if (USE_MOCK) {
      await delay(800);
      if (payload.password.length < 6) {
        throw { response: { status: 400, data: { message: 'Sai tên đăng nhập hoặc mật khẩu.' } } };
      }
      return { data: { access_token: 'mock_access_token', refresh_token: 'mock_refresh_token' } };
    }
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
  register: async (payload: {
    username: string;
    email?: string;
    password: string;
    confirmPassword?: string;
  }): Promise<{ userId: string }> => {
    if (USE_MOCK) {
      await delay(800);
      return { userId: 'usr_mock_' + Date.now() };
    }
    const cleanUser = payload.username.trim();
    const fallbackEmail = `${cleanUser.toLowerCase().replace(/[^a-z0-9._-]/g, '') || 'rider'}.${Date.now()}@road2d.app`;
    const response = await apiClient.post<any>('/auth/user/register', {
      username: cleanUser,
      email: payload.email?.trim() || fallbackEmail,
      password: payload.password,
      confirmPassword: payload.confirmPassword || payload.password,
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
    if (USE_MOCK) {
      await delay(300);
      return {
        id: MOCK_CURRENT_USER.id,
        username: MOCK_CURRENT_USER.username ?? 'ban.r2d',
        email: 'ban@road2d.app',
        numberPhone: MOCK_CURRENT_USER.phone || '',
        avatarUrl: MOCK_CURRENT_USER.avatar,
        created_at: new Date().toISOString(),
      };
    }
    const response = await apiClient.get<any>('/auth/user/me');
    const u = response.data;
    return {
      id: u.id,
      username: u.username,
      email: u.email,
      numberPhone: u.numberPhone || u.phone || '',
      avatarUrl: u.avatarUrl || u.avatar || undefined,
      created_at: u.createdTime || u.createdAt || u.created_at || new Date().toISOString(),
      updated_at: u.updatedTime || u.updatedAt || u.updated_at,
    };
  },

  /**
   * Lấy thông tin hồ sơ người dùng theo ID.
   * GET /auth/user/:id
   */
  getUserById: async (userId: string): Promise<{
    username: string;
    email?: string;
    numberPhone?: string;
    avatarUrl?: string;
  }> => {
    if (USE_MOCK) {
      await delay(200);
      return { username: 'user.r2d' };
    }
    const res = await apiClient.get<any>(`/auth/user/${userId}`);
    return res.data;
  },

  /**
   * Xin presigned URL để upload avatar.
   * POST /auth/user/avatar?contentType=image/jpeg|image/png|image/webp
   */
  requestAvatarUpload: async (
    contentType: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg'
  ): Promise<{ url: string; path: string }> => {
    if (USE_MOCK) {
      await delay(200);
      return { url: 'https://mock-upload.road2d.app', path: 'avatars/mock.jpg' };
    }
    const res = await apiClient.post<{ url: string; path: string }>(
      '/auth/user/avatar',
      null,
      { params: { contentType } }
    );
    return res.data;
  },

  /**
   * Xác nhận đã upload avatar lên Object Storage.
   * POST /auth/user/avatar/confirm { path }
   */
  confirmAvatarUpload: async (path: string): Promise<{ url: string }> => {
    if (USE_MOCK) {
      await delay(200);
      return { url: path };
    }
    const res = await apiClient.post<{ url: string }>('/auth/user/avatar/confirm', { path });
    return res.data;
  },

  /**
   * Tiện ích upload ảnh avatar từ URI trên thiết bị lên presigned URL và confirm với Backend.
   */
  uploadAvatarFromUri: async (
    fileUri: string,
    mimeType: string = 'image/jpeg'
  ): Promise<string> => {
    if (USE_MOCK) {
      await delay(400);
      return fileUri;
    }
    const normalizedType: 'image/jpeg' | 'image/png' | 'image/webp' =
      mimeType === 'image/png'
        ? 'image/png'
        : mimeType === 'image/webp'
          ? 'image/webp'
          : 'image/jpeg';

    const { url: uploadUrl, path } = await authService.requestAvatarUpload(normalizedType);

    const fileRes = await fetch(fileUri);
    const blob = await fileRes.blob();
    const putRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': normalizedType,
      },
      body: blob,
    });

    if (!putRes.ok) {
      throw new Error(`Upload avatar failed with status ${putRes.status}`);
    }

    const confirmed = await authService.confirmAvatarUpload(path);
    return confirmed.url || fileUri;
  },

  /**
   * Xoá avatar hiện tại.
   * DELETE /auth/user/avatar
   */
  deleteAvatar: async (): Promise<void> => {
    if (USE_MOCK) {
      await delay(200);
      return;
    }
    await apiClient.delete('/auth/user/avatar');
  },

  /**
   * Đăng xuất — revoke refresh token.
   * POST /auth/user/logout
   */
  logout: async (refreshToken: string): Promise<void> => {
    if (USE_MOCK || !refreshToken) return;
    await apiClient.post('/auth/user/logout', {
      refreshToken,
      refresh_token: refreshToken,
    });
  },

  /**
   * Refresh access token.
   * POST /auth/user/refresh
   */
  refreshToken: async (refreshToken: string): Promise<{ access_token: string }> => {
    if (USE_MOCK) return { access_token: 'mock_access_token' };
    const response = await apiClient.post<any>('/auth/user/refresh', {
      refreshToken,
      refresh_token: refreshToken,
    });
    return {
      access_token: response.data?.accessToken || response.data?.access_token || '',
    };
  },

  /**
   * Quên mật khẩu — gửi mail reset link.
   * POST /auth/user/forget-password
   * Backend ForgetPasswordRequest yêu cầu JSON field `mail`
   */
  forgetPassword: async (email: string): Promise<{ message?: string }> => {
    if (USE_MOCK) {
      await delay(500);
      return { message: 'Đã gửi email khôi phục mật khẩu.' };
    }
    const cleanMail = email.trim();
    const res = await apiClient.post('/auth/user/forget-password', {
      mail: cleanMail,
      email: cleanMail,
    });
    return res.data;
  },

  /**
   * Đặt lại mật khẩu bằng resetToken.
   * POST /auth/user/reset-password/:resetToken
   */
  resetPassword: async (
    resetToken: string,
    password: string,
    confirmPassword?: string
  ): Promise<{ message?: string }> => {
    if (USE_MOCK) {
      await delay(500);
      return { message: 'Đặt lại mật khẩu thành công.' };
    }
    const raw = resetToken.trim();
    const cleanToken = raw.includes('/reset-password/')
      ? raw.split('/reset-password/').pop()!.split('?')[0].trim()
      : raw.includes('/')
        ? raw.split('/').pop()!.split('?')[0].trim()
        : raw;
    const res = await apiClient.post(`/auth/user/reset-password/${encodeURIComponent(cleanToken)}`, {
      password,
      confirm_password: confirmPassword || password,
      confirmPassword: confirmPassword || password,
    });
    return res.data;
  },
};

export default authService;
