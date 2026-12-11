import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Image,
  ScrollView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import type { ExploreMapScreenNavigationProp } from '../../types/navigation';
import { colors } from '../../theme/colors';
import { SharedGoongMap, MapWaypoint } from '../../components/map/SharedGoongMap';
import { goongMapService, PlacePrediction } from '../../services/api/goongMapService';
import tripService from '../../services/api/tripService';

interface RouteCard {
  id: string;
  name: string;
  km: number;
  tags: string[];
  riders?: number;
  image?: string;
  coords?: { latitude: number; longitude: number };
  destCoords?: { latitude: number; longitude: number };
  destName?: string;
  isBackendTrip?: boolean;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidCoord(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(lat === 0 && lng === 0)
  );
}

const CATALOG_ROUTES: RouteCard[] = [
  {
    id: 'cat_ha_giang',
    name: 'Hà Giang Loop',
    km: 350,
    tags: ['Gợi ý mẫu', 'Đường núi'],
    coords: { latitude: 22.8233, longitude: 104.9836 },
    destCoords: { latitude: 23.2756, longitude: 105.3623 },
    destName: 'Đồng Văn - Mã Pí Lèng',
  },
  {
    id: 'cat_bau_trang',
    name: 'Bàu Trắng - Mũi Né',
    km: 65,
    tags: ['Gợi ý mẫu', 'Ven biển'],
    coords: { latitude: 10.9333, longitude: 108.2833 },
    destCoords: { latitude: 11.085, longitude: 108.244 },
    destName: 'Đồi Cát Bàu Trắng',
  },
  {
    id: 'cat_ta_xua',
    name: 'Tà Xùa - Săn Mây',
    km: 285,
    tags: ['Gợi ý mẫu', 'Săn mây'],
    coords: { latitude: 21.0285, longitude: 105.8542 },
    destCoords: { latitude: 21.2167, longitude: 104.5667 },
    destName: 'Đỉnh Tà Xùa, Sơn La',
  },
  {
    id: 'cat_da_lat',
    name: 'Đà Lạt - Nha Trang',
    km: 130,
    tags: ['Gợi ý mẫu', 'Đèo núi'],
    coords: { latitude: 11.9404, longitude: 108.4583 },
    destCoords: { latitude: 12.2388, longitude: 109.1967 },
    destName: 'TP. Nha Trang',
  },
];

const FILTERS = ['Tất cả', 'Cộng đồng', 'Dưới 200 km', 'Gợi ý mẫu'];

const ExploreMapScreen = () => {
  const navigation = useNavigation<ExploreMapScreenNavigationProp>();
  const mapRef = useRef<any>(null);

  const [activeFilter, setActiveFilter] = useState('Tất cả');
  const [routesList, setRoutesList] = useState<RouteCard[]>(CATALOG_ROUTES);
  const [selectedRoute, setSelectedRoute] = useState<RouteCard | null>(null);

  // Place & Route Search
  const [searchQuery, setSearchQuery] = useState('');
  const [predictions, setPredictions] = useState<PlacePrediction[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchedPlace, setSearchedPlace] = useState<{
    place_id: string;
    name: string;
    address: string;
    lat: number;
    lng: number;
  } | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load public trips from Backend (`GET /v1/trips/public`) when Map tab gains focus
  useFocusEffect(
    useCallback(() => {
      let isMounted = true;
      tripService
        .getPublicTrips()
        .then((pubTrips) => {
          if (!isMounted || !Array.isArray(pubTrips)) return;
          const mappedPublic: RouteCard[] = pubTrips.map((t) => {
            const firstWp = t.waypoints?.[0];
            const rawTrip = t as unknown as {
              lat?: number;
              lng?: number;
              latitude?: number;
              longitude?: number;
            };
            const lat = firstWp?.lat ?? rawTrip.lat ?? rawTrip.latitude;
            const lng = firstWp?.lng ?? rawTrip.lng ?? rawTrip.longitude;
            const hasOrigin = isValidCoord(lat, lng) && typeof lng === 'number';

            const lastWp =
              t.waypoints && t.waypoints.length > 1
                ? t.waypoints[t.waypoints.length - 1]
                : undefined;
            const hasDest = lastWp ? isValidCoord(lastWp.lat, lastWp.lng) : false;

            return {
              id: t.id,
              name: t.name,
              km: t.distanceKm || 0,
              tags: ['Cộng đồng', 'Công khai'],
              riders: t.members?.length || t.currentMembers || undefined,
              image: t.coverImage || undefined,
              coords: hasOrigin ? { latitude: lat, longitude: lng as number } : undefined,
              destCoords:
                hasDest && lastWp
                  ? { latitude: lastWp.lat, longitude: lastWp.lng }
                  : undefined,
              destName: lastWp?.name,
              isBackendTrip: true,
            };
          });
          setRoutesList([...mappedPublic, ...CATALOG_ROUTES]);
        })
        .catch(() => {});
      return () => {
        isMounted = false;
      };
    }, [])
  );

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const handleSearchChange = (text: string) => {
    setSearchQuery(text);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!text.trim() || text.trim().length < 2) {
      setPredictions([]);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      setIsSearching(true);
      const res = await goongMapService.searchPlaces(text.trim());
      setPredictions(res || []);
      setIsSearching(false);
    }, 350);
  };

  const handleSelectPrediction = async (pred: PlacePrediction) => {
    setIsSearching(true);
    const detail = await goongMapService.getPlaceDetail(pred.place_id);
    setIsSearching(false);
    setPredictions([]);
    if (!detail) return;
    setSearchedPlace(detail);
    setSelectedRoute(null);
    mapRef.current?.postMessage(
      JSON.stringify({
        type: 'SHOW_SEARCHED_LOCATION',
        lat: detail.lat,
        lng: detail.lng,
        name: detail.name,
      })
    );
  };

  const handleMapLongPress = useCallback(async (coord: { lat: number; lng: number }) => {
    const detail = await goongMapService.reverseGeocode(coord.lat, coord.lng);
    if (!detail) return;
    setSearchedPlace(detail);
    setSelectedRoute(null);
    mapRef.current?.postMessage(
      JSON.stringify({
        type: 'SHOW_SEARCHED_LOCATION',
        lat: detail.lat,
        lng: detail.lng,
        name: detail.name,
      })
    );
  }, []);

  const handleNavigateFromRouteCard = (routeItem: RouteCard) => {
    if (routeItem.isBackendTrip && UUID_REGEX.test(routeItem.id)) {
      navigation.navigate('TripDetails', { tripId: routeItem.id });
      return;
    }

    if (!routeItem.coords) {
      navigation.navigate('CreateRoute');
      return;
    }

    // Với cung đường mẫu trong danh mục, mở CreateRouteScreen với điểm đầu & điểm cuối của cung đường đó
    navigation.navigate('CreateRoute', {
      initialOrigin: {
        place_id: `origin_${routeItem.id}`,
        name: routeItem.name.split('-')[0]?.trim() || routeItem.name,
        address: routeItem.name,
        lat: routeItem.coords.latitude,
        lng: routeItem.coords.longitude,
      },
      initialDestination: {
        place_id: `dest_${routeItem.id}`,
        name: routeItem.destName || routeItem.name,
        address: routeItem.destName || routeItem.name,
        lat: routeItem.destCoords?.latitude ?? routeItem.coords.latitude + 0.15,
        lng: routeItem.destCoords?.longitude ?? routeItem.coords.longitude + 0.15,
      },
      initialTripName: routeItem.name,
    });
  };

  // Lọc danh sách theo filter chip và từ khóa tìm kiếm
  const filteredRoutes = routesList.filter((r) => {
    if (searchQuery.trim() && predictions.length === 0 && !searchedPlace) {
      if (!r.name.toLowerCase().includes(searchQuery.trim().toLowerCase())) {
        return false;
      }
    }
    if (activeFilter === 'Cộng đồng') return Boolean(r.isBackendTrip);
    if (activeFilter === 'Gợi ý mẫu') return !r.isBackendTrip;
    if (activeFilter === 'Dưới 200 km') return r.km > 0 && r.km <= 200;
    return true;
  });

  const mapWaypoints: MapWaypoint[] = filteredRoutes
    .filter(
      (r): r is RouteCard & { coords: { latitude: number; longitude: number } } =>
        Boolean(r.coords && isValidCoord(r.coords.latitude, r.coords.longitude))
    )
    .map((r) => ({
      id: r.id,
      name: r.name,
      label: `${r.name} (${r.km}km)`,
      lat: r.coords.latitude,
      lng: r.coords.longitude,
      type: 'stop',
    }));

  return (
    <View style={styles.container}>
      {/* ── SHARED GOONG MAP (Vector Tiles chuẩn Road2D) ── */}
      <SharedGoongMap
        ref={mapRef}
        style={styles.map}
        initialCenter={[106.698, 15.9]}
        initialZoom={5.5}
        waypoints={mapWaypoints}
        searchedMarker={searchedPlace ? { lat: searchedPlace.lat, lng: searchedPlace.lng } : null}
        variant="default"
        interactive={true}
        onMapLongPress={handleMapLongPress}
      />

      {/* ── SAFE AREA OVERLAY ── */}
      <SafeAreaView style={styles.safeArea} edges={['top']} pointerEvents="box-none">
        {/* Top: Search + filters */}
        <View style={styles.topSection}>
          <View style={styles.searchBar}>
            <Ionicons name="search-outline" size={20} color={colors.textMuted} style={{ marginRight: 10 }} />
            <TextInput
              placeholder="Tìm kiếm địa điểm hoặc cung đường..."
              placeholderTextColor={colors.textMuted}
              style={styles.searchInput}
              value={searchQuery}
              onChangeText={handleSearchChange}
            />
            {isSearching ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : searchQuery.length > 0 ? (
              <TouchableOpacity
                onPress={() => {
                  setSearchQuery('');
                  setPredictions([]);
                  setSearchedPlace(null);
                  mapRef.current?.postMessage(JSON.stringify({ type: 'CLEAR_SEARCHED_LOCATION' }));
                }}
              >
                <Ionicons name="close-circle" size={18} color={colors.textMuted} />
              </TouchableOpacity>
            ) : null}
          </View>

          {predictions.length > 0 && (
            <View style={styles.predDropdown}>
              <ScrollView style={{ maxHeight: 200 }} keyboardShouldPersistTaps="handled">
                {predictions.map((p) => (
                  <TouchableOpacity
                    key={p.place_id}
                    style={styles.predItem}
                    onPress={() => handleSelectPrediction(p)}
                  >
                    <Ionicons
                      name="location-outline"
                      size={16}
                      color={colors.primary}
                      style={{ marginRight: 8 }}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.predTitle} numberOfLines={1}>
                        {p.structured_formatting?.main_text || p.description}
                      </Text>
                      <Text style={styles.predSub} numberOfLines={1}>
                        {p.structured_formatting?.secondary_text || p.description}
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}

          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterScroll}>
            {FILTERS.map((filter) => (
              <TouchableOpacity
                key={filter}
                style={[styles.filterChip, activeFilter === filter && styles.filterChipActive]}
                onPress={() => setActiveFilter(filter)}
              >
                <Text
                  style={[styles.filterChipText, activeFilter === filter && styles.filterChipTextActive]}
                >
                  {filter}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        <View style={{ flex: 1 }} pointerEvents="none" />

        {/* Bottom Sheet */}
        <View style={styles.bottomSheet}>
          <View style={styles.dragHandle} />

          {searchedPlace ? (
            <View style={{ paddingHorizontal: 20 }}>
              <View style={styles.sheetHeaderNoPad}>
                <Text style={styles.sheetTitle} numberOfLines={1}>
                  {searchedPlace.name}
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    setSearchedPlace(null);
                    mapRef.current?.postMessage(JSON.stringify({ type: 'CLEAR_SEARCHED_LOCATION' }));
                  }}
                >
                  <Ionicons name="close-circle" size={24} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>
              <Text style={{ fontSize: 13, color: colors.textSecondary, marginBottom: 14 }}>
                {searchedPlace.address}
              </Text>
              <TouchableOpacity
                style={[styles.createRouteBtn, { marginHorizontal: 0 }]}
                onPress={() =>
                  navigation.navigate('CreateRoute', {
                    initialDestination: searchedPlace,
                    initialTripName: `Chuyến đi tới ${searchedPlace.name}`,
                  })
                }
              >
                <Text style={styles.createRouteText}>Tạo lộ trình tới địa điểm này</Text>
              </TouchableOpacity>
            </View>
          ) : selectedRoute ? (
            <View>
              <View style={styles.sheetHeader}>
                <Text style={styles.sheetTitle}>{selectedRoute.name}</Text>
                <TouchableOpacity onPress={() => setSelectedRoute(null)}>
                  <Ionicons name="close-circle" size={24} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.cardsScroll}>
                <TouchableOpacity
                  style={styles.routeCard}
                  onPress={() => handleNavigateFromRouteCard(selectedRoute)}
                >
                  {selectedRoute.image ? (
                    <Image source={{ uri: selectedRoute.image }} style={styles.cardImage} />
                  ) : (
                    <View style={[styles.cardImage, styles.cardImagePlaceholder]}>
                      <Ionicons name="map-outline" size={28} color={colors.primary} />
                    </View>
                  )}
                  <View style={styles.cardInfo}>
                    <Text style={styles.cardTitle}>{selectedRoute.name}</Text>
                    <View style={styles.cardStatsRow}>
                      <Text style={styles.cardStatText}>
                        {selectedRoute.km > 0 ? `${selectedRoute.km} km` : 'Chưa tính quãng đường'}
                      </Text>
                    </View>
                    <View style={styles.tagsRow}>
                      {selectedRoute.isBackendTrip && selectedRoute.riders ? (
                        <View style={styles.riderTag}>
                          <View style={styles.dotSmall} />
                          <Text style={styles.riderTagText}>{selectedRoute.riders} thành viên</Text>
                        </View>
                      ) : null}
                      {selectedRoute.tags.map((tag) => (
                        <View key={tag} style={styles.tagPill}>
                          <Text style={styles.tagText}>{tag}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                </TouchableOpacity>
              </ScrollView>
              <TouchableOpacity
                style={styles.createRouteBtn}
                onPress={() => handleNavigateFromRouteCard(selectedRoute)}
              >
                <Text style={styles.createRouteText}>
                  {selectedRoute.isBackendTrip && UUID_REGEX.test(selectedRoute.id)
                    ? 'Xem chi tiết chuyến đi'
                    : 'Tạo chuyến mới từ tuyến này'}
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View>
              <View style={styles.sheetHeader}>
                <Text style={styles.sheetTitle}>Tuyến nổi bật ({filteredRoutes.length})</Text>
                <TouchableOpacity onPress={() => navigation.navigate('AllUpcomingTrips')}>
                  <Text style={styles.seeAll}>Chuyến đi của tôi</Text>
                </TouchableOpacity>
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.cardsScroll}>
                {filteredRoutes.map((route) => (
                  <TouchableOpacity
                    key={route.id}
                    style={styles.routeCard}
                    onPress={() => {
                      setSelectedRoute(route);
                      if (route.coords) {
                        mapRef.current?.postMessage(
                          JSON.stringify({
                            type: 'FLY_TO',
                            lat: route.coords.latitude,
                            lng: route.coords.longitude,
                            zoom: 10,
                          })
                        );
                      }
                    }}
                  >
                    {route.image ? (
                      <Image source={{ uri: route.image }} style={styles.cardImage} />
                    ) : (
                      <View style={[styles.cardImage, styles.cardImagePlaceholder]}>
                        <Ionicons name="map-outline" size={28} color={colors.primary} />
                      </View>
                    )}
                    <View style={styles.cardInfo}>
                      <Text style={styles.cardTitle} numberOfLines={1}>
                        {route.name}
                      </Text>
                      <View style={styles.cardStatsRow}>
                        <Text style={styles.cardStatText}>
                          {route.km > 0 ? `${route.km} km` : 'Chưa tính quãng đường'}
                        </Text>
                      </View>
                      <View style={styles.tagsRow}>
                        {route.isBackendTrip && route.riders ? (
                          <View style={styles.riderTag}>
                            <View style={styles.dotSmall} />
                            <Text style={styles.riderTagText}>{route.riders} thành viên</Text>
                          </View>
                        ) : null}
                        {route.tags.map((tag) => (
                          <View key={tag} style={styles.tagPill}>
                            <Text style={styles.tagText}>{tag}</Text>
                          </View>
                        ))}
                      </View>
                    </View>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <TouchableOpacity
                style={styles.createRouteBtn}
                onPress={() => navigation.navigate('CreateRoute')}
              >
                <Text style={styles.createRouteText}>Tạo lộ trình mới trên bản đồ</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </SafeAreaView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.textPrimary },
  map: { ...StyleSheet.absoluteFill },
  safeArea: {
    flex: 1,
  },
  topSection: { paddingHorizontal: 16, paddingTop: 16 },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(30, 20, 15, 0.92)',
    borderRadius: 24,
    paddingHorizontal: 16,
    height: 48,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  searchInput: { flex: 1, color: colors.textLight, fontSize: 15 },
  predDropdown: {
    backgroundColor: colors.card,
    borderRadius: 16,
    marginBottom: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: colors.border,
    elevation: 6,
  },
  predItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  predTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  predSub: {
    fontSize: 11.5,
    color: colors.textSecondary,
    marginTop: 1,
  },
  filterScroll: { flexDirection: 'row' },
  filterChip: {
    backgroundColor: 'rgba(255,255,255,0.92)',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    marginRight: 8,
  },
  filterChipActive: { backgroundColor: colors.primary },
  filterChipText: { fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  filterChipTextActive: { color: colors.textLight },
  bottomSheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 34 : 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 20,
  },
  dragHandle: {
    width: 40,
    height: 4,
    backgroundColor: colors.borderLight,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 16,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 16,
  },
  sheetHeaderNoPad: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  sheetTitle: { fontSize: 18, fontWeight: 'bold', color: colors.textPrimary, flex: 1 },
  seeAll: { fontSize: 14, color: colors.primary, fontWeight: '600' },
  cardsScroll: { paddingLeft: 20, marginBottom: 16 },
  routeCard: {
    width: 260,
    backgroundColor: colors.card,
    borderRadius: 16,
    marginRight: 16,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  cardImage: { width: '100%', height: 110 },
  cardImagePlaceholder: {
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardInfo: { padding: 12 },
  cardTitle: { fontSize: 15, fontWeight: 'bold', color: colors.textPrimary, marginBottom: 6 },
  cardStatsRow: { flexDirection: 'row', marginBottom: 8, gap: 10 },
  cardStatText: { fontSize: 12, color: colors.textSecondary },
  tagsRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  riderTag: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E8F5E9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  dotSmall: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.success,
    marginRight: 4,
  },
  riderTagText: { fontSize: 10, color: '#2E7D32', fontWeight: 'bold' },
  tagPill: {
    backgroundColor: colors.surface,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  tagText: { fontSize: 10, color: colors.textSecondary },
  createRouteBtn: {
    backgroundColor: colors.primary,
    marginHorizontal: 20,
    height: 50,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  createRouteText: { color: colors.textLight, fontSize: 15, fontWeight: 'bold' },
});

export default ExploreMapScreen;
