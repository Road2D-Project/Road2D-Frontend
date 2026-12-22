/**
 * user.ts — Domain type cho người dùng.
 * Khớp với model.User của Backend (module/authentication/model/User.go)
 */
export interface User {
  id: string;
  name: string;
  displayName?: string;
  phone?: string;
  numberPhone?: string;
  username?: string;
  email?: string;
  avatar?: string;
  avatarUrl?: string;
  coverUrl?: string;
  nickname?: string;
  bio?: string;
  vehicle?: string;
  vehicleName?: string;
  vehicleId?: string;
  vehicleNote?: string;
  followerCount?: number;
  followingCount?: number;
  viewerIsFollowing?: boolean;
  createdTime?: string;
  updatedTime?: string;
}

/** Schema nguyên mẫu từ Backend REST API */
export interface BackendUser {
  id: string;
  username: string;
  displayName?: string;
  bio?: string;
  vehicleName?: string;
  vehicleNote?: string;
  email?: string;
  numberPhone?: string;
  avatarUrl?: string;
  coverUrl?: string;
  followerCount?: number;
  followingCount?: number;
  viewerIsFollowing?: boolean;
  createdTime?: string;
  updatedTime?: string;
}
