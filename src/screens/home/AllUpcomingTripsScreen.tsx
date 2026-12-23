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
import { EmptyState } from '../../components/common/EmptyState';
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
  const error = useTripStore((s) => s.error);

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
        <Text style={styles.headerTitle} numberOfLines={1}>Tất cả chuyến đi</Text>
        <View style={styles.headerRightSpacer} />
      </View>

      {/* Search Input */}
      <View style={styles.searchContainerFull}>
        <Feather name="search" size={18} color={colors.primary} />
        <TextInput
          style={styles.searchInput}
          placeholder="Tìm chuyến đi..."
          placeholderTextColor={colors.textMuted}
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
            <Ionicons name="close-circle" size={18} color={colors.textMuted} />
          </TouchableOpacity>
        )}
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.listContainer}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      >
        {loading && trips.length === 0 ? (
          <ListLoadingState message="Đang tải chuyến đi..." count={3} />
        ) : error && trips.length === 0 ? (
          <EmptyState
            icon="alert-circle-outline"
            title="Không thể tải danh sách chuyến đi"
            message={error}
            actionLabel="Thử lại"
            onAction={() => {
              void fetchTrips();
            }}
          />
        ) : filteredTrips.length === 0 ? (
          <EmptyState
            icon={search.trim() ? 'search-outline' : 'map-outline'}
            title={search.trim() ? 'Không tìm thấy chuyến đi' : 'Chưa có chuyến đi nào'}
            message={
              search.trim()
                ? `Không có chuyến đi nào phù hợp với từ khóa "${search}".`
                : 'Bạn chưa tạo hoặc tham gia chuyến đi nào. Hãy tạo chuyến đi mới.'
            }
            actionLabel={!search.trim() ? 'Tạo chuyến đi mới' : undefined}
            onAction={!search.trim() ? () => navigation.navigate('CreateTrip') : undefined}
          />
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
                        <Feather name="calendar" size={14} color="rgba(255,255,255,0.88)" />
                        <Text style={styles.dateText} numberOfLines={1}>{formatTripDate(trip.startAt)}</Text>
                      </View>
                    </View>
                    {(isActive || isLocked) && (
                      <View
                        style={[
                          styles.statusPill,
                          isActive
                            ? { backgroundColor: colors.success }
                            : { backgroundColor: colors.secondary },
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
                      <Feather name="users" size={14} color="rgba(255,255,255,0.88)" style={{ marginRight: 4 }} />
                      <Text style={styles.bottomMetaText} numberOfLines={1}>
                        {knownMemberCount !== undefined
                          ? `${knownMemberCount}/${trip.maxMembers || 15} thành viên`
                          : `Tối đa ${trip.maxMembers || 15} người`}
                      </Text>
                      <MaterialCommunityIcons name="motorbike" size={14} color="rgba(255,255,255,0.88)" style={{ marginLeft: 10, marginRight: 4 }} />
                      <Text style={styles.bottomMetaText} numberOfLines={1}>
                        {trip.vehicle || 'Xe máy'}
                      </Text>
                    </View>

                    <View style={styles.distanceRow}>
                      <MaterialCommunityIcons name="map-marker-path" size={16} color="rgba(255,255,255,0.88)" />
                      <Text style={styles.distanceText} numberOfLines={1}>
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
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerRightSpacer: {
    width: 32,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.heading,
    flexShrink: 1,
    marginHorizontal: 8,
  },
  searchContainerFull: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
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
    flexGrow: 1,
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
    color: 'rgba(255,255,255,0.88)',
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
    color: colors.textLight,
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
    color: 'rgba(255,255,255,0.88)',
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
    color: 'rgba(255,255,255,0.88)',
  },
});

export default AllUpcomingTripsScreen;
