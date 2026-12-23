import apiClient from './index';
import { API_BASE_URL } from '../../config/env';

export type MessageKind = 'text' | 'media' | 'poll' | 'system';
export type PollStatus = 'open' | 'closed' | 'cancelled';

export interface ConversationLastMessagePreview {
  kind: MessageKind;
  text?: string;
  deleted?: boolean;
  senderId?: string | null;
  senderAvatarUrl?: string | null;
}

export interface ConversationSummary {
  id: string;
  tripId: string;
  name: string;
  avt_url?: string | null;
  avatarUrl?: string | null;
  myRole: 'leader' | 'admin' | 'member';
  activeMemberCount: number;
  unreadCount: number;
  lastReadSeq: number;
  lastMessageSeq: number;
  lastMessageId?: string;
  lastMessageRevision: number;
  lastActivityAt: string;
  summaryVersion: number;
  mutedUntil?: string;
  lastMessagePreview?: ConversationLastMessagePreview;
}

export interface ChatMessageAsset {
  assetId: string;
  url: string;
  assetName: string;
  contentType: string;
  sizeBytes: number;
  position: number;
}

export interface ConversationMediaItem extends ChatMessageAsset {
  messageId: string;
  messageSeq: number;
  senderId?: string | null;
  senderUsername?: string | null;
  senderAvatarUrl?: string | null;
  createdTime: string;
}

export interface ListConversationMediaResponse {
  media: ConversationMediaItem[];
  hasMore: boolean;
  nextCursor?: string;
}

export interface ConversationLinkItem {
  messageId: string;
  messageSeq: number;
  text: string;
  urls: string[];
  senderId?: string | null;
  senderUsername?: string | null;
  senderAvatarUrl?: string | null;
  createdTime: string;
  editedAt?: string;
}

export interface ListConversationLinksResponse {
  links: ConversationLinkItem[];
  hasMore: boolean;
  nextCursor?: string;
}

export interface PollVoter {
  userId: string;
  name?: string;
  username?: string;
  nickname?: string;
  avatarUrl?: string | null;
  votedAt?: string;
}

export interface PollOption {
  id: string;
  kind?: string;
  label: string;
  position?: number;
  voteCount: number;
  voters?: PollVoter[];
}

export interface PollResult {
  closedAt: string;
  eligibleVoterCount: number;
  totalVotes: number;
  options: Array<{ optionId: string; label: string; voteCount: number }>;
  winnerOptionIds: string[];
  isTie: boolean;
}

export interface PollItem {
  id: string;
  conversationId?: string;
  messageId?: string;
  creatorId?: string | null;
  question: string;
  status: PollStatus;
  endsAt: string;
  closedAt?: string;
  closeReason?: 'manual' | 'deadline' | 'cancelled';
  cancellationReason?: string;
  revision: number;
  createdTime?: string;
  options: PollOption[];
  totalVotes: number;
  eligibleVoterCount?: number;
  viewerOptionId?: string;
  canVote: boolean;
  canManage: boolean;
  isExpired: boolean;
  result?: PollResult;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId?: string | null;
  senderAvatarUrl?: string | null;
  seq: number;
  kind: MessageKind;
  text?: string;
  assets?: ChatMessageAsset[];
  replyToMessageId?: string;
  poll?: PollItem;
  revision: number;
  createdTime: string;
  editedAt?: string;
  deletedAt?: string;
}

export interface ListConversationsResponse {
  conversations: ConversationSummary[];
  nextCursor?: string;
}

export interface ListMessagesResponse {
  messages: ChatMessage[];
  hasMore: boolean;
  nextBeforeSeq?: number;
  nextAfterSeq?: number;
}

export interface ListPollsResponse {
  items: PollItem[];
  hasMore: boolean;
  nextBeforeId?: string;
}

export function buildChatWsUrl(path: string, accessToken: string): string {
  const normalizedBase = API_BASE_URL.replace(/\/$/, '').replace(/^http/i, 'ws');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${normalizedBase}${cleanPath}?access_token=${encodeURIComponent(accessToken)}`;
}

const chatService = {
  /** GET /v1/conversations */
  listConversations: async (
    cursor?: string,
    limit = 20
  ): Promise<ListConversationsResponse> => {
    const params: Record<string, string | number> = { limit };
    if (cursor) params.cursor = cursor;
    const res = await apiClient.get<ListConversationsResponse>('/conversations', { params });
    const raw = Array.isArray(res.data?.conversations) ? res.data.conversations : [];
    return {
      conversations: raw.map((c) => ({
        ...c,
        avt_url: c.avatarUrl || c.avt_url || null,
      })),
      nextCursor: res.data?.nextCursor,
    };
  },

  /** GET /v1/conversations/:conversationId */
  getConversation: async (conversationId: string): Promise<ConversationSummary> => {
    const res = await apiClient.get<ConversationSummary>(`/conversations/${conversationId}`);
    return {
      ...res.data,
      avt_url: res.data?.avatarUrl || res.data?.avt_url || null,
    };
  },

  /**
   * Tìm conversation thật ứng với tripId (vì conversation.id != trip.id trên Backend).
   * Quét tối đa 3 trang (90 cuộc trò chuyện).
   */
  findConversationByTripId: async (tripId: string): Promise<ConversationSummary | null> => {
    const normalized = String(tripId || '').trim().toLowerCase();
    if (!normalized) return null;
    let cursor: string | undefined;
    for (let page = 0; page < 3; page++) {
      const res = await chatService.listConversations(cursor, 30);
      const match = res.conversations.find(
        (c) => String(c.tripId || '').trim().toLowerCase() === normalized
      );
      if (match) return match;
      if (!res.nextCursor) break;
      cursor = res.nextCursor;
    }
    return null;
  },

  /** PATCH /v1/conversations/:conversationId */
  updateConversation: async (
    conversationId: string,
    payload: { name?: string; avt_url?: string | null }
  ): Promise<ConversationSummary> => {
    const body: Record<string, unknown> = {};
    if (payload.name !== undefined) {
      body.name = payload.name;
    }
    if (payload.avt_url !== undefined) {
      body.avt_url = payload.avt_url;
    }
    const res = await apiClient.patch<ConversationSummary>(
      `/conversations/${conversationId}`,
      body
    );
    return res.data;
  },

  /** GET /v1/conversations/:conversationId/media */
  listConversationMedia: async (
    conversationId: string,
    query: {
      type?: 'image' | 'video';
      senderId?: string;
      cursor?: string;
      limit?: number;
    } = {}
  ): Promise<ListConversationMediaResponse> => {
    const params: Record<string, string | number> = {};
    if (query.type) params.type = query.type;
    if (query.senderId) params.senderId = query.senderId;
    if (query.cursor) params.cursor = query.cursor;
    if (query.limit) params.limit = query.limit;

    const res = await apiClient.get<ListConversationMediaResponse>(
      `/conversations/${conversationId}/media`,
      { params }
    );
    return {
      media: Array.isArray(res.data?.media) ? res.data.media : [],
      hasMore: !!res.data?.hasMore,
      nextCursor: res.data?.nextCursor,
    };
  },

  /** GET /v1/conversations/:conversationId/links */
  listConversationLinks: async (
    conversationId: string,
    query: { cursor?: string; limit?: number } = {}
  ): Promise<ListConversationLinksResponse> => {
    const params: Record<string, string | number> = {};
    if (query.cursor) params.cursor = query.cursor;
    if (query.limit) params.limit = query.limit;

    const res = await apiClient.get<ListConversationLinksResponse>(
      `/conversations/${conversationId}/links`,
      { params }
    );
    return {
      links: Array.isArray(res.data?.links) ? res.data.links : [],
      hasMore: !!res.data?.hasMore,
      nextCursor: res.data?.nextCursor,
    };
  },

  /** GET /v1/conversations/:conversationId/messages */
  getMessages: async (
    conversationId: string,
    query: { beforeSeq?: number; afterSeq?: number; limit?: number } = {}
  ): Promise<ListMessagesResponse> => {
    const res = await apiClient.get<ListMessagesResponse>(
      `/conversations/${conversationId}/messages`,
      { params: query }
    );
    return {
      messages: Array.isArray(res.data?.messages) ? res.data.messages : [],
      hasMore: !!res.data?.hasMore,
      nextBeforeSeq: res.data?.nextBeforeSeq,
      nextAfterSeq: res.data?.nextAfterSeq,
    };
  },

  /** POST /v1/conversations/:conversationId/messages */
  sendMessage: async (
    conversationId: string,
    payload: {
      clientMessageId: string;
      text?: string;
      assetIds?: string[];
      replyToMessageId?: string;
    }
  ): Promise<ChatMessage> => {
    const body: Record<string, unknown> = {
      clientMessageId: payload.clientMessageId,
      text: payload.text ?? '',
    };
    if (payload.assetIds && payload.assetIds.length > 0) {
      body.assetIds = payload.assetIds;
    }
    if (payload.replyToMessageId) {
      body.replyToMessageId = payload.replyToMessageId;
    }
    const res = await apiClient.post<ChatMessage>(
      `/conversations/${conversationId}/messages`,
      body
    );
    return res.data;
  },

  /** PATCH /v1/conversations/:conversationId/messages/:messageId */
  editMessage: async (
    conversationId: string,
    messageId: string,
    payload: { text: string; expectedRevision: number }
  ): Promise<ChatMessage> => {
    const res = await apiClient.patch<ChatMessage>(
      `/conversations/${conversationId}/messages/${messageId}`,
      payload
    );
    return res.data;
  },

  /** DELETE /v1/conversations/:conversationId/messages/:messageId */
  deleteMessage: async (conversationId: string, messageId: string): Promise<void> => {
    await apiClient.delete(`/conversations/${conversationId}/messages/${messageId}`);
  },

  /** PUT /v1/conversations/:conversationId/read */
  markRead: async (conversationId: string, lastReadSeq: number): Promise<ConversationSummary> => {
    const res = await apiClient.put<ConversationSummary>(
      `/conversations/${conversationId}/read`,
      { lastReadSeq }
    );
    return res.data;
  },

  /** PATCH /v1/conversations/:conversationId/preferences */
  updateMutePreferences: async (
    conversationId: string,
    mutedUntil: string | null
  ): Promise<ConversationSummary> => {
    const res = await apiClient.patch<ConversationSummary>(
      `/conversations/${conversationId}/preferences`,
      { mutedUntil }
    );
    return res.data;
  },

  /** GET /v1/conversations/:conversationId/polls */
  listPolls: async (
    conversationId: string,
    query: { status?: PollStatus; beforeId?: string; limit?: number } = {}
  ): Promise<ListPollsResponse> => {
    const res = await apiClient.get<ListPollsResponse>(
      `/conversations/${conversationId}/polls`,
      { params: query }
    );
    return {
      items: Array.isArray(res.data?.items) ? res.data.items : [],
      hasMore: !!res.data?.hasMore,
      nextBeforeId: res.data?.nextBeforeId,
    };
  },

  /** POST /v1/conversations/:conversationId/polls */
  createPoll: async (
    conversationId: string,
    payload: {
      clientMessageId: string;
      question: string;
      endsAt: string;
      options: Array<{ kind: 'text'; label: string }>;
    }
  ): Promise<PollItem> => {
    const res = await apiClient.post<PollItem>(
      `/conversations/${conversationId}/polls`,
      payload
    );
    return res.data;
  },

  /** GET /v1/polls/:pollId */
  getPoll: async (pollId: string): Promise<PollItem> => {
    const res = await apiClient.get<PollItem>(`/polls/${pollId}`);
    return res.data;
  },

  /** PUT /v1/polls/:pollId/vote */
  votePoll: async (pollId: string, optionId: string): Promise<PollItem> => {
    const res = await apiClient.put<PollItem>(`/polls/${pollId}/vote`, { optionId });
    return res.data;
  },

  /** DELETE /v1/polls/:pollId/vote */
  unvotePoll: async (pollId: string): Promise<PollItem> => {
    const res = await apiClient.delete<PollItem>(`/polls/${pollId}/vote`);
    return res.data;
  },

  /** POST /v1/polls/:pollId/close */
  closePoll: async (pollId: string): Promise<PollItem> => {
    const res = await apiClient.post<PollItem>(`/polls/${pollId}/close`, {});
    return res.data;
  },

  /** POST /v1/polls/:pollId/cancel */
  cancelPoll: async (pollId: string, reason?: string): Promise<PollItem> => {
    const body = reason ? { reason } : {};
    const res = await apiClient.post<PollItem>(`/polls/${pollId}/cancel`, body);
    return res.data;
  },
};

export default chatService;
