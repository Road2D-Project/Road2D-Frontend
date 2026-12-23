import apiClient from './index';

export interface NotificationActor {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string | null;
}

export interface NotificationData {
  tripId?: string;
  tripName?: string;
  userId?: string;
  [key: string]: unknown;
}

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  actor: NotificationActor | null;
  data: NotificationData;
  createdAt: string;
  readAt: string | null;
}

export interface NotificationListResponse {
  items: NotificationItem[];
  hasMore: boolean;
  nextCursor?: string;
  unreadCount: number;
}

export function normalizeNotification(
  raw: Partial<NotificationItem> & Record<string, unknown>
): NotificationItem {
  const actorRaw = raw.actor as Partial<NotificationActor> | null | undefined;
  return {
    id: String(raw.id || ''),
    type: String(raw.type || ''),
    title: String(raw.title || ''),
    body: String(raw.body || ''),
    actor:
      actorRaw && actorRaw.id
        ? {
            id: String(actorRaw.id),
            username: String(actorRaw.username || ''),
            displayName: String(actorRaw.displayName || actorRaw.username || ''),
            avatarUrl: actorRaw.avatarUrl ?? null,
          }
        : null,
    data:
      raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)
        ? (raw.data as NotificationData)
        : {},
    createdAt: String(raw.createdAt || new Date().toISOString()),
    readAt: typeof raw.readAt === 'string' && raw.readAt ? raw.readAt : null,
  };
}

const notificationService = {
  /** GET /v1/notifications?limit=...&cursor=...&unreadOnly=true */
  listNotifications: async (
    options: { limit?: number; cursor?: string; unreadOnly?: boolean } = {}
  ): Promise<NotificationListResponse> => {
    const params: Record<string, string | number | boolean> = {
      limit: Math.min(100, Math.max(1, options.limit ?? 20)),
    };
    if (options.cursor) {
      params.cursor = options.cursor;
    }
    if (options.unreadOnly) {
      params.unreadOnly = true;
    }
    const res = await apiClient.get<Partial<NotificationListResponse>>('/notifications', {
      params,
    });
    return {
      items: Array.isArray(res.data?.items)
        ? res.data.items.map((item) =>
            normalizeNotification(item as Partial<NotificationItem> & Record<string, unknown>)
          )
        : [],
      hasMore: Boolean(res.data?.hasMore),
      nextCursor: typeof res.data?.nextCursor === 'string' ? res.data.nextCursor : undefined,
      unreadCount: typeof res.data?.unreadCount === 'number' ? res.data.unreadCount : 0,
    };
  },

  /** GET /v1/notifications/unread-count */
  getUnreadCount: async (): Promise<number> => {
    const res = await apiClient.get<{ unreadCount?: number }>('/notifications/unread-count');
    return typeof res.data?.unreadCount === 'number' ? res.data.unreadCount : 0;
  },

  /** PATCH /v1/notifications/:notificationId/read */
  markRead: async (notificationId: string): Promise<void> => {
    await apiClient.patch(`/notifications/${notificationId}/read`);
  },

  /** POST /v1/notifications/read-all */
  markAllRead: async (): Promise<void> => {
    await apiClient.post('/notifications/read-all');
  },
};

export default notificationService;
