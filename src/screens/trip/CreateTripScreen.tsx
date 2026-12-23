/**
 * CreateTripScreen.tsx
 *
 * Flow tạo chuyến đi gồm 4 bước:
 * [step 1] Chọn lộ trình
 * [step 2] Thiết lập chuyến (thời gian, phương tiện, ghi chú, hiển thị công khai)
 * [step 3] Chọn bạn bè đồng hành
 * [step 4] Xác nhận, nhận mã mời và mã QR
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Switch,
  TextInput,
  Platform,
  StatusBar,
  Alert,
  ActivityIndicator,
  Modal,
  BackHandler,
  Share,
  KeyboardAvoidingView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { CommonActions, useNavigation, useRoute, useFocusEffect } from '@react-navigation/native';
import type { CreateTripScreenNavigationProp } from '../../types/navigation';
import { useTripStore } from '../../store/useTripStore';
import QRCode from 'react-native-qrcode-svg';
import * as ImagePicker from 'expo-image-picker';
import friendService, { FriendItem } from '../../services/api/friendService';
import planningService from '../../services/api/planningService';
import tripService, {
  assignUnassignedMembersToBranch,
  generateUUID,
} from '../../services/api/tripService';
import goongMapService from '../../services/api/goongMapService';
import { useAuthStore } from '../../store/useAuthStore';
import { ResilientImage } from '../../components/common/ResilientImage';
import { EmptyState } from '../../components/common/EmptyState';
import { ListLoadingState } from '../../components/common/LoadingScreen';
import { isSameId } from '../../utils/idUtils';
import {
  getTripErrorMessage,
  isIdempotencyConflictError,
  showTripErrorAlert,
} from '../../utils/tripError';
import { copyOrShareErrorReport, getApiErrorMessage } from '../../utils/apiError';
import { runtimeTripRouteCache } from '../../services/storage/runtimeCache';
import CustomDateTimePickerModal from '../../components/common/CustomDateTimePickerModal';
import { Avatar } from '../../components/ui/Avatar';
import { colors } from '../../theme/colors';

function formatTripDate(isoString?: string): string {
  if (!isoString) return 'Chưa đặt ngày';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return 'Chưa đặt ngày';
    return d.toLocaleDateString('vi-VN');
  } catch {
    return 'Chưa đặt ngày';
  }
}

const VEHICLES = ['Xe máy'] as const;
const MAX_TRIP_MEMBERS = 15;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isInvalidGoongPlaceId = (raw?: string | null): boolean => {
  const id = String(raw || '').trim();
  return (
    !id ||
    UUID_REGEX.test(id) ||
    id.startsWith('rev_') ||
    id.startsWith('origin_') ||
    id.startsWith('dest_') ||
    id.startsWith('stop_') ||
    id.startsWith('loc_') ||
    id.startsWith('pin_') ||
    id.startsWith('ep_')
  );
};

const resolveValidGoongPlaceId = async (wp: any): Promise<string> => {
  const rawPlaceId = String(wp?.place_id || wp?.id || '').trim();
  if (!isInvalidGoongPlaceId(rawPlaceId)) {
    return rawPlaceId;
  }
  const lat = Number(wp?.lat);
  const lng = Number(wp?.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)) {
    const rev = await goongMapService.reverseGeocode(lat, lng);
    if (rev?.place_id && !isInvalidGoongPlaceId(rev.place_id)) {
      return rev.place_id;
    }
  }
  if (wp?.name) {
    const preds = await goongMapService.searchPlaces(String(wp.name));
    const firstValid = preds.find((p) => !isInvalidGoongPlaceId(p?.place_id));
    if (firstValid?.place_id) {
      return firstValid.place_id;
    }
  }
  return '';
};

const resolveLocationIdForWaypoint = async (
  wp: any,
  cachedPlaceId?: string
): Promise<{ locationId: string; placeId: string } | null> => {
  const directLocationId = String(wp?.locationId || '').trim();
  if (UUID_REGEX.test(directLocationId)) {
    const existingPlaceId = String(cachedPlaceId || wp?.place_id || '').trim();
    return {
      locationId: directLocationId,
      placeId: isInvalidGoongPlaceId(existingPlaceId) ? '' : existingPlaceId,
    };
  }
  const candidate = cachedPlaceId && !isInvalidGoongPlaceId(cachedPlaceId)
    ? cachedPlaceId
    : await resolveValidGoongPlaceId(wp);
  if (!candidate) {
    return null;
  }
  const loc = await planningService.ensureLocation(candidate);
  if (!loc?.locationId) {
    return null;
  }
  return { locationId: loc.locationId, placeId: candidate };
};

// ─── Sub-components ────────────────────────────────────────────────────────────

const StepIndicator = ({ current, total }: { current: number; total: number }) => (
  <View style={stepStyles.container}>
    {Array.from({ length: total }).map((_, i) => (
      <React.Fragment key={i}>
        <View style={[stepStyles.dot, i <= current && stepStyles.dotActive]}>
          {i < current ? (
            <Ionicons name="checkmark" size={10} color="#FFF" />
          ) : (
            <Text style={[stepStyles.dotText, i === current && stepStyles.dotTextActive]}>
              {i + 1}
            </Text>
          )}
        </View>
        {i < total - 1 && (
          <View style={[stepStyles.line, i < current && stepStyles.lineActive]} />
        )}
      </React.Fragment>
    ))}
  </View>
);

const stepStyles = StyleSheet.create({
  container: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 28 },
  dot: {
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: '#E8DDD5',
    justifyContent: 'center', alignItems: 'center',
  },
  dotActive: { backgroundColor: colors.primary },
  dotText: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
  dotTextActive: { color: '#FFF' },
  line: { flex: 1, height: 2, backgroundColor: '#E8DDD5', marginHorizontal: 4 },
  lineActive: { backgroundColor: colors.primary },
});

// ─── Main Screen ───────────────────────────────────────────────────────────────

const CreateTripScreen = () => {
  const navigation = useNavigation<CreateTripScreenNavigationProp>();
  const route = useRoute<any>();
  const currentUserId = useAuthStore((s) => s.user?.id);
  const mainScrollRef = React.useRef<React.ComponentRef<typeof ScrollView>>(null);

  // Navigation state
  const [step, setStep] = useState(0); // 0-3

  // Step 0 state: selected route (hoặc customRoute từ bản đồ)
  const [selectedRoute, setSelectedRoute] = useState<any | null>(null);

  // Trips từ Supabase DB thông qua useTripStore
  const trips = useTripStore((s: any) => s.trips);
  const fetchTrips = useTripStore((s: any) => s.fetchTrips);
  const tripsLoading = useTripStore((s: any) => s.loading);
  const [showAllTripsModal, setShowAllTripsModal] = useState(false);
  const [allTripsSearch, setAllTripsSearch] = useState('');

  useEffect(() => {
    fetchTrips();
  }, []);

  const incomingMembersRef = React.useRef<any[]>(
    Array.isArray(route.params?.initialMembers) ? route.params.initialMembers : []
  );
  const currentUserIdRef = React.useRef(currentUserId);
  const appliedCustomRouteIdRef = React.useRef<string | null>(null);
  const appliedInitialTripNameRef = React.useRef<string | null>(null);
  const selectingPastTripRef = React.useRef(false);
  const isCreatingRef = React.useRef(false);
  const friendsLoadedRef = React.useRef(false);

  useEffect(() => {
    currentUserIdRef.current = currentUserId;
  }, [currentUserId]);

  useEffect(() => {
    if (Array.isArray(route.params?.initialMembers)) {
      incomingMembersRef.current = route.params.initialMembers;
    }
  }, [route.params?.initialMembers]);

  // Lắng nghe lộ trình từ CreateRouteScreen, tên chuyến đi khởi tạo và thành viên truyền sẵn từ nhóm chat
  useEffect(() => {
    const incomingMembers = Array.isArray(route.params?.initialMembers)
      ? route.params.initialMembers
      : [];
    if (incomingMembers.length > 0) {
      const normalizedIncoming: FriendItem[] = incomingMembers
        .map((m: any) => ({
          userId: String(m.userId || m.id || ''),
          username: String(m.username || m.name || 'Thành viên'),
          avatar: m.avatar,
        }))
        .filter((m: FriendItem) => UUID_REGEX.test(m.userId) && !isSameId(m.userId, currentUserIdRef.current));

      if (normalizedIncoming.length > 0) {
        setFriends((prev) => {
          const existingIds = new Set(prev.map((f) => f.userId.toLowerCase()));
          const extras = normalizedIncoming.filter((m) => !existingIds.has(m.userId.toLowerCase()));
          return extras.length > 0 ? [...extras, ...prev] : prev;
        });
        setSelectedFriends((prev) =>
          Array.from(new Set([...prev, ...normalizedIncoming.map((m) => m.userId)]))
        );
      }
    }

    const incomingTripName = route.params?.initialTripName;
    if (
      typeof incomingTripName === 'string' &&
      incomingTripName.trim() &&
      appliedInitialTripNameRef.current !== incomingTripName
    ) {
      appliedInitialTripNameRef.current = incomingTripName;
      setTripName((prev) => (prev.trim() ? prev : incomingTripName.trim()));
    }

    if (route.params?.customRoute) {
      const cr = route.params.customRoute;
      const routeSig = String(cr.id || `${cr.name || ''}_${cr.distanceM || cr.distanceKm || 0}`);
      if (appliedCustomRouteIdRef.current !== routeSig) {
        appliedCustomRouteIdRef.current = routeSig;
        setSelectedRoute({ ...cr, isCustomRoute: true, isPastTrip: false });
        if (typeof incomingTripName === 'string' && incomingTripName.trim()) {
          setTripName(incomingTripName.trim());
        } else if (cr.name) {
          setTripName((prev) => (prev.trim() ? prev : cr.name));
        }
        if (typeof cr.stayDays === 'number' && Number.isFinite(cr.stayDays) && cr.stayDays >= 1) {
          setStayDays(Math.max(1, Math.min(60, Math.round(cr.stayDays))));
        }
        if (typeof cr.stayNights === 'number' && Number.isFinite(cr.stayNights) && cr.stayNights >= 0) {
          setStayNights(Math.max(0, Math.min(60, Math.round(cr.stayNights))));
        }
        setStep(0);
      }
    }
  }, [route.params?.customRoute, route.params?.initialTripName, route.params?.initialMembers]);

  // Step 1 state
  const [tripName, setTripName] = useState('');
  const [vehicle, setVehicle] = useState<typeof VEHICLES[number]>('Xe máy');

  // Thời gian xuất phát thật (mặc định 07:00 sáng mai)
  const defaultDeparture = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(7, 0, 0, 0);
    return d;
  }, []);
  const [departureDate, setDepartureDate] = useState<Date>(defaultDeparture);
  const [stayDays, setStayDays] = useState<number>(2); // Số ngày ở lại
  const [stayNights, setStayNights] = useState<number>(1); // Số đêm ở lại
  const [stayDaysText, setStayDaysText] = useState<string>('2');
  const [stayNightsText, setStayNightsText] = useState<string>('1');
  const [note, setNote] = useState('');

  useEffect(() => {
    setStayDaysText(String(stayDays));
  }, [stayDays]);

  useEffect(() => {
    setStayNightsText(String(stayNights));
  }, [stayNights]);
  const [isPublic, setIsPublic] = useState(true);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const pickerMinDate = useMemo(() => new Date(), [showDatePicker]);
  const [coverPhoto, setCoverPhoto] = useState<{ uri: string; mimeType?: string; fileSize?: number } | null>(null);

  const handlePickCoverPhoto = async () => {
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [16, 9],
        quality: 0.85,
      });
      if (!picked.canceled && picked.assets?.[0]?.uri) {
        setCoverPhoto({
          uri: picked.assets[0].uri,
          mimeType: picked.assets[0].mimeType || 'image/jpeg',
          fileSize: picked.assets[0].fileSize,
        });
      }
    } catch {
      Alert.alert('Thông báo', 'Không thể mở thư viện ảnh lúc này.');
    }
  };

  // Chặn nút back cứng Android để lùi bước hợp lý (và về Trang chủ sau khi tạo xong ở Bước 4)
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: step === 0 });
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 3) {
        (navigation as any).navigate('Home');
        return true;
      }
      if (step === 1 || step === 2) {
        setStep((s) => Math.max(0, s - 1));
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [step, navigation]);

  // Chọn từ chuyến đi cũ đã đi -> luôn ưu tiên tải /graph để giữ trọn điểm dừng trung gian & thời gian nghỉ
  const handleSelectPastTripToCreateRoute = async (t: any) => {
    if (selectingPastTripRef.current) return;
    selectingPastTripRef.current = true;
    try {
      let originDetail = null;
      let destDetail = null;
      let stopWaypoints: any[] = [];

      let graphStops: any[] = [];
      let usedGraph = false;
      if (t.id) {
        try {
          const graph = await tripService.getTripGraph(t.id);
          const rawMainStops = graph?.branches?.[0]?.stops;
          if (Array.isArray(rawMainStops) && rawMainStops.length >= 2) {
            usedGraph = true;
            const sortedStops = [...rawMainStops].sort(
              (a, b) => (a.orderInBranch ?? 0) - (b.orderInBranch ?? 0)
            );
            graphStops = sortedStops.map((s) => ({
              id: s.destinationId,
              locationId: (s as { locationId?: string }).locationId,
              name: s.name,
              lat: s.lat,
              lng: s.lng,
              stayMinutes: typeof s.stayOverTime === 'number' ? s.stayOverTime : 15,
            }));
          }
        } catch {
          // Fallback to t.waypoints below
        }
      }

      if (graphStops.length < 2 && Array.isArray(t.waypoints) && t.waypoints.length >= 2) {
        graphStops = t.waypoints;
      }

      if (graphStops.length >= 2) {
        originDetail = {
          place_id: graphStops[0].place_id || graphStops[0].id || 'origin_' + t.id,
          locationId: graphStops[0].locationId,
          name: graphStops[0].name || 'Điểm xuất phát',
          address: graphStops[0].name || '',
          lat: graphStops[0].lat,
          lng: graphStops[0].lng,
        };
        destDetail = {
          place_id:
            graphStops[graphStops.length - 1].place_id ||
            graphStops[graphStops.length - 1].id ||
            'dest_' + t.id,
          locationId: graphStops[graphStops.length - 1].locationId,
          name: graphStops[graphStops.length - 1].name || 'Điểm đến',
          address: graphStops[graphStops.length - 1].name || '',
          lat: graphStops[graphStops.length - 1].lat,
          lng: graphStops[graphStops.length - 1].lng,
        };
        if (graphStops.length > 2) {
          stopWaypoints = graphStops.slice(1, -1).map((w: any, idx: number) => ({
            place_id: w.place_id || w.id || `stop_${idx}`,
            locationId: w.locationId,
            name: w.name || `Trạm dừng ${idx + 1}`,
            address: w.name || '',
            lat: w.lat,
            lng: w.lng,
            stayMinutes: typeof w.stayMinutes === 'number' ? w.stayMinutes : 15,
          }));
        }
      } else {
        originDetail = undefined;
        destDetail = undefined;
      }

      if (!usedGraph && Array.isArray(t.stops) && t.stops.length > 0 && stopWaypoints.length === 0) {
        stopWaypoints = t.stops
          .filter((s: any) => typeof s.lat === 'number' && typeof s.lng === 'number' && (s.lat !== 0 || s.lng !== 0))
          .map((s: any, idx: number) => ({
            place_id: s.placeId || s.id || `stop_${idx}`,
            name: s.name || `Trạm dừng ${idx + 1}`,
            address: s.address || '',
            lat: s.lat,
            lng: s.lng,
            stayMinutes: typeof s.stayMinutes === 'number' ? s.stayMinutes : 15,
          }));
      }

      setShowAllTripsModal(false);
      if (!tripName) {
        setTripName(t.name || t.routeName);
      }

      (navigation as any).navigate('CreateRoute', {
        initialOrigin: originDetail,
        initialDestination: destDetail,
        initialStops: stopWaypoints,
        initialTripName: t.name || t.routeName,
        initialMembers: route.params?.initialMembers,
      });
    } finally {
      selectingPastTripRef.current = false;
    }
  };

  const formatDepartureDisplay = (d: Date) => {
    const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
    const dayName = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'][d.getDay()];
    return `${pad(d.getHours())}:${pad(d.getMinutes())}, ${dayName}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  };

  // Step 2 state (Mời bạn bè)
  const [selectedFriends, setSelectedFriends] = useState<string[]>([]);
  const [searchFriend, setSearchFriend] = useState('');
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [friendError, setFriendError] = useState<string | null>(null);
  const acceptedFriendIdsRef = React.useRef<Set<string>>(new Set());

  // Step 3 result (Hoàn tất + QR Code)
  const [createdInviteCode, setCreatedInviteCode] = useState('');
  const [inviteLinkError, setInviteLinkError] = useState(false);
  const [retryingInviteLink, setRetryingInviteLink] = useState(false);
  const [memberOutcomeMap, setMemberOutcomeMap] = useState<
    Record<string, 'active' | 'invited' | 'failed'>
  >({});
  const [isCreating, setIsCreating] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const currentTripId = useTripStore((s: any) => s.currentTripId);
  const createTrip = useTripStore((s: any) => s.createTrip);
  const wizardIdempotencyKeyRef = React.useRef(generateUUID());

  const knownFriendsMapRef = React.useRef<Map<string, FriendItem>>(new Map());
  const loadFriends = React.useCallback(async (query?: string) => {
    setLoadingFriends(true);
    setFriendError(null);
    try {
      const trimmed = typeof query === 'string' ? query.trim() : '';
      const res = await friendService.getFriends(trimmed || undefined);
      const loadedFriends = res.friends || [];
      if (!trimmed) {
        acceptedFriendIdsRef.current = new Set(loadedFriends.map((f) => f.userId.toLowerCase()));
        friendsLoadedRef.current = true;
      }

      const incomingMembers = incomingMembersRef.current;
      const extraGroupMembers: FriendItem[] = !trimmed
        ? incomingMembers
            .map((m: any) => ({
              userId: String(m.userId || m.id || ''),
              username: String(m.username || m.name || 'Thành viên'),
              avatar: m.avatar,
            }))
            .filter(
              (m: FriendItem) =>
                UUID_REGEX.test(m.userId) &&
                !isSameId(m.userId, currentUserIdRef.current) &&
                !acceptedFriendIdsRef.current.has(m.userId.toLowerCase())
            )
        : [];

      const merged = [...extraGroupMembers, ...loadedFriends];
      merged.forEach((f) => {
        if (f.userId) knownFriendsMapRef.current.set(f.userId, f);
      });
      setFriends(merged);
    } catch (err: unknown) {
      setFriendError(getApiErrorMessage(err, 'Không thể tải danh sách bạn bè.'));
    } finally {
      setLoadingFriends(false);
    }
  }, []);

  const friendSearchTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const didInitFriendSearchRef = React.useRef(false);
  React.useEffect(() => {
    if (!didInitFriendSearchRef.current) {
      didInitFriendSearchRef.current = true;
      return;
    }
    if (friendSearchTimerRef.current) clearTimeout(friendSearchTimerRef.current);
    const trimmed = searchFriend.trim();
    friendSearchTimerRef.current = setTimeout(() => {
      void loadFriends(trimmed);
    }, 320);
    return () => {
      if (friendSearchTimerRef.current) clearTimeout(friendSearchTimerRef.current);
    };
  }, [searchFriend, loadFriends]);

  useFocusEffect(
    React.useCallback(() => {
      loadFriends();
    }, [loadFriends])
  );

  // ── Navigation helpers ──
  const goNext = () => setStep((s) => Math.min(s + 1, 3));
  const goBack = () => {
    if (step === 0) navigation.goBack();
    else setStep((s) => s - 1);
  };

  // Custom alert modal theo phong cách ScanQR
  const [alertModal, setAlertModal] = useState<{
    visible: boolean;
    type: 'notice' | 'error';
    title: string;
    message: string;
  }>({
    visible: false,
    type: 'notice',
    title: '',
    message: '',
  });

  const toggleFriend = (id: string) => {
    setSelectedFriends((prev) =>
      prev.includes(id) ? prev.filter((f) => f !== id) : [...prev, id]
    );
  };

  const handleRetryInviteLink = async () => {
    if (!currentTripId || retryingInviteLink) return;
    setRetryingInviteLink(true);
    try {
      const code = await tripService.getOrCreateInviteLink(currentTripId);
      setCreatedInviteCode(code);
      setInviteLinkError(!code);
    } catch {
      setInviteLinkError(true);
    } finally {
      setRetryingInviteLink(false);
    }
  };

  const handleCreate = async () => {
    if (isCreatingRef.current) return;

    if (!friendsLoadedRef.current) {
      setAlertModal({
        visible: true,
        type: 'notice',
        title: 'Đang tải danh sách bạn bè',
        message: 'Vui lòng chờ tải xong danh sách bạn bè hoặc nhấn Thử lại trước khi tạo chuyến đi.',
      });
      return;
    }

    const acceptedSet = acceptedFriendIdsRef.current;
    const validSelectedIds = Array.from(
      new Set(
        selectedFriends.filter((id) => UUID_REGEX.test(id) && !isSameId(id, currentUserId))
      )
    );
    const validInvitedIds = validSelectedIds
      .filter((id) => acceptedSet.has(id.toLowerCase()))
      .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    const extraGroupInviteIds = validSelectedIds.filter((id) => !acceptedSet.has(id.toLowerCase()));

    if (validInvitedIds.length === 0) {
      setAlertModal({
        visible: true,
        type: 'notice',
        title: 'Chưa chọn bạn bè hợp lệ',
        message:
          extraGroupInviteIds.length > 0
            ? 'Cần chọn ít nhất 1 bạn bè đã kết bạn để khởi tạo chuyến đi mới (các thành viên khác trong nhóm sẽ được gửi lời mời ngay sau đó).'
            : 'Chuyến đi cần có ít nhất 1 bạn bè đã kết bạn cùng tham gia. Vui lòng kết bạn hoặc chọn ít nhất 1 bạn từ danh sách.',
      });
      return;
    }

    if (validSelectedIds.length > MAX_TRIP_MEMBERS - 1) {
      setAlertModal({
        visible: true,
        type: 'notice',
        title: 'Vượt quá giới hạn thành viên',
        message: `Mỗi chuyến đi hỗ trợ tối đa ${MAX_TRIP_MEMBERS} thành viên (bao gồm Trưởng đoàn). Vui lòng chọn tối đa ${MAX_TRIP_MEMBERS - 1} bạn bè.`,
      });
      return;
    }

    isCreatingRef.current = true;
    setIsCreating(true);
    try {
      const realDist = selectedRoute
        ? selectedRoute.distanceM
          ? Math.round((selectedRoute.distanceM / 1000) * 10) / 10
          : (parseFloat(selectedRoute.distance) || selectedRoute.distanceKm || 0)
        : 0;

      const durationNote = stayNights > 0 ? `${stayDays} ngày ${stayNights} đêm` : `${stayDays} ngày`;
      const finalNote = note.trim()
        ? `${note.trim()}\n(Thời gian ở lại điểm đến: ${durationNote})`
        : `Thời gian ở lại điểm đến: ${durationNote}`;

      const wpsToSave: any[] = selectedRoute
        ? (Array.isArray(selectedRoute.waypoints) && selectedRoute.waypoints.length >= 2
          ? selectedRoute.waypoints
          : (selectedRoute.origin && selectedRoute.destination
            ? [selectedRoute.origin, ...(selectedRoute.stops || []), selectedRoute.destination]
            : []))
        : [];

      const resolvedPlaceIds: string[] = [];
      let mainBranchToSend = selectedRoute?.mainBranchPreview;

      if (
        mainBranchToSend &&
        (!Array.isArray(mainBranchToSend.locations) ||
          mainBranchToSend.locations.length < 2 ||
          !Array.isArray(mainBranchToSend.legs) ||
          mainBranchToSend.legs.length !== mainBranchToSend.locations.length - 1)
      ) {
        mainBranchToSend = undefined;
      }

      if (!mainBranchToSend && wpsToSave.length >= 2) {
        try {
          const locationIds: string[] = [];
          for (const wp of wpsToSave) {
            const resolved = await resolveLocationIdForWaypoint(wp);
            if (resolved) {
              resolvedPlaceIds.push(resolved.placeId);
              locationIds.push(resolved.locationId);
            } else {
              resolvedPlaceIds.push('');
            }
          }
          if (locationIds.length >= 2 && locationIds.length === wpsToSave.length) {
            const previewRes = await planningService.previewLocations(locationIds);
            if (
              previewRes &&
              Array.isArray(previewRes.locations) &&
              previewRes.locations.length >= 2 &&
              Array.isArray(previewRes.legs) &&
              previewRes.legs.length === locationIds.length - 1
            ) {
              mainBranchToSend = previewRes;
            }
          }
        } catch {
          mainBranchToSend = undefined;
        }
      }

      const payload = {
        idempotencyKey: wizardIdempotencyKeyRef.current,
        name: tripName.trim() || selectedRoute?.name || 'Chuyến đi mới',
        routeId: selectedRoute?.id || '',
        routeName: selectedRoute?.name || tripName.trim() || 'Chưa chọn lộ trình',
        distanceKm: realDist,
        startAt: departureDate.toISOString(),
        durationDays: stayDays,
        vehicle: vehicle as any,
        tripType: 'bronze' as const,
        maxMembers: MAX_TRIP_MEMBERS,
        isPublic,
        note: finalNote,
        invitedUserIds: validInvitedIds,
        ...(mainBranchToSend ? { mainBranch: mainBranchToSend } : {}),
      };
      const trip = await createTrip(payload);
      wizardIdempotencyKeyRef.current = generateUUID();

      const outcomes: Record<string, 'active' | 'invited' | 'failed'> = {};
      validInvitedIds.forEach((uid) => {
        outcomes[uid] = 'active';
      });

      if (trip?.id && extraGroupInviteIds.length > 0) {
        const inviteResults = await Promise.allSettled(
          extraGroupInviteIds.map((uid) => tripService.inviteTripMember(trip.id, uid))
        );
        const failedInviteNames: string[] = [];
        inviteResults.forEach((res, idx) => {
          const uid = extraGroupInviteIds[idx];
          if (res.status === 'fulfilled') {
            outcomes[uid] = 'invited';
          } else {
            outcomes[uid] = 'failed';
            const f =
              friends.find((item) => item.userId === uid) ||
              knownFriendsMapRef.current.get(uid);
            failedInviteNames.push(f?.username || 'Thành viên');
          }
        });
        if (failedInviteNames.length > 0) {
          Alert.alert(
            'Lưu ý gửi lời mời',
            `Chưa thể gửi lời mời tới: ${failedInviteNames.join(', ')}. Bạn có thể mời lại trong danh sách thành viên.`
          );
        }
      }
      setMemberOutcomeMap(outcomes);

      // Tải ảnh bìa lên Backend nếu người dùng đã chọn ảnh từ thư viện
      if (trip?.id && coverPhoto?.uri) {
        try {
          await tripService.uploadTripImage(
            trip.id,
            coverPhoto.uri,
            coverPhoto.mimeType || 'image/jpeg',
            coverPhoto.fileSize
          );
          fetchTrips();
        } catch (uploadErr) {
          showTripErrorAlert(
            'Lưu ý ảnh bìa',
            uploadErr,
            'Chuyến đi đã được tạo nhưng chưa thể tải ảnh bìa lên. Bạn có thể cập nhật lại trong Chi tiết chuyến đi.'
          );
        }
      }

      // Đồng bộ custom name / stayOverTime, hoặc fallback setTripGraph, và tự động gán toàn bộ thành viên vào nhánh chính
      if (trip?.id && selectedRoute && wpsToSave.length >= 2) {
        let graphSaved = false;
        let mainBranchId: string | undefined;
        try {
          if (mainBranchToSend) {
            graphSaved = true;
            const graph = await tripService.getTripGraph(trip.id);
            const mainBranch = graph?.branches?.[0];
            mainBranchId = mainBranch?.id;
            const createdStops = mainBranch?.stops || [];
            try {
              for (let i = 0; i < Math.min(createdStops.length, wpsToSave.length); i++) {
                const wp = wpsToSave[i];
                const st = createdStops[i];
                const isEndpoint = i === 0 || i === wpsToSave.length - 1;
                const stayMin = isEndpoint ? 0 : Number(wp.stayMinutes ?? 0);
                const desiredName = (wp.name || '').trim();
                if (st?.destinationId && (stayMin > 0 || (desiredName && desiredName !== st.name))) {
                  await planningService.patchDestination(st.destinationId, {
                    ...(desiredName ? { name: desiredName } : {}),
                    ...(stayMin > 0 ? { stayOverTime: stayMin } : {}),
                  });
                }
              }
            } catch (patchErr) {
              showTripErrorAlert(
                'Lưu ý điểm dừng',
                patchErr,
                'Lộ trình đã được lưu nhưng chưa cập nhật đủ tên hoặc thời gian nghỉ của một số trạm dừng.'
              );
            }
          } else {
            const destIds: string[] = [];
            const skippedNames: string[] = [];
            for (let i = 0; i < wpsToSave.length; i++) {
              const wp = wpsToSave[i];
              const isEndpoint = i === 0 || i === wpsToSave.length - 1;
              const resolved = await resolveLocationIdForWaypoint(wp, resolvedPlaceIds[i]);
              if (resolved?.locationId) {
                const forked = await planningService.forkLocation(resolved.locationId, {
                  name: wp.name || 'Điểm dừng',
                  stayOverTime: isEndpoint ? 0 : Number(wp.stayMinutes ?? 0),
                });
                destIds.push(forked.destinationId);
              } else if (
                Number.isFinite(Number(wp.lat)) &&
                Number.isFinite(Number(wp.lng)) &&
                !(Number(wp.lat) === 0 && Number(wp.lng) === 0)
              ) {
                const created = await planningService.createCustomDestination({
                  tripId: trip.id,
                  name: wp.name || 'Điểm dừng',
                  lat: Number(wp.lat),
                  lng: Number(wp.lng),
                  stayOverTime: isEndpoint ? 0 : Number(wp.stayMinutes ?? 0),
                });
                destIds.push(created.destinationId);
              } else {
                skippedNames.push(wp.name || `Điểm ${i + 1}`);
              }
            }
            if (destIds.length >= 2) {
              const savedGraph = await tripService.setTripGraph(trip.id, [destIds], [false]);
              mainBranchId = savedGraph?.branches?.[0]?.id;
              await tripService.computeStoredTravels(trip.id);
              graphSaved = true;
              if (skippedNames.length > 0) {
                Alert.alert(
                  'Lưu ý điểm dừng',
                  `Lộ trình đã lưu nhưng không xác định được vị trí cho: ${skippedNames.join(', ')}. Bạn có thể bổ sung trong Chi tiết chuyến đi.`
                );
              }
            } else {
              Alert.alert(
                'Lưu ý lộ trình',
                'Chuyến đi đã được tạo nhưng chưa đủ điểm dừng hợp lệ để lưu lộ trình. Bạn có thể mở Chi tiết chuyến đi để thiết lập lại.'
              );
            }
          }

          if (graphSaved && Array.isArray(selectedRoute.polylineCoords) && selectedRoute.polylineCoords.length >= 2) {
            runtimeTripRouteCache.set(trip.id, {
              origin: selectedRoute.origin,
              destination: selectedRoute.destination,
              waypoints: wpsToSave,
              polylineCoords: selectedRoute.polylineCoords,
              legs: selectedRoute.legs || [],
            });
          }

          // Tự động gán Trưởng đoàn và toàn bộ thành viên đã tham gia vào nhánh chính để tracking hoạt động ngay
          if (graphSaved && mainBranchId) {
            try {
              const members = await tripService.getTripMembers(trip.id);
              await assignUnassignedMembersToBranch(
                trip.id,
                mainBranchId,
                members,
                new Set([mainBranchId])
              );
            } catch {
              // Pre-flight at StartTrip will retry if needed
            }
          }
        } catch (graphErr: unknown) {
          showTripErrorAlert(
            'Lưu ý lộ trình',
            graphErr,
            graphSaved
              ? 'Lộ trình chính đã được tạo nhưng chưa cập nhật xong thông tin chi tiết.'
              : 'Chuyến đi đã được tạo nhưng chưa thể lưu lộ trình. Bạn có thể mở Chi tiết chuyến đi để thiết lập lại.'
          );
        }
      }

      // Lấy mã mời thật từ Backend cho màn hình Hoàn tất & QR
      let inviteCode = trip?.inviteCode || '';
      if (!inviteCode && trip?.id) {
        try {
          inviteCode = await tripService.getOrCreateInviteLink(trip.id);
        } catch {
          inviteCode = '';
        }
      }
      setCreatedInviteCode(inviteCode);
      setInviteLinkError(!inviteCode);
      setStep(3);
    } catch (e: unknown) {
      if (isIdempotencyConflictError(e)) {
        wizardIdempotencyKeyRef.current = generateUUID();
      }
      setAlertModal({
        visible: true,
        type: 'error',
        title: 'Lỗi tạo chuyến đi',
        message: getTripErrorMessage(e, 'Không thể tạo chuyến đi. Vui lòng thử lại.'),
      });
    } finally {
      isCreatingRef.current = false;
      setIsCreating(false);
    }
  };

  // ── STEP LABELS ──
  const STEP_LABELS = ['Chọn lộ trình', 'Thiết lập', 'Mời bạn bè', 'Hoàn tất'];

  // ═══════════════════════════════════════════════════════════════════════════
  // STEP 0 — Chọn route
  // ═══════════════════════════════════════════════════════════════════════════
  const renderStep0 = () => {
    // ── Trường hợp 1: Đã có lộ trình vừa tạo từ bản đồ (customRoute) ──
    const isCustomRouteFromMap =
      selectedRoute &&
      !selectedRoute.isPastTrip &&
      (selectedRoute.isCustomRoute === true || (Array.isArray(selectedRoute.waypoints) && selectedRoute.waypoints.length > 0));

    if (isCustomRouteFromMap) {
      const cr = selectedRoute as any;
      return (
        <View style={styles.customRouteContainer}>
          <View style={styles.customRouteBadge}>
            <Text style={styles.customRouteBadgeText}>Lộ trình vừa tạo từ bản đồ</Text>
          </View>
          <Text style={styles.stepHeading}>{cr.name}</Text>
          <Text style={styles.stepSub}>Chi tiết cung đường bạn vừa thiết lập</Text>

          {/* Metric Strip (như bước 3 cũ trên bản đồ) */}
          <View style={styles.metricStrip}>
            <View style={styles.metricItem}>
              <MaterialCommunityIcons name="map-marker-distance" size={18} color={colors.primary} />
              <Text style={styles.metricVal}>{cr.distance || `${cr.distanceKm || 0} km`}</Text>
              <Text style={styles.metricLbl}>Quãng đường</Text>
            </View>
            <View style={styles.metricDivider} />
            <View style={styles.metricItem}>
              <Ionicons name="time-outline" size={18} color={colors.primary} />
              <Text style={styles.metricVal}>{cr.duration || 'Chưa tính'}</Text>
              <Text style={styles.metricLbl}>Tổng thời gian</Text>
            </View>
            <View style={styles.metricDivider} />
            <View style={styles.metricItem}>
              <Ionicons name="location-outline" size={18} color={colors.primary} />
              <Text style={styles.metricVal}>{cr.stopsCount || cr.stops?.length || 0}</Text>
              <Text style={styles.metricLbl}>Trạm dừng</Text>
            </View>
          </View>
          {/* Danh sách các chặng dọc đường (timeline) */}
          <Text style={styles.timelineSectionTitle}>Các chặng dừng chân</Text>
          <View style={styles.timelineCard}>
            {/* Điểm xuất phát */}
            <View style={styles.timelineRow}>
              <View style={styles.timelineLeft}>
                <View style={[styles.timelineDot, { backgroundColor: colors.success }]} />
                <View style={styles.timelineLine} />
              </View>
              <View style={styles.timelineContent}>
                <Text style={[styles.timelineRole, { color: colors.success }]}>Điểm xuất phát</Text>
                <Text style={styles.timelineName}>{cr.origin?.name || cr.waypoints?.[0]?.name}</Text>
                <Text style={styles.timelineAddr}>{cr.origin?.address || cr.waypoints?.[0]?.address}</Text>
              </View>
            </View>

            {/* Các điểm dừng */}
            {Array.isArray(cr.stops) && cr.stops.map((s: any, idx: number) => (
              <View key={`${s.place_id || 'stop'}_${idx}`} style={styles.timelineRow}>
                <View style={styles.timelineLeft}>
                  <View style={[styles.timelineDot, { backgroundColor: colors.primary }]} />
                  <View style={styles.timelineLine} />
                </View>
                <View style={styles.timelineContent}>
                  <View style={styles.stopHeaderRow}>
                    <Text style={[styles.timelineRole, { color: colors.primary }]}>Trạm {idx + 1}</Text>
                    <View style={styles.restTimeBadge}>
                      <Ionicons name="time-outline" size={11} color={colors.primaryDark} />
                      <Text style={styles.restTimeText}>Nghỉ {s.stayMinutes ?? 15} phút</Text>
                    </View>
                  </View>
                  <Text style={styles.timelineName}>{s.name}</Text>
                  <Text style={styles.timelineAddr}>{s.address}</Text>
                </View>
              </View>
            ))}

            {/* Điểm đến */}
            <View style={styles.timelineRow}>
              <View style={styles.timelineLeft}>
                <View style={[styles.timelineDot, { backgroundColor: colors.danger }]} />
              </View>
              <View style={styles.timelineContent}>
                <Text style={[styles.timelineRole, { color: colors.danger }]}>Điểm đến</Text>
                <Text style={styles.timelineName}>
                  {cr.destination?.name || cr.waypoints?.[cr.waypoints.length - 1]?.name}
                </Text>
                <Text style={styles.timelineAddr}>
                  {cr.destination?.address || cr.waypoints?.[cr.waypoints.length - 1]?.address}
                </Text>
              </View>
            </View>
          </View>

          {/* Action buttons */}
          <View style={styles.routeActionRow}>
            <TouchableOpacity
              style={styles.editRouteBtn}
              onPress={() =>
                navigation.navigate('CreateRoute', {
                  initialOrigin: cr.origin || cr.waypoints?.[0],
                  initialDestination: cr.destination || cr.waypoints?.[cr.waypoints.length - 1],
                  initialStops: cr.stops || [],
                  initialTripName: tripName || cr.name,
                  initialMembers: route.params?.initialMembers,
                })
              }
            >
              <Feather name="edit-2" size={15} color={colors.primary} />
              <Text style={styles.editRouteBtnText} numberOfLines={1} allowFontScaling={false}>
                Sửa trên bản đồ
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.changeRouteBtn}
              onPress={() => setSelectedRoute(null)}
            >
              <Ionicons name="swap-horizontal" size={16} color={colors.textSecondary} />
              <Text style={styles.changeRouteBtnText} numberOfLines={1} allowFontScaling={false}>
                Đổi lộ trình khác
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      );
    }

    // ── Trường hợp 2: Danh sách lộ trình đã đi từ DB ──
    const recentTrips = trips.slice(0, 3);

    return (
      <>
        <Text style={styles.stepHeading}>Chọn lộ trình</Text>
        <Text style={styles.stepSub}>Chọn cung đường đã đi hoặc tạo mới từ bản đồ</Text>

        {tripsLoading ? (
          <ListLoadingState message="Đang tải lộ trình..." />
        ) : trips.length === 0 ? (
          <EmptyState
            icon="map-outline"
            title="Chưa có lộ trình nào đã đi"
            subtitle="Bạn chưa có chuyến đi nào được lưu lại. Hãy bấm nút dưới đây để tạo lộ trình mới trên bản đồ."
          />
        ) : (
          <>
            {recentTrips.map((t: any) => {
              const isSelected = selectedRoute?.id === t.id;
              return (
                <TouchableOpacity
                  key={t.id}
                  style={[styles.routeCard, isSelected && styles.routeCardActive]}
                  activeOpacity={0.85}
                  onPress={() => handleSelectPastTripToCreateRoute(t)}
                >
                  {t.coverImage ? (
                    <ResilientImage
                      uri={t.coverImage}
                      style={styles.routeCardImage}
                      containerStyle={styles.routeCardImage}
                      fallback={
                        <View style={[styles.routeCardImage, { backgroundColor: '#5D3A29' }]} />
                      }
                    />
                  ) : (
                    <View style={[styles.routeCardImage, { backgroundColor: '#5D3A29' }]} />
                  )}
                  <View style={styles.routeCardOverlay} />
                  {isSelected && (
                    <View style={styles.routeSelectedBadge}>
                      <Ionicons name="checkmark-circle" size={22} color={colors.primary} />
                    </View>
                  )}
                  <View style={styles.routeCardContent}>
                    <Text style={styles.routeCardName} numberOfLines={2}>{t.name || t.routeName}</Text>
                    <View style={styles.routeCardMeta}>
                      <View style={styles.routeMetaItem}>
                        <MaterialCommunityIcons name="map-marker-path" size={13} color="#EAEAEA" />
                        <Text style={styles.routeMetaText}>{t.distanceKm || 0} km</Text>
                      </View>
                      <View style={styles.routeMetaItem}>
                        <Ionicons name="calendar-outline" size={13} color="#EAEAEA" />
                        <Text style={styles.routeMetaText}>
                          {formatTripDate(t.startAt)}
                        </Text>
                      </View>
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })}

            {trips.length > 3 && (
              <TouchableOpacity
                style={styles.seeMoreBtn}
                onPress={() => setShowAllTripsModal(true)}
              >
                <Text style={styles.seeMoreBtnText} numberOfLines={1} allowFontScaling={false}>
                  Xem thêm ({trips.length - 3} lộ trình khác)
                </Text>
                <Ionicons name="chevron-forward" size={15} color={colors.primary} />
              </TouchableOpacity>
            )}
          </>
        )}

        <TouchableOpacity
          style={styles.createRouteBtn}
          onPress={() =>
            navigation.navigate('CreateRoute', {
              initialTripName: tripName || route.params?.initialTripName,
              initialMembers: route.params?.initialMembers,
            })
          }
        >
          <Feather name="plus" size={18} color={colors.primary} />
          <Text style={styles.createRouteBtnText} numberOfLines={1} allowFontScaling={false}>
            Tạo lộ trình mới trên bản đồ
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.seeMoreBtn, { marginTop: 10 }]}
          onPress={() => {
            setSelectedRoute(null);
            goNext();
          }}
        >
          <Text style={styles.seeMoreBtnText} numberOfLines={1} allowFontScaling={false}>
            Bỏ qua, chọn lộ trình sau
          </Text>
          <Ionicons name="chevron-forward" size={15} color={colors.primary} />
        </TouchableOpacity>
      </>
    );
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // STEP 1 — Thiết lập chuyến đi
  // ═══════════════════════════════════════════════════════════════════════════
  const renderStep1 = () => {
    const stopsCount =
      selectedRoute?.stopsCount ??
      (Array.isArray(selectedRoute?.stops)
        ? selectedRoute.stops.length
        : typeof selectedRoute?.stops === 'number'
          ? selectedRoute.stops
          : 0);

    const durationText =
      selectedRoute?.duration ||
      selectedRoute?.travelDurationFormatted ||
      (selectedRoute?.distanceKm
        ? `${Math.max(15, Math.round((selectedRoute.distanceKm / 35) * 60))} phút`
        : 'Chưa tính');

    return (
      <>
        <Text style={styles.stepHeading}>Thiết lập chuyến đi</Text>

        {selectedRoute && (
          <View style={styles.routeSummaryBox}>
            <View style={styles.routeSummaryHeader}>
              <View style={styles.routeSummaryHeaderLeft}>
                <View style={styles.routeSummaryIconCircle}>
                  <MaterialCommunityIcons name="map-marker-distance" size={18} color={colors.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.routeSummaryBadge}>Lộ trình đã chọn</Text>
                  <Text style={styles.routeSummaryName} numberOfLines={2}>
                    {selectedRoute.name}
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                style={styles.changeRouteMiniBtn}
                onPress={() => setStep(0)}
              >
                <Ionicons name="swap-horizontal" size={13} color={colors.primary} />
                <Text style={styles.changeRouteMiniBtnText}>Đổi</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.routeSummaryDivider} />

            <View style={styles.routeSummaryStatsRow}>
              {/* Quãng đường */}
              <View style={styles.routeSummaryStatItem}>
                <Ionicons name="speedometer-outline" size={16} color={colors.primary} />
                <Text
                  style={styles.routeSummaryStatVal}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  allowFontScaling={false}
                >
                  {selectedRoute.distance || `${selectedRoute.distanceKm || 0} km`}
                </Text>
                <Text style={styles.routeSummaryStatLbl}>Quãng đường</Text>
              </View>

              <View style={styles.routeSummaryStatDivider} />

              {/* Thời gian */}
              <View style={styles.routeSummaryStatItem}>
                <Ionicons name="time-outline" size={16} color={colors.primary} />
                <Text
                  style={styles.routeSummaryStatVal}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  allowFontScaling={false}
                >
                  {durationText}
                </Text>
                <Text style={styles.routeSummaryStatLbl}>
                  {selectedRoute?.restDurationMinutes > 0
                    ? `Gồm ${selectedRoute.restDurationMinutes}p nghỉ`
                    : 'Tổng thời gian'}
                </Text>
              </View>

              <View style={styles.routeSummaryStatDivider} />

              {/* Số trạm dừng */}
              <View style={styles.routeSummaryStatItem}>
                <Ionicons name="flag-outline" size={16} color={colors.primary} />
                <Text
                  style={styles.routeSummaryStatVal}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  allowFontScaling={false}
                >
                  {stopsCount} trạm
                </Text>
                <Text style={styles.routeSummaryStatLbl}>Điểm dừng</Text>
              </View>
            </View>
          </View>
        )}

        {/* Tên chuyến đi */}
        <Text style={styles.fieldLabel}>Tên chuyến đi</Text>
        <TextInput
          style={styles.textInput}
          placeholder="Ví dụ: Hà Giang Loop tháng 12"
          placeholderTextColor={colors.textMuted}
          value={tripName}
          onChangeText={setTripName}
          maxLength={255}
          returnKeyType="done"
        />

        {/* Phương tiện */}
        <Text style={styles.fieldLabel}>Phương tiện</Text>
        <View style={styles.vehicleRow}>
          {VEHICLES.map((v) => (
            <TouchableOpacity
              key={v}
              style={[styles.vehicleBtn, vehicle === v && styles.vehicleBtnActive]}
              onPress={() => setVehicle(v)}
            >
              <Text style={[styles.vehicleBtnText, vehicle === v && styles.vehicleBtnTextActive]}>{v}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Thời gian xuất phát thật */}
        <Text style={styles.fieldLabel}>Thời gian xuất phát</Text>
        <TouchableOpacity
          style={styles.inputBox}
          onPress={() => setShowDatePicker(true)}
          activeOpacity={0.8}
        >
          <Text style={styles.inputBoxText} numberOfLines={1}>{formatDepartureDisplay(departureDate)}</Text>
          <Ionicons name="calendar-outline" size={18} color={colors.primary} />
        </TouchableOpacity>

        <CustomDateTimePickerModal
          visible={showDatePicker}
          initialDate={departureDate}
          minDate={pickerMinDate}
          onClose={() => setShowDatePicker(false)}
          onConfirm={(selectedDate) => {
            setDepartureDate(selectedDate);
            setShowDatePicker(false);
          }}
        />

        {/* Thời gian ở lại: Cho phép nhập số ngày và số đêm */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, marginBottom: 8 }}>
          <Text style={[styles.fieldLabel, { marginTop: 0, marginBottom: 0 }]}>Thời gian ở lại điểm đến</Text>
          <Text style={styles.inlineActionText}>
            {stayDays} ngày {stayNights > 0 ? `${stayNights} đêm` : ''}
          </Text>
        </View>

        <View style={styles.stayCustomInputRow}>
          {/* Cột Số ngày */}
          <View style={styles.stayInputCard}>
            <Text style={styles.stayCardLabel}>Số ngày</Text>
            <View style={styles.stayStepperRow}>
              <TouchableOpacity
                style={styles.stayStepperBtn}
                onPress={() => {
                  const next = Math.max(1, stayDays - 1);
                  setStayDays(next);
                  setStayNights((n) => Math.min(n, next + 1));
                }}
                activeOpacity={0.7}
              >
                <Ionicons name="remove" size={16} color={colors.heading} />
              </TouchableOpacity>
              <TextInput
                style={styles.stayNumberInput}
                keyboardType="numeric"
                placeholderTextColor={colors.textMuted}
                maxLength={2}
                value={stayDaysText}
                onChangeText={(val) => {
                  const cleaned = val.replace(/[^0-9]/g, '');
                  setStayDaysText(cleaned);
                  const n = parseInt(cleaned, 10);
                  if (!Number.isNaN(n) && n >= 1) {
                    const clamped = Math.min(60, n);
                    setStayDays(clamped);
                    setStayNights((prevN) => Math.min(prevN, clamped + 1));
                  }
                }}
                onBlur={() => {
                  const n = parseInt(stayDaysText, 10);
                  const clamped = Number.isNaN(n) ? 1 : Math.max(1, Math.min(60, n));
                  setStayDays(clamped);
                  setStayDaysText(String(clamped));
                  setStayNights((prevN) => Math.min(prevN, clamped + 1));
                }}
              />
              <TouchableOpacity
                style={styles.stayStepperBtn}
                onPress={() => setStayDays(Math.min(60, stayDays + 1))}
                activeOpacity={0.7}
              >
                <Ionicons name="add" size={16} color={colors.heading} />
              </TouchableOpacity>
            </View>
          </View>

          {/* Cột Số đêm */}
          <View style={styles.stayInputCard}>
            <Text style={styles.stayCardLabel}>Số đêm</Text>
            <View style={styles.stayStepperRow}>
              <TouchableOpacity
                style={styles.stayStepperBtn}
                onPress={() => setStayNights(Math.max(0, stayNights - 1))}
                activeOpacity={0.7}
              >
                <Ionicons name="remove" size={16} color={colors.heading} />
              </TouchableOpacity>
              <TextInput
                style={styles.stayNumberInput}
                keyboardType="numeric"
                placeholderTextColor={colors.textMuted}
                maxLength={2}
                value={stayNightsText}
                onChangeText={(val) => {
                  const cleaned = val.replace(/[^0-9]/g, '');
                  setStayNightsText(cleaned);
                  const n = parseInt(cleaned, 10);
                  if (!Number.isNaN(n)) {
                    setStayNights(Math.max(0, Math.min(stayDays + 1, n)));
                  }
                }}
                onBlur={() => {
                  const n = parseInt(stayNightsText, 10);
                  const clamped = Number.isNaN(n) ? 0 : Math.max(0, Math.min(stayDays + 1, n));
                  setStayNights(clamped);
                  setStayNightsText(String(clamped));
                }}
              />
              <TouchableOpacity
                style={styles.stayStepperBtn}
                onPress={() => setStayNights(Math.min(stayDays + 1, stayNights + 1))}
                activeOpacity={0.7}
              >
                <Ionicons name="add" size={16} color={colors.heading} />
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* Quick select chips */}
        <View style={styles.stayQuickRow}>
          {[
            { label: '1 ngày', days: 1, nights: 0 },
            { label: '2N1Đ', days: 2, nights: 1 },
            { label: '3N2Đ', days: 3, nights: 2 },
            { label: '4N3Đ', days: 4, nights: 3 },
            { label: '5N4Đ', days: 5, nights: 4 },
          ].map((preset) => {
            const isPresetActive = stayDays === preset.days && stayNights === preset.nights;
            return (
              <TouchableOpacity
                key={preset.label}
                style={[styles.stayChip, isPresetActive && styles.stayChipActive]}
                onPress={() => {
                  setStayDays(preset.days);
                  setStayNights(preset.nights);
                }}
                activeOpacity={0.7}
              >
                <Text style={[styles.stayChipText, isPresetActive && styles.stayChipTextActive]}>
                  {preset.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Ảnh bìa chuyến đi (tuỳ chọn — tải lên ngay sau khi tạo chuyến) */}
        <Text style={styles.fieldLabel}>Ảnh bìa chuyến đi (tuỳ chọn)</Text>
        {coverPhoto ? (
          <View style={styles.coverPreviewWrap}>
            <ResilientImage
              uri={coverPhoto.uri}
              style={styles.coverPreviewImage}
              containerStyle={styles.coverPreviewImage}
            />
            <View style={styles.coverPreviewActions}>
              <TouchableOpacity
                style={styles.coverActionBtn}
                onPress={handlePickCoverPhoto}
                activeOpacity={0.8}
              >
                <Feather name="image" size={14} color={colors.primary} />
                <Text style={styles.coverActionBtnText}>Đổi ảnh</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.coverRemoveBtn}
                onPress={() => setCoverPhoto(null)}
                activeOpacity={0.8}
              >
                <Feather name="trash-2" size={14} color="#D32F2F" />
                <Text style={styles.coverRemoveBtnText}>Xoá ảnh</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <TouchableOpacity
            style={styles.coverPickerBtn}
            onPress={handlePickCoverPhoto}
            activeOpacity={0.8}
          >
            <Feather name="image" size={18} color={colors.primary} />
            <Text style={styles.coverPickerBtnText}>Chọn ảnh bìa từ thư viện</Text>
          </TouchableOpacity>
        )}

        {/* Ghi chú */}
        <Text style={styles.fieldLabel}>Giới thiệu</Text>
        <TextInput
          style={[styles.textInput, styles.textArea]}
          placeholder="Nhớ mang áo mưa. Góp quỹ 500k/người..."
          placeholderTextColor={colors.textMuted}
          multiline
          maxLength={3800}
          value={note}
          onChangeText={setNote}
          onFocus={() => {
            setTimeout(() => {
              mainScrollRef.current?.scrollToEnd({ animated: true });
            }, 180);
          }}
        />

        {/* Public / Private */}
        <View style={styles.switchRow}>
          <View style={{ flex: 1, paddingRight: 16 }}>
            <Text style={styles.switchLabel}>Hiển thị công khai</Text>
            <Text style={styles.switchDesc}>Mọi người dùng Road2D có thể tìm thấy và tham gia chuyến đi này</Text>
          </View>
          <Switch
            value={isPublic}
            onValueChange={setIsPublic}
            trackColor={{ false: colors.border, true: colors.primary }}
            thumbColor="#FFFFFF"
          />
        </View>
      </>
    );
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // STEP 2 — Mời bạn bè
  // ═══════════════════════════════════════════════════════════════════════════
  const renderStep2 = () => {
    // Danh sách bạn bè đã được lọc trực tiếp trên Backend qua GET /v1/friends?q=...
    const filteredFriends = friends;

    return (
      <>
        <Text style={styles.stepHeading}>Mời bạn bè</Text>
        <Text style={styles.stepSub}>
          Yêu cầu thêm ít nhất 1 người bạn từ danh sách bạn bè để tạo chuyến đi.
        </Text>

        {/* Thanh tìm kiếm */}
        <View style={[styles.inputBox, { marginBottom: 16 }]}>
          <Ionicons name="search-outline" size={20} color={colors.textSecondary} style={{ marginRight: 8 }} />
          <TextInput
            style={[styles.textInput, { marginBottom: 0, flex: 1, borderWidth: 0, padding: 0 }]}
            placeholder="Tìm kiếm bạn bè theo tên..."
            placeholderTextColor={colors.textMuted}
            value={searchFriend}
            onChangeText={setSearchFriend}
            returnKeyType="search"
            onFocus={() => {
              setTimeout(() => {
                mainScrollRef.current?.scrollTo({ y: 0, animated: true });
              }, 150);
            }}
          />
          {searchFriend.length > 0 && (
            <TouchableOpacity onPress={() => setSearchFriend('')}>
              <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
            </TouchableOpacity>
          )}
        </View>

        {/* Selected chips row */}
        {selectedFriends.length > 0 && (
          <View style={styles.selectedChipsRow}>
            {selectedFriends.map((id) => {
              const f =
                friends.find((fr) => fr.userId === id) ||
                knownFriendsMapRef.current.get(id);
              if (!f) return null;
              return (
                <TouchableOpacity
                  key={id}
                  style={styles.selectedChip}
                  onPress={() => toggleFriend(id)}
                >
                  <Avatar uri={f.avatar || null} name={f.username} size="xs" style={styles.chipAvatar} />
                  <Text style={styles.chipName}>@{f.username}</Text>
                  <Ionicons name="close" size={12} color={colors.textSecondary} />
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {/* Danh sách bạn bè */}
        {loadingFriends ? (
          <ListLoadingState message="Đang tải danh sách bạn bè..." />
        ) : friendError ? (
          <View style={styles.emptyBox}>
            <Ionicons name="alert-circle-outline" size={36} color={colors.primary} />
            <Text style={styles.emptyTitle}>Lỗi tải bạn bè</Text>
            <Text selectable style={styles.emptySub}>{friendError}</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
              <TouchableOpacity style={styles.retryBtn} onPress={() => void loadFriends()}>
                <Text style={styles.retryBtnText}>Thử lại</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.retryBtn, { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }]}
                onPress={() => {
                  void copyOrShareErrorReport('Lỗi tải danh sách bạn bè', friendError);
                }}
              >
                <Text style={[styles.retryBtnText, { color: colors.primary }]}>Sao chép lỗi</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : friends.length === 0 ? (
          <EmptyState
            icon="people-outline"
            title="Chưa có bạn bè nào"
            subtitle="Bạn chưa kết bạn với ai. Hãy kết bạn trước để có thể tạo chuyến đi nhóm."
            actionLabel="Tìm & kết bạn ngay"
            onAction={() => navigation.navigate('Friends', { initialTab: 'search' })}
          />
        ) : filteredFriends.length === 0 ? (
          <EmptyState
            icon="search-outline"
            title="Không tìm thấy kết quả"
            subtitle={`Không có bạn bè nào khớp với từ khóa "${searchFriend}".`}
          />
        ) : (
          filteredFriends.map((friend) => {
            const selected = selectedFriends.includes(friend.userId);
            return (
              <TouchableOpacity
                key={friend.userId}
                style={[styles.friendRow, selected && styles.friendRowSelected]}
                activeOpacity={0.75}
                onPress={() => toggleFriend(friend.userId)}
              >
                <Avatar uri={friend.avatar || null} name={friend.username} size="md" style={styles.friendAvatar} />
                <View style={styles.friendInfo}>
                  <Text style={styles.friendName}>@{friend.username}</Text>
                  <Text style={styles.friendUsername}>
                    {acceptedFriendIdsRef.current.has(friend.userId.toLowerCase()) ? 'Bạn bè' : 'Thành viên nhóm'}
                  </Text>
                </View>
                <View style={[styles.checkCircle, selected && styles.checkCircleActive]}>
                  {selected && <Ionicons name="checkmark" size={14} color="#FFF" />}
                </View>
              </TouchableOpacity>
            );
          })
        )}
      </>
    );
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // STEP 3 — Hoàn tất
  // ═══════════════════════════════════════════════════════════════════════════
  const renderStep3 = () => {
    const invitedFriends = friends.filter((f) => selectedFriends.includes(f.userId));
    const qrPayload = `road2d://join/${createdInviteCode}?tripId=${currentTripId || ''}`;

    return (
      <>
        {/* Success icon */}
        <View style={styles.successIconWrap}>
          <View style={styles.successCircle}>
            <Ionicons name="checkmark" size={40} color="#FFF" />
          </View>
          <Text style={styles.successTitle}>Tạo chuyến đi thành công</Text>
          <Text style={styles.successSub}>
            {tripName.trim() || selectedRoute?.name || 'Chuyến đi'},{' '}
            {selectedRoute?.distance ||
              (selectedRoute?.distanceKm
                ? `${selectedRoute.distanceKm} km`
                : 'Chưa thiết lập lộ trình')}
          </Text>
        </View>

        {/* QR Code & Invite Code Preview (chạm vào QR để phóng to) */}
        {createdInviteCode ? (
          <>
            <TouchableOpacity
              style={styles.qrCard}
              activeOpacity={0.85}
              onPress={() => setShowQrModal(true)}
            >
              <Text style={styles.qrCardTitle}>Mã QR chuyến đi</Text>
              <Text style={styles.qrCardSub}>Chạm vào mã để phóng to cho bạn bè quét ngay</Text>
              <View style={styles.qrWrapper}>
                <QRCode
                  value={qrPayload}
                  size={160}
                  color={colors.heading}
                  backgroundColor="#FFF"
                />
              </View>
            </TouchableOpacity>

            <View style={styles.inviteCard}>
              <Text style={styles.inviteCardLabel}>Mã mời</Text>
              <Text
                style={styles.inviteCode}
                selectable
                numberOfLines={2}
                ellipsizeMode="middle"
              >
                {createdInviteCode}
              </Text>
            </View>

            <View style={styles.shareRow}>
              <TouchableOpacity
                style={styles.shareBtn}
                onPress={() => {
                  Share.share({
                    message: `Tham gia chuyến đi "${tripName || selectedRoute?.name}" cùng mình trên Road2D!\nMã mời: ${createdInviteCode}\nLink: road2d://join/${createdInviteCode}`,
                  }).catch(() => { });
                }}
              >
                <Feather name="share-2" size={18} color="#FFF" />
                <Text
                  style={styles.shareBtnText}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                  allowFontScaling={false}
                >
                  Chia sẻ mã & liên kết
                </Text>
              </TouchableOpacity>
            </View>
          </>
        ) : inviteLinkError ? (
          <View style={styles.inviteCard}>
            <Text style={styles.inviteCardLabel}>Chưa tải được mã mời</Text>
            <TouchableOpacity
              style={[styles.retryBtn, { marginTop: 10 }]}
              onPress={handleRetryInviteLink}
              disabled={retryingInviteLink}
            >
              {retryingInviteLink ? (
                <ActivityIndicator size="small" color="#FFF" />
              ) : (
                <Text style={styles.retryBtnText}>Tải lại mã mời</Text>
              )}
            </TouchableOpacity>
          </View>
        ) : null}

        {/* Invited members */}
        {invitedFriends.length > 0 && (
          <View style={styles.invitedSection}>
            <Text style={styles.invitedTitle}>Thành viên chuyến đi ({invitedFriends.length} người)</Text>
            {invitedFriends.map((f) => {
              const outcome = memberOutcomeMap[f.userId] || 'invited';
              const badgeLabel =
                outcome === 'active'
                  ? 'Đã tham gia'
                  : outcome === 'invited'
                    ? 'Đã gửi lời mời'
                    : 'Chưa gửi được';
              const badgeStyle =
                outcome === 'failed'
                  ? { backgroundColor: 'rgba(211,47,47,0.12)' }
                  : outcome === 'active'
                    ? { backgroundColor: 'rgba(46,125,50,0.12)' }
                    : null;
              const badgeTextStyle =
                outcome === 'failed'
                  ? { color: colors.danger }
                  : outcome === 'active'
                    ? { color: colors.success }
                    : null;
              return (
                <View key={f.userId} style={styles.invitedRow}>
                  <Avatar uri={f.avatar || null} name={f.username} size="sm" style={styles.invitedAvatar} />
                  <Text style={styles.invitedName}>@{f.username}</Text>
                  <View style={[styles.invitedStatus, badgeStyle]}>
                    <Text style={[styles.invitedStatusText, badgeTextStyle]}>{badgeLabel}</Text>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {/* Go to team roster */}
        <TouchableOpacity
          style={[styles.rosterBtn, { marginBottom: 10 }]}
          onPress={() => {
            if (currentTripId) {
              navigation.dispatch(
                CommonActions.reset({
                  index: 1,
                  routes: [
                    { name: 'Home' },
                    { name: 'TeamRoster', params: { tripId: currentTripId } },
                  ],
                })
              );
            } else {
              navigation.navigate('Home');
            }
          }}
        >
          <Text style={styles.rosterBtnText} numberOfLines={1}>
            Xem danh sách thành viên
          </Text>
          <Feather name="users" size={16} color={colors.primary} />
        </TouchableOpacity>

        {/* Secondary link back Home (tránh 2 nút nâu đặc gần nhau) */}
        <TouchableOpacity
          style={styles.rosterBtn}
          onPress={() => navigation.navigate('Home')}
        >
          <Text style={styles.rosterBtnText} numberOfLines={1}>
            Về trang chủ
          </Text>
          <Feather name="home" size={16} color={colors.primary} />
        </TouchableOpacity>

        {/* Modal xem mã QR lớn */}
        <Modal
          visible={showQrModal}
          transparent
          animationType="fade"
          onRequestClose={() => setShowQrModal(false)}
        >
          <View style={styles.qrModalBackdrop}>
            <View style={styles.qrModalBox}>
              <TouchableOpacity
                style={styles.qrModalCloseBtn}
                onPress={() => setShowQrModal(false)}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>

              <Text style={styles.qrModalTitle}>Mã QR chuyến đi</Text>
              <Text style={styles.qrModalTripName}>{tripName || selectedRoute?.name}</Text>

              <View style={styles.qrModalImageWrap}>
                <QRCode
                  value={qrPayload}
                  size={220}
                  color={colors.heading}
                  backgroundColor="#FFF"
                />
              </View>

              <View style={styles.qrModalCodePill}>
                <Text
                  style={styles.qrModalCodeText}
                  selectable
                  numberOfLines={2}
                  ellipsizeMode="middle"
                >
                  {createdInviteCode}
                </Text>
              </View>

              <TouchableOpacity
                style={styles.qrModalCopyBtn}
                onPress={() => {
                  Share.share({
                    message: createdInviteCode,
                    title: 'Mã mời chuyến đi Road2D',
                  }).catch(() => { });
                }}
              >
                <Feather name="share-2" size={16} color="#FFF" style={{ marginRight: 6 }} />
                <Text
                  style={styles.qrModalCopyBtnText}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  allowFontScaling={false}
                >
                  Chia sẻ mã mời
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      </>
    );
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // Bottom CTA button text
  // ═══════════════════════════════════════════════════════════════════════════
  const getCtaLabel = () => {
    if (step === 0) return selectedRoute ? 'Tiếp tục' : 'Chọn lộ trình để tiếp tục';
    if (step === 1) return 'Tiếp tục';
    if (step === 2) return 'Tạo chuyến đi';
    return 'Xem chi tiết chuyến đi';
  };

  const handleCta = () => {
    if (step === 0 && !selectedRoute) return;
    if (step === 1 && !tripName.trim()) {
      setAlertModal({
        visible: true,
        type: 'notice',
        title: 'Thiếu tên chuyến đi',
        message: 'Vui lòng nhập tên chuyến đi để tiếp tục.',
      });
      return;
    }
    if (step === 2) {
      if (!isCreating) handleCreate();
      return;
    }
    if (step === 3) {
      if (currentTripId) {
        navigation.dispatch(
          CommonActions.reset({
            index: 1,
            routes: [
              { name: 'Home' },
              { name: 'TripDetails', params: { tripId: currentTripId } },
            ],
          })
        );
      } else {
        navigation.navigate('Home');
      }
      return;
    }
    goNext();
  };

  const ctaDisabled = (step === 0 && !selectedRoute) || isCreating;

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════════════════════
  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <StatusBar barStyle="dark-content" />

      {/* Header */}
      <View style={styles.header}>
        {step !== 3 ? (
          <TouchableOpacity style={styles.backButton} onPress={goBack}>
            <Ionicons name="arrow-back" size={22} color={colors.heading} />
          </TouchableOpacity>
        ) : (
          <View style={{ width: 40 }} />
        )}
        <Text style={styles.headerTitle}>{STEP_LABELS[step]}</Text>
        <View style={{ width: 40 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 12 : 0}
      >
        <ScrollView
          ref={mainScrollRef}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <StepIndicator current={step} total={4} />
          {step === 0 && renderStep0()}
          {step === 1 && renderStep1()}
          {step === 2 && renderStep2()}
          {step === 3 && renderStep3()}
          <View style={{ height: 100 }} />
        </ScrollView>

        {/* Bottom CTA */}
        <View style={styles.bottomBar}>
          <TouchableOpacity
            style={[styles.ctaBtn, ctaDisabled && styles.ctaBtnDisabled]}
            disabled={ctaDisabled}
            onPress={handleCta}
            activeOpacity={ctaDisabled ? 1 : 0.85}
          >
            {isCreating ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <Text
                style={styles.ctaBtnText}
                numberOfLines={1}
                adjustsFontSizeToFit
                allowFontScaling={false}
              >
                {getCtaLabel()}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      {/* Modal xem tất cả lộ trình cũ */}
      <Modal
        visible={showAllTripsModal}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setShowAllTripsModal(false);
          setAllTripsSearch('');
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContainer}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Tất cả lộ trình đã đi</Text>
              <TouchableOpacity
                onPress={() => {
                  setShowAllTripsModal(false);
                  setAllTripsSearch('');
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={24} color={colors.heading} />
              </TouchableOpacity>
            </View>

            <View style={styles.modalSearchRow}>
              <Ionicons name="search-outline" size={18} color={colors.primary} style={{ marginRight: 8 }} />
              <TextInput
                style={styles.modalSearchInput}
                placeholder="Tìm theo tên chuyến đi hoặc ghi chú..."
                placeholderTextColor={colors.textMuted}
                value={allTripsSearch}
                onChangeText={setAllTripsSearch}
                returnKeyType="search"
              />
              {allTripsSearch.length > 0 && (
                <TouchableOpacity
                  onPress={() => setAllTripsSearch('')}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close-circle" size={18} color={colors.textMuted} />
                </TouchableOpacity>
              )}
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              style={{ flex: 1 }}
              bounces={false}
              overScrollMode="never"
              nestedScrollEnabled
            >
              {(() => {
                const q = allTripsSearch.trim().toLowerCase();
                const visibleTrips = trips.filter((t: any) => !t.hidden);
                const filtered = q
                  ? visibleTrips.filter((t: any) =>
                    String(t.name || '').toLowerCase().includes(q) ||
                    String(t.routeName || '').toLowerCase().includes(q) ||
                    String(t.note || '').toLowerCase().includes(q)
                  )
                  : visibleTrips;
                if (filtered.length === 0) {
                  return (
                    <View style={styles.modalEmptyWrap}>
                      <Ionicons name="search-outline" size={28} color={colors.textMuted} />
                      <Text style={styles.modalEmptyText}>
                        {q ? `Không tìm thấy chuyến đi khớp "${allTripsSearch.trim()}"` : 'Chưa có chuyến đi nào'}
                      </Text>
                    </View>
                  );
                }
                return filtered.map((t: any) => {
                  const isSelected = selectedRoute?.id === t.id;
                  return (
                    <TouchableOpacity
                      key={t.id}
                      style={[styles.modalTripItem, isSelected && styles.modalTripItemSelected]}
                      onPress={() => {
                        setShowAllTripsModal(false);
                        setAllTripsSearch('');
                        handleSelectPastTripToCreateRoute(t);
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.modalTripName}>{t.name || t.routeName}</Text>
                        <Text style={styles.modalTripMeta}>
                          {t.distanceKm || 0} km, {formatTripDate(t.startAt)}
                        </Text>
                      </View>
                      {isSelected && (
                        <Ionicons name="checkmark-circle" size={20} color={colors.primary} />
                      )}
                    </TouchableOpacity>
                  );
                });
              })()}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Custom Styled Alert Modal (ScanQR Style) */}
      <Modal
        visible={alertModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => setAlertModal((prev) => ({ ...prev, visible: false }))}
      >
        <View style={styles.customAlertBackdrop}>
          <View style={styles.customAlertBox}>
            <View
              style={[
                styles.customAlertIconCircle,
                alertModal.type === 'error' && { backgroundColor: '#FFEBEE' },
              ]}
            >
              <Ionicons
                name={alertModal.type === 'error' ? 'alert-circle' : 'information-circle'}
                size={46}
                color={alertModal.type === 'error' ? '#D32F2F' : colors.primary}
              />
            </View>

            <Text style={styles.customAlertTitle}>{alertModal.title}</Text>
            <Text selectable style={styles.customAlertMessage}>{alertModal.message}</Text>

            {alertModal.type === 'error' && (
              <TouchableOpacity
                style={[
                  styles.customAlertBtn,
                  { backgroundColor: '#F5ECE3', marginBottom: 10 },
                ]}
                onPress={() => {
                  void copyOrShareErrorReport(alertModal.title, alertModal.message);
                }}
                activeOpacity={0.85}
              >
                <Text style={[styles.customAlertBtnText, { color: colors.heading }]}>
                  Sao chép / Gửi lỗi
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[
                styles.customAlertBtn,
                alertModal.type === 'error' && { backgroundColor: '#D32F2F' },
              ]}
              onPress={() => setAlertModal((prev) => ({ ...prev, visible: false }))}
              activeOpacity={0.85}
            >
              <Text style={styles.customAlertBtnText}>Đã hiểu</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

    </SafeAreaView>
  );
};

// ─── Styles ────────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    backgroundColor: colors.background,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#F0E8E0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.heading,
  },

  scrollContent: {
    padding: 20,
  },

  // Step content
  stepHeading: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 6,
  },
  stepSub: {
    fontSize: 14,
    color: colors.textSecondary,
    marginBottom: 20,
    lineHeight: 20,
  },

  // Step 0 — Route cards
  routeCard: {
    borderRadius: 16,
    overflow: 'hidden',
    marginBottom: 14,
    height: 110,
    position: 'relative',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  routeCardActive: {
    borderColor: colors.primary,
  },
  routeCardImage: {
    ...StyleSheet.absoluteFill,
    width: '100%',
    height: '100%',
  },
  routeCardOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  routeSelectedBadge: {
    position: 'absolute',
    top: 10,
    right: 10,
    backgroundColor: '#FFF',
    borderRadius: 12,
  },
  routeCardContent: {
    position: 'absolute',
    bottom: 12,
    left: 14,
    right: 14,
  },
  routeCardName: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  routeCardMeta: { flexDirection: 'row', gap: 12 },
  routeMetaItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  routeMetaText: { fontSize: 12, color: '#EAEAEA', fontWeight: '500' },

  createRouteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1.5,
    borderColor: colors.primary,
    borderStyle: 'dashed',
    borderRadius: 14,
    paddingVertical: 14,
    marginTop: 4,
  },
  createRouteBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.primary,
  },

  // Step 1 — Form Route Summary
  routeSummaryBox: {
    width: '100%',
    backgroundColor: '#FAF5EE',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E8D0BC',
    marginBottom: 20,
    overflow: 'hidden',
  },
  routeSummaryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  routeSummaryHeaderLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginRight: 8,
  },
  routeSummaryIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#FDF0E6',
    borderWidth: 1,
    borderColor: '#E8D0BC',
    justifyContent: 'center',
    alignItems: 'center',
  },
  routeSummaryBadge: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.primary,
    letterSpacing: 0.8,
    marginBottom: 2,
  },
  routeSummaryName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.heading,
  },
  changeRouteMiniBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FDF0E6',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E8D0BC',
  },
  changeRouteMiniBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
  },
  routeSummaryDivider: {
    height: 1,
    backgroundColor: '#EFE6DE',
    marginVertical: 12,
  },
  routeSummaryStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  routeSummaryStatItem: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
  },
  routeSummaryStatVal: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.heading,
  },
  routeSummaryStatLbl: {
    fontSize: 11,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  routeSummaryStatDivider: {
    width: 1,
    height: 28,
    backgroundColor: '#E5D8CC',
  },

  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
    marginBottom: 8,
    marginTop: 4,
  },
  textInput: {
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: colors.textPrimary,
    marginBottom: 16,
  },
  textArea: {
    height: 90,
    textAlignVertical: 'top',
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 13,
    marginBottom: 16,
  },
  inputBoxText: { flex: 1, marginRight: 8, fontSize: 15, color: colors.textPrimary },
  vehicleRow: { flexDirection: 'row', gap: 10, marginBottom: 16 },
  vehicleBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
    backgroundColor: colors.card,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  vehicleBtnActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  vehicleBtnText: { fontSize: 13, fontWeight: '600', color: colors.textSecondary },
  vehicleBtnTextActive: { color: '#FFF' },

  inlineActionText: {
    fontSize: 13,
    color: colors.primary,
    fontWeight: '700',
  },
  modalSearchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 44,
    marginBottom: 12,
    overflow: 'hidden',
  },
  modalSearchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.textPrimary,
    paddingVertical: 0,
  },
  modalEmptyWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 32,
    gap: 8,
  },
  modalEmptyText: {
    fontSize: 13.5,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  coverPickerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderStyle: 'dashed',
    paddingVertical: 14,
    marginBottom: 16,
  },
  coverPickerBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.primary,
  },
  coverPreviewWrap: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    marginBottom: 16,
  },
  coverPreviewImage: {
    width: '100%',
    height: 150,
    resizeMode: 'cover',
  },
  coverPreviewActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    padding: 10,
    backgroundColor: '#FAF5EE',
  },
  coverActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  coverActionBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  coverRemoveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FFEBEE',
    borderWidth: 1,
    borderColor: '#FFCDD2',
  },
  coverRemoveBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#D32F2F',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  switchLabel: { fontSize: 15, fontWeight: '600', color: colors.textPrimary, marginBottom: 2 },
  switchDesc: { fontSize: 12, color: colors.textSecondary },

  // Step 2 — Friends
  selectedChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 16,
  },
  selectedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FDF0E6',
    borderRadius: 20,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: '#E8D0BC',
  },
  chipAvatar: { width: 20, height: 20, borderRadius: 10 },
  chipName: { fontSize: 12, fontWeight: '600', color: colors.primaryDark },

  friendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  friendRowSelected: {
    borderColor: colors.primary,
    backgroundColor: '#FDF8F4',
  },
  friendAvatar: { width: 46, height: 46, borderRadius: 23, marginRight: 12 },
  friendInfo: { flex: 1 },
  friendName: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, marginBottom: 2 },
  friendUsername: { fontSize: 12, color: colors.textSecondary },
  checkCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: colors.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkCircleActive: { backgroundColor: colors.primary, borderColor: colors.primary },

  // Step 3 — Success
  successIconWrap: { alignItems: 'center', marginBottom: 28, marginTop: 8 },
  successCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: colors.success,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
    shadowColor: colors.success,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 6,
  },
  successTitle: { fontSize: 22, fontWeight: '800', color: colors.heading, marginBottom: 4 },
  successSub: { fontSize: 14, color: colors.textSecondary },

  qrCard: {
    backgroundColor: colors.card,
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#E8D0BC',
    marginBottom: 14,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  qrCardTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.primaryDark,
    letterSpacing: 1.2,
    marginBottom: 4,
  },
  qrCardSub: {
    fontSize: 12.5,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 16,
  },
  qrWrapper: {
    padding: 12,
    backgroundColor: '#FFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#EFE6DE',
    alignItems: 'center',
    justifyContent: 'center',
  },

  inviteCard: {
    backgroundColor: colors.card,
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#E8D0BC',
    marginBottom: 14,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  inviteCardLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
    letterSpacing: 1.5,
    marginBottom: 8,
  },
  inviteCode: {
    fontSize: 18,
    fontWeight: '900',
    color: colors.heading,
    letterSpacing: 1,
    textAlign: 'center',
    marginBottom: 14,
  },

  shareRow: { flexDirection: 'row', gap: 12, marginBottom: 20 },
  shareBtn: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.primary,
    borderRadius: 14,
    paddingVertical: 13,
  },
  shareBtnText: { fontSize: 14, fontWeight: '700', color: '#FFF' },

  invitedSection: {
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  invitedTitle: { fontSize: 14, fontWeight: '700', color: colors.heading, marginBottom: 12 },
  invitedRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  invitedAvatar: { width: 36, height: 36, borderRadius: 18, marginRight: 10 },
  invitedName: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  invitedStatus: {
    backgroundColor: colors.surface,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: colors.border,
  },
  invitedStatusText: { fontSize: 11, color: colors.primaryDark, fontWeight: '600' },

  rosterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderWidth: 1.5,
    borderColor: colors.primary,
    borderRadius: 14,
  },
  rosterBtnText: { fontSize: 14, fontWeight: '700', color: colors.primary },

  // QR Modal Styles
  qrModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  qrModalBox: {
    backgroundColor: colors.card,
    borderRadius: 24,
    paddingVertical: 28,
    paddingHorizontal: 24,
    alignItems: 'center',
    width: '100%',
    maxWidth: 340,
    position: 'relative',
    overflow: 'hidden',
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
  qrModalCloseBtn: {
    position: 'absolute',
    top: 16,
    right: 16,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FAF5EE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 4,
  },
  qrModalTripName: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 20,
  },
  qrModalImageWrap: {
    padding: 16,
    backgroundColor: '#FFF',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#EFE6DE',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  qrModalCodePill: {
    backgroundColor: '#FAF5EE',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 20,
  },
  qrModalCodeText: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.heading,
    letterSpacing: 2,
    textAlign: 'center',
  },
  qrModalCopyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    width: '100%',
    paddingVertical: 13,
    borderRadius: 14,
  },
  qrModalCopyBtnText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
  },
  retryBtn: {
    marginTop: 12,
    paddingHorizontal: 18,
    paddingVertical: 8,
    backgroundColor: colors.primary,
    borderRadius: 10,
  },
  retryBtnText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },

  // Bottom bar
  bottomBar: {
    backgroundColor: colors.background,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 28 : 16,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  ctaBtn: {
    backgroundColor: colors.primary,
    minHeight: 52,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    flexDirection: 'row',
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 5,
  },
  ctaBtnDisabled: {
    backgroundColor: '#D7CCC8',
    shadowOpacity: 0,
    elevation: 0,
  },
  ctaBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
    includeFontPadding: false,
  },

  // ── Step 0: Custom Route Detail & Timeline ──
  customRouteContainer: {
    marginBottom: 10,
  },
  customRouteBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primary,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    alignSelf: 'flex-start',
    marginBottom: 10,
  },
  customRouteBadgeText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  metricStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAF5EE',
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 8,
    marginVertical: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  metricItem: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
  },
  metricVal: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.heading,
  },
  metricLbl: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  metricDivider: {
    width: 1,
    height: 30,
    backgroundColor: colors.border,
  },
  timelineSectionTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.textSecondary,
    letterSpacing: 1,
    marginBottom: 10,
  },
  timelineCard: {
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#EFE6DE',
    marginBottom: 16,
    overflow: 'hidden',
  },
  timelineRow: {
    flexDirection: 'row',
  },
  timelineLeft: {
    alignItems: 'center',
    width: 20,
    marginRight: 12,
    paddingTop: 4,
  },
  timelineDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  timelineLine: {
    flex: 1,
    width: 2,
    backgroundColor: '#E8DDD5',
    marginVertical: 4,
    minHeight: 28,
  },
  timelineContent: {
    flex: 1,
    paddingBottom: 14,
  },
  timelineRole: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 2,
  },
  timelineName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.heading,
    marginBottom: 2,
  },
  timelineAddr: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  stopHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  restTimeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FAF5EE',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#EFE6DE',
  },
  restTimeText: {
    fontSize: 11,
    color: colors.primaryDark,
    fontWeight: '600',
  },
  routeActionRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 4,
    marginBottom: 16,
  },
  editRouteBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#FAF5EE',
    borderWidth: 1.5,
    borderColor: colors.primary,
  },
  editRouteBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  changeRouteBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  changeRouteBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },

  // ── Step 0: Empty state & loading ──
  loadingBox: {
    alignItems: 'center',
    paddingVertical: 32,
    gap: 10,
  },
  loadingText: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  emptyBox: {
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 18,
    padding: 28,
    borderWidth: 1.5,
    borderColor: '#EFE6DE',
    marginVertical: 16,
  },
  emptyIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#FAF5EE',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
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
    lineHeight: 19,
  },
  seeMoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 13,
    backgroundColor: '#FAF5EE',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#EFE6DE',
    marginBottom: 12,
  },
  seeMoreBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },

  // ── Modal All Trips ──
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalContainer: {
    backgroundColor: '#FFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    height: '82%',
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F0E8E0',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.heading,
  },
  modalTripItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#EFE6DE',
    marginBottom: 8,
    backgroundColor: '#FAF5EE',
  },
  modalTripItemSelected: {
    borderColor: colors.primary,
    backgroundColor: '#FDF0E6',
  },
  modalTripName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.heading,
    marginBottom: 3,
  },
  modalTripMeta: {
    fontSize: 12,
    color: colors.textSecondary,
  },

  // ── Custom Alert Modal (ScanQR Style) ──
  customAlertBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  customAlertBox: {
    backgroundColor: colors.card,
    borderRadius: 22,
    paddingVertical: 28,
    paddingHorizontal: 24,
    alignItems: 'center',
    width: '100%',
    maxWidth: 340,
    overflow: 'hidden',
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
  customAlertIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#FDF1E8',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  customAlertTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: colors.heading,
    textAlign: 'center',
    marginBottom: 8,
  },
  customAlertMessage: {
    fontSize: 15,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 24,
  },
  customAlertBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  customAlertBtnText: {
    color: '#FFF',
    fontSize: 15.5,
    fontWeight: '700',
  },
  stayCustomInputRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 10,
  },
  stayInputCard: {
    flex: 1,
    backgroundColor: '#FFF',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: colors.border,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  stayCardLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  stayStepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stayStepperBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FAF5EE',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stayNumberInput: {
    minWidth: 44,
    height: 34,
    borderRadius: 8,
    backgroundColor: '#FAF5EE',
    borderWidth: 1,
    borderColor: colors.border,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '700',
    color: colors.heading,
    paddingHorizontal: 4,
    paddingVertical: 0,
  },
  stayQuickRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 16,
  },
  stayChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: colors.border,
  },
  stayChipActive: {
    backgroundColor: '#FAF5EE',
    borderColor: colors.primary,
  },
  stayChipText: {
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  stayChipTextActive: {
    color: colors.primary,
    fontWeight: '700',
  },
});

export default CreateTripScreen;
