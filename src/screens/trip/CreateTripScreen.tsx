/**
 * CreateTripScreen.tsx
 *
 * Flow tạo trip (mock data — chờ backend):
 *
 * [step 1] Chọn route (tên + ảnh minh hoạ)
 * [step 2] Thiết lập chuyến (thời gian, phương tiện, ghi chú, public/private)
 * [step 3] Chọn bạn bè từ danh sách friend mock
 * [step 4] Xác nhận → hiện invite link + QR code mock
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  Switch,
  TextInput,
  Platform,
  StatusBar,
  Alert,
  ActivityIndicator,
  Modal,
  BackHandler,
  Share,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { CreateTripScreenNavigationProp } from '../../types/navigation';
import { useTripStore } from '../../store/useTripStore';
import QRCode from 'react-native-qrcode-svg';
import * as ImagePicker from 'expo-image-picker';
import friendService, { FriendItem } from '../../services/api/friendService';
import planningService from '../../services/api/planningService';
import tripService, { generateUUID } from '../../services/api/tripService';
import goongMapService from '../../services/api/goongMapService';
import { useAuthStore } from '../../store/useAuthStore';
import { getTripErrorMessage, isIdempotencyConflictError } from '../../utils/tripError';
import { runtimeTripRouteCache } from '../../services/storage/runtimeCache';
import CustomDateTimePickerModal from '../../components/common/CustomDateTimePickerModal';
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

import Svg, { Path, Circle } from 'react-native-svg';

const VEHICLES = ['Xe máy'] as const;

// Huy chương gói: Dây đeo màu nâu app (#CD8554) của nút '+', đĩa bên dưới phân biệt màu Bronze/Silver/Gold
const MedalBadge = ({ tier }: { tier: 'bronze' | 'silver' | 'gold' }) => {
  const ribbonColor = '#CD8554'; // Màu nâu app chuẩn
  const medalColor = tier === 'gold' ? '#FFD700' : tier === 'silver' ? '#D1D5DB' : '#CD7F32';
  const strokeColor = tier === 'gold' ? '#D97706' : tier === 'silver' ? '#9CA3AF' : '#92400E';

  return (
    <View style={{ width: 34, height: 40, alignItems: 'center', justifyContent: 'center', marginBottom: 4 }}>
      <Svg width="30" height="36" viewBox="0 0 30 36" fill="none">
        {/* Dây đeo huy chương màu nâu app (#CD8554) */}
        <Path d="M6 2 L15 16 L11 16 L3 2 Z" fill={ribbonColor} />
        <Path d="M24 2 L15 16 L19 16 L27 2 Z" fill={ribbonColor} />
        <Path d="M11 13 L15 19 L19 13 Z" fill="#A85A32" />

        {/* Đĩa huy chương bên dưới phân biệt màu sắc */}
        <Circle cx="15" cy="24" r="10" fill={medalColor} stroke={strokeColor} strokeWidth="1.5" />
        <Circle cx="15" cy="24" r="7.5" fill="none" stroke="rgba(255,255,255,0.6)" strokeWidth="1" />
        <Path
          d="M15 19.8 L16.3 22.8 L19.5 23.2 L17.2 25.4 L17.8 28.5 L15 27 L12.2 28.5 L12.8 25.4 L10.5 23.2 L13.7 22.8 Z"
          fill="#FFFFFF"
        />
      </Svg>
    </View>
  );
};

// Trip type — backend hiện chỉ hỗ trợ Bronze (tối đa 15 người)
const TRIP_TYPES = [
  { key: 'bronze', label: 'Bronze', desc: 'Tối đa 15 người', enabled: true },
  { key: 'silver', label: 'Silver', desc: 'Sắp ra mắt', enabled: false },
  { key: 'gold', label: 'Gold', desc: 'Sắp ra mắt', enabled: false },
] as const;
type TripTypeKey = 'bronze';
const BRONZE_MAX_MEMBERS = 15;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

  // Navigation state
  const [step, setStep] = useState(0); // 0-3

  // Step 0 state: selected route (hoặc customRoute từ bản đồ)
  const [selectedRoute, setSelectedRoute] = useState<any | null>(null);

  // Trips từ Supabase DB thông qua useTripStore
  const trips = useTripStore((s: any) => s.trips);
  const fetchTrips = useTripStore((s: any) => s.fetchTrips);
  const tripsLoading = useTripStore((s: any) => s.loading);
  const [showAllTripsModal, setShowAllTripsModal] = useState(false);

  useEffect(() => {
    fetchTrips();
  }, []);

  // Lắng nghe lộ trình vừa tạo từ CreateRouteScreen
  useEffect(() => {
    if (route.params?.customRoute) {
      const cr = route.params.customRoute;
      setSelectedRoute({ ...cr, isCustomRoute: true, isPastTrip: false });
      if (route.params?.initialTripName) {
        setTripName(route.params.initialTripName);
      } else if (!tripName) {
        setTripName(cr.name);
      }
      if (Array.isArray(route.params?.initialMembers) && route.params.initialMembers.length > 0) {
        const memberIds = route.params.initialMembers
          .map((m: any) => m.userId || m.id)
          .filter((id: string) => !!id);
        if (memberIds.length > 0) {
          setSelectedFriends((prev) => Array.from(new Set([...prev, ...memberIds])));
        }
      }
      setStep(0); // Luôn ở Bước 1 (Step 0) để hiển thị toàn bộ tóm tắt lộ trình vừa tạo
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
  const [note, setNote] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [tripType] = useState<TripTypeKey>('bronze');
  const [coverPhoto, setCoverPhoto] = useState<{ uri: string; mimeType?: string } | null>(null);
  const currentUserId = useAuthStore((s) => s.user?.id);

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
        });
      }
    } catch {
      Alert.alert('Thông báo', 'Không thể mở thư viện ảnh lúc này.');
    }
  };

  // Chặn nút back cứng trên Android ở Bước 4 sau khi tạo trip xong
  useEffect(() => {
    if (step === 3) {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        (navigation as any).navigate('Home');
        return true;
      });
      return () => sub.remove();
    }
  }, [step, navigation]);

  // Chọn từ chuyến đi cũ đã đi -> tải graph thực tế từ Backend rồi dẫn tới Bước 1 CreateRoute
  const handleSelectPastTripToCreateRoute = async (t: any) => {
    let originDetail = null;
    let destDetail = null;
    let stopWaypoints: any[] = [];

    let graphStops: any[] = [];
    if (Array.isArray(t.waypoints) && t.waypoints.length >= 2) {
      graphStops = t.waypoints;
    } else if (t.id) {
      try {
        const graph = await tripService.getTripGraph(t.id);
        const mainStops = graph?.branches?.[0]?.stops;
        if (Array.isArray(mainStops) && mainStops.length >= 2) {
          graphStops = mainStops.map((s) => ({
            id: s.destinationId,
            name: s.name,
            lat: s.lat,
            lng: s.lng,
            stayMinutes: s.stayOverTime || 15,
          }));
        }
      } catch {
        // Fallback below
      }
    }

    if (graphStops.length >= 2) {
      originDetail = {
        place_id: graphStops[0].place_id || graphStops[0].id || 'origin_' + t.id,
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
        name: graphStops[graphStops.length - 1].name || 'Điểm đến',
        address: graphStops[graphStops.length - 1].name || '',
        lat: graphStops[graphStops.length - 1].lat,
        lng: graphStops[graphStops.length - 1].lng,
      };
      if (graphStops.length > 2) {
        stopWaypoints = graphStops.slice(1, -1).map((w: any, idx: number) => ({
          place_id: w.place_id || w.id || `stop_${idx}`,
          name: w.name || `Trạm dừng ${idx + 1}`,
          address: w.name || '',
          lat: w.lat,
          lng: w.lng,
          stayMinutes: w.stayMinutes || 15,
        }));
      }
    } else {
      originDetail = undefined;
      destDetail = undefined;
    }

    if (Array.isArray(t.stops) && t.stops.length > 0 && stopWaypoints.length === 0) {
      stopWaypoints = t.stops
        .filter((s: any) => typeof s.lat === 'number' && typeof s.lng === 'number' && (s.lat !== 0 || s.lng !== 0))
        .map((s: any, idx: number) => ({
          place_id: s.placeId || s.id || `stop_${idx}`,
          name: s.name || `Trạm dừng ${idx + 1}`,
          address: s.address || '',
          lat: s.lat,
          lng: s.lng,
          stayMinutes: s.stayMinutes || 15,
        }));
    }

    setShowAllTripsModal(false);
    if (!tripName) {
      setTripName(t.name || t.routeName);
    }

    // Điều hướng tới bước 1 create route để người dùng xem trước và có thể đảo chiều
    (navigation as any).navigate('CreateRoute', {
      initialOrigin: originDetail,
      initialDestination: destDetail,
      initialStops: stopWaypoints,
      initialTripName: t.name || t.routeName,
    });
  };

  const formatDepartureDisplay = (d: Date) => {
    const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
    const dayName = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'][d.getDay()];
    return `${pad(d.getHours())}:${pad(d.getMinutes())} — ${dayName}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  };

  // Step 2 state (Mời bạn bè)
  const [selectedFriends, setSelectedFriends] = useState<string[]>([]);
  const [searchFriend, setSearchFriend] = useState('');
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [friendError, setFriendError] = useState<string | null>(null);

  // Step 3 result (Hoàn tất + QR Code)
  const [createdInviteCode, setCreatedInviteCode] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const currentTripId = useTripStore((s: any) => s.currentTripId);
  const createTrip = useTripStore((s: any) => s.createTrip);
  const wizardIdempotencyKeyRef = React.useRef(generateUUID());

  const loadFriends = async () => {
    setLoadingFriends(true);
    setFriendError(null);
    try {
      const res = await friendService.getFriends();
      setFriends(res.friends || []);
    } catch {
      setFriendError('Không thể tải danh sách bạn bè.');
    } finally {
      setLoadingFriends(false);
    }
  };

  useEffect(() => {
    loadFriends();
  }, []);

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

  const handleCreate = async () => {
    if (!selectedRoute) return;

    const acceptedFriendIds = new Set(friends.map((f) => f.userId));
    const validInvitedIds = Array.from(
      new Set(
        selectedFriends.filter(
          (id) =>
            UUID_REGEX.test(id) &&
            id !== currentUserId &&
            (acceptedFriendIds.size === 0 || acceptedFriendIds.has(id))
        )
      )
    );

    if (validInvitedIds.length === 0) {
      setAlertModal({
        visible: true,
        type: 'notice',
        title: 'Chưa chọn bạn bè hợp lệ',
        message:
          'Chuyến đi cần có ít nhất 1 bạn bè đã kết bạn cùng tham gia. Vui lòng chọn ít nhất 1 bạn từ danh sách.',
      });
      return;
    }

    if (validInvitedIds.length > BRONZE_MAX_MEMBERS - 1) {
      setAlertModal({
        visible: true,
        type: 'notice',
        title: 'Vượt quá giới hạn thành viên',
        message: `Hạng Bronze hỗ trợ tối đa ${BRONZE_MAX_MEMBERS} thành viên (bao gồm Trưởng đoàn). Vui lòng chọn tối đa ${BRONZE_MAX_MEMBERS - 1} bạn bè.`,
      });
      return;
    }

    setIsCreating(true);
    try {
      const realDist = selectedRoute.distanceM
        ? Math.round((selectedRoute.distanceM / 1000) * 10) / 10
        : (parseFloat(selectedRoute.distance) || selectedRoute.distanceKm || 0);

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
            let placeId = String(wp.place_id || wp.id || '').trim();
            const isSynthetic =
              !placeId ||
              placeId.startsWith('origin_') ||
              placeId.startsWith('dest_') ||
              placeId.startsWith('stop_') ||
              placeId.startsWith('loc_') ||
              placeId.startsWith('pin_');
            if (isSynthetic && wp.name) {
              const preds = await goongMapService.searchPlaces(wp.name);
              if (preds.length > 0) {
                placeId = preds[0].place_id;
              }
            }
            if (placeId) {
              resolvedPlaceIds.push(placeId);
              const loc = await planningService.ensureLocation(placeId);
              if (loc.locationId) {
                locationIds.push(loc.locationId);
              }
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
        name: tripName.trim() || selectedRoute.name,
        routeId: selectedRoute.id,
        routeName: selectedRoute.name,
        distanceKm: realDist,
        startAt: departureDate.toISOString(),
        durationDays: stayDays,
        vehicle: vehicle as any,
        tripType: 'bronze' as const,
        maxMembers: BRONZE_MAX_MEMBERS,
        isPublic,
        note: finalNote,
        invitedUserIds: validInvitedIds,
        ...(mainBranchToSend ? { mainBranch: mainBranchToSend } : {}),
      };
      const trip = await createTrip(payload);
      wizardIdempotencyKeyRef.current = generateUUID();

      // Tải ảnh bìa lên Backend nếu người dùng đã chọn ảnh từ thư viện
      if (trip?.id && coverPhoto?.uri) {
        try {
          await tripService.uploadTripImage(
            trip.id,
            coverPhoto.uri,
            coverPhoto.mimeType || 'image/jpeg'
          );
          fetchTrips();
        } catch (uploadErr) {
          Alert.alert(
            'Lưu ý ảnh bìa',
            getTripErrorMessage(
              uploadErr,
              'Chuyến đi đã được tạo nhưng chưa thể tải ảnh bìa lên. Bạn có thể cập nhật lại trong Chi tiết chuyến đi.'
            )
          );
        }
      }

      // Đồng bộ custom name / stayOverTime khi tạo kèm mainBranch hoặc fallback sang setTripGraph
      if (trip?.id && selectedRoute && wpsToSave.length >= 2) {
        try {
          let graphSaved = false;
          if (mainBranchToSend) {
            graphSaved = true;
            const needsCustomization = wpsToSave.some(
              (wp) => (wp.stayMinutes && wp.stayMinutes > 0) || !!wp.name
            );
            if (needsCustomization) {
              const graph = await tripService.getTripGraph(trip.id);
              const createdStops = graph?.branches?.[0]?.stops || [];
              for (let i = 0; i < Math.min(createdStops.length, wpsToSave.length); i++) {
                const wp = wpsToSave[i];
                const st = createdStops[i];
                const stayMin = Number(wp.stayMinutes || 0);
                const desiredName = (wp.name || '').trim();
                if (st?.destinationId && (stayMin > 0 || (desiredName && desiredName !== st.name))) {
                  await planningService.patchDestination(st.destinationId, {
                    ...(desiredName ? { name: desiredName } : {}),
                    ...(stayMin > 0 ? { stayOverTime: stayMin } : {}),
                  });
                }
              }
            }
          } else {
            const destIds: string[] = [];
            for (let i = 0; i < wpsToSave.length; i++) {
              const wp = wpsToSave[i];
              let placeId = resolvedPlaceIds[i] || String(wp.place_id || wp.id || '').trim();
              const isSynthetic =
                !placeId ||
                placeId.startsWith('origin_') ||
                placeId.startsWith('dest_') ||
                placeId.startsWith('stop_') ||
                placeId.startsWith('loc_') ||
                placeId.startsWith('pin_');
              if (isSynthetic && wp.name) {
                const preds = await goongMapService.searchPlaces(wp.name);
                if (preds.length > 0) {
                  placeId = preds[0].place_id;
                }
              }
              if (placeId) {
                const loc = await planningService.ensureLocation(placeId);
                const forked = await planningService.forkLocation(loc.locationId, {
                  name: wp.name || 'Điểm dừng',
                  stayOverTime: wp.stayMinutes || 0,
                });
                destIds.push(forked.destinationId);
              }
            }
            if (destIds.length >= 2) {
              await tripService.setTripGraph(trip.id, [destIds], [false]);
              await tripService.computeStoredTravels(trip.id);
              graphSaved = true;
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
        } catch (graphErr: unknown) {
          Alert.alert(
            'Lưu ý lộ trình',
            getTripErrorMessage(
              graphErr,
              'Chuyến đi đã được tạo nhưng chưa thể lưu lộ trình lên máy chủ. Bạn có thể mở Chi tiết chuyến đi để thiết lập lại.'
            )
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
              <Text style={styles.metricVal}>{cr.distance}</Text>
              <Text style={styles.metricLbl}>Quãng đường</Text>
            </View>
            <View style={styles.metricDivider} />
            <View style={styles.metricItem}>
              <Ionicons name="time-outline" size={18} color={colors.primary} />
              <Text style={styles.metricVal}>{cr.duration}</Text>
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
              <View key={s.place_id || idx} style={styles.timelineRow}>
                <View style={styles.timelineLeft}>
                  <View style={[styles.timelineDot, { backgroundColor: colors.primary }]} />
                  <View style={styles.timelineLine} />
                </View>
                <View style={styles.timelineContent}>
                  <View style={styles.stopHeaderRow}>
                    <Text style={[styles.timelineRole, { color: colors.primary }]}>Trạm {idx + 1}</Text>
                    <View style={styles.restTimeBadge}>
                      <Ionicons name="time-outline" size={11} color={colors.primaryDark} />
                      <Text style={styles.restTimeText}>Nghỉ {s.stayMinutes || 15} phút</Text>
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
                <View style={[styles.timelineDot, { backgroundColor: '#FF5252' }]} />
              </View>
              <View style={styles.timelineContent}>
                <Text style={[styles.timelineRole, { color: '#FF5252' }]}>Điểm đến</Text>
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
          <View style={styles.loadingBox}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={styles.loadingText}>Đang tải lộ trình từ hệ thống...</Text>
          </View>
        ) : trips.length === 0 ? (
          <View style={styles.emptyBox}>
            <View style={styles.emptyIconCircle}>
              <Ionicons name="map-outline" size={36} color={colors.primary} />
            </View>
            <Text style={styles.emptyTitle}>Chưa có lộ trình nào đã đi</Text>
            <Text style={styles.emptySub}>
              Bạn chưa có chuyến đi nào được lưu lại. Hãy bấm nút dưới đây để tạo lộ trình mới trên bản đồ!
            </Text>
          </View>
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
                  <Image
                    source={{
                      uri: 'https://images.unsplash.com/photo-1558981806-ec527fa84c39?q=80&w=600',
                    }}
                    style={styles.routeCardImage}
                  />
                  <View style={styles.routeCardOverlay} />
                  {isSelected && (
                    <View style={styles.routeSelectedBadge}>
                      <Ionicons name="checkmark-circle" size={22} color={colors.primary} />
                    </View>
                  )}
                  <View style={styles.routeCardContent}>
                    <Text style={styles.routeCardName}>{t.name || t.routeName}</Text>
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
          onPress={() => navigation.navigate('CreateRoute')}
        >
          <Feather name="plus" size={18} color={colors.primary} />
          <Text style={styles.createRouteBtnText} numberOfLines={1} allowFontScaling={false}>
            Tạo lộ trình mới trên bản đồ
          </Text>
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
        : '30 phút');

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
                <Text style={styles.routeSummaryStatVal}>
                  {selectedRoute.distance || `${selectedRoute.distanceKm || 0} km`}
                </Text>
                <Text style={styles.routeSummaryStatLbl}>Quãng đường</Text>
              </View>

              <View style={styles.routeSummaryStatDivider} />

              {/* Thời gian */}
              <View style={styles.routeSummaryStatItem}>
                <Ionicons name="time-outline" size={16} color={colors.primary} />
                <Text style={styles.routeSummaryStatVal}>{durationText}</Text>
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
                <Text style={styles.routeSummaryStatVal}>{stopsCount} trạm</Text>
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
          placeholderTextColor={colors.border}
          value={tripName}
          onChangeText={setTripName}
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
          <Text style={styles.inputBoxText}>{formatDepartureDisplay(departureDate)}</Text>
          <Ionicons name="calendar-outline" size={18} color={colors.primary} />
        </TouchableOpacity>

        <CustomDateTimePickerModal
          visible={showDatePicker}
          initialDate={departureDate}
          onClose={() => setShowDatePicker(false)}
          onConfirm={(selectedDate) => {
            setDepartureDate(selectedDate);
            setShowDatePicker(false);
          }}
        />

        {/* Thời gian ở lại: Cho phép nhập số ngày và số đêm */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, marginBottom: 8 }}>
          <Text style={[styles.fieldLabel, { marginTop: 0, marginBottom: 0 }]}>Thời gian ở lại điểm đến</Text>
          <Text style={{ fontSize: 13, color: colors.primary, fontWeight: '700' }}>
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
                onPress={() => setStayDays(Math.max(1, stayDays - 1))}
                activeOpacity={0.7}
              >
                <Ionicons name="remove" size={16} color={colors.heading} />
              </TouchableOpacity>
              <TextInput
                style={styles.stayNumberInput}
                keyboardType="numeric"
                value={String(stayDays)}
                onChangeText={(val) => {
                  const n = parseInt(val.replace(/[^0-9]/g, ''), 10);
                  setStayDays(isNaN(n) ? 1 : Math.max(1, Math.min(60, n)));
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
                value={String(stayNights)}
                onChangeText={(val) => {
                  const n = parseInt(val.replace(/[^0-9]/g, ''), 10);
                  setStayNights(isNaN(n) ? 0 : Math.max(0, Math.min(60, n)));
                }}
              />
              <TouchableOpacity
                style={styles.stayStepperBtn}
                onPress={() => setStayNights(Math.min(60, stayNights + 1))}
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

        {/* Loại trip (backend hiện chỉ hỗ trợ Bronze — tối đa 15 thành viên) */}
        <Text style={styles.fieldLabel}>Loại chuyến đi</Text>
        <View style={styles.tripTypeRow}>
          {TRIP_TYPES.map((t) => {
            const isActive = t.enabled && tripType === t.key;
            return (
              <TouchableOpacity
                key={t.key}
                style={[
                  styles.tripTypeBtn,
                  isActive && styles.tripTypeBtnActive,
                  !t.enabled && styles.tripTypeBtnDisabled,
                ]}
                disabled={!t.enabled}
                activeOpacity={t.enabled ? 0.8 : 1}
              >
                <MedalBadge tier={t.key} />
                <Text
                  style={[
                    styles.tripTypeLabel,
                    isActive && styles.tripTypeLabelActive,
                    !t.enabled && styles.tripTypeLabelDisabled,
                  ]}
                >
                  {t.label}
                </Text>
                <Text
                  style={[
                    styles.tripTypeDesc,
                    isActive && { color: '#FFF' },
                    !t.enabled && styles.tripTypeDescDisabled,
                  ]}
                >
                  {t.desc}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Ảnh bìa chuyến đi (tuỳ chọn — tải lên Backend ngay sau khi tạo chuyến) */}
        <Text style={styles.fieldLabel}>Ảnh bìa chuyến đi (tuỳ chọn)</Text>
        {coverPhoto ? (
          <View style={styles.coverPreviewWrap}>
            <Image source={{ uri: coverPhoto.uri }} style={styles.coverPreviewImage} />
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
          placeholderTextColor={colors.border}
          multiline
          value={note}
          onChangeText={setNote}
        />

        {/* Public / Private */}
        <View style={styles.switchRow}>
          <View style={{ flex: 1, paddingRight: 16 }}>
            <Text style={styles.switchLabel}>Hiển thị công khai</Text>
            <Text style={styles.switchDesc}>Những người có thể thấy được nhóm của bạn ở trên cộng đồng</Text>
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
    const filteredFriends = friends.filter((f) =>
      f.username.toLowerCase().includes(searchFriend.toLowerCase())
    );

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
            placeholderTextColor={colors.border}
            value={searchFriend}
            onChangeText={setSearchFriend}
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
              const f = friends.find((fr) => fr.userId === id);
              if (!f) return null;
              const avatarUri = f.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(f.username)}&background=CD8554&color=fff`;
              return (
                <TouchableOpacity
                  key={id}
                  style={styles.selectedChip}
                  onPress={() => toggleFriend(id)}
                >
                  <Image source={{ uri: avatarUri }} style={styles.chipAvatar} />
                  <Text style={styles.chipName}>@{f.username}</Text>
                  <Ionicons name="close" size={12} color={colors.textSecondary} />
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {/* Danh sách bạn bè */}
        {loadingFriends ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={styles.loadingText}>Đang tải danh sách bạn bè...</Text>
          </View>
        ) : friendError ? (
          <View style={styles.emptyBox}>
            <Ionicons name="alert-circle-outline" size={36} color={colors.primary} />
            <Text style={styles.emptyTitle}>Lỗi tải bạn bè</Text>
            <Text style={styles.emptySub}>{friendError}</Text>
            <TouchableOpacity style={styles.retryBtn} onPress={loadFriends}>
              <Text style={styles.retryBtnText}>Thử lại</Text>
            </TouchableOpacity>
          </View>
        ) : friends.length === 0 ? (
          <View style={styles.emptyBox}>
            <View style={styles.emptyIconCircle}>
              <Ionicons name="people-outline" size={36} color={colors.primary} />
            </View>
            <Text style={styles.emptyTitle}>Chưa có bạn bè nào</Text>
            <Text style={styles.emptySub}>
              Bạn chưa kết bạn với ai trong hệ thống. Hãy kết bạn trước để có thể tạo chuyến đi nhóm nhé!
            </Text>
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={() => navigation.navigate('Friends', { initialTab: 'search' })}
              activeOpacity={0.85}
            >
              <Text style={styles.retryBtnText}>Tìm & kết bạn ngay</Text>
            </TouchableOpacity>
          </View>
        ) : filteredFriends.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>Không tìm thấy kết quả</Text>
            <Text style={styles.emptySub}>Không có bạn bè nào khớp với từ khóa "{searchFriend}".</Text>
          </View>
        ) : (
          filteredFriends.map((friend) => {
            const selected = selectedFriends.includes(friend.userId);
            const avatarUri = friend.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(friend.username)}&background=CD8554&color=fff`;
            return (
              <TouchableOpacity
                key={friend.userId}
                style={[styles.friendRow, selected && styles.friendRowSelected]}
                activeOpacity={0.75}
                onPress={() => toggleFriend(friend.userId)}
              >
                <Image source={{ uri: avatarUri }} style={styles.friendAvatar} />
                <View style={styles.friendInfo}>
                  <Text style={styles.friendName}>@{friend.username}</Text>
                  <Text style={styles.friendUsername}>Bạn bè</Text>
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
          <Text style={styles.successTitle}>Tạo chuyến đi thành công!</Text>
          <Text style={styles.successSub}>
            {selectedRoute?.name ?? 'Chuyến đi'} · {selectedRoute?.distance}
          </Text>
        </View>

        {/* QR Code & Invite Code Preview (chỉ hiển thị khi đã lấy được mã mời từ Backend) */}
        {createdInviteCode ? (
          <>
            <View style={styles.qrCard}>
              <Text style={styles.qrCardTitle}>Mã QR chuyến đi</Text>
              <Text style={styles.qrCardSub}>Bạn bè có thể quét mã này từ camera để tham gia ngay</Text>
              <View style={styles.qrWrapper}>
                <QRCode
                  value={qrPayload}
                  size={160}
                  color={colors.heading}
                  backgroundColor="#FFF"
                />
              </View>
            </View>

            <View style={styles.inviteCard}>
              <Text style={styles.inviteCardLabel}>Mã mời</Text>
              <Text style={styles.inviteCode} selectable>{createdInviteCode}</Text>
              <TouchableOpacity
                style={styles.copyBtn}
                onPress={() => {
                  Share.share({
                    message: createdInviteCode,
                    title: 'Mã mời chuyến đi Road2D',
                  }).catch(() => {});
                }}
              >
                <Feather name="copy" size={16} color={colors.primary} />
                <Text style={styles.copyBtnText}>Sao chép & Chia sẻ mã</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.shareRow}>
              <TouchableOpacity
                style={styles.shareBtn}
                onPress={() => {
                  Share.share({
                    message: `Tham gia chuyến đi "${tripName || selectedRoute?.name}" cùng mình trên Road2D!\nMã mời: ${createdInviteCode}\nLink: road2d://join/${createdInviteCode}`,
                  }).catch(() => {});
                }}
              >
                <Feather name="share-2" size={18} color="#FFF" />
                <Text style={styles.shareBtnText}>Chia sẻ link</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.shareBtn, { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.primary }]}
                onPress={() => setShowQrModal(true)}
              >
                <MaterialCommunityIcons name="qrcode" size={18} color={colors.primary} />
                <Text style={[styles.shareBtnText, { color: colors.primary }]}>Xem QR lớn</Text>
              </TouchableOpacity>
            </View>
          </>
        ) : null}

        {/* Invited members */}
        {invitedFriends.length > 0 && (
          <View style={styles.invitedSection}>
            <Text style={styles.invitedTitle}>Đã mời ({invitedFriends.length} người)</Text>
            {invitedFriends.map((f) => {
              const avatarUri = f.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(f.username)}&background=CD8554&color=fff`;
              return (
                <View key={f.userId} style={styles.invitedRow}>
                  <Image source={{ uri: avatarUri }} style={styles.invitedAvatar} />
                  <Text style={styles.invitedName}>@{f.username}</Text>
                  <View style={styles.invitedStatus}>
                    <Text style={styles.invitedStatusText}>Đang chờ xác nhận</Text>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {/* Xem chi tiết chuyến đi */}
        <TouchableOpacity
          style={[styles.rosterBtn, { backgroundColor: colors.primary, borderColor: colors.primary, marginBottom: 10 }]}
          onPress={() => {
            if (currentTripId) {
              navigation.replace('TripDetails', { tripId: currentTripId });
            } else {
              navigation.navigate('Home');
            }
          }}
        >
          <Text style={[styles.rosterBtnText, { color: '#FFF' }]}>Xem chi tiết chuyến đi</Text>
          <Feather name="arrow-right" size={16} color="#FFF" />
        </TouchableOpacity>

        {/* Go to team roster */}
        <TouchableOpacity
          style={styles.rosterBtn}
          onPress={() => {
            if (currentTripId) {
              navigation.replace('TeamRoster', { tripId: currentTripId });
            } else {
              navigation.navigate('Home');
            }
          }}
        >
          <Text style={styles.rosterBtnText}>Xem danh sách thành viên</Text>
          <Feather name="users" size={16} color={colors.primary} />
        </TouchableOpacity>

        {/* Return Home */}
        <TouchableOpacity
          style={[styles.rosterBtn, { backgroundColor: 'transparent', borderColor: 'transparent', marginTop: 4 }]}
          onPress={() => navigation.navigate('Home')}
        >
          <Text style={[styles.rosterBtnText, { color: colors.textSecondary }]}>Về trang chủ</Text>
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

              <Text style={styles.qrModalTitle}>Mã QR Chuyến Đi</Text>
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
                <Text style={styles.qrModalCodeText}>{createdInviteCode}</Text>
              </View>

              <TouchableOpacity
                style={styles.qrModalCopyBtn}
                onPress={() => {
                  Share.share({
                    message: createdInviteCode,
                    title: 'Mã mời chuyến đi Road2D',
                  }).catch(() => {});
                }}
              >
                <Feather name="copy" size={16} color="#FFF" style={{ marginRight: 6 }} />
                <Text style={styles.qrModalCopyBtnText}>Sao chép & Chia sẻ mã mời</Text>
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
    return 'Về trang chủ';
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
    if (step === 3) { navigation.navigate('Home'); return; }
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

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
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

      {/* Modal xem tất cả lộ trình cũ */}
      <Modal visible={showAllTripsModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContainer}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Tất cả lộ trình đã đi</Text>
              <TouchableOpacity
                onPress={() => setShowAllTripsModal(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={24} color={colors.heading} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 450 }}>
              {trips.map((t: any) => {
                const isSelected = selectedRoute?.id === t.id;
                return (
                  <TouchableOpacity
                    key={t.id}
                    style={[styles.modalTripItem, isSelected && styles.modalTripItemSelected]}
                    onPress={() => {
                      setShowAllTripsModal(false);
                      handleSelectPastTripToCreateRoute(t);
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.modalTripName}>{t.name || t.routeName}</Text>
                      <Text style={styles.modalTripMeta}>
                        {t.distanceKm || 0} km · {formatTripDate(t.startAt)}
                      </Text>
                    </View>
                    {isSelected && (
                      <Ionicons name="checkmark-circle" size={20} color={colors.primary} />
                    )}
                  </TouchableOpacity>
                );
              })}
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
            <Text style={styles.customAlertMessage}>{alertModal.message}</Text>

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
  inputBoxText: { fontSize: 15, color: colors.textPrimary },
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

  // Trip type
  tripTypeRow: { flexDirection: 'row', gap: 10, marginBottom: 16 },
  tripTypeBtn: {
    flex: 1, alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 14, borderWidth: 1.5, borderColor: colors.border,
    paddingVertical: 12, paddingHorizontal: 6,
  },
  tripTypeBtnActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  tripTypeBtnDisabled: { opacity: 0.45, backgroundColor: '#F5EFE9' },
  tripTypeLabel: { fontSize: 13, fontWeight: '700', color: colors.textPrimary, marginBottom: 2 },
  tripTypeLabelActive: { color: '#FFF' },
  tripTypeLabelDisabled: { color: colors.textSecondary },
  tripTypeDesc: { fontSize: 10, color: colors.textSecondary, textAlign: 'center' },
  tripTypeDescDisabled: { color: '#8D7B71', fontStyle: 'italic' },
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
    fontSize: 36,
    fontWeight: '900',
    color: colors.heading,
    letterSpacing: 4,
    marginBottom: 14,
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  copyBtnText: { fontSize: 13, fontWeight: '600', color: colors.primary },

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
  },
  invitedTitle: { fontSize: 14, fontWeight: '700', color: colors.heading, marginBottom: 12 },
  invitedRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  invitedAvatar: { width: 36, height: 36, borderRadius: 18, marginRight: 10 },
  invitedName: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  invitedStatus: {
    backgroundColor: '#FFF8E6',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: '#FFE082',
  },
  invitedStatusText: { fontSize: 11, color: '#A07800', fontWeight: '600' },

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
    maxHeight: '80%',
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
