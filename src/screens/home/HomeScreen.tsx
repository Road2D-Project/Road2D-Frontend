import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  Animated,
  Easing,
  Image,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
  ActivityIndicator,
  RefreshControl,
  Modal,
  TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation, useFocusEffect } from '@react-navigation/native';

import type { HomeScreenNavigationProp } from '../../types/navigation';
import { useTripStore } from '../../store/useTripStore';
import { useAuthStore } from '../../store/useAuthStore';
import tripService from '../../services/api/tripService';
import friendService from '../../services/api/friendService';
import groupService from '../../services/api/groupService';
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

const HomeScreen = () => {
  const navigation = useNavigation<HomeScreenNavigationProp>();

  // Auth User
  const user = useAuthStore((s) => s.user);
  const displayName = user?.nickname || user?.username || 'Bạn';
  const avatarUri =
    user?.avatar ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=CD8554&color=fff`;

  // Trips from Backend Store
  const trips = useTripStore((s) => s.trips);
  const fetchTrips = useTripStore((s) => s.fetchTrips);
  const tripsLoading = useTripStore((s) => s.loading);
  const hasFetched = useTripStore((s) => s.hasFetched);

  const [refreshing, setRefreshing] = useState(false);
  const [hasUnreadNotifications, setHasUnreadNotifications] = useState(false);

  // FAB Menu animation
  const [isFabMenuVisible, setIsFabMenuVisible] = useState(false);
  const animation = useRef(new Animated.Value(0)).current;

  // Invite code join modal
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inputInviteCode, setInputInviteCode] = useState('');
  const [joiningTrip, setJoiningTrip] = useState(false);

  // History Menu Modal (Dấu 3 chấm: Đã đi, Đã ẩn, Lưu trữ)
  const [showHistoryMenuModal, setShowHistoryMenuModal] = useState(false);

  // Custom styled alert modal theo phong cách ScanQR
  const [homeAlertModal, setHomeAlertModal] = useState<{
    visible: boolean;
    type: 'success' | 'notice' | 'error';
    title: string;
    message: string;
    primaryBtnText?: string;
    onPrimaryPress?: () => void;
  }>({
    visible: false,
    type: 'notice',
    title: '',
    message: '',
  });

  // Auto fetch when screen gains focus
  useFocusEffect(
    useCallback(() => {
      let active = true;
      fetchTrips();
      Promise.all([
        tripService.listMyTripInvitations().catch(() => []),
        friendService.getFriendRequests('in').then((r) => r.requests || []).catch(() => []),
        groupService.listMyGroupInvitations().catch(() => []),
        groupService.listMyGroups().catch(() => []),
      ]).then(async ([tInvs, fReqs, gInvs, myGroups]) => {
        if (!active) return;
        let hasPendingGroupJoinRequests = false;
        const managedGroups = (myGroups || []).filter(
          (g) => g.myRole === 'owner' || g.myRole === 'admin'
        );
        if (managedGroups.length > 0 && tInvs.length + fReqs.length + gInvs.length === 0) {
          const joinReqResults = await Promise.allSettled(
            managedGroups.map((g) => groupService.listGroupJoinRequests(g.id))
          );
          hasPendingGroupJoinRequests = joinReqResults.some(
            (res) => res.status === 'fulfilled' && res.value.length > 0
          );
        }
        if (!active) return;
        setHasUnreadNotifications(
          tInvs.length + fReqs.length + gInvs.length > 0 || hasPendingGroupJoinRequests
        );
      });
      return () => {
        active = false;
      };
    }, [fetchTrips])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchTrips();
    setRefreshing(false);
  }, [fetchTrips]);

  useEffect(() => {
    Animated.timing(animation, {
      toValue: isFabMenuVisible ? 1 : 0,
      duration: 350,
      useNativeDriver: true,
      easing: Easing.out(Easing.cubic),
    }).start();
  }, [isFabMenuVisible]);

  // Handle Join by Invite Code
  const handleJoinWithCode = async () => {
    const code = inputInviteCode.trim();
    if (!code) {
      setHomeAlertModal({
        visible: true,
        type: 'notice',
        title: 'Chưa nhập mã',
        message: 'Vui lòng nhập mã mời chuyến đi.',
      });
      return;
    }
    setJoiningTrip(true);
    try {
      const joinedTrip = await tripService.joinTrip(code);
      setShowInviteModal(false);
      setInputInviteCode('');
      fetchTrips();
      const isPending =
        joinedTrip.isPendingJoinRequest ||
        (joinedTrip as any)?.membershipStatus === 'pending' ||
        (joinedTrip as any)?.status === 'pending';

      if (isPending) {
        setHomeAlertModal({
          visible: true,
          type: 'notice',
          title: 'Đã gửi yêu cầu tham gia!',
          message: `Yêu cầu tham gia chuyến đi "${joinedTrip.name || 'Road2D'}" đã được gửi tới Trưởng đoàn. Bạn sẽ vào được chuyến đi ngay sau khi được duyệt.`,
        });
      } else {
        setHomeAlertModal({
          visible: true,
          type: 'success',
          title: 'Thành công',
          message: `Bạn đã tham gia chuyến đi "${joinedTrip.name}"!`,
          primaryBtnText: joinedTrip.id ? 'Xem chi tiết' : undefined,
          onPrimaryPress: joinedTrip.id
            ? () => navigation.navigate('TripDetails', { tripId: joinedTrip.id })
            : undefined,
        });
      }
    } catch (err: any) {
      const errorMsg = String(err?.response?.data?.message || err?.response?.data?.error || '');
      if (err?.response?.status === 409 || errorMsg.includes('already a trip member')) {
        setShowInviteModal(false);
        setInputInviteCode('');
        const existingTrip = (err as any).existingTrip;
        setHomeAlertModal({
          visible: true,
          type: 'notice',
          title: 'Đã tham gia',
          message: 'Bạn đã là thành viên trong chuyến đi này rồi!',
          primaryBtnText: existingTrip ? 'Xem chi tiết' : undefined,
          onPrimaryPress: existingTrip
            ? () => navigation.navigate('TripDetails', { tripId: existingTrip.id })
            : undefined,
        });
      } else {
        setHomeAlertModal({
          visible: true,
          type: 'error',
          title: 'Không thể tham gia',
          message: errorMsg || 'Mã mời không hợp lệ hoặc đã hết hạn.',
        });
      }
    } finally {
      setJoiningTrip(false);
    }
  };

  const qrOpacity = animation.interpolate({
    inputRange: [0, 0.3, 0.5],
    outputRange: [0, 0, 1],
    extrapolate: 'clamp',
  });
  const qrTranslateY = animation.interpolate({
    inputRange: [0, 0.3, 0.5],
    outputRange: [20, 20, 0],
    extrapolate: 'clamp',
  });

  const inviteOpacity = animation.interpolate({
    inputRange: [0, 0.25, 0.75],
    outputRange: [0, 0, 1],
    extrapolate: 'clamp',
  });
  const inviteTranslateY = animation.interpolate({
    inputRange: [0, 0.25, 0.75],
    outputRange: [20, 20, 0],
    extrapolate: 'clamp',
  });

  const newTripOpacity = animation.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0, 0, 1],
    extrapolate: 'clamp',
  });
  const newTripTranslateY = animation.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [20, 20, 0],
    extrapolate: 'clamp',
  });

  const fabRotation = animation.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '45deg'],
  });

  const overlayOpacity = animation.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  // Filter Active, Upcoming (Planning), and Past (Completed) trips thuần tuý từ Backend
  const activeTrips = useMemo(() => {
    return trips.filter((t) => {
      const s = (t.status || '').toString().toUpperCase();
      return s === 'ACTIVE' || s === 'STAY';
    });
  }, [trips]);

  const activeTrip = activeTrips[0] || null;
  const otherActiveTrips = useMemo(() => activeTrips.slice(1), [activeTrips]);

  // PLANNING / LOCKED: Chuyến đi sắp tới
  const upcomingTrips = useMemo(() => {
    return trips.filter((t) => {
      const s = (t.status || '').toString().toUpperCase();
      return s === 'PLANNING' || s === 'LOCKED';
    });
  }, [trips]);

  // COMPLETED: Chuyến đã đi (không tính chuyến bị ẩn hoặc lưu trữ)
  const pastTrips = useMemo(() => {
    return trips.filter((t) => {
      const s = (t.status || '').toString().toUpperCase();
      return s === 'COMPLETED' && !runtimeHiddenTripIds.has(t.id) && !runtimeArchivedTripIds.has(t.id);
    });
  }, [trips, showHistoryMenuModal]);

  const hiddenTripsCount = useMemo(() => {
    return trips.filter((t) => runtimeHiddenTripIds.has(t.id)).length;
  }, [trips, showHistoryMenuModal]);

  const archivedTripsCount = useMemo(() => {
    return trips.filter((t) => runtimeArchivedTripIds.has(t.id)).length;
  }, [trips, showHistoryMenuModal]);

  const [searchUpcoming, setSearchUpcoming] = useState('');

  const filteredUpcomingTrips = useMemo(() => {
    if (!searchUpcoming.trim()) return upcomingTrips;
    const q = searchUpcoming.trim().toLowerCase();
    return upcomingTrips.filter((t) => t.name?.toLowerCase().includes(q));
  }, [upcomingTrips, searchUpcoming]);

  // Khi mới vào app hoặc chưa lấy xong dữ liệu chuyến đi từ backend, xoay vòng ngay lập tức cho đến khi lấy được dữ liệu xong
  if (!hasFetched || (tripsLoading && trips.length === 0)) {
    return (
      <SafeAreaView style={[styles.safeArea, { justifyContent: 'center', alignItems: 'center' }]} edges={['top']}>
        <StatusBar barStyle="dark-content" />
        <ActivityIndicator size="large" color={colors.primary} />
      </SafeAreaView>
    );
  }

  // If no active trip, highlight the first upcoming trip, or fallback
  const featuredTrip = activeTrip || upcomingTrips[0];

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <StatusBar barStyle="dark-content" />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.container}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primary]} />}
      >
        {/* Header Section */}
        <View style={styles.header}>
          <View>
            <Text style={styles.greeting}>Xin chào,</Text>
            <Text style={styles.name}>{displayName}</Text>
          </View>
          <View style={styles.headerRightActions}>
            {/* Chuông thông báo to bằng avatar, nằm ngay bên trái avatar, chuyển sang page Notification riêng */}
            <TouchableOpacity
              style={styles.notificationBtn}
              activeOpacity={0.8}
              onPress={() => navigation.navigate('Notification')}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <Ionicons name="notifications-outline" size={24} color={colors.heading} />
              {hasUnreadNotifications && <View style={styles.notificationBadge} />}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.avatarContainer}
              activeOpacity={0.8}
              onPress={() => navigation.navigate('TabProfile')}
            >
              <Image source={{ uri: avatarUri }} style={styles.avatarImage} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Featured / Active Trip Card */}
        {featuredTrip ? (
          <TouchableOpacity
            style={styles.activeCard}
            activeOpacity={0.9}
            onPress={() => {
              if (activeTrip) {
                navigation.navigate('LiveTracking', { tripId: activeTrip.id });
              } else {
                navigation.navigate('TripDetails', { tripId: featuredTrip.id });
              }
            }}
          >
            <Image
              source={{
                uri:
                  featuredTrip.coverImage ||
                  'https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?q=80&w=800',
              }}
              style={[StyleSheet.absoluteFill, { borderRadius: 16 }]}
            />
            {/* Lớp phủ đen để nổi bật nội dung */}
            <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.38)', borderRadius: 16 }]} />

            <View style={styles.activeCardBgWatermarkContainer}>
              <Image
                source={require('../../assets/images/logoapp.png')}
                style={{ width: 150, height: 150, resizeMode: 'contain' }}
                tintColor="#FFFFFF"
              />
            </View>

            <View style={styles.statusRow}>
              <View
                style={[
                  styles.greenDotStatus,
                  !activeTrip && { backgroundColor: colors.warning },
                ]}
              />
              <Text style={[styles.statusText, !activeTrip && { color: '#FFE0B2' }]}>
                {activeTrip ? 'Đang diễn ra' : 'Hành trình tiếp theo'}
              </Text>
            </View>

            <Text style={styles.activeCardTitle} numberOfLines={2}>
              {featuredTrip.name}
            </Text>

            <View style={styles.progressRow}>
              <View style={[styles.dot, { backgroundColor: '#FF3B30' }]} />
              <Text style={styles.progressText}>
                Quãng đường: {featuredTrip.distanceKm > 0 ? featuredTrip.distanceKm : 15} km
              </Text>
            </View>

            <View style={styles.progressRow}>
              <View style={[styles.dot, { backgroundColor: colors.primary }]} />
              <Text style={styles.progressText}>
                Khởi hành: {formatTripDate(featuredTrip.startAt)}
              </Text>
            </View>

            <View style={styles.metaRow}>
              <View style={styles.metaPill}>
                <Feather name="users" size={13} color="#FFF" style={{ marginRight: 4 }} />
                <Text style={styles.metaPillText}>
                  {featuredTrip.members?.length ?? featuredTrip.currentMembers ?? 1}/{featuredTrip.maxMembers} thành viên
                </Text>
              </View>

              <View style={[styles.metaPill, { marginLeft: 8 }]}>
                <MaterialCommunityIcons name="motorbike" size={14} color="#FFF" style={{ marginRight: 4 }} />
                <Text style={styles.metaPillText}>{featuredTrip.vehicle || 'Xe máy'}</Text>
              </View>
            </View>

            <View style={styles.continueBtn}>
              <Text
                style={styles.continueBtnText}
                numberOfLines={1}
                adjustsFontSizeToFit
                allowFontScaling={false}
              >
                {activeTrip ? 'Vào chuyến đi ' : 'Xem chi tiết chuyến đi '}
              </Text>
              <Feather name="arrow-right" size={18} color="#FFF" />
            </View>
          </TouchableOpacity>
        ) : (
          /* Empty State Banner */
          <View style={styles.emptyWelcomeCard}>
            <View style={styles.emptyWelcomeIconWrap}>
              <MaterialCommunityIcons name="map-marker-path" size={32} color={colors.primary} />
            </View>
            <Text style={styles.emptyWelcomeTitle}>Sẵn sàng cho chuyến đi mới?</Text>
            <Text style={styles.emptyWelcomeSub}>
              Bạn chưa tham gia chuyến đi nào. Tạo chuyến đi mới hoặc quét mã QR cùng bạn bè ngay hôm nay!
            </Text>
            <TouchableOpacity
              style={styles.emptyCreateBtn}
              onPress={() => navigation.navigate('CreateTrip')}
            >
              <Feather name="plus" size={18} color="#FFF" style={{ marginRight: 6 }} />
              <Text
                style={styles.emptyCreateBtnText}
                numberOfLines={1}
                adjustsFontSizeToFit
                allowFontScaling={false}
              >
                Tạo chuyến đi mới
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Thanh tìm kiếm cho chuyến đi sắp tới */}
        <View style={styles.homeSearchContainer}>
          <Feather name="search" size={17} color={colors.primary} />
          <TextInput
            style={styles.homeSearchInput}
            placeholder="Tìm kiếm chuyến đi sắp tới..."
            placeholderTextColor="#A0938C"
            value={searchUpcoming}
            onChangeText={setSearchUpcoming}
            clearButtonMode="while-editing"
          />
          {searchUpcoming.length > 0 && (
            <TouchableOpacity
              onPress={() => setSearchUpcoming('')}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="close-circle" size={18} color="#A0938C" />
            </TouchableOpacity>
          )}
        </View>

        {/* Các chuyến đi đang diễn ra khác (nếu có nhiều hơn 1 trip active) */}
        {otherActiveTrips.length > 0 && (
          <View style={{ marginBottom: 12 }}>
            <View style={[styles.sectionHeader, { marginTop: 4, marginBottom: 8 }]}>
              <Text style={[styles.sectionTitle, { color: colors.primary }]}>Chuyến đi đang diễn ra khác</Text>
            </View>
            {otherActiveTrips.map((trip) => (
              <TouchableOpacity
                key={trip.id}
                style={[styles.upcomingCard, { borderColor: '#4CAF50', borderWidth: 1.5 }]}
                activeOpacity={0.88}
                onPress={() => navigation.navigate('LiveTracking', { tripId: trip.id })}
              >
                <Image
                  source={{
                    uri:
                      trip.coverImage ||
                      'https://images.unsplash.com/photo-1549880181-56a44cf4a9a5?q=80&w=600',
                  }}
                  style={[StyleSheet.absoluteFill, { borderRadius: 14 }]}
                />
                <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 14 }]} />

                <View style={styles.upcomingTopRow}>
                  <View style={styles.upcomingInfoLeft}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
                      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#4CAF50', marginRight: 6 }} />
                      <Text style={{ fontSize: 11, fontWeight: '700', color: '#B7D9CA' }}>Đang diễn ra</Text>
                    </View>
                    <Text style={styles.upcomingTitle} numberOfLines={1}>
                      {trip.name}
                    </Text>
                    <View style={styles.dateRow}>
                      <Feather name="calendar" size={14} color="#EAEAEA" />
                      <Text style={styles.dateText}>{formatTripDate(trip.startAt)}</Text>
                    </View>
                  </View>
                </View>

                <View style={styles.upcomingBottomRow}>
                  <View style={styles.bottomMetaRow}>
                    <Feather name="users" size={14} color="#EAEAEA" style={{ marginRight: 4 }} />
                    <Text style={styles.bottomMetaText}>
                      {trip.members?.length ?? trip.currentMembers ?? 1}/{trip.maxMembers}
                    </Text>
                    <Text style={styles.bottomMetaDivider}>•</Text>
                    <MaterialCommunityIcons name="motorbike" size={14} color="#EAEAEA" style={{ marginRight: 4 }} />
                    <Text style={styles.bottomMetaText}>{trip.vehicle || 'Xe máy'}</Text>
                  </View>

                  <View style={styles.distanceRow}>
                    <MaterialCommunityIcons name="map-marker-path" size={16} color="#EAEAEA" />
                    <Text style={styles.distanceText}>{trip.distanceKm > 0 ? trip.distanceKm : 15} km</Text>
                  </View>
                </View>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* ── CHUYẾN ĐI SẮP TỚI ── */}
        <View style={[styles.sectionHeader, { marginTop: 6 }]}>
          <Text style={styles.sectionTitle}>Chuyến đi sắp tới</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <TouchableOpacity
              onPress={() => navigation.navigate('AllUpcomingTrips')}
              activeOpacity={0.7}
            >
              <Text style={styles.seeAll}>Xem tất cả</Text>
            </TouchableOpacity>
            {/* Nút dấu 3 chấm: Chuyến đi đã đi, Chuyến đi đã ẩn, Chuyến đi lưu trữ */}
            <TouchableOpacity
              style={styles.moreOptionsBtn}
              onPress={() => setShowHistoryMenuModal(true)}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="ellipsis-horizontal" size={20} color={colors.primary} />
            </TouchableOpacity>
          </View>
        </View>

        {tripsLoading && trips.length === 0 ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={styles.loadingText}>Đang tải danh sách chuyến đi...</Text>
          </View>
        ) : filteredUpcomingTrips.length === 0 ? (
          <View style={styles.emptyUpcomingBox}>
            <Ionicons
              name={searchUpcoming.trim() ? 'search-outline' : 'calendar-outline'}
              size={36}
              color={colors.primary}
            />
            <Text style={styles.emptyUpcomingTitle}>
              {searchUpcoming.trim() ? 'Không tìm thấy chuyến đi' : 'Chưa có chuyến đi sắp tới'}
            </Text>
            <Text style={styles.emptyUpcomingSub}>
              {searchUpcoming.trim()
                ? `Không có chuyến đi sắp tới nào khớp với từ khóa "${searchUpcoming}".`
                : 'Bấm nút (+) bên dưới để tạo chuyến đi mới hoặc quét mã QR để tham gia cùng nhóm.'}
            </Text>
          </View>
        ) : (
          filteredUpcomingTrips.map((trip) => (
            <TouchableOpacity
              key={trip.id}
              style={styles.upcomingCard}
              activeOpacity={0.88}
              onPress={() => navigation.navigate('TripDetails', { tripId: trip.id })}
            >
              <Image
                source={{
                  uri:
                    trip.coverImage ||
                    'https://images.unsplash.com/photo-1549880181-56a44cf4a9a5?q=80&w=600',
                }}
                style={[StyleSheet.absoluteFill, { borderRadius: 14 }]}
              />
              <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 14 }]} />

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
              </View>

              <View style={styles.upcomingBottomRow}>
                <View style={styles.bottomMetaRow}>
                  <Feather name="users" size={14} color="#EAEAEA" style={{ marginRight: 4 }} />
                  <Text style={styles.bottomMetaText}>
                    {trip.members?.length ?? trip.currentMembers ?? 1}/{trip.maxMembers}
                  </Text>
                  <Text style={styles.bottomMetaDivider}>•</Text>
                  <MaterialCommunityIcons name="motorbike" size={14} color="#EAEAEA" style={{ marginRight: 4 }} />
                  <Text style={styles.bottomMetaText}>{trip.vehicle || 'Xe máy'}</Text>
                </View>

                <View style={styles.distanceRow}>
                  <MaterialCommunityIcons name="map-marker-path" size={16} color="#EAEAEA" />
                  <Text style={styles.distanceText}>{trip.distanceKm > 0 ? trip.distanceKm : 15} km</Text>
                </View>
              </View>
            </TouchableOpacity>
          ))
        )}

        <View style={{ height: 100 }} />
      </ScrollView>

      {/* FAB Overlay Background */}
      <Animated.View
        style={[styles.modalOverlay, { opacity: overlayOpacity }]}
        pointerEvents={isFabMenuVisible ? 'auto' : 'none'}
      >
        <TouchableWithoutFeedback onPress={() => setIsFabMenuVisible(false)}>
          <View style={{ flex: 1 }} />
        </TouchableWithoutFeedback>
      </Animated.View>

      {/* FAB and Items Container */}
      <View style={styles.fabContainer} pointerEvents="box-none">
        {/* Item 3: Quét mã QR (Top) */}
        <Animated.View
          style={[styles.fabMenuItemContainer, { opacity: newTripOpacity, transform: [{ translateY: newTripTranslateY }] }]}
          pointerEvents={isFabMenuVisible ? 'auto' : 'none'}
        >
          <TouchableOpacity
            style={styles.fabMenuItem}
            onPress={() => {
              setIsFabMenuVisible(false);
              navigation.navigate('ScanQR');
            }}
          >
            <Text style={styles.fabMenuItemText}>Quét mã QR</Text>
            <View style={styles.fabMenuIcon}>
              <MaterialCommunityIcons name="qrcode-scan" size={20} color={colors.primary} />
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* Item 2: Nhập mã mời (Middle) */}
        <Animated.View
          style={[styles.fabMenuItemContainer, { opacity: inviteOpacity, transform: [{ translateY: inviteTranslateY }] }]}
          pointerEvents={isFabMenuVisible ? 'auto' : 'none'}
        >
          <TouchableOpacity
            style={styles.fabMenuItem}
            onPress={() => {
              setIsFabMenuVisible(false);
              setShowInviteModal(true);
            }}
          >
            <Text style={styles.fabMenuItemText}>Nhập mã mời</Text>
            <View style={styles.fabMenuIcon}>
              <MaterialCommunityIcons name="ticket-confirmation-outline" size={20} color={colors.primary} />
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* Item 1: Tạo chuyến đi mới (Bottom) */}
        <Animated.View
          style={[styles.fabMenuItemContainer, { opacity: qrOpacity, transform: [{ translateY: qrTranslateY }] }]}
          pointerEvents={isFabMenuVisible ? 'auto' : 'none'}
        >
          <TouchableOpacity
            style={styles.fabMenuItem}
            onPress={() => {
              setIsFabMenuVisible(false);
              navigation.navigate('CreateTrip');
            }}
          >
            <Text style={styles.fabMenuItemText}>Tạo chuyến đi mới</Text>
            <View style={styles.fabMenuIcon}>
              <Feather name="plus" size={20} color={colors.primary} />
            </View>
          </TouchableOpacity>
        </Animated.View>

        {/* Floating Action Button */}
        <TouchableOpacity
          style={styles.fab}
          activeOpacity={0.8}
          onPress={() => setIsFabMenuVisible(!isFabMenuVisible)}
        >
          <Animated.View style={{ transform: [{ rotate: fabRotation }] }}>
            <Feather name="plus" size={28} color="#FFF" />
          </Animated.View>
        </TouchableOpacity>
      </View>

      {/* Modal Nhập Mã Mời */}
      <Modal
        visible={showInviteModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowInviteModal(false)}
      >
        <View style={styles.inviteModalOverlay}>
          <View style={styles.inviteModalBox}>
            <TouchableOpacity
              style={styles.inviteModalCloseBtn}
              onPress={() => setShowInviteModal(false)}
            >
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </TouchableOpacity>

            <View style={styles.inviteModalIconWrap}>
              <MaterialCommunityIcons name="ticket-confirmation-outline" size={32} color={colors.primary} />
            </View>

            <Text style={styles.inviteModalTitle}>Nhập Mã Chuyến Đi</Text>
            <Text style={styles.inviteModalSub}>
              Nhập mã mời hoặc token bạn nhận được từ bạn bè để tham gia chuyến đi.
            </Text>

            <TextInput
              style={styles.inviteModalInput}
              placeholder="Ví dụ: R2D-7F3K9"
              placeholderTextColor="#A0938C"
              value={inputInviteCode}
              onChangeText={setInputInviteCode}
              autoCapitalize="characters"
              autoCorrect={false}
            />

            <TouchableOpacity
              style={[styles.inviteModalSubmitBtn, joiningTrip && { opacity: 0.7 }]}
              onPress={handleJoinWithCode}
              disabled={joiningTrip}
            >
              {joiningTrip ? (
                <ActivityIndicator size="small" color="#FFF" />
              ) : (
                <Text style={styles.inviteModalSubmitText}>Tham gia ngay</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── Custom Styled Alert Modal (ScanQR Style) ── */}
      <Modal
        visible={homeAlertModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => setHomeAlertModal((prev) => ({ ...prev, visible: false }))}
      >
        <View style={styles.alertModalBackdrop}>
          <View style={styles.alertModalBox}>
            <View
              style={[
                styles.alertModalIconCircle,
                homeAlertModal.type === 'error' && { backgroundColor: '#FFEBEE' },
                homeAlertModal.type === 'success' && { backgroundColor: '#E8F5E9' },
              ]}
            >
              <Ionicons
                name={
                  homeAlertModal.type === 'error'
                    ? 'alert-circle'
                    : homeAlertModal.type === 'success'
                      ? 'checkmark-circle'
                      : 'information-circle'
                }
                size={46}
                color={
                  homeAlertModal.type === 'error'
                    ? '#D32F2F'
                    : homeAlertModal.type === 'success'
                      ? colors.success
                      : colors.primary
                }
              />
            </View>

            <Text style={styles.alertModalTitle}>{homeAlertModal.title}</Text>
            <Text style={styles.alertModalMessage}>{homeAlertModal.message}</Text>

            <View style={styles.alertModalButtonColumn}>
              {homeAlertModal.primaryBtnText && homeAlertModal.onPrimaryPress && (
                <TouchableOpacity
                  style={styles.alertModalPrimaryBtn}
                  onPress={() => {
                    const fn = homeAlertModal.onPrimaryPress;
                    setHomeAlertModal((prev) => ({ ...prev, visible: false }));
                    if (fn) fn();
                  }}
                  activeOpacity={0.85}
                >
                  <Text style={styles.alertModalPrimaryBtnText}>{homeAlertModal.primaryBtnText}</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={homeAlertModal.primaryBtnText ? styles.alertModalSecondaryBtn : styles.alertModalPrimaryBtn}
                onPress={() => setHomeAlertModal((prev) => ({ ...prev, visible: false }))}
                activeOpacity={0.8}
              >
                <Text
                  style={
                    homeAlertModal.primaryBtnText
                      ? styles.alertModalSecondaryBtnText
                      : styles.alertModalPrimaryBtnText
                  }
                >
                  {homeAlertModal.primaryBtnText ? 'Đóng' : 'Đã hiểu'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── MODAL LỰA CHỌN CHUYẾN ĐI (MENU 3 CHẤM) ── */}
      <Modal
        visible={showHistoryMenuModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowHistoryMenuModal(false)}
      >
        <TouchableOpacity
          style={styles.popupOverlay}
          activeOpacity={1}
          onPress={() => setShowHistoryMenuModal(false)}
        >
          <TouchableWithoutFeedback>
            <View style={styles.historyMenuBox}>
              <View style={styles.modalHeaderRow}>
                <Text style={styles.modalHeaderTitle}>Tùy chọn chuyến đi</Text>
                <TouchableOpacity
                  onPress={() => setShowHistoryMenuModal(false)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close" size={22} color="#8D7A71" />
                </TouchableOpacity>
              </View>

              {/* Mục 1: Chuyến đi đã đi (fetch backend) */}
              <TouchableOpacity
                style={styles.menuActionBtn}
                onPress={() => {
                  setShowHistoryMenuModal(false);
                  navigation.navigate('TripHistory', { initialTab: 'completed' });
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.menuActionBtnText} numberOfLines={1} allowFontScaling={false}>
                  Chuyến đi đã đi
                </Text>
                <View style={styles.menuActionBadge}>
                  <Text style={styles.menuActionBadgeText} numberOfLines={1} allowFontScaling={false}>
                    {pastTrips.length}
                  </Text>
                </View>
              </TouchableOpacity>

              {/* Mục 2: Chuyến đi đã ẩn */}
              <TouchableOpacity
                style={styles.menuActionBtn}
                onPress={() => {
                  setShowHistoryMenuModal(false);
                  navigation.navigate('TripHistory', { initialTab: 'hidden' });
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.menuActionBtnText} numberOfLines={1} allowFontScaling={false}>
                  Chuyến đi đã ẩn
                </Text>
                <View style={[styles.menuActionBadge, { backgroundColor: '#F0E6DE' }]}>
                  <Text style={[styles.menuActionBadgeText, { color: colors.textSecondary }]} numberOfLines={1} allowFontScaling={false}>
                    {hiddenTripsCount}
                  </Text>
                </View>
              </TouchableOpacity>

              {/* Mục 3: Chuyến đi lưu trữ */}
              <TouchableOpacity
                style={styles.menuActionBtn}
                onPress={() => {
                  setShowHistoryMenuModal(false);
                  navigation.navigate('TripHistory', { initialTab: 'archived' });
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.menuActionBtnText} numberOfLines={1} allowFontScaling={false}>
                  Chuyến đi lưu trữ
                </Text>
                <View style={[styles.menuActionBadge, { backgroundColor: '#F0E6DE' }]}>
                  <Text style={[styles.menuActionBadgeText, { color: colors.textSecondary }]} numberOfLines={1} allowFontScaling={false}>
                    {archivedTripsCount}
                  </Text>
                </View>
              </TouchableOpacity>

              {/* Nút Đóng dày dặn */}
              <TouchableOpacity
                style={styles.menuCloseBtn}
                onPress={() => setShowHistoryMenuModal(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.menuCloseBtnText} numberOfLines={1} allowFontScaling={false}>
                  Đóng
                </Text>
              </TouchableOpacity>
            </View>
          </TouchableWithoutFeedback>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
    paddingTop: 0,
  },
  container: {
    paddingHorizontal: 24,
    paddingTop: 10,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  greeting: {
    fontSize: 16,
    color: '#7E7069',
    marginBottom: 4,
  },
  name: {
    fontSize: 26,
    fontWeight: '800',
    color: colors.heading,
  },
  avatarContainer: {
    position: 'relative',
  },
  headerRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  notificationBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: colors.border,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
    shadowColor: '#5D3A29',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
    position: 'relative',
  },
  notificationBadge: {
    position: 'absolute',
    top: 13,
    right: 14,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: '#E53935',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  avatarImage: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1.5,
    borderColor: colors.border,
  },

  // Active / Featured Card
  activeCard: {
    borderRadius: 16,
    padding: 24,
    marginBottom: 24,
    position: 'relative',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
  },
  activeCardBgWatermarkContainer: {
    position: 'absolute',
    bottom: -15,
    right: -10,
    opacity: 0.1,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  greenDotStatus: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#34C759',
    marginHorizontal: 6,
  },
  statusText: {
    color: '#B7D9CA',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
  },
  activeCardTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 12,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 8,
  },
  progressText: {
    color: '#F4EBE3',
    fontSize: 13,
    fontWeight: '600',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 10,
    marginBottom: 18,
  },
  metaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.22)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  metaPillText: {
    fontSize: 12,
    color: '#FFF',
    fontWeight: '600',
  },
  continueBtn: {
    backgroundColor: colors.primary,
    borderRadius: 12,
    minHeight: 48,
    paddingVertical: 10,
    paddingHorizontal: 16,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  continueBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    includeFontPadding: false,
  },

  // Empty Welcome Card
  emptyWelcomeCard: {
    backgroundColor: colors.card,
    borderRadius: 18,
    padding: 22,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  emptyWelcomeIconWrap: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#FAF5EE',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  emptyWelcomeTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 6,
  },
  emptyWelcomeSub: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 16,
    paddingHorizontal: 10,
  },
  emptyCreateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 12,
  },
  emptyCreateBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFF',
  },

  // Upcoming Section
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
    gap: 8,
  },
  sectionTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: colors.heading,
    flexShrink: 1,
  },
  seeAll: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  moreOptionsBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FAF5EE',
    borderWidth: 1,
    borderColor: colors.borderLight,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 4,
  },
  // Modal Overlays & Menu Styles
  popupOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 22,
  },
  historyMenuBox: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 14,
    elevation: 8,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 14,
    marginBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F5ECE3',
  },
  modalHeaderTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.heading,
  },
  menuActionBtn: {
    height: 50,
    backgroundColor: '#FAF5EE',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  menuActionBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.heading,
  },
  menuActionBadge: {
    backgroundColor: colors.primary,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  menuActionBadgeText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  menuCloseBtn: {
    height: 48,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.borderLight,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 6,
  },
  menuCloseBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  homeSearchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    height: 46,
    marginTop: 14,
    marginBottom: 6,
    shadowColor: '#3E2723',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 5,
    elevation: 2,
  },
  homeSearchInput: {
    flex: 1,
    height: '100%',
    fontSize: 14,
    color: colors.heading,
    marginLeft: 8,
  },
  loadingBox: {
    paddingVertical: 32,
    alignItems: 'center',
  },
  loadingText: {
    fontSize: 13,
    color: colors.textSecondary,
    marginTop: 10,
  },
  emptyUpcomingBox: {
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  emptyUpcomingTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.heading,
    marginTop: 8,
    marginBottom: 4,
  },
  emptyUpcomingSub: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 16,
    paddingHorizontal: 12,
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
  upcomingBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  bottomMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  bottomMetaText: {
    fontSize: 12,
    color: '#EAEAEA',
    fontWeight: '500',
  },
  bottomMetaDivider: {
    color: '#EAEAEA',
    marginHorizontal: 6,
    fontSize: 12,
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

  // FAB Menu
  modalOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.5)',
    zIndex: 10,
  },
  fabContainer: {
    position: 'absolute',
    bottom: 24,
    right: 24,
    alignItems: 'flex-end',
    justifyContent: 'flex-end',
    zIndex: 11,
  },
  fab: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.primary,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 8,
    marginTop: 12,
  },
  fabMenuItemContainer: {
    marginBottom: 16,
  },
  fabMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 12,
  },
  fabMenuItemText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  fabMenuIcon: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 4,
  },

  // Invite Modal
  inviteModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  inviteModalBox: {
    width: '100%',
    backgroundColor: '#FFF',
    borderRadius: 20,
    padding: 22,
    alignItems: 'center',
    position: 'relative',
    borderWidth: 1,
    borderColor: colors.border,
  },
  inviteModalCloseBtn: {
    position: 'absolute',
    top: 14,
    right: 14,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FAF5EE',
    justifyContent: 'center',
    alignItems: 'center',
  },
  inviteModalIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#FAF5EE',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  inviteModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 6,
  },
  inviteModalSub: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 18,
    lineHeight: 18,
  },
  inviteModalInput: {
    width: '100%',
    backgroundColor: '#FAF5EE',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 15,
    fontWeight: '700',
    color: colors.heading,
    textAlign: 'center',
    marginBottom: 16,
    letterSpacing: 1,
  },
  inviteModalSubmitBtn: {
    width: '100%',
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  inviteModalSubmitText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFF',
  },

  // ── Custom Styled Alert Modal (ScanQR Style) ──
  alertModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  alertModalBox: {
    backgroundColor: colors.card,
    borderRadius: 22,
    paddingVertical: 28,
    paddingHorizontal: 24,
    alignItems: 'center',
    width: '100%',
    maxWidth: 340,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.15,
        shadowRadius: 10,
      },
      android: {
        elevation: 6,
      },
    }),
  },
  alertModalIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#FDF1E8',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  alertModalTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: colors.heading,
    textAlign: 'center',
    marginBottom: 8,
  },
  alertModalMessage: {
    fontSize: 15,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 24,
  },
  alertModalButtonColumn: {
    width: '100%',
    gap: 10,
  },
  alertModalPrimaryBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  alertModalPrimaryBtnText: {
    color: '#FFF',
    fontSize: 15.5,
    fontWeight: '700',
  },
  alertModalSecondaryBtn: {
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F5ECE3',
  },
  alertModalSecondaryBtnText: {
    color: colors.heading,
    fontSize: 14.5,
    fontWeight: '700',
  },
});

export default HomeScreen;
