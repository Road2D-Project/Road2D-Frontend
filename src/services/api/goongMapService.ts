/**
 * goongMapService.ts — Trung gian gọi các dịch vụ Goong Map qua Backend.
 *
 * Toàn bộ request được gửi tới các endpoint /v1/goong/* của backend kèm
 * header X-Playground-Key để giấu kín GOONG_REST_KEY, không làm lộ key ở client.
 */
import axios from 'axios';
import { API_BASE_URL, PLAYGROUND_KEY } from '../../config/env';

function getPlaygroundKeyOrThrow(): string {
  const key = (PLAYGROUND_KEY || '').trim();
  if (!key) {
    throw new Error('Chưa cấu hình EXPO_PUBLIC_PLAYGROUND_KEY trong tệp môi trường (.env.local).');
  }
  return key;
}

const SYNTHETIC_PLACE_PREFIXES = ['pin_', 'loc_', 'origin_', 'dest_', 'stop_', 'custom_'];

export function isSyntheticPlaceId(placeId?: string | null): boolean {
  const trimmed = (placeId || '').trim().toLowerCase();
  if (!trimmed) return true;
  return SYNTHETIC_PLACE_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

const goongHttp = axios.create({
  timeout: 8000, // Timeout 8s phù hợp mạng di động thực tế
});

export interface PlacePrediction {
  place_id: string;
  description: string;
  structured_formatting?: {
    main_text?: string;
    secondary_text?: string;
  };
}

export interface PlaceDetail {
  place_id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
}

export interface RouteLegResult {
  coords: [number, number][]; // [[lng, lat], ...]
  distanceM: number;
  durationS: number;
}

export type GoongVehicle = 'car' | 'bike' | 'taxi' | 'truck' | 'hd';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface OptimizeTripParams {
  origin?: LatLngPoint | string;
  destination?: LatLngPoint | string;
  waypoints?: Array<LatLngPoint | string>;
  vehicle?: GoongVehicle;
  roundtrip?: boolean;
  steps?: boolean;
}

export interface GoongTripStep {
  distance: number;
  duration: number;
  weight?: number;
  summary?: string;
  name?: string;
  instruction?: string;
  maneuver?: string;
  geometry?: string;
}

export interface GoongTripLeg {
  distance: number;
  duration: number;
  weight: number;
  summary: string;
  steps: GoongTripStep[];
}

export interface GoongTripRoute {
  distance: number;
  duration: number;
  geometry: string;
  weight: number;
  weight_name: string;
  legs: GoongTripLeg[];
}

export interface GoongTripStop {
  input_index: number;
  distance: number;
  location: LatLngPoint;
  place_id: string;
  trips_index: number;
  waypoint_index: number;
}

export interface GoongOptimizedTripResponse {
  origin?: string;
  destination?: string;
  vehicle: GoongVehicle | string;
  roundtrip: boolean;
  code: string;
  trips: GoongTripRoute[];
  waypoints: GoongTripStop[];
  visit_order: GoongTripStop[];
  computed_at: string;
}

function formatLatLngParam(point: LatLngPoint | string): string {
  if (typeof point === 'string') return point.trim();
  return `${point.lat},${point.lng}`;
}

/**
 * Chuẩn hóa base URL để luôn trỏ đúng tiền tố /v1 của Go backend.
 */
function getGoongApiBase(): string {
  let base = (API_BASE_URL || 'http://192.168.1.162:8080/v1').trim().replace(/\/+$/, '');
  if (base.endsWith('/api/v1')) {
    base = base.replace(/\/api\/v1$/, '/v1');
  } else if (!base.endsWith('/v1')) {
    base = `${base}/v1`;
  }
  return base;
}

/**
 * Giải mã Google / Goong encoded polyline → danh sách toạ độ [[lng, lat], ...]
 */
export function decodePolyline(encoded: string): [number, number][] {
  if (!encoded) return [];
  const coords: [number, number][] = [];
  let index = 0, lat = 0, lng = 0;
  while (index < encoded.length) {
    let b, shift = 0, result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += (result & 1) ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += (result & 1) ? ~(result >> 1) : result >> 1;

    coords.push([lng / 1e5, lat / 1e5]);
  }
  return coords;
}

// ─── Caches in-memory có giới hạn kích thước để tối ưu quota Goong API ───
const MAX_GOONG_CACHE_SIZE = 120;
const autocompleteCache = new Map<string, PlacePrediction[]>();
const placeDetailCache = new Map<string, PlaceDetail>();
const directionsCache = new Map<string, RouteLegResult>();

function setBoundedCache<K, V>(map: Map<K, V>, key: K, value: V): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= MAX_GOONG_CACHE_SIZE) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

export function clearGoongCaches(): void {
  autocompleteCache.clear();
  placeDetailCache.clear();
  directionsCache.clear();
}

export const goongMapService = {
  /**
   * Tìm kiếm gợi ý địa điểm qua Backend:
   * GET /v1/goong/places/autocomplete
   */
  searchPlaces: async (input: string, location?: string): Promise<PlacePrediction[]> => {
    const text = input.trim();
    if (!text || text.length < 2) return [];

    const cacheKey = `${text.toLowerCase()}_${location || ''}`;
    if (autocompleteCache.has(cacheKey)) {
      return autocompleteCache.get(cacheKey)!;
    }

    try {
      const activeKey = getPlaygroundKeyOrThrow();
      const baseUrl = getGoongApiBase();
      const params: Record<string, string> = {
        input: text,
        limit: '7',
        playground_key: activeKey,
      };
      if (location) {
        params.location = location;
      }

      const reqUrl = `${baseUrl}/goong/places/autocomplete`;

      // Gửi dạng Simple Request (không gửi custom header để tránh kích hoạt CORS Preflight OPTIONS trên Android DevTools)
      const res = await goongHttp.get(reqUrl, { params });

      const predictions = (res.data?.predictions ?? []) as PlacePrediction[];
      setBoundedCache(autocompleteCache, cacheKey, predictions);
      return predictions;
    } catch {
      return [];
    }
  },

  /**
   * Lấy toạ độ chi tiết của địa điểm qua Backend:
   * GET /v1/goong/places/detail
   */
  getPlaceDetail: async (placeId: string): Promise<PlaceDetail | null> => {
    if (!placeId) return null;

    if (placeDetailCache.has(placeId)) {
      return placeDetailCache.get(placeId)!;
    }

    try {
      const activeKey = getPlaygroundKeyOrThrow();
      const baseUrl = getGoongApiBase();
      const params = {
        place_id: placeId,
        playground_key: activeKey,
      };

      const reqUrl = `${baseUrl}/goong/places/detail`;
      const res = await goongHttp.get(reqUrl, { params });

      const r = res.data?.result;
      if (!r) return null;

      const lat = r.geometry?.location?.lat;
      const lng = r.geometry?.location?.lng;
      if (
        typeof lat !== 'number' ||
        typeof lng !== 'number' ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng)
      ) {
        return null;
      }

      const detail: PlaceDetail = {
        place_id: placeId,
        lat,
        lng,
        name: r.name ?? r.formatted_address ?? '',
        address: r.formatted_address ?? '',
      };
      setBoundedCache(placeDetailCache, placeId, detail);
      return detail;
    } catch {
      return null;
    }
  },

  /**
   * Tính toán lộ trình đường đi qua Backend:
   * GET /v1/goong/directions
   */
  getDirections: async (
    origin: { lat: number; lng: number },
    destination: { lat: number; lng: number },
    vehicle: string = 'bike'
  ): Promise<RouteLegResult | null> => {
    const cacheKey = `${origin.lat.toFixed(5)},${origin.lng.toFixed(5)}_${destination.lat.toFixed(5)},${destination.lng.toFixed(5)}_${vehicle}`;
    if (directionsCache.has(cacheKey)) {
      return directionsCache.get(cacheKey)!;
    }

    try {
      const activeKey = getPlaygroundKeyOrThrow();
      const baseUrl = getGoongApiBase();
      const params = {
        origin: `${origin.lat},${origin.lng}`,
        destination: `${destination.lat},${destination.lng}`,
        vehicle,
        playground_key: activeKey,
      };

      const reqUrl = `${baseUrl}/goong/directions`;
      const res = await goongHttp.get(reqUrl, {
        params,
        headers: {
          'X-Playground-Key': activeKey,
        },
      });

      const leg = res.data;
      // HandleDirection trả về tripmodel.Leg với trường polyline (encoded string)
      const polylineStr = leg?.polyline ?? '';
      const coords = decodePolyline(polylineStr);

      const result: RouteLegResult = {
        coords,
        distanceM: leg?.distanceM ?? 0,
        durationS: leg?.durationS ?? 0,
      };
      setBoundedCache(directionsCache, cacheKey, result);
      return result;
    } catch {
      return null;
    }
  },

  /**
   * Tối ưu thứ tự nhiều điểm dừng (Goong Trip v2 TSP) qua Backend:
   * GET /v1/goong/trips
   * Lưu ý: Backend yêu cầu tối thiểu 10 toạ độ (tổng origin + waypoints + destination).
   */
  optimizeTrip: async (
    options: OptimizeTripParams
  ): Promise<GoongOptimizedTripResponse> => {
    const activeKey = getPlaygroundKeyOrThrow();
    const baseUrl = getGoongApiBase();
    const params: Record<string, string | boolean> = {
      playground_key: activeKey,
    };

    if (options.origin) {
      params.origin = formatLatLngParam(options.origin);
    }
    if (options.destination) {
      params.destination = formatLatLngParam(options.destination);
    }
    if (options.waypoints && options.waypoints.length > 0) {
      params.waypoints = options.waypoints
        .map(formatLatLngParam)
        .filter(Boolean)
        .join(';');
    }
    if (options.vehicle) {
      params.vehicle = options.vehicle;
    }
    if (options.roundtrip !== undefined) {
      params.roundtrip = options.roundtrip;
    }
    if (options.steps !== undefined) {
      params.steps = options.steps;
    }

    const reqUrl = `${baseUrl}/goong/trips`;
    const res = await goongHttp.get<GoongOptimizedTripResponse>(reqUrl, {
      params,
      timeout: 10000,
      headers: {
        'X-Playground-Key': activeKey,
      },
    });
    return res.data;
  },

  /**
   * Reverse Geocode toạ độ lat, lng sang địa chỉ/tên địa điểm:
   * GET /v1/goong/geocode?latlng=lat,lng
   */
  reverseGeocode: async (lat: number, lng: number): Promise<PlaceDetail | null> => {
    try {
      const activeKey = getPlaygroundKeyOrThrow();
      const baseUrl = getGoongApiBase();
      const params = {
        latlng: `${lat},${lng}`,
        playground_key: activeKey,
      };
      const reqUrl = `${baseUrl}/goong/geocode`;
      const res = await goongHttp.get(reqUrl, {
        params,
        headers: {
          'X-Playground-Key': activeKey,
        },
      });
      const firstResult = res.data?.results?.[0];
      if (firstResult) {
        return {
          place_id: firstResult.place_id || `pin_${lat.toFixed(5)}_${lng.toFixed(5)}`,
          name: firstResult.name || firstResult.formatted_address?.split(',')?.[0] || 'Vị trí đã chọn',
          address: firstResult.formatted_address || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
          lat,
          lng,
        };
      }
      return {
        place_id: `pin_${lat.toFixed(5)}_${lng.toFixed(5)}`,
        name: 'Vị trí đã chọn trên bản đồ',
        address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
        lat,
        lng,
      };
    } catch {
      return {
        place_id: `pin_${lat.toFixed(5)}_${lng.toFixed(5)}`,
        name: 'Vị trí đã chọn trên bản đồ',
        address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
        lat,
        lng,
      };
    }
  },
};

export default goongMapService;
