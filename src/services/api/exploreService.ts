/**
 * exploreService.ts — Tổng hợp Combo Trip gợi ý từ dữ liệu Backend thật.
 *
 * Nguồn dữ liệu:
 *  - 'system': Hệ thống đề xuất (BE chưa có bảng combo đề xuất -> trả mảng rỗng, không mock).
 *  - 'community_top': Bài đăng hành trình (GET /v1/posts?type=trip hoặc fallback /v1/feed?mode=explore&type=trip).
 *  - 'public_trip': Chuyến đi công khai (GET /v1/trips/public + chi tiết từ GET /v1/trips/:id khi cần).
 */
import socialService, { PostItem, SocialRouteEndpoint } from './socialService';
import tripService, { cleanNote, resolveTripDistance } from './tripService';
import { decodePolyline } from './goongMapService';
import { getApiStatus } from '../../utils/apiError';
import { decodeHtmlEntities } from '../../utils/htmlEntities';
import type { Trip, TripRouteEndpoint } from '../../types';

export type ExploreComboSource = 'system' | 'community_top' | 'public_trip';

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
  authorName?: string;
  ratingAverage: number | null;
  ratingCount: number;
  likeCount?: number;
  origin: ExploreComboEndpoint | null;
  destination: ExploreComboEndpoint | null;
  stops: ExploreComboStop[];
  routeCoords?: [number, number][];
  endpointsLoaded?: boolean;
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
  publicCount: number;
  partialError?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ENRICH_ITEMS = 6;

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

  const { days, nights } = parseDaysAndNights(att.startTime, att.endTime, att.note || post.body);
  const distanceKm = resolveTripDistance({
    totalDistance: att.totalDistance,
    note: att.note,
  });
  const cleanedAttachmentNote = cleanNote(att.note);
  const cleanedBody = cleanNote(post.body);
  const note = decodeHtmlEntities(cleanedAttachmentNote || cleanedBody || '');
  const firstImage = (post.assets ?? []).find((a) =>
    String(a.contentType || '').toLowerCase().startsWith('image/')
  )?.url;

  return {
    id: `community_${post.id}`,
    tripId: att.id,
    postId: post.id,
    source: 'community_top',
    title: decodeHtmlEntities(att.name || 'Hành trình cộng đồng'),
    authorName: post.author?.username ? decodeHtmlEntities(post.author.username) : undefined,
    ratingAverage: typeof post.ratingAverage === 'number' ? post.ratingAverage : null,
    ratingCount: typeof post.ratingCount === 'number' ? post.ratingCount : 0,
    likeCount: typeof post.likeCount === 'number' ? post.likeCount : 0,
    origin: toComboEndpoint(att.origin),
    destination: toComboEndpoint(att.destination),
    stops: [],
    endpointsLoaded: Boolean(toComboEndpoint(att.origin) && toComboEndpoint(att.destination)),
    distanceKm,
    days,
    nights,
    note,
    imageUrl: firstImage,
    status: att.status,
  };
}

function mapPublicTripToCombo(trip: Trip): ExploreComboTrip {
  const { days, nights } = parseDaysAndNights(
    trip.startAt,
    trip.endTime,
    trip.note,
    trip.durationDays
  );

  let origin = toComboEndpoint(trip.origin);
  let destination = toComboEndpoint(trip.destination);

  if (!origin && Array.isArray(trip.waypoints) && trip.waypoints.length > 0) {
    const first = trip.waypoints[0];
    if (isValidExploreCoord(first.lat, first.lng)) {
      origin = {
        name: decodeHtmlEntities(first.name || 'Điểm xuất phát'),
        lat: first.lat,
        lng: first.lng,
        destinationId: first.id,
      };
    }
  }
  if (!destination && Array.isArray(trip.waypoints) && trip.waypoints.length > 1) {
    const last = trip.waypoints[trip.waypoints.length - 1];
    if (isValidExploreCoord(last.lat, last.lng)) {
      destination = {
        name: decodeHtmlEntities(last.name || 'Điểm đến'),
        lat: last.lat,
        lng: last.lng,
        destinationId: last.id,
      };
    }
  }

  return {
    id: `public_${trip.id}`,
    tripId: trip.id,
    source: 'public_trip',
    title: decodeHtmlEntities(trip.name || 'Chuyến đi công khai'),
    ratingAverage: null,
    ratingCount: 0,
    origin,
    destination,
    stops: [],
    endpointsLoaded: Boolean(origin && destination),
    distanceKm: trip.distanceKm || 0,
    days,
    nights,
    note: decodeHtmlEntities(cleanNote(trip.note)),
    imageUrl: trip.coverImage || undefined,
    memberCount: trip.activeMemberCount ?? trip.currentMembers ?? undefined,
    status: trip.status,
  };
}

async function fetchCommunityTripPosts(): Promise<PostItem[]> {
  try {
    const page = await socialService.listPosts({ type: 'trip', limit: 30 });
    if (page.items.length > 0) {
      return page.items;
    }
  } catch {
    // Fallback sang /feed?mode=explore&type=trip bên dưới
  }
  const feedPage = await socialService.getFeed('explore', undefined, 30, 'trip');
  return feedPage.items;
}

function sortCommunityCombos(items: ExploreComboTrip[]): ExploreComboTrip[] {
  return [...items].sort((a, b) => {
    const rA = a.ratingAverage ?? -1;
    const rB = b.ratingAverage ?? -1;
    if (rB !== rA) return rB - rA;
    if (b.ratingCount !== a.ratingCount) return b.ratingCount - a.ratingCount;
    return (b.likeCount ?? 0) - (a.likeCount ?? 0);
  });
}

const exploreService = {
  /**
   * Hệ thống đề xuất combo: Backend hiện chưa có bảng dữ liệu combo hệ thống -> trả rỗng (không mock).
   */
  getSystemCombos: (): ExploreComboTrip[] => [],

  /**
   * Tải danh sách combo từ cả Cộng đồng (type='trip') và Chuyến đi công khai.
   * Nếu cả 2 nguồn cùng lỗi -> ném lỗi để UI hiển thị EmptyState kèm [Chẩn đoán: ...].
   */
  fetchExploreCombos: async (): Promise<ExploreComboFetchResult> => {
    const [communityRes, publicRes] = await Promise.allSettled([
      fetchCommunityTripPosts(),
      tripService.getPublicTrips(),
    ]);

    if (communityRes.status === 'rejected' && publicRes.status === 'rejected') {
      throw publicRes.reason ?? communityRes.reason;
    }

    const communityCombos: ExploreComboTrip[] =
      communityRes.status === 'fulfilled'
        ? sortCommunityCombos(
            communityRes.value
              .filter((post) => !post.archived && post.tripAttachment?.available && post.tripAttachment?.id)
              .map(mapCommunityPostToCombo)
              .filter((item): item is ExploreComboTrip => item !== null)
          )
        : [];

    const communityTripIds = new Set(
      communityCombos
        .map((item) => item.tripId?.trim().toLowerCase())
        .filter((id): id is string => Boolean(id))
    );

    const publicCombos: ExploreComboTrip[] =
      publicRes.status === 'fulfilled'
        ? publicRes.value
            .map(mapPublicTripToCombo)
            .filter((item) => {
              const id = item.tripId?.trim().toLowerCase();
              return !id || !communityTripIds.has(id);
            })
        : [];

    return {
      items: [...communityCombos, ...publicCombos],
      communityCount: communityCombos.length,
      publicCount: publicCombos.length,
    };
  },

  /**
   * Bổ sung điểm đầu/cuối và trạm dừng cho TOÀN BỘ item còn thiếu theo từng batch 6 item
   * (gọi callback sau mỗi batch để UI cập nhật dần mượt mà, không để sót trip sau vị trí #6).
   */
  enrichAllMissingCombos: async (
    items: ExploreComboTrip[],
    onBatchUpdate?: (updatedById: Map<string, ExploreComboTrip>) => void
  ): Promise<ExploreComboTrip[]> => {
    const targets = items.filter(
      (item) =>
        item.tripId &&
        UUID_REGEX.test(item.tripId) &&
        (!item.origin || !item.destination || !item.endpointsLoaded)
    );
    if (targets.length === 0) return items;

    const mergedById = new Map<string, ExploreComboTrip>();
    for (let i = 0; i < targets.length; i += MAX_ENRICH_ITEMS) {
      const batch = targets.slice(i, i + MAX_ENRICH_ITEMS);
      const settled = await Promise.allSettled(
        batch.map((item) => exploreService.enrichComboDetail(item))
      );
      const batchMap = new Map<string, ExploreComboTrip>();
      settled.forEach((result, idx) => {
        if (result.status === 'fulfilled') {
          batchMap.set(targets[i + idx].id, result.value);
          mergedById.set(targets[i + idx].id, result.value);
        } else {
          const fallback: ExploreComboTrip = { ...targets[i + idx], endpointsLoaded: true };
          batchMap.set(fallback.id, fallback);
          mergedById.set(fallback.id, fallback);
        }
      });
      if (batchMap.size > 0) {
        onBatchUpdate?.(batchMap);
      }
    }

    return items.map((item) => mergedById.get(item.id) ?? item);
  },

  /**
   * Bổ sung chi tiết điểm đầu/cuối và trạm dừng (nếu user có quyền xem graph)
   * cho tối đa 6-8 item đầu bằng Promise.allSettled để tránh nghẽn mạng.
   */
  enrichTopCombos: async (items: ExploreComboTrip[]): Promise<ExploreComboTrip[]> => {
    return exploreService.enrichAllMissingCombos(items);
  },

  /**
   * Tải chi tiết cho 1 combo cụ thể khi người dùng mở xem chi tiết (hoặc trong top batch).
   * - Nếu thiếu origin/destination -> gọi GET /v1/trips/:id (TripViewerResponse).
   * - Thử gọi GET /v1/trips/:id/graph -> nếu 403 (người lạ), đánh dấu stopsRestricted = true.
   */
  enrichComboDetail: async (combo: ExploreComboTrip): Promise<ExploreComboTrip> => {
    const tripId = combo.tripId;
    if (!tripId || !UUID_REGEX.test(tripId)) {
      return combo;
    }

    let next: ExploreComboTrip = { ...combo };

    const needTripViewer = !next.origin || !next.destination || next.source === 'public_trip';
    const [viewerRes, graphRes] = await Promise.allSettled([
      needTripViewer ? tripService.getTripById(tripId) : Promise.resolve(undefined),
      tripService.getTripGraph(tripId),
    ]);

    if (viewerRes.status === 'fulfilled' && viewerRes.value) {
      const trip = viewerRes.value;
      const origin = next.origin || toComboEndpoint(trip.origin);
      const destination = next.destination || toComboEndpoint(trip.destination);
      const distanceKm = next.distanceKm > 0 ? next.distanceKm : trip.distanceKm || 0;
      const { days, nights } = parseDaysAndNights(
        trip.startAt,
        trip.endTime,
        trip.note,
        trip.durationDays ?? next.days
      );
      next = {
        ...next,
        origin,
        destination,
        distanceKm,
        days: next.days > 1 ? next.days : days,
        nights: next.days > 1 ? next.nights : nights,
        note: next.note || decodeHtmlEntities(cleanNote(trip.note)),
        imageUrl: next.imageUrl || trip.coverImage,
        memberCount: next.memberCount ?? trip.activeMemberCount ?? trip.currentMembers,
        status: next.status ?? trip.status,
      };
    }

    if (graphRes.status === 'fulfilled' && graphRes.value) {
      const mainBranch =
        graphRes.value.branches?.find(
          (b) =>
            !(b as { isDraft?: boolean }).isDraft &&
            Array.isArray(b.stops) &&
            b.stops.length >= 2
        ) ?? graphRes.value.branches?.[0];
      const mainStops = mainBranch?.stops ?? [];
      if (mainStops.length >= 2) {
        const first = mainStops[0];
        const last = mainStops[mainStops.length - 1];
        if (!next.origin && isValidExploreCoord(first.lat, first.lng)) {
          next.origin = {
            name: decodeHtmlEntities(first.name || 'Điểm xuất phát'),
            lat: first.lat,
            lng: first.lng,
            destinationId: first.destinationId,
          };
        }
        if (!next.destination && isValidExploreCoord(last.lat, last.lng)) {
          next.destination = {
            name: decodeHtmlEntities(last.name || 'Điểm đến'),
            lat: last.lat,
            lng: last.lng,
            destinationId: last.destinationId,
          };
        }
        next.stops = mainStops.slice(1, -1).map((s) => ({
          name: decodeHtmlEntities(s.name || 'Trạm dừng'),
          lat: isValidExploreCoord(s.lat, s.lng) ? s.lat : undefined,
          lng: isValidExploreCoord(s.lat, s.lng) ? s.lng : undefined,
          stayMinutes: typeof s.stayOverTime === 'number' && s.stayOverTime >= 0 ? s.stayOverTime : 15,
          destinationId: s.destinationId,
        }));
      }
      const mainTravels = mainBranch?.travels ?? [];
      if (mainTravels.length > 0) {
        const decodedCoords: [number, number][] = [];
        for (const t of mainTravels) {
          if (t?.polyline) {
            const legCoords = decodePolyline(t.polyline);
            if (legCoords.length >= 2) {
              if (decodedCoords.length > 0) decodedCoords.push(...legCoords.slice(1));
              else decodedCoords.push(...legCoords);
            }
          }
        }
        if (decodedCoords.length >= 2) {
          next.routeCoords = decodedCoords;
        }
      }
      next.stopsRestricted = false;
    } else if (graphRes.status === 'rejected') {
      const status = getApiStatus(graphRes.reason);
      if (status === 403 || status === 401) {
        next.stopsRestricted = true;
      }
    }

    return { ...next, endpointsLoaded: true };
  },
};

export default exploreService;
