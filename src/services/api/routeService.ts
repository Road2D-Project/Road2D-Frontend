/**
 * routeService.ts — API tuyến đường & chuyến đi công khai.
 *
 * USE_MOCK=true  → trả MOCK_ROUTES.
 * USE_MOCK=false → gọi GET /v1/trips/public
 */
import apiClient from './index';
import { USE_MOCK } from '../../config/env';
import { MOCK_ROUTES } from '../../mocks/mockData';
import { delay } from '../../mocks/mockStore';
import { resolveTripDistance } from './tripService';
import type { Route } from '../../types';

const DEFAULT_ROUTE_COVER =
  'https://images.unsplash.com/photo-1558981806-ec527fa84c39?q=80&w=600';

function mapPublicTripToRoute(t: any): Route {
  const distKm = resolveTripDistance(t);
  return {
    id: t.id,
    name: t.name || 'Tuyến đường Road2D',
    distanceKm: distKm > 0 ? distKm : 50,
    difficulty: distKm > 250 ? 'HARD' : distKm > 100 ? 'MEDIUM' : 'EASY',
    coverImage: t.imageUrl || t.coverImage || DEFAULT_ROUTE_COVER,
    stopovers: [],
    polyline: [],
  };
}

const routeService = {
  /** GET /v1/trips/public */
  getRoutes: async (): Promise<Route[]> => {
    if (USE_MOCK) {
      await delay(500);
      return MOCK_ROUTES;
    }
    try {
      const res = await apiClient.get<any>('/trips/public');
      const list = Array.isArray(res.data) ? res.data : (res.data?.trips ?? []);
      return list.map(mapPublicTripToRoute);
    } catch {
      return [];
    }
  },

  /** GET /v1/trips/:id */
  getRouteById: async (id: string): Promise<Route | undefined> => {
    if (USE_MOCK) {
      await delay(300);
      return MOCK_ROUTES.find((r) => r.id === id);
    }
    try {
      const res = await apiClient.get<any>(`/trips/${id}`);
      if (res.data) {
        return mapPublicTripToRoute(res.data);
      }
    } catch {
      // Fallback
    }
    return MOCK_ROUTES.find((r) => r.id === id);
  },

  /** Filter trên /v1/trips/public */
  searchRoutes: async (query: string): Promise<Route[]> => {
    const all = await routeService.getRoutes();
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter((r) => r.name.toLowerCase().includes(q));
  },
};

export default routeService;
