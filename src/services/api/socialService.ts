import apiClient from './index';

export type PostAudience = 'authenticated' | 'followers' | 'private';
export type PostType = 'normal' | 'recruitment' | 'trip';
export type PostRecruitmentType = 'driver' | 'passenger' | 'group';
export type TripDisplayField =
  | 'status'
  | 'totalDistance'
  | 'startTime'
  | 'endTime'
  | 'routeEndpoints'
  | 'note';

export const VALID_TRIP_DISPLAY_FIELDS: readonly TripDisplayField[] = [
  'status',
  'totalDistance',
  'startTime',
  'endTime',
  'routeEndpoints',
  'note',
];

/** Lọc và loại trùng các trường hiển thị hợp lệ theo enum TripDisplayField của Backend. */
export function sanitizeTripDisplayFields(fields: TripDisplayField[]): TripDisplayField[] {
  const validSet = new Set<TripDisplayField>(VALID_TRIP_DISPLAY_FIELDS);
  const seen = new Set<TripDisplayField>();
  const result: TripDisplayField[] = [];
  for (const field of fields) {
    if (validSet.has(field) && !seen.has(field)) {
      seen.add(field);
      result.push(field);
    }
  }
  return result;
}

export interface SocialAuthor {
  id: string;
  username: string;
  avatarUrl?: string;
}

export interface FollowUserProfile {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
}

export interface SocialAsset {
  assetId: string;
  url: string;
  assetName: string;
  contentType: string;
  sizeBytes: number;
  position: number;
}

export interface SocialRouteEndpoint {
  destinationId: string;
  locationId?: string;
  name: string;
  lat: number;
  lng: number;
}

export interface SocialTripAttachment {
  type: 'trip';
  available: boolean;
  id?: string;
  name?: string;
  status?: string;
  totalDistance?: number;
  startTime?: string;
  endTime?: string;
  origin?: SocialRouteEndpoint;
  destination?: SocialRouteEndpoint;
  note?: string;
}

export interface SocialLocation {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

export interface PostItem {
  id: string;
  type: PostType;
  recruitmentType?: PostRecruitmentType;
  tripDisplayFields: TripDisplayField[];
  archived: boolean;
  archivedAt?: string;
  archiveReason?: string;
  ratingAverage?: number | null;
  ratingCount: number;
  viewerRating?: number | null;
  canRate: boolean;
  author: SocialAuthor;
  body: string;
  audience: PostAudience;
  assets: SocialAsset[];
  tripAttachment?: SocialTripAttachment;
  location?: SocialLocation;
  revision: number;
  createdTime: string;
  editedAt?: string;
  likeCount: number;
  commentCount: number;
  viewerHasLiked: boolean;
  viewerHasBookmarked: boolean;
  canEdit: boolean;
  canDelete: boolean;
  replayed?: boolean;
}

export interface CommentItem {
  id: string;
  postId: string;
  parentCommentId?: string;
  author?: SocialAuthor;
  body?: string;
  assets: SocialAsset[];
  revision: number;
  createdTime: string;
  editedAt?: string;
  deletedAt?: string;
  replyCount: number;
  canEdit: boolean;
  canDelete: boolean;
  replayed?: boolean;
}

export interface SocialPage<T> {
  items: T[];
  hasMore: boolean;
  nextCursor?: string;
}

export interface FollowItem {
  user: FollowUserProfile;
  followedAt: string;
}

export interface CreatePostPayload {
  clientOperationId: string;
  type?: PostType;
  recruitmentType?: PostRecruitmentType;
  tripDisplayFields?: TripDisplayField[];
  body?: string;
  audience: PostAudience;
  tripId?: string;
  locationId?: string;
  assetIds?: string[];
}

export interface UpdatePostPayload {
  expectedRevision: number;
  body?: string;
  audience?: PostAudience;
  locationId?: string | null;
  assetIds?: string[];
  archived?: boolean;
  recruitmentType?: PostRecruitmentType;
  tripDisplayFields?: TripDisplayField[];
}

export interface CreateCommentPayload {
  clientOperationId: string;
  body: string;
  parentCommentId?: string | null;
  assetIds?: string[];
}

export interface UpdateCommentPayload {
  expectedRevision: number;
  body?: string;
  assetIds?: string[];
}

function normalizePostItem(raw: Partial<PostItem> & Record<string, any>): PostItem {
  const inferredType: PostType =
    raw.type === 'recruitment' || raw.type === 'trip' || raw.type === 'normal'
      ? raw.type
      : raw.tripAttachment
        ? 'trip'
        : 'normal';
  return {
    ...(raw as PostItem),
    type: inferredType,
    tripDisplayFields: Array.isArray(raw.tripDisplayFields) ? raw.tripDisplayFields : [],
    archived: Boolean(raw.archived),
    ratingAverage: typeof raw.ratingAverage === 'number' ? raw.ratingAverage : null,
    ratingCount: typeof raw.ratingCount === 'number' ? raw.ratingCount : 0,
    viewerRating: typeof raw.viewerRating === 'number' ? raw.viewerRating : null,
    canRate: Boolean(raw.canRate),
    assets: Array.isArray(raw.assets) ? raw.assets : [],
  };
}

const socialService = {
  /** GET /v1/feed?mode=home|explore&cursor=...&limit=...&type=...&q=... */
  getFeed: async (
    mode: 'home' | 'explore' = 'explore',
    cursor?: string,
    limit = 20,
    type?: PostType,
    q?: string
  ): Promise<SocialPage<PostItem>> => {
    const params: Record<string, string | number> = { mode, limit };
    if (cursor) params.cursor = cursor;
    if (type) params.type = type;
    const trimmedQ = typeof q === 'string' ? q.trim().slice(0, 256) : '';
    if (trimmedQ) params.q = trimmedQ;
    const res = await apiClient.get<SocialPage<PostItem>>('/feed', { params });
    return {
      items: Array.isArray(res.data?.items) ? res.data.items.map(normalizePostItem) : [],
      hasMore: !!res.data?.hasMore,
      nextCursor: res.data?.nextCursor,
    };
  },

  /** GET /v1/posts */
  listPosts: async (query: {
    cursor?: string;
    limit?: number;
    authorId?: string;
    tripId?: string;
    locationId?: string;
    type?: PostType;
    recruitmentType?: PostRecruitmentType;
    archived?: boolean;
    q?: string;
  } = {}): Promise<SocialPage<PostItem>> => {
    const params: Record<string, string | number | boolean> = {};
    if (query.cursor) params.cursor = query.cursor;
    if (query.limit) params.limit = query.limit;
    if (query.authorId) params.authorId = query.authorId;
    if (query.tripId) params.tripId = query.tripId;
    if (query.locationId) params.locationId = query.locationId;
    if (query.type) params.type = query.type;
    if (query.recruitmentType) params.recruitmentType = query.recruitmentType;
    if (typeof query.archived === 'boolean') params.archived = query.archived;
    const trimmedQ = typeof query.q === 'string' ? query.q.trim().slice(0, 256) : '';
    if (trimmedQ) params.q = trimmedQ;
    const res = await apiClient.get<SocialPage<PostItem>>('/posts', { params });
    return {
      items: Array.isArray(res.data?.items) ? res.data.items.map(normalizePostItem) : [],
      hasMore: !!res.data?.hasMore,
      nextCursor: res.data?.nextCursor,
    };
  },

  getPostById: async (postId: string): Promise<PostItem> => {
    const res = await apiClient.get<PostItem>(`/posts/${postId}`);
    return normalizePostItem(res.data);
  },

  /** POST /v1/posts */
  createPost: async (payload: CreatePostPayload): Promise<PostItem> => {
    const res = await apiClient.post<PostItem>('/posts', payload);
    return normalizePostItem(res.data);
  },

  /** PATCH /v1/posts/:postId */
  updatePost: async (postId: string, payload: UpdatePostPayload): Promise<PostItem> => {
    const res = await apiClient.patch<PostItem>(`/posts/${postId}`, payload);
    return normalizePostItem(res.data);
  },

  /** PATCH /v1/posts/:postId { expectedRevision, archived } */
  setPostArchived: async (
    postId: string,
    expectedRevision: number,
    archived: boolean
  ): Promise<PostItem> => {
    const res = await apiClient.patch<PostItem>(`/posts/${postId}`, {
      expectedRevision,
      archived,
    });
    return normalizePostItem(res.data);
  },

  /** PUT /v1/posts/:postId/rating */
  setPostRating: async (postId: string, score: number): Promise<void> => {
    await apiClient.put(`/posts/${postId}/rating`, { score });
  },

  /** DELETE /v1/posts/:postId/rating */
  removePostRating: async (postId: string): Promise<void> => {
    await apiClient.delete(`/posts/${postId}/rating`);
  },

  /** DELETE /v1/posts/:postId */
  deletePost: async (postId: string): Promise<void> => {
    await apiClient.delete(`/posts/${postId}`);
  },

  /** PUT /v1/posts/:postId/reaction */
  likePost: async (postId: string): Promise<void> => {
    await apiClient.put(`/posts/${postId}/reaction`, { kind: 'like' });
  },

  /** DELETE /v1/posts/:postId/reaction */
  unlikePost: async (postId: string): Promise<void> => {
    await apiClient.delete(`/posts/${postId}/reaction`);
  },

  /** PUT /v1/posts/:postId/bookmark */
  bookmarkPost: async (postId: string): Promise<void> => {
    await apiClient.put(`/posts/${postId}/bookmark`, {});
  },

  /** DELETE /v1/posts/:postId/bookmark */
  unbookmarkPost: async (postId: string): Promise<void> => {
    await apiClient.delete(`/posts/${postId}/bookmark`);
  },

  /** GET /v1/me/bookmarks */
  getMyBookmarks: async (
    cursor?: string,
    limit = 20,
    type?: PostType
  ): Promise<SocialPage<PostItem>> => {
    const params: Record<string, string | number> = { limit };
    if (cursor) params.cursor = cursor;
    if (type) params.type = type;
    const res = await apiClient.get<SocialPage<PostItem>>('/me/bookmarks', { params });
    return {
      items: Array.isArray(res.data?.items) ? res.data.items.map(normalizePostItem) : [],
      hasMore: !!res.data?.hasMore,
      nextCursor: res.data?.nextCursor,
    };
  },

  /** GET /v1/posts/:postId/comments */
  getPostComments: async (
    postId: string,
    cursor?: string,
    limit = 20
  ): Promise<SocialPage<CommentItem>> => {
    const params: Record<string, string | number> = { limit };
    if (cursor) params.cursor = cursor;
    const res = await apiClient.get<SocialPage<CommentItem>>(`/posts/${postId}/comments`, {
      params,
    });
    return {
      items: Array.isArray(res.data?.items) ? res.data.items : [],
      hasMore: !!res.data?.hasMore,
      nextCursor: res.data?.nextCursor,
    };
  },

  /** GET /v1/posts/:postId/comments/:commentId/replies */
  getCommentReplies: async (
    postId: string,
    commentId: string,
    cursor?: string,
    limit = 20
  ): Promise<SocialPage<CommentItem>> => {
    const params: Record<string, string | number> = { limit };
    if (cursor) params.cursor = cursor;
    const res = await apiClient.get<SocialPage<CommentItem>>(
      `/posts/${postId}/comments/${commentId}/replies`,
      { params }
    );
    return {
      items: Array.isArray(res.data?.items) ? res.data.items : [],
      hasMore: !!res.data?.hasMore,
      nextCursor: res.data?.nextCursor,
    };
  },

  /** POST /v1/posts/:postId/comments */
  createComment: async (postId: string, payload: CreateCommentPayload): Promise<CommentItem> => {
    const res = await apiClient.post<CommentItem>(`/posts/${postId}/comments`, payload);
    return res.data;
  },

  /** PATCH /v1/posts/:postId/comments/:commentId */
  updateComment: async (
    postId: string,
    commentId: string,
    payload: UpdateCommentPayload
  ): Promise<CommentItem> => {
    const res = await apiClient.patch<CommentItem>(
      `/posts/${postId}/comments/${commentId}`,
      payload
    );
    return res.data;
  },

  /** DELETE /v1/posts/:postId/comments/:commentId */
  deleteComment: async (postId: string, commentId: string): Promise<void> => {
    await apiClient.delete(`/posts/${postId}/comments/${commentId}`);
  },

  /** PUT /v1/users/:userId/follow */
  followUser: async (userId: string): Promise<void> => {
    await apiClient.put(`/users/${userId}/follow`, {});
  },

  /** DELETE /v1/users/:userId/follow */
  unfollowUser: async (userId: string): Promise<void> => {
    await apiClient.delete(`/users/${userId}/follow`);
  },

  /** GET /v1/users/:userId/followers */
  getFollowers: async (
    userId: string,
    cursor?: string,
    limit = 20,
    q?: string
  ): Promise<SocialPage<FollowItem>> => {
    const params: Record<string, string | number> = { limit };
    if (cursor) params.cursor = cursor;
    const cleanQ = (q || '').trim().slice(0, 100);
    if (cleanQ) params.q = cleanQ;
    const res = await apiClient.get<SocialPage<FollowItem>>(`/users/${userId}/followers`, {
      params,
    });
    return {
      items: Array.isArray(res.data?.items) ? res.data.items : [],
      hasMore: !!res.data?.hasMore,
      nextCursor: res.data?.nextCursor,
    };
  },

  /** GET /v1/users/:userId/following */
  getFollowing: async (
    userId: string,
    cursor?: string,
    limit = 20,
    q?: string
  ): Promise<SocialPage<FollowItem>> => {
    const params: Record<string, string | number> = { limit };
    if (cursor) params.cursor = cursor;
    const cleanQ = (q || '').trim().slice(0, 100);
    if (cleanQ) params.q = cleanQ;
    const res = await apiClient.get<SocialPage<FollowItem>>(`/users/${userId}/following`, {
      params,
    });
    return {
      items: Array.isArray(res.data?.items) ? res.data.items : [],
      hasMore: !!res.data?.hasMore,
      nextCursor: res.data?.nextCursor,
    };
  },
};

export default socialService;
