import React, { useState, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Image,
  StatusBar,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, useFocusEffect, RouteProp } from '@react-navigation/native';
import type { TripHistoryScreenNavigationProp, RootStackParamList } from '../../types/navigation';
import { Feather, MaterialCommunityIcons, Ionicons } from '@expo/vector-icons';
import { useTripStore } from '../../store/useTripStore';
import { runtimeHiddenTripIds, runtimeArchivedTripIds } from '../../services/storage/runtimeCache';
import { colors } from '../../theme/colors';

function formatTripDate(isoString?: string): string {
  if (!isoString) return 'Chưa định ngày';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return 'Chưa định ngày';
    return d.toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return 'Chưa định ngày';
  }
}

type HistoryTab = 'completed' | 'hidden' | 'archived';

const TripHistoryScreen = () => {
  const navigation = useNavigation<TripHistoryScreenNavigationProp>();
  const route = useRoute<RouteProp<RootStackParamList, 'TripHistory'>>();

  const trips = useTripStore((s) => s.trips);
  const fetchTrips = useTripStore((s) => s.fetchTrips);
  const loading = useTripStore((s) => s.loading);

  const [activeTab, setActiveTab] = useState<HistoryTab>(route.params?.initialTab || 'completed');
  const lastInitialTabRef = useRef<HistoryTab | undefined>(route.params?.initialTab);
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [cacheVersion, setCacheVersion] = useState(0);

  const toggleHideTrip = (id: string) => {
    if (runtimeHiddenTripIds.has(id)) {
      runtimeHiddenTripIds.delete(id);
    } else {
      runtimeHiddenTripIds.add(id);
      runtimeArchivedTripIds.delete(id);
    }
    setCacheVersion((v) => v + 1);
  };

  const toggleArchiveTrip = (id: string) => {
    if (runtimeArchivedTripIds.has(id)) {
      runtimeArchivedTripIds.delete(id);
    } else {
      runtimeArchivedTripIds.add(id);
      runtimeHiddenTripIds.delete(id);
    }
    setCacheVersion((v) => v + 1);
  };

  useFocusEffect(
    useCallback(() => {
      fetchTrips();
      const paramTab = route.params?.initialTab;
      if (paramTab && paramTab !== lastInitialTabRef.current) {
        lastInitialTabRef.current = paramTab;
        setActiveTab(paramTab);
      }
    }, [fetchTrips, route.params?.initialTab])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchTrips();
    setRefreshing(false);
  }, [fetchTrips]);

  // Các chuyến đi đã đi (hoàn thành) lấy trực tiếp từ Backend
  const pastTrips = useMemo(() => {
    return trips.filter((t) => {
      const s = (t.status || '').toString().toUpperCase();
      return s === 'COMPLETED' && !runtimeHiddenTripIds.has(t.id) && !runtimeArchivedTripIds.has(t.id);
    });
  }, [trips, cacheVersion]);

  const hiddenTrips = useMemo(() => {
    return trips.filter((t) => runtimeHiddenTripIds.has(t.id));
  }, [trips, cacheVersion]);

  const archivedTrips = useMemo(() => {
    return trips.filter((t) => runtimeArchivedTripIds.has(t.id));
  }, [trips, cacheVersion]);

  const activeList = useMemo(() => {
    const base =
      activeTab === 'completed'
        ? pastTrips
        : activeTab === 'hidden'
          ? hiddenTrips
          : archivedTrips;
    if (!search.trim()) return base;
    const q = search.trim().toLowerCase();
    return base.filter((t) => t.name?.toLowerCase().includes(q));
  }, [activeTab, pastTrips, hiddenTrips, archivedTrips, search]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Feather name="arrow-left" size={22} color={colors.heading} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>
          {activeTab === 'completed'
            ? 'Chuyến đi đã đi'
            : activeTab === 'hidden'
              ? 'Chuyến đi đã ẩn'
              : 'Chuyến đi lưu trữ'}
        </Text>
        <View style={styles.countBadge}>
          <Text style={styles.countBadgeText}>
            {activeTab === 'completed'
              ? pastTrips.length
              : activeTab === 'hidden'
                ? hiddenTrips.length
                : archivedTrips.length}
          </Text>
        </View>
      </View>

      {/* ── 3 TABS LỰA CHỌN (ĐÃ ĐI, ĐÃ ẨN, LƯU TRỮ) ── */}
      <View style={styles.tabsRow}>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'completed' && styles.tabBtnActive]}
          onPress={() => setActiveTab('completed')}
          activeOpacity={0.8}
        >
          <Ionicons
            name={activeTab === 'completed' ? 'checkmark-circle' : 'checkmark-circle-outline'}
            size={16}
            color={activeTab === 'completed' ? '#FFFFFF' : colors.textSecondary}
            style={{ marginRight: 6 }}
          />
          <Text
            style={[styles.tabBtnText, activeTab === 'completed' && styles.tabBtnTextActive]}
            numberOfLines={1}
            allowFontScaling={false}
          >
            Đã đi ({pastTrips.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'hidden' && styles.tabBtnActive]}
          onPress={() => setActiveTab('hidden')}
          activeOpacity={0.8}
        >
          <Ionicons
            name={activeTab === 'hidden' ? 'eye-off' : 'eye-off-outline'}
            size={16}
            color={activeTab === 'hidden' ? '#FFFFFF' : colors.textSecondary}
            style={{ marginRight: 6 }}
          />
          <Text
            style={[styles.tabBtnText, activeTab === 'hidden' && styles.tabBtnTextActive]}
            numberOfLines={1}
            allowFontScaling={false}
          >
            Đã ẩn ({hiddenTrips.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'archived' && styles.tabBtnActive]}
          onPress={() => setActiveTab('archived')}
          activeOpacity={0.8}
        >
          <Ionicons
            name={activeTab === 'archived' ? 'archive' : 'archive-outline'}
            size={16}
            color={activeTab === 'archived' ? '#FFFFFF' : colors.textSecondary}
            style={{ marginRight: 6 }}
          />
          <Text
            style={[styles.tabBtnText, activeTab === 'archived' && styles.tabBtnTextActive]}
            numberOfLines={1}
            allowFontScaling={false}
          >
            Lưu trữ ({archivedTrips.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* Thanh tìm kiếm chuyến đi */}
      <View style={styles.searchContainerFull}>
        <Feather name="search" size={18} color={colors.primary} />
        <TextInput
          style={styles.searchInput}
          placeholder="Tìm kiếm chuyến đi trong danh sách..."
          placeholderTextColor="#A0938C"
          value={search}
          onChangeText={setSearch}
          clearButtonMode="while-editing"
        />
        {search.length > 0 && (
          <TouchableOpacity
            onPress={() => setSearch('')}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="close-circle" size={18} color="#A0938C" />
          </TouchableOpacity>
        )}
      </View>

      {/* Danh sách chuyến đi hoặc Empty state theo từng Tab */}
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.listContainer}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primary]} />
        }
      >
        {loading && trips.length === 0 ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={styles.loadingText}>Đang tải lịch sử chuyến đi...</Text>
          </View>
        ) : activeList.length === 0 ? (
          activeTab === 'hidden' ? (
            <View style={styles.emptyBox}>
              <View style={[styles.emptyIconWrap, { backgroundColor: '#F3EFEA' }]}>
                <Ionicons name="eye-off-outline" size={38} color={colors.primary} />
              </View>
              <Text style={styles.emptyTitle}>Bạn chưa có chuyến đi nào bị ẩn</Text>
              <Text style={styles.emptySub}>
                Khi bạn tạm ẩn các chuyến đi khỏi danh sách hiển thị chính, chúng sẽ xuất hiện tại đây để bạn có thể khôi phục bất cứ lúc nào.
              </Text>
            </View>
          ) : activeTab === 'archived' ? (
            <View style={styles.emptyBox}>
              <View style={[styles.emptyIconWrap, { backgroundColor: '#F3EFEA' }]}>
                <Ionicons name="archive-outline" size={38} color={colors.primary} />
              </View>
              <Text style={styles.emptyTitle}>Bạn chưa có chuyến đi nào được lưu trữ</Text>
              <Text style={styles.emptySub}>
                Các hành trình bạn đưa vào kho lưu trữ để làm tư liệu tham khảo hoặc chuẩn bị cho các mùa phượt sau sẽ hiển thị đầy đủ tại đây.
              </Text>
            </View>
          ) : (
            <View style={styles.emptyBox}>
              <View style={styles.emptyIconWrap}>
                <MaterialCommunityIcons
                  name={search.trim() ? 'magnify' : 'flag-checkered'}
                  size={34}
                  color={colors.primary}
                />
              </View>
              <Text style={styles.emptyTitle}>
                {search.trim() ? 'Không tìm thấy chuyến đi' : 'Chưa có chuyến đi nào trong lịch sử'}
              </Text>
              <Text style={styles.emptySub}>
                {search.trim()
                  ? `Không có chuyến đi nào trong lịch sử phù hợp với từ khóa "${search}".`
                  : 'Khi bạn hoàn thành hành trình hoặc dừng chuyến đi, các chuyến đi đó sẽ xuất hiện tại đây.'}
              </Text>
            </View>
          )
        ) : (
          activeList.map((trip) => (
            <TouchableOpacity
              key={trip.id}
              style={styles.tripCard}
              activeOpacity={0.88}
              onPress={() => navigation.navigate('TripDetails', { tripId: trip.id })}
            >
              <Image
                source={{
                  uri:
                    trip.coverImage ||
                    'https://images.unsplash.com/photo-1506197603052-3cc9c3a201bd?q=80&w=600',
                }}
                style={[StyleSheet.absoluteFill, { borderRadius: 14 }]}
              />
              <View
                style={[
                  StyleSheet.absoluteFill,
                  { backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 14 },
                ]}
              />

              <View style={styles.tripTopRow}>
                <View style={styles.tripInfoLeft}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                    <View style={styles.completedTag}>
                      <Ionicons
                        name="checkmark-done"
                        size={12}
                        color="#FFF"
                        style={{ marginRight: 3 }}
                      />
                      <Text style={styles.completedTagText}>
                        {activeTab === 'hidden'
                          ? 'ĐÃ ẨN'
                          : activeTab === 'archived'
                            ? 'LƯU TRỮ'
                            : 'ĐÃ HOÀN THÀNH'}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <TouchableOpacity
                        style={{
                          backgroundColor: 'rgba(0,0,0,0.45)',
                          paddingHorizontal: 8,
                          paddingVertical: 4,
                          borderRadius: 8,
                        }}
                        onPress={() => toggleHideTrip(trip.id)}
                      >
                        <Ionicons
                          name={runtimeHiddenTripIds.has(trip.id) ? 'eye-outline' : 'eye-off-outline'}
                          size={14}
                          color="#FFF"
                        />
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={{
                          backgroundColor: 'rgba(0,0,0,0.45)',
                          paddingHorizontal: 8,
                          paddingVertical: 4,
                          borderRadius: 8,
                        }}
                        onPress={() => toggleArchiveTrip(trip.id)}
                      >
                        <Ionicons
                          name={runtimeArchivedTripIds.has(trip.id) ? 'refresh-outline' : 'archive-outline'}
                          size={14}
                          color="#FFF"
                        />
                      </TouchableOpacity>
                    </View>
                  </View>
                  <Text style={styles.tripTitle} numberOfLines={1}>
                    {trip.name}
                  </Text>
                  <View style={styles.dateRow}>
                    <Feather name="calendar" size={13} color="#EAEAEA" />
                    <Text style={styles.dateText}>{formatTripDate(trip.startAt)}</Text>
                  </View>
                </View>
              </View>

              <View style={styles.tripBottomRow}>
                <View style={styles.bottomMetaRow}>
                  <Feather name="users" size={13} color="#EAEAEA" style={{ marginRight: 4 }} />
                  <Text style={styles.bottomMetaText}>
                    {trip.members?.length ?? trip.currentMembers ?? 1}/{trip.maxMembers}
                  </Text>
                  <Text style={styles.bottomMetaDivider}>•</Text>
                  <MaterialCommunityIcons
                    name="motorbike"
                    size={14}
                    color="#EAEAEA"
                    style={{ marginRight: 4 }}
                  />
                  <Text style={styles.bottomMetaText}>{trip.vehicle || 'Xe máy'}</Text>
                </View>

                <View style={styles.distanceRow}>
                  <MaterialCommunityIcons name="map-marker-path" size={15} color="#EAEAEA" />
                  <Text style={styles.distanceText}>
                    {trip.distanceKm > 0 ? trip.distanceKm : 15} km
                  </Text>
                </View>
              </View>
            </TouchableOpacity>
          ))
        )}

        <View style={{ height: 40 }} />
      </ScrollView>
    </SafeAreaView>
  );
};

export default TripHistoryScreen;

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
    backgroundColor: colors.card,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FAF5EE',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.heading,
  },
  countBadge: {
    backgroundColor: '#FAF5EE',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  countBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  tabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    marginTop: 12,
    marginBottom: 6,
    gap: 8,
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.borderLight,
    shadowColor: '#5D3A29',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  tabBtnActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  tabBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  tabBtnTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  searchContainerFull: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    height: 44,
    marginHorizontal: 20,
    marginTop: 12,
    marginBottom: 8,
  },
  searchInput: {
    flex: 1,
    height: '100%',
    marginLeft: 8,
    fontSize: 14,
    color: colors.heading,
  },
  listContainer: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 24,
  },
  centerBox: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  loadingText: {
    fontSize: 13,
    color: colors.textSecondary,
    marginTop: 10,
  },
  emptyBox: {
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: 28,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginTop: 20,
  },
  emptyIconWrap: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#FAF5EE',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.heading,
    marginBottom: 6,
    textAlign: 'center',
  },
  emptySub: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
    paddingHorizontal: 8,
  },
  tripCard: {
    borderRadius: 14,
    padding: 16,
    marginBottom: 14,
    minHeight: 140,
    justifyContent: 'space-between',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E8D0BC',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  tripTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  tripInfoLeft: {
    flex: 1,
  },
  completedTag: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#5D3A29',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  completedTagText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#FFF',
    letterSpacing: 0.5,
  },
  tripTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFF',
    marginBottom: 4,
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dateText: {
    fontSize: 12,
    color: '#EAEAEA',
    fontWeight: '500',
  },
  tripBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 14,
  },
  bottomMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  bottomMetaText: {
    fontSize: 12,
    color: '#EAEAEA',
    fontWeight: '600',
  },
  bottomMetaDivider: {
    marginHorizontal: 6,
    color: '#EAEAEA',
    fontSize: 10,
  },
  distanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.3)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  distanceText: {
    fontSize: 12,
    color: '#EAEAEA',
    fontWeight: '700',
  },
});
