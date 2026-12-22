import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  StatusBar,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import type { AllUpcomingTripsScreenNavigationProp } from '../../types/navigation';
import { Feather, MaterialCommunityIcons, Ionicons } from '@expo/vector-icons';
import { ListLoadingState } from '../../components/common/LoadingScreen';
import PaginationBar, { DEFAULT_PAGE_SIZE } from '../../components/common/PaginationBar';
import { CardScrimGradient, TerracottaCoverGradient } from '../../components/common/SvgGradientOverlay';
import { ResilientImage } from '../../components/common/ResilientImage';
import { useTripStore } from '../../store/useTripStore';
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

const AllUpcomingTripsScreen = () => {
  const navigation = useNavigation<AllUpcomingTripsScreenNavigationProp>();

  const trips = useTripStore((s) => s.trips);
  const fetchTrips = useTripStore((s) => s.fetchTrips);
  const loading = useTripStore((s) => s.loading);

  const [search, setSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [refreshing, setRefreshing] = useState(false);

  useFocusEffect(
    useCallback(() => {
      fetchTrips();
    }, [fetchTrips])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchTrips();
    setRefreshing(false);
  }, [fetchTrips]);

  const filteredTrips = trips.filter((t) => {
    const status = String(t.status || '').toUpperCase();
    const isUpcomingOrActive = !t.hidden && status !== 'COMPLETED' && status !== 'CANCELLED';
    const matchesSearch = t.name?.toLowerCase().includes(search.trim().toLowerCase());
    return isUpcomingOrActive && matchesSearch;
  });

  const totalPages = Math.max(1, Math.ceil(filteredTrips.length / DEFAULT_PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedTrips = filteredTrips.slice(
    (safePage - 1) * DEFAULT_PAGE_SIZE,
    safePage * DEFAULT_PAGE_SIZE
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Feather name="arrow-left" size={24} color={colors.heading} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Tất cả chuyến đi</Text>
        <View style={{ width: 24 }} />
      </View>

      {/* Search Input */}
      <View style={styles.searchContainerFull}>
        <Feather name="search" size={18} color={colors.primary} />
        <TextInput
          style={styles.searchInput}
          placeholder="Tìm chuyến đi..."
          placeholderTextColor="#A0938C"
          value={search}
          onChangeText={(text) => {
            setSearch(text);
            setCurrentPage(1);
          }}
          clearButtonMode="while-editing"
        />
        {search.length > 0 && (
          <TouchableOpacity
            onPress={() => {
              setSearch('');
              setCurrentPage(1);
            }}
          >
            <Ionicons name="close-circle" size={18} color="#A0938C" />
          </TouchableOpacity>
        )}
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.listContainer}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primary]} />}
      >
        {loading && trips.length === 0 ? (
          <ListLoadingState message="Đang tải chuyến đi..." count={3} />
        ) : filteredTrips.length === 0 ? (
          <View style={styles.emptyBox}>
            <View style={styles.emptyIconWrap}>
              <Ionicons name="map-outline" size={36} color={colors.primary} />
            </View>
            <Text style={styles.emptyTitle}>
              {search.trim() ? 'Không tìm thấy chuyến đi' : 'Chưa có chuyến đi nào'}
            </Text>
            <Text style={styles.emptySub}>
              {search.trim()
                ? `Không có chuyến đi nào phù hợp với từ khóa "${search}".`
                : 'Bạn chưa tạo hoặc tham gia chuyến đi nào. Hãy tạo chuyến đi mới ngay!'}
            </Text>
            {!search.trim() && (
              <TouchableOpacity
                style={styles.createBtn}
                onPress={() => navigation.navigate('CreateTrip')}
              >
                <Feather name="plus" size={16} color="#FFF" style={{ marginRight: 6 }} />
                <Text style={styles.createBtnText}>Tạo chuyến đi mới</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <>
            {paginatedTrips.map((trip) => {
              const statusUpper = String(trip.status || '').toUpperCase();
              const isActive = statusUpper === 'ACTIVE' || statusUpper === 'STAY';
              const isLocked = statusUpper === 'LOCKED';
              const knownMemberCount =
                trip.members && trip.members.length > 0
                  ? trip.members.length
                  : trip.currentMembers && trip.currentMembers > 0
                    ? trip.currentMembers
                    : undefined;

              return (
                <TouchableOpacity
                  key={trip.id}
                  style={styles.upcomingCard}
                  activeOpacity={0.88}
                  onPress={() =>
                    isActive
                      ? navigation.navigate('LiveTracking', { tripId: trip.id })
                      : navigation.navigate('TripDetails', { tripId: trip.id })
                  }
                >
                  {trip.coverImage ? (
                    <ResilientImage
                      uri={trip.coverImage}
                      style={[StyleSheet.absoluteFill, { borderRadius: 14 }]}
                      containerStyle={[StyleSheet.absoluteFill, { borderRadius: 14 }]}
                      overlay={
                        <CardScrimGradient
                          id={`upScrim_${trip.id}`}
                          opacityTop={0.22}
                          opacityMid={0.44}
                          opacityBottom={0.82}
                        />
                      }
                      fallback={
                        <TerracottaCoverGradient variant="hero" id={`upGrad_${trip.id}`} />
                      }
                    />
                  ) : (
                    <TerracottaCoverGradient variant="hero" id={`upGrad_${trip.id}`} />
                  )}

                  <View style={styles.upcomingTopRow}>
                    <View style={styles.upcomingInfoLeft}>
                      <Text style={styles.upcomingTitle} numberOfLines={1}>
                        {trip.name}
                      </Text>
                      <View style={styles.dateRow}>
                        <Feather name="calendar" size={14} color="#EAEAEA" />
                        <Text style={styles.dateText}>{formatTripDate(trip.startAt)}</Text>
                      </View>
                    </View>
                    {(isActive || isLocked) && (
                      <View
                        style={[
                          styles.statusPill,
                          isActive
                            ? { backgroundColor: colors.success }
                            : { backgroundColor: '#795548' },
                        ]}
                      >
                        <Text style={styles.statusPillText} numberOfLines={1}>
                          {isActive ? 'Đang diễn ra' : 'Đã chốt'}
                        </Text>
                      </View>
                    )}
                  </View>

                  <View style={styles.upcomingBottomRow}>
                    <View style={styles.bottomMetaRow}>
                      <Feather name="users" size={14} color="#EAEAEA" style={{ marginRight: 4 }} />
                      <Text style={styles.bottomMetaText} numberOfLines={1}>
                        {knownMemberCount !== undefined
                          ? `${knownMemberCount}/${trip.maxMembers || 15} thành viên`
                          : `Tối đa ${trip.maxMembers || 15} người`}
                      </Text>
                      <MaterialCommunityIcons name="motorbike" size={14} color="#EAEAEA" style={{ marginLeft: 10, marginRight: 4 }} />
                      <Text style={styles.bottomMetaText} numberOfLines={1}>
                        {trip.vehicle || 'Xe máy'}
                      </Text>
                    </View>

                    <View style={styles.distanceRow}>
                      <MaterialCommunityIcons name="map-marker-path" size={16} color="#EAEAEA" />
                      <Text style={styles.distanceText}>
                        {trip.distanceKm > 0 ? `${trip.distanceKm} km` : 'Chưa tính km'}
                      </Text>
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })}
            <PaginationBar
              currentPage={safePage}
              totalItems={filteredTrips.length}
              pageSize={DEFAULT_PAGE_SIZE}
              onPageChange={setCurrentPage}
            />
          </>
        )}

        <View style={{ height: 40 }} />
      </ScrollView>
    </SafeAreaView>
  );
};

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
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  backBtn: {
    padding: 4,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.heading,
  },
  searchContainerFull: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAF5EE',
    marginHorizontal: 20,
    marginTop: 14,
    marginBottom: 8,
    paddingHorizontal: 14,
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  searchInput: {
    flex: 1,
    marginLeft: 10,
    fontSize: 14,
    color: colors.heading,
  },
  listContainer: {
    paddingHorizontal: 20,
    paddingTop: 14,
  },
  centerBox: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 10,
    fontSize: 13,
    color: colors.textSecondary,
  },
  emptyBox: {
    backgroundColor: colors.card,
    borderRadius: 18,
    padding: 24,
    alignItems: 'center',
    marginTop: 20,
    borderWidth: 1,
    borderColor: colors.borderLight,
    overflow: 'hidden',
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
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 6,
  },
  emptySub: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 16,
    paddingHorizontal: 10,
  },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
  },
  createBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFF',
  },
  upcomingCard: {
    borderRadius: 14,
    padding: 18,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.1)',
    position: 'relative',
    overflow: 'hidden',
  },
  upcomingTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  upcomingInfoLeft: {
    flex: 1,
    marginRight: 10,
  },
  upcomingTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: 6,
    textShadowColor: 'rgba(0, 0, 0, 0.4)',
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
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    overflow: 'hidden',
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFF',
  },
  upcomingBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  bottomMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  bottomMetaText: {
    fontSize: 12,
    color: '#EAEAEA',
    fontWeight: '500',
    flexShrink: 1,
  },
  distanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  distanceText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#EAEAEA',
  },
});

export default AllUpcomingTripsScreen;
