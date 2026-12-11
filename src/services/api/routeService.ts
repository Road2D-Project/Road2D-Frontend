/**
 * routeService.ts — Wrapper gọn đã typed cho tuyến đường công khai (uỷ quyền sang tripService).
 */
import tripService from './tripService';
import type { Route, Trip } from '../../types';

function mapTripToRoute(trip: Trip): Route {
  const distKm = trip.distanceKm > 0 ? trip.distanceKm : 0;
  return {
    id: trip.id,
    name: trip.name || 'Tuyến đường Road2D',
    distanceKm: distKm,
    difficulty: distKm > 250 ? 'HARD' : distKm > 100 ? 'MEDIUM' : 'EASY',
    coverImage: trip.coverImage || '',
    stopovers: [],
    polyline: [],
  };
}

const routeService = {
  /** GET /v1/trips/public */
  getRoutes: async (): Promise<Route[]> => {
    const publicTrips = await tripService.getPublicTrips();
    return publicTrips.map(mapTripToRoute);
  },

  /** GET /v1/trips/:id */
  getRouteById: async (id: string): Promise<Route | undefined> => {
    const trip = await tripService.getTripById(id);
    return trip ? mapTripToRoute(trip) : undefined;
  },

  /** Lọc trên danh sách chuyến đi công khai */
  searchRoutes: async (query: string): Promise<Route[]> => {
    const all = await routeService.getRoutes();
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter((r) => r.name.toLowerCase().includes(q));
  },
};

export default routeService;
