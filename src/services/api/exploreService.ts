/**
 * exploreService.ts - Tổng hợp Combo Trip gợi ý từ dữ liệu Backend thật.
 *
 * Nguồn dữ liệu:
 *  - 'system': Hệ thống đề xuất (BE chưa có bảng combo đề xuất -> trả mảng rỗng, không mock).
 *  - 'community_top': Bài đăng hành trình chia sẻ công khai ở Cộng đồng
 *    (GET /v1/feed?mode=explore&type=trip, chỉ lấy bài audience='authenticated').
 */
import socialService, { PostItem, SocialRouteEndpoint } from './socialService';
import tripService, { cleanNote, resolveTripDistance } from './tripService';
import { getApiStatus } from '../../utils/apiError';
import { decodeHtmlEntities } from '../../utils/htmlEntities';
import type { TripRouteEndpoint } from '../../types';

export type ExploreComboSource = 'system' | 'community_top';

export interface ExploreComboEndpoint {
  name: string;
  lat: number;
  lng: number;
  locationId?: string;
  destinationId?: string;
}

export interface ExploreComboStop {
  name: string;
  lat?: number;
  lng?: number;
  stayMinutes: number;
  destinationId?: string;
}

export interface ExploreComboTrip {
  id: string;
  tripId?: string;
  postId?: string;
  source: ExploreComboSource;
  title: string;
  authorId?: string;
  authorName?: string;
  authorAvatarUrl?: string;
  ratingAverage: number | null;
  ratingCount: number;
  likeCount?: number;
  origin: ExploreComboEndpoint | null;
  destination: ExploreComboEndpoint | null;
  stops: ExploreComboStop[];
  routeCoords?: [number, number][];
  endpointsLoaded?: boolean;
  endpointsRestricted?: boolean;
  tripDisplayFields?: string[];
  distanceKm: number;
  days: number;
  nights: number;
  note: string;
  imageUrl?: string;
  memberCount?: number;
  status?: string;
  stopsRestricted?: boolean;
}

export interface ExploreComboFetchResult {
  items: ExploreComboTrip[];
  communityCount: number;
  hasMore: boolean;
  nextCursor?: string;
  partialError?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidExploreCoord(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(lat === 0 && lng === 0)
  );
}

function toComboEndpoint(
  ep?: SocialRouteEndpoint | TripRouteEndpoint | null
): ExploreComboEndpoint | null {
  if (!ep || !isValidExploreCoord(ep.lat, ep.lng)) {
    return null;
  }
  return {
    name: decodeHtmlEntities(ep.name || 'Điểm dừng'),
    lat: ep.lat,
    lng: ep.lng,
    locationId: ep.locationId,
    destinationId: ep.destinationId,
  };
}

function parseDaysAndNights(
  startTime?: string,
  endTime?: string,
  rawNote?: string,
  fallbackDays?: number
): { days: number; nights: number } {
  if (rawNote) {
    const stayMatch = rawNote.match(/(\d+)\s*ngày\s*(\d+)\s*đêm/i);
    if (stayMatch) {
      const parsedDays = Math.max(1, parseInt(stayMatch[1], 10));
      const parsedNights = Math.max(0, parseInt(stayMatch[2], 10));
      return { days: parsedDays, nights: parsedNights };
    }
    const tagMatch = rawNote.match(/\[days:(\d+)\]/i);
    if (tagMatch && tagMatch[1]) {
      const parsedDays = Math.max(1, parseInt(tagMatch[1], 10));
      return { days: parsedDays, nights: Math.max(0, parsedDays - 1) };
    }
  }

  if (startTime && endTime) {
    const startMs = new Date(startTime).getTime();
    const endMs = new Date(endTime).getTime();
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
      const diffDays = Math.max(1, Math.round((endMs - startMs) / (24 * 60 * 60 * 1000)));
      return { days: diffDays, nights: Math.max(0, diffDays - 1) };
    }
  }

  if (typeof fallbackDays === 'number' && fallbackDays >= 1) {
    const d = Math.round(fallbackDays);
    return { days: d, nights: Math.max(0, d - 1) };
  }

  return { days: 1, nights: 0 };
}

function mapCommunityPostToCombo(post: PostItem): ExploreComboTrip | null {
  const att = post.tripAttachment;
  if (!att?.available || !att.id) return null;

  // Strictly obey tripDisplayFields (BE spec: [] hides optional fields)
  const fields = Array.isArray(post.tripDisplayFields) ? post.tripDisplayFields : [];
  const allow = (field: string) => fields.includes(field as never);

  const allowsEndpoints = allow('routeEndpoints');
  const allowsDistance = allow('totalDistance');
  const allowsDuration = allow('startTime') || allow('endTime');
  const allowsNote = allow('note');
  const allowsStatus = allow('status');

  const { days, nights } = allowsDuration
    ? parseDaysAndNights(att.startTime, att.endTime, allowsNote ? att.note : undefined)
    : { days: 1, nights: 0 };
  const distanceKm = allowsDistance
    ? resolveTripDistance({
        totalDistance: att.totalDistance,
        note: allowsNote ? att.note : undefined,
      })
    : 0;
  const cleanedAttachmentNote = allowsNote ? cleanNote(att.note) : '';
  const cleanedBody = cleanNote(post.body);
  const note = decodeHtmlEntities(cleanedAttachmentNote || cleanedBody || '');
  const firstImage = (post.assets ?? []).find((a) =>
    String(a.contentType || '').toLowerCase().startsWith('image/')
  )?.url;

  const origin = allowsEndpoints ? toComboEndpoint(att.origin) : null;
  const destination = allowsEndpoints ? toComboEndpoint(att.destination) : null;

  return {
    id: `community_${post.id}`,
    tripId: att.id,
    postId: post.id,
    source: 'community_top',
    title: decodeHtmlEntities(att.name || 'Hành trình cộng đồng'),
    authorId: post.author?.id || undefined,
    authorName: post.author?.username ? decodeHtmlEntities(post.author.username) : undefined,
    authorAvatarUrl: post.author?.avatarUrl || undefined,
    ratingAverage: typeof post.ratingAverage === 'number' ? post.ratingAverage : null,
    ratingCount: typeof post.ratingCount === 'number' ? post.ratingCount : 0,
    likeCount: typeof post.likeCount === 'number' ? post.likeCount : 0,
    origin,
    destination,
    stops: [],
    endpointsLoaded: true,
    endpointsRestricted: !allowsEndpoints,
    tripDisplayFields: fields,
    distanceKm,
    days,
    nights,
    note,
    imageUrl: firstImage,
    status: allowsStatus ? att.status : undefined,
  };
}

const exploreService = {
  /**
   * Hệ thống đề xuất combo: Backend hiện chưa có bảng dữ liệu combo hệ thống -> trả rỗng (không mock).
   */
  getSystemCombos: (): ExploreComboTrip[] => [],

  /**
   * Chỉ tải các lộ trình đã được chia sẻ công khai ở Cộng đồng
   * (GET /v1/feed?mode=explore&type=trip, giữ nguyên thứ tự và cursor từ Backend).
   */
  fetchExploreCombos: async (
    q?: string,
    cursor?: string
  ): Promise<ExploreComboFetchResult> => {
    const trimmedQ = typeof q === 'string' ? q.trim().slice(0, 256) : '';
    const page = await socialService.getFeed(
      'explore',
      cursor,
      30,
      'trip',
      trimmedQ || undefined
    );

    const seen = new Set<string>();
    const communityCombos: ExploreComboTrip[] = [];
    for (const post of page.items) {
      if (
        !post ||
        seen.has(post.id) ||
        post.archived ||
        post.audience !== 'authenticated' ||
        !post.tripAttachment?.available ||
        !post.tripAttachment?.id
      ) {
        continue;
      }
      seen.add(post.id);
      const combo = mapCommunityPostToCombo(post);
      if (combo) communityCombos.push(combo);
    }

    return {
      items: communityCombos,
      communityCount: communityCombos.length,
      hasMore: Boolean(page.hasMore),
      nextCursor: page.nextCursor,
    };
  },

  /**
   * Không tự ý gọi GET /v1/trips/:id hoặc /graph cho danh sách Explore công khai
   * (tránh lộ trường bị ẩn trong tripDisplayFields và tránh bão HTTP 403 với non-member).
   */
  enrichAllMissingCombos: async (
    items: ExploreComboTrip[],
    _onBatchUpdate?: (updatedById: Map<string, ExploreComboTrip>) => void
  ): Promise<ExploreComboTrip[]> => {
    return items;
  },

  /**
   * Tải bổ sung chi tiết cho 1 combo khi người dùng chủ động mở xem chi tiết hoặc preview bản đồ.
   * Tuân thủ nghiêm ngặt tripDisplayFields: nếu tác giả ẩn routeEndpoints thì không gọi /trips/:id hay /graph.
   */
  enrichComboDetail: async (combo: ExploreComboTrip): Promise<ExploreComboTrip> => {
    if (combo.endpointsRestricted) {
      return combo;
    }
    const tripId = combo.tripId;
    if (!tripId || !UUID_REGEX.test(tripId)) {
      return combo;
    }

    let next: ExploreComboTrip = { ...combo };
    const needEndpoints = !next.origin || !next.destination;
    if (!needEndpoints) {
      return next;
    }

    try {
      const trip = await tripService.getTripById(tripId);
      if (trip) {
        const origin = next.origin || toComboEndpoint(trip.origin);
        const destination = next.destination || toComboEndpoint(trip.destination);
        const hasFields = Array.isArray(next.tripDisplayFields);
        const allow = (f: string) => !hasFields || next.tripDisplayFields!.includes(f);
        const distanceKm =
          allow('totalDistance') && next.distanceKm <= 0 ? trip.distanceKm || 0 : next.distanceKm;
        const { days, nights } = allow('startTime') || allow('endTime')
          ? parseDaysAndNights(
              trip.startAt,
              trip.endTime,
              allow('note') ? trip.note : undefined,
              trip.durationDays ?? next.days
            )
          : { days: next.days, nights: next.nights };
        next = {
          ...next,
          origin,
          destination,
          distanceKm,
          days: next.days > 1 ? next.days : days,
          nights: next.days > 1 ? next.nights : nights,
          note: next.note || (allow('note') ? decodeHtmlEntities(cleanNote(trip.note)) : ''),
          imageUrl: next.imageUrl || trip.coverImage,
          memberCount: next.memberCount ?? trip.activeMemberCount ?? trip.currentMembers,
          status: allow('status') ? next.status ?? trip.status : next.status,
        };
      }
    } catch (err: unknown) {
      const status = getApiStatus(err);
      if (status === 403 || status === 401 || status === 404) {
        next.stopsRestricted = true;
      }
    }

    return { ...next, endpointsLoaded: true };
  },
};

export default exploreService;
