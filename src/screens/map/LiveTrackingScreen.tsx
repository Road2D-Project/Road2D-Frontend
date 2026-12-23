import React, { useRef, useState, useCallback, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  Platform,
  StatusBar,
  Alert,
  Animated,
  AppState,
  BackHandler,
  PanResponder,
  ScrollView,
  Dimensions,
  Modal,
  ActivityIndicator,
  Linking,
  Share,
  Keyboard,
  KeyboardAvoidingView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { Ionicons, MaterialCommunityIcons, Feather } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import * as Location from 'expo-location';
import * as Battery from 'expo-battery';
import * as Network from 'expo-network';
import {
  runtimeTripBranchesCache,
  getCachedRouteData,
} from '../../services/storage/runtimeCache';
import { goongMapService, PlacePrediction, decodePolyline } from '../../services/api/goongMapService';
import { isLeaderRole, isSameId } from '../../utils/idUtils';
import { Avatar } from '../../components/ui/Avatar';
import chatService from '../../services/api/chatService';
import { BRANCH_PALETTES } from '../trip/CreateBranchScreen';
import { showToast } from '../../store/useToastStore';

import {
  STATUS_COLORS,
  type TrackingMember,
  type MemberStatus,
} from '../../types/tracking';
import { useTripStore } from '../../store/useTripStore';
import { useAuthStore } from '../../store/useAuthStore';
import tripService from '../../services/api/tripService';
import authService from '../../services/api/authService';
import tokenStorage from '../../services/storage/tokenStorage';
import { API_BASE_URL } from '../../config/env';
import { colors } from '../../theme/colors';
import { getTripErrorMessage, showTripErrorAlert } from '../../utils/tripError';
import { copyOrShareErrorReport } from '../../utils/apiError';
import { decodeHtmlEntities } from '../../utils/htmlEntities';
import type { Trip, TripMember } from '../../types';
import type {
  ConnectionStatus,
  DriveStatus,
  OutboundPositionPayload,
  RedirectReason,
  TrackingInboundFrame,
  TrackingOutboundFrame,
  TrackingSnapshotPayload,
} from '../../types/tracking';
import { SharedGoongMap, MapWaypoint, MapMember } from '../../components/map/SharedGoongMap';

const { height: SCREEN_HEIGHT, width: SCREEN_WIDTH } = Dimensions.get('window');
const SHEET_MIN_HEIGHT = 68; // Kéo xuống hẳn để xem toàn cảnh map, chừa thanh tiêu đề 68px
const SHEET_COLLAPSED_HEIGHT = SCREEN_HEIGHT * 0.38;
const SHEET_EXPANDED_HEIGHT = SCREEN_HEIGHT * 0.78;

const WS_RECONNECT_DELAYS_MS = [1500, 3000, 6000, 12000, 24000] as const;
const WS_NORMAL_CLOSE_CODE = 1000;
const MIN_POSITION_SEND_INTERVAL_MS = 950;
const STATIONARY_HEARTBEAT_INTERVAL_MS = 5000;
const STAY_MODE_PENDING_TIMEOUT_MS = 8000;
const ABSENT_TICK_THRESHOLD = 4;

const EMERGENCY_NUMBERS = [
  { label: '113 - Công an', number: '113' },
  { label: '114 - Cứu hỏa', number: '114' },
  { label: '115 - Cấp cứu', number: '115' },
] as const;

interface RedirectUiState {
  status: 'pending' | 'ready' | 'failed';
  reason: RedirectReason;
  targetName?: string;
  distanceM?: number;
  durationS?: number;
  errorMessage?: string;
}

interface MemberTickMeta {
  driveStatus?: DriveStatus;
  connectionStatus?: ConnectionStatus;
  seenOnTick?: boolean;
  missingTicks: number;
}

function signalBarsToDbm(bars: number): number {
  switch (bars) {
    case 5:
    case 4:
      return -74;
    case 3:
      return -95;
    case 2:
      return -105;
    case 1:
      return -115;
    default:
      return -130;
  }
}

function formatDistanceMeters(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '0 m';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDurationSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '1 phút';
  return `${Math.max(1, Math.round(seconds / 60))} phút`;
}

function getRedirectFailureMessage(reason: RedirectReason): string {
  switch (reason) {
    case 'hopNotReady':
      return 'Lộ trình chặng tiếp theo chưa sẵn sàng để dẫn đường quay lại tuyến.';
    case 'providerError':
      return 'Không thể tính đường quay lại tuyến do lỗi dịch vụ bản đồ. Hệ thống sẽ thử lại sau.';
    default:
      return 'Không thể tính đường quay lại tuyến.';
  }
}

function isSameUserId(a?: string | null, b?: string | null): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

function isValidLngLat(lngLat?: [number, number] | null): lngLat is [number, number] {
  return (
    Array.isArray(lngLat) &&
    lngLat.length === 2 &&
    Number.isFinite(lngLat[0]) &&
    Number.isFinite(lngLat[1]) &&
    (lngLat[0] !== 0 || lngLat[1] !== 0)
  );
}

// Tính khoảng cách giữa 2 toạ độ theo công thức Haversine (mét)
function getDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3;
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// ------------------------------------------------------------------
// Member Status Helper
// ------------------------------------------------------------------
function getMemberStatusIcon(status: MemberStatus): React.ReactNode {
  switch (status) {
    case 'lost':
      // Mỗi lạc đường: tam giác màu xám
      return <Ionicons name="warning" size={16} color="#757575" />;
    case 'no_signal':
    case 'lost_and_no_signal':
      // Mất sóng hoặc vừa lạc đường vừa mất sóng (ưu tiên mất sóng): tam giác màu đỏ
      return <Ionicons name="warning" size={16} color="#E53935" />;
    default:
      return null;
  }
}

function getSignalBars(signal: number | null): React.ReactNode {
  if (signal === null || signal <= 0) {
    return <MaterialCommunityIcons name="signal-off" size={14} color={colors.border} />;
  }
  const activeColor = signal === 1 ? colors.warning : colors.primary;
  return (
    <View style={styles.signalBarsWrap}>
      {[1, 2, 3, 4].map((i) => (
        <View
          key={i}
          style={[
            styles.signalBar,
            {
              height: 3 + i * 2.5,
              backgroundColor: i <= signal ? activeColor : colors.border,
            },
          ]}
        />
      ))}
    </View>
  );
}

// ------------------------------------------------------------------
// Member Row Component (Chuẩn UI Guidelines, không dùng emoji)
// ------------------------------------------------------------------
const MemberRow = ({
  member,
  isMe,
  distanceFromMeText,
  onPress,
}: {
  member: TrackingMember;
  isMe: boolean;
  distanceFromMeText?: string;
  onPress?: () => void;
}) => {
  const sc = STATUS_COLORS[member.status] || STATUS_COLORS.normal;
  const hasGps = isValidLngLat(member.lngLat);
  const roleLabel = isLeaderRole(member.role) ? 'Trưởng đoàn' : 'Thành viên';

  const subtitleText =
    member.status === 'normal'
      ? !hasGps
        ? `${roleLabel}, ${member.locationDesc || 'Chưa có tín hiệu GPS'}`
        : `${roleLabel}${distanceFromMeText ? `, cách bạn ${distanceFromMeText}` : ''}`
      : `${member.locationDesc}${hasGps && distanceFromMeText ? `, cách bạn ${distanceFromMeText}` : ''}`;

  return (
    <TouchableOpacity
      activeOpacity={0.78}
      onPress={onPress}
      style={[
        styles.memberRow,
        { backgroundColor: sc.bg, borderColor: sc.border },
        member.status !== 'normal' && { borderWidth: 1.5 },
      ]}
    >
      <View style={styles.memberAvatarWrap}>
        <Avatar
          uri={member.avatar || null}
          name={member.name || 'Thành viên'}
          size="md"
          style={styles.memberAvatar}
        />
        {isLeaderRole(member.role) && (
          <View style={styles.leaderBadge}>
            <Ionicons name="shield-checkmark" size={10} color={colors.primary} />
          </View>
        )}
      </View>

      <View style={styles.memberInfo}>
        <View style={styles.memberNameRow}>
          <Text style={[styles.memberName, isMe && { color: colors.primary }]} numberOfLines={1}>
            {member.name}
            {isMe ? ' (Bạn)' : ''}
          </Text>
          {getMemberStatusIcon(member.status)}
        </View>
        <Text
          style={[styles.memberSub, member.status !== 'normal' && { color: sc.border }]}
          numberOfLines={1}
        >
          {subtitleText}
        </Text>
      </View>

      <View style={styles.memberRight}>
        {getSignalBars(member.signal)}
        <View style={styles.batteryRow}>
          <Ionicons
            name={
              member.battery === null
                ? 'battery-dead-outline'
                : member.battery > 50
                  ? 'battery-charging-outline'
                  : member.battery > 20
                    ? 'battery-half-outline'
                    : 'battery-dead-outline'
            }
            size={13}
            color={
              member.battery === null
                ? colors.border
                : member.battery > 20
                  ? colors.textSecondary
                  : colors.error
            }
          />
          <Text style={styles.batteryText}>
            {member.battery === null ? '--' : `${member.battery}%`}
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  );
};

// ------------------------------------------------------------------
// Main Screen: LiveTrackingScreen
// ------------------------------------------------------------------
const LiveTrackingScreen = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const tripId = route.params?.tripId;

  const currentUserId = useAuthStore((s) => s.user?.id);
  const currentUser = useAuthStore((s) => s.user);
  const stopTripMidway = useTripStore((s) => s.stopTripMidway);
  const completeTrip = useTripStore((s) => s.completeTrip);
  const startTrip = useTripStore((s) => s.startTrip);

  const [realTrip, setRealTrip] = useState<Trip | null>(null);
  const [loadingTrip, setLoadingTrip] = useState(true);
  const [tripLoadError, setTripLoadError] = useState('');
  const [activatingTrip, setActivatingTrip] = useState(false);
  const [isCompletingTrip, setIsCompletingTrip] = useState(false);
  const [tripRetryCount, setTripRetryCount] = useState(0);

  // Vị trí GPS thật của người dùng
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [trackedMembers, setTrackedMembers] = useState<TrackingMember[]>([]);

  // Trạng thái mạng sống và độ lệch lộ trình từ Backend (`tracking.offRoute` & `tracking.life`)
  const [, setMyLives] = useState<number>(3);
  const [myHopIndex, setMyHopIndex] = useState<number>(0);
  const [myDeviationMeters, setMyDeviationMeters] = useState<number>(0);
  const [immuneUntilMs, setImmuneUntilMs] = useState<number | null>(null);
  const [immuneRemainingSec, setImmuneRemainingSec] = useState<number>(0);
  const [redirectState, setRedirectState] = useState<RedirectUiState | null>(null);
  const [redirectCoords, setRedirectCoords] = useState<[number, number][]>([]);
  const [checkedInStopIndices, setCheckedInStopIndices] = useState<Set<number>>(new Set());
  const [graphReloadTick, setGraphReloadTick] = useState(0);
  const openingChatRef = useRef(false);
  const isLeaderRef = useRef(false);
  const currentUserRef = useRef(currentUser);
  const myMemberStatusRef = useRef<MemberStatus>('normal');
  const myAssignedBranchIdRef = useRef<string | undefined>(undefined);
  const hasAttemptedAutoStayPublicRef = useRef(false);

  // Trạng thái kết nối WebSocket Realtime Backend
  const [wsStatus, setWsStatus] = useState<'connecting' | 'connected' | 'disconnected' | 'error'>('connecting');
  const [wsError, setWsError] = useState<string | null>(null);
  const [reconnectTrigger, setReconnectTrigger] = useState(0);

  // WebView Ref
  const webViewRef = useRef<WebView>(null);

  // Trạng thái nghỉ chân / Stay mode từ module/tracking/model/message
  const [isStayMode, setIsStayMode] = useState(false);
  const [isStayModePending, setIsStayModePending] = useState(false);
  const stayModePendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Popup chúc mừng hoàn thành khi Backend xác nhận COMPLETED
  const [showCelebrationModal, setShowCelebrationModal] = useState(false);
  const [hasCompleted, setHasCompleted] = useState(false);

  // Trạng thái quyền GPS
  const [gpsPermissionDenied, setGpsPermissionDenied] = useState(false);
  const [gpsRetryTrigger, setGpsRetryTrigger] = useState(0);

  // Xác nhận dừng chuyến đi giữa chừng (Chỉ trưởng đoàn)
  const [showStopConfirmModal, setShowStopConfirmModal] = useState(false);
  // Xác nhận chuyển sang chế độ nghỉ chân (Thông báo tối ưu pin & tạm dừng cảnh báo)
  const [showStayConfirmModal, setShowStayConfirmModal] = useState(false);

  const [showCheckIn, setShowCheckIn] = useState(false);

  // ── Modal hỗ trợ khẩn cấp (Gọi số khẩn cấp / Chia sẻ tọa độ GPS) ──
  const [showSosModal, setShowSosModal] = useState(false);
  const [sosType, setSosType] = useState<string>('Hỏng xe');
  const [sosNote, setSosNote] = useState('');
  const [emergencyPhone, setEmergencyPhone] = useState('');
  const [isSosSharing, setIsSosSharing] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates?.height ?? 260);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const isKeyboardVisible = keyboardHeight > 0;

  // ── Cảnh báo hành trình & Simulation Events (Lạc đường, Yếu sóng, Mất kết nối) ──
  const [showOffRouteModal, setShowOffRouteModal] = useState(false);
  const [showWeakSignalModal, setShowWeakSignalModal] = useState(false);
  const [showDisconnectedModal, setShowDisconnectedModal] = useState(false);
  const [isOfflineMapActive, setIsOfflineMapActive] = useState(false);

  const hasTriggeredWeakSignalRef = useRef(false);
  const hasTriggeredDisconnectedRef = useRef(false);

  // Focus GPS lần đầu khi vừa vào chuyến đi
  const initialGpsFocusedRef = useRef(false);

  // ── Tìm kiếm địa điểm nhanh trên bản đồ Tracking ──
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchPredictions, setSearchPredictions] = useState<PlacePrediction[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Địa điểm đã tìm kiếm
  const [searchedPlace, setSearchedPlace] = useState<{
    name: string;
    lat: number;
    lng: number;
    place_id?: string;
  } | null>(null);
  const [draftSavedStatus, setDraftSavedStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');

  // Khoảng cách và thời gian dự kiến tới điểm tìm kiếm (cho dòng 2 nút dẫn đường)
  const [searchedPlaceDistance, setSearchedPlaceDistance] = useState<string>('');
  const [searchedPlaceDuration, setSearchedPlaceDuration] = useState<string>('');

  // Tuyến đường phụ dẫn tới điểm vừa tìm
  const [secondaryRouteCoords, setSecondaryRouteCoords] = useState<[number, number][]>([]);
  const [isCalculatingSecondaryRoute, setIsCalculatingSecondaryRoute] = useState(false);

  // Tuyến đường chính và trạm dừng lấy từ Backend Trip Graph (GET /trips/:tripId/graph)
  const [graphMainRouteCoords, setGraphMainRouteCoords] = useState<[number, number][]>([]);
  const [graphMainWaypoints, setGraphMainWaypoints] = useState<MapWaypoint[]>([]);
  const [graphTotalDistKm, setGraphTotalDistKm] = useState<number>(0);
  const [graphFetchStatus, setGraphFetchStatus] = useState<
    'idle' | 'loading' | 'loaded_with_route' | 'loaded_empty' | 'error'
  >('idle');

  // Đa nhánh hành trình (lấy từ cache hoặc fetch trực tiếp từ Backend GET /trips/:tripId/graph)
  const [liveBranches, setLiveBranches] = useState<any[]>([]);

  const myAssignedBranchId = useMemo(() => {
    const members = realTrip?.members || [];
    const me = members.find((m) => currentUserId && isSameUserId(m.userId, currentUserId));
    return me?.assignedBranchId;
  }, [realTrip?.members, currentUserId]);

  useEffect(() => {
    myAssignedBranchIdRef.current = myAssignedBranchId;
  }, [myAssignedBranchId]);

  useEffect(() => {
    if (!tripId) return;
    let isMounted = true;

    setGraphFetchStatus('loading');

    // 1. Đọc ngay từ in-memory cache nếu đã có
    const cached = runtimeTripBranchesCache.get(tripId);
    if (cached && Array.isArray(cached) && cached.length > 0) {
      setLiveBranches(cached);
    }

    const extractBranchCoords = (branch: any): [number, number][] => {
      const coords: [number, number][] = [];
      if (Array.isArray(branch?.travels)) {
        branch.travels.forEach((t: any) => {
          if (t?.polyline) {
            const decoded = decodePolyline(t.polyline);
            if (decoded.length >= 2) {
              if (coords.length > 0) coords.push(...decoded.slice(1));
              else coords.push(...decoded);
            }
          }
        });
      }
      if (coords.length < 2 && Array.isArray(branch?.stops) && branch.stops.length >= 2) {
        const sortedStops = [...branch.stops].sort(
          (a, b) => (a.orderInBranch ?? 0) - (b.orderInBranch ?? 0)
        );
        sortedStops.forEach((s: any) => {
          if (Number.isFinite(s.lng) && Number.isFinite(s.lat) && (s.lng !== 0 || s.lat !== 0)) {
            coords.push([s.lng, s.lat]);
          }
        });
      }
      return coords;
    };

    // 2. Fetch mới nhất từ Backend graph — ưu tiên đúng nhánh được phân công (assignedBranchId)
    tripService
      .getTripGraph(tripId)
      .then((graph) => {
        if (!isMounted) return;
        if (!graph || !Array.isArray(graph.branches) || graph.branches.length === 0) {
          setGraphMainRouteCoords([]);
          setGraphMainWaypoints([]);
          setGraphTotalDistKm(0);
          setGraphFetchStatus('loaded_empty');
          return;
        }

        const assignedId = myAssignedBranchIdRef.current;
        const activeBranch =
          (assignedId
            ? graph.branches.find((b) => isSameId(b.id, assignedId))
            : null) || graph.branches[0];

        let mainCoords: [number, number][] = [];
        let branchDistM = 0;
        if (activeBranch) {
          mainCoords = extractBranchCoords(activeBranch);
          if (Array.isArray(activeBranch.travels)) {
            branchDistM = activeBranch.travels.reduce(
              (sum, t) => sum + (Number(t?.distanceM) || 0),
              0
            );
          }
          setGraphMainRouteCoords(mainCoords);
          setGraphTotalDistKm(branchDistM > 0 ? Math.round((branchDistM / 1000) * 10) / 10 : 0);

          if (Array.isArray(activeBranch.stops) && activeBranch.stops.length > 0) {
            const sortedStops = [...activeBranch.stops].sort(
              (a, b) => (a.orderInBranch ?? 0) - (b.orderInBranch ?? 0)
            );
            const stopsWps: MapWaypoint[] = sortedStops.map((s, idx) => ({
              id: s.destinationId || String(idx),
              name:
                s.name ||
                (idx === 0
                  ? 'Điểm xuất phát'
                  : idx === sortedStops.length - 1
                    ? 'Điểm đến'
                    : `Trạm ${idx + 1}`),
              lat: s.lat,
              lng: s.lng,
              type: (idx === 0 ? 'start' : idx === sortedStops.length - 1 ? 'end' : 'stop') as
                | 'start'
                | 'stop'
                | 'end',
            }));
            setGraphMainWaypoints(stopsWps);
          } else {
            setGraphMainWaypoints([]);
          }
        }

        // 2b. Trích xuất các nhánh phụ khác nhánh đang đi để hiển thị tham chiếu
        const otherBranches = graph.branches.filter(
          (b) =>
            b.id !== activeBranch?.id &&
            ((b.stops && b.stops.length >= 2) || (b.travels && b.travels.length > 0))
        );

        const formatted = otherBranches
          .map((b, idx) => {
            const coords = extractBranchCoords(b);
            const palColor = b.color || BRANCH_PALETTES[idx % BRANCH_PALETTES.length].hex;
            return {
              id: b.id,
              name: b.description || b.label || `Nhánh ${idx + 1}`,
              color: palColor,
              coords,
              splitFromDestinationId: b.splitFromDestinationId,
              mergeToDestinationId: b.mergeToDestinationId,
            };
          })
          .filter((b) => b.coords && b.coords.length >= 2);

        setLiveBranches(formatted);
        runtimeTripBranchesCache.set(tripId, formatted);
        setGraphFetchStatus(mainCoords.length > 0 ? 'loaded_with_route' : 'loaded_empty');
      })
      .catch(() => {
        if (isMounted) {
          setGraphFetchStatus('error');
        }
      });

    return () => {
      isMounted = false;
    };
  }, [tripId, tripRetryCount, graphReloadTick, myAssignedBranchId]);

  // Xử lý tìm kiếm autocomplete
  const handleSearchQueryChange = (text: string) => {
    setSearchQuery(text);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    if (!text.trim() || text.trim().length < 2) {
      setSearchPredictions([]);
      return;
    }
    searchDebounceRef.current = setTimeout(async () => {
      setIsSearching(true);
      const results = await goongMapService.searchPlaces(text);
      setSearchPredictions(results);
      setIsSearching(false);
    }, 350);
  };

  const handleSelectSearchedPlace = async (pred: PlacePrediction) => {
    setIsSearching(true);
    const detail = await goongMapService.getPlaceDetail(pred.place_id);
    setIsSearching(false);
    if (!detail) return;

    const newPlace = {
      name: detail.name || pred.description,
      lat: detail.lat,
      lng: detail.lng,
      place_id: pred.place_id,
    };
    setSearchedPlace(newPlace);
    setSecondaryRouteCoords([]); // Reset route tới điểm cũ nếu có
    setIsSearchOpen(false);
    setSearchQuery('');
    setSearchPredictions([]);

    // Chỉ tự động lưu vào draft khi chuyến còn ở trạng thái PLANNING (khi ACTIVE Backend sẽ từ chối 400 và gây destination mồ côi)
    const targetTripId = tripId || realTrip?.id;
    const isTripPlanning = String(realTrip?.status || '').toUpperCase() === 'PLANNING';
    const isRealPlaceId =
      Boolean(pred.place_id) &&
      !pred.place_id.startsWith('pin_') &&
      !pred.place_id.startsWith('rev_');
    if (targetTripId && isTripPlanning && isRealPlaceId) {
      setDraftSavedStatus('saving');
      tripService
        .saveDiscoveredPlaceToDraft(targetTripId, pred.place_id, newPlace.name)
        .then((res) => {
          setDraftSavedStatus(res?.saved || res?.alreadyExists ? 'saved' : 'failed');
        })
        .catch(() => {
          setDraftSavedStatus('failed');
        });
    } else {
      setDraftSavedStatus('idle');
    }

    // Tính trước khoảng cách & thời gian tới điểm này từ vị trí GPS thực tế hiện tại
    let myLat: number | null = userLocation?.lat ?? null;
    let myLng: number | null = userLocation?.lng ?? null;
    if (myLat == null || myLng == null) {
      const me = trackedMembers.find((m) => currentUserId && isSameUserId(m.id, currentUserId));
      if (me && isValidLngLat(me.lngLat)) {
        myLng = me.lngLat[0];
        myLat = me.lngLat[1];
      }
    }
    if (myLat != null && myLng != null) {
      const distM = getDistanceMeters(myLat, myLng, detail.lat, detail.lng);
      const distKm = (distM / 1000).toFixed(1);
      const estMins = Math.max(1, Math.round((distM / 1000) / 40 * 60));
      setSearchedPlaceDistance(`${distKm} km`);
      setSearchedPlaceDuration(`${estMins} phút`);
    } else {
      setSearchedPlaceDistance('');
      setSearchedPlaceDuration('');
    }

    // Gửi lệnh sang WebView vẽ marker màu vàng và di chuyển camera tới điểm đó
    webViewRef.current?.postMessage(
      JSON.stringify({
        type: 'SHOW_SEARCHED_LOCATION',
        lat: detail.lat,
        lng: detail.lng,
        name: detail.name,
      })
    );
  };

  const handleClearSearchedPlace = () => {
    setSearchedPlace(null);
    setSearchedPlaceDistance('');
    setSearchedPlaceDuration('');
    setDraftSavedStatus('idle');
    setSecondaryRouteCoords([]);
    webViewRef.current?.postMessage(JSON.stringify({ type: 'CLEAR_SEARCHED_LOCATION' }));
    webViewRef.current?.postMessage(JSON.stringify({ type: 'CLEAR_SECONDARY_ROUTE' }));
  };

  const handleSelectSearchedPlaceRef = useRef(handleSelectSearchedPlace);
  useEffect(() => {
    handleSelectSearchedPlaceRef.current = handleSelectSearchedPlace;
  }, [handleSelectSearchedPlace]);

  const handleMapLongPress = useCallback(async (coord: { lat: number; lng: number }) => {
    try {
      const detail = await goongMapService.reverseGeocode(coord.lat, coord.lng);
      if (!detail) return;
      if (detail.place_id?.startsWith('pin_')) {
        Alert.alert(
          'Chưa xác định được địa chỉ',
          'Không tìm thấy địa danh cụ thể tại toạ độ này. Vui lòng thử nhấn giữ gần đường lớn hoặc dùng thanh tìm kiếm.'
        );
        return;
      }
      await handleSelectSearchedPlaceRef.current({
        place_id: detail.place_id,
        description: detail.address,
        structured_formatting: { main_text: detail.name, secondary_text: detail.address },
      });
      showToast(`Đã ghim: ${detail.name}`);
    } catch (err: unknown) {
      showTripErrorAlert('Không thể tra cứu vị trí', err, 'Không thể lấy thông tin địa điểm tại toạ độ đã chọn.');
    }
  }, []);

  const handleToggleSearchedRoute = async () => {
    if (!searchedPlace) return;
    if (secondaryRouteCoords.length > 0) {
      // Đang hiển thị thì ẩn tuyến đường phụ đi
      setSecondaryRouteCoords([]);
      webViewRef.current?.postMessage(JSON.stringify({ type: 'CLEAR_SECONDARY_ROUTE' }));
      return;
    }

    // Lấy toạ độ vị trí GPS hiện tại của mình
    let myLat: number | null = userLocation?.lat ?? null;
    let myLng: number | null = userLocation?.lng ?? null;
    if (myLat == null || myLng == null) {
      const me = trackedMembers.find((m) => currentUserId && isSameUserId(m.id, currentUserId));
      if (me && isValidLngLat(me.lngLat)) {
        myLng = me.lngLat[0];
        myLat = me.lngLat[1];
      }
    }

    if (myLat == null || myLng == null) {
      Alert.alert('Chưa có vị trí', 'Chưa xác định được vị trí GPS hiện tại để vẽ đường đi tới địa điểm này.');
      return;
    }

    setIsCalculatingSecondaryRoute(true);
    try {
      const leg = await goongMapService.getDirections(
        { lat: myLat, lng: myLng },
        { lat: searchedPlace.lat, lng: searchedPlace.lng }
      );

      if (leg && leg.coords && leg.coords.length > 0) {
        if (leg.distanceM) {
          setSearchedPlaceDistance(`${(leg.distanceM / 1000).toFixed(1)} km`);
        }
        if (leg.durationS) {
          setSearchedPlaceDuration(`${Math.max(1, Math.round(leg.durationS / 60))} phút`);
        }
        setSecondaryRouteCoords(leg.coords);
        webViewRef.current?.postMessage(
          JSON.stringify({
            type: 'SET_SECONDARY_ROUTE',
            coords: leg.coords,
          })
        );
      } else {
        Alert.alert('Thông báo', 'Không tìm thấy đường đi tới địa điểm này.');
      }
    } catch (err: unknown) {
      showTripErrorAlert('Không thể tìm đường', err, 'Không tìm thấy đường đi tới địa điểm này.');
    } finally {
      setIsCalculatingSecondaryRoute(false);
    }
  };

  // ── Xử lý dẫn đường quay lại lộ trình chính (tách riêng layer redirect-route với tìm kiếm địa điểm) ──
  const handleRerouteBackToMain = async () => {
    setShowOffRouteModal(false);

    // Ưu tiên đường dẫn quay lại chính thức từ Backend (`tracking.redirect`) nếu đã sẵn sàng
    if (redirectCoords.length >= 2) {
      webViewRef.current?.postMessage(
        JSON.stringify({
          type: 'SET_REDIRECT_ROUTE',
          coords: redirectCoords,
          shouldFit: true,
        })
      );
      return;
    }

    const me = trackedMembers.find((m) => currentUserId && isSameUserId(m.id, currentUserId));
    const currentPos =
      prevGpsCoordRef.current ||
      (userLocation
        ? { lat: userLocation.lat, lng: userLocation.lng }
        : me && isValidLngLat(me.lngLat)
          ? { lat: me.lngLat[1], lng: me.lngLat[0] }
          : null);

    // Trỏ chính xác tới điểm kết thúc của chặng hiện tại (`mapWaypoints[myHopIndex + 1]`) khớp Backend nextStop
    const targetIdx =
      mapWaypoints.length > 1
        ? Math.min(Math.max(1, myHopIndex + 1), mapWaypoints.length - 1)
        : 0;
    const targetPoint =
      mapWaypoints.length > 1
        ? { lat: mapWaypoints[targetIdx].lat, lng: mapWaypoints[targetIdx].lng }
        : routePolylineCoords.length > 1
          ? {
            lat: routePolylineCoords[routePolylineCoords.length - 1][1],
            lng: routePolylineCoords[routePolylineCoords.length - 1][0],
          }
          : null;

    if (!currentPos || !targetPoint) {
      Alert.alert(
        'Chưa thể dẫn đường quay lại',
        'Cần có vị trí GPS hiện tại và lộ trình gốc của chuyến đi để tính đường quay lại.'
      );
      return;
    }

    try {
      const leg = await goongMapService.getDirections(currentPos, targetPoint, 'bike');
      if (leg && leg.coords && leg.coords.length >= 2) {
        setRedirectCoords(leg.coords);
        webViewRef.current?.postMessage(
          JSON.stringify({
            type: 'SET_REDIRECT_ROUTE',
            coords: leg.coords,
            shouldFit: true,
          })
        );
        Alert.alert(
          'Đã kích hoạt dẫn đường',
          'Đường dẫn màu cam đứt nét đã được hiển thị để đưa bạn về đúng trạm tiếp theo của chặng hiện tại.'
        );
        return;
      }
    } catch {
      // Fallback sang đường nối trực tiếp bên dưới
    }

    const fallbackCoords: [number, number][] = [
      [currentPos.lng, currentPos.lat],
      [targetPoint.lng, targetPoint.lat],
    ];
    setRedirectCoords(fallbackCoords);
    webViewRef.current?.postMessage(
      JSON.stringify({
        type: 'SET_REDIRECT_ROUTE',
        coords: fallbackCoords,
        shouldFit: true,
      })
    );
    Alert.alert(
      'Đã kích hoạt dẫn đường',
      'Không thể tải tuyến đường chi tiết; đang hiển thị hướng dẫn nối thẳng về trạm tiếp theo trên bản đồ.'
    );
  };

  const handleActivateOfflineMap = () => {
    setShowDisconnectedModal(false);
    setIsOfflineMapActive(true);
    Alert.alert(
      'Chế độ định vị ngoại tuyến',
      'Thiết bị đang giữ lộ trình đã tải và tiếp tục định vị qua GPS. Kết nối trực tuyến sẽ tự động khôi phục khi có mạng.'
    );
  };

  // Pin thật từ thiết bị và tín hiệu kết nối
  const [deviceBattery, setDeviceBattery] = useState<number>(100);
  const [deviceSignal, setDeviceSignal] = useState<number>(4);
  const deviceBatteryRef = useRef<number>(100);
  const deviceSignalRef = useRef<number>(4);

  // Refs đồng bộ state cho WebSocket callbacks & timers (tránh stale closures)
  const realTripMembersRef = useRef<TripMember[]>([]);
  const isStayModeRef = useRef<boolean>(false);
  const hasCompletedRef = useRef<boolean>(false);
  const memberTickMetaRef = useRef<Record<string, MemberTickMeta>>({});

  useEffect(() => {
    deviceBatteryRef.current = deviceBattery;
  }, [deviceBattery]);

  useEffect(() => {
    deviceSignalRef.current = deviceSignal;
  }, [deviceSignal]);

  useEffect(() => {
    realTripMembersRef.current = realTrip?.members ?? [];
  }, [realTrip]);

  useEffect(() => {
    isStayModeRef.current = isStayMode;
  }, [isStayMode]);

  useEffect(() => {
    hasCompletedRef.current = hasCompleted;
  }, [hasCompleted]);

  // Đếm ngược thời gian miễn nhiễm lệch tuyến từ `tracking.life`
  useEffect(() => {
    if (immuneUntilMs === null) {
      setImmuneRemainingSec(0);
      return;
    }
    const updateRemaining = () => {
      const remaining = Math.max(0, Math.ceil((immuneUntilMs - Date.now()) / 1000));
      setImmuneRemainingSec(remaining);
      if (remaining === 0) {
        setImmuneUntilMs(null);
      }
    };
    updateRemaining();
    const timer = setInterval(updateRemaining, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [immuneUntilMs]);

  // Quãng đường cá nhân tích luỹ khi đi GPS thật (km)
  const [gpsTraveledKm, setGpsTraveledKm] = useState<number>(0);
  const prevGpsCoordRef = useRef<{ lat: number; lng: number } | null>(null);

  // Lắng nghe % pin thật từ thiết bị bằng expo-battery
  useEffect(() => {
    let batterySub: Battery.Subscription | null = null;
    const initBattery = async () => {
      try {
        const level = await Battery.getBatteryLevelAsync();
        if (level >= 0) {
          setDeviceBattery(Math.round(level * 100));
        }
        batterySub = Battery.addBatteryLevelListener(({ batteryLevel }) => {
          if (batteryLevel >= 0) {
            setDeviceBattery(Math.round(batteryLevel * 100));
          }
        });
      } catch {
        // Fallback giữ mức pin mặc định nếu thiết bị không hỗ trợ đọc pin
      }
    };
    initBattery();
    return () => {
      batterySub?.remove();
    };
  }, []);

  // Lắng nghe trạng thái sóng mạng thật từ expo-network
  useEffect(() => {
    let isMounted = true;
    const readNetworkSignal = async () => {
      try {
        const netState = await Network.getNetworkStateAsync();
        if (!isMounted) return;
        if (!netState.isConnected || netState.isInternetReachable === false) {
          setDeviceSignal(0);
        } else if (netState.type === Network.NetworkStateType.WIFI) {
          setDeviceSignal(4);
        } else if (netState.type === Network.NetworkStateType.CELLULAR) {
          setDeviceSignal(netState.isInternetReachable ? 4 : 2);
        } else {
          setDeviceSignal(netState.isInternetReachable ? 3 : 1);
        }
      } catch {
        // Fallback giữ trạng thái sóng hiện tại
      }
    };

    readNetworkSignal();
    const interval = setInterval(readNetworkSignal, 8000);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, []);

  // Cập nhật pin, sóng và tọa độ GPS thật của chính mình trong danh sách đoàn
  useEffect(() => {
    if (!currentUserId) return;
    setTrackedMembers((prev) =>
      prev.map((m) => {
        if (!isSameUserId(m.id, currentUserId)) return m;
        const nextLngLat: [number, number] = userLocation
          ? [userLocation.lng, userLocation.lat]
          : m.lngLat;
        const nextDesc =
          m.status === 'normal' && userLocation && !isStayModeRef.current
            ? 'Vị trí của bạn'
            : m.locationDesc;
        return {
          ...m,
          lngLat: nextLngLat,
          battery: deviceBattery,
          signal: deviceSignal,
          locationDesc: nextDesc,
        };
      })
    );
  }, [currentUserId, deviceBattery, deviceSignal, userLocation]);

  // Khi mới bắt đầu trip thì flyTo GPS của người dùng
  useEffect(() => {
    if (initialGpsFocusedRef.current) return;
    const targetLat = userLocation?.lat || realTrip?.waypoints?.[0]?.lat;
    const targetLng = userLocation?.lng || realTrip?.waypoints?.[0]?.lng;
    if (targetLat && targetLng && webViewRef.current) {
      initialGpsFocusedRef.current = true;
      webViewRef.current.postMessage(
        JSON.stringify({
          type: 'FOCUS_ME',
          lat: targetLat,
          lng: targetLng,
          zoom: 15.5,
        })
      );
    }
  }, [userLocation, realTrip]);

  // Gọi điện khẩn cấp qua trình gọi của thiết bị
  const handleDialEmergency = useCallback(async (phoneNumber: string) => {
    const cleaned = phoneNumber.replace(/[^0-9+]/g, '');
    if (!cleaned) {
      Alert.alert('Số điện thoại không hợp lệ', 'Vui lòng nhập số điện thoại hợp lệ để thực hiện cuộc gọi.');
      return;
    }
    const telUrl = `tel:${cleaned}`;
    try {
      const supported = await Linking.canOpenURL(telUrl);
      if (!supported) {
        Alert.alert('Không thể mở trình gọi', `Thiết bị không hỗ trợ gọi trực tiếp số ${cleaned}.`);
        return;
      }
      await Linking.openURL(telUrl);
    } catch {
      Alert.alert('Không thể mở trình gọi', `Vui lòng gọi thủ công số ${cleaned}.`);
    }
  }, []);

  // Chia sẻ tọa độ GPS khẩn cấp qua trình chia sẻ của thiết bị
  const handleShareEmergencyLocation = useCallback(async () => {
    setIsSosSharing(true);
    try {
      const pos = userLocation || prevGpsCoordRef.current;
      const tripTitle = realTrip?.name || 'Chuyến đi Road2D';
      const coordLines = pos
        ? [
          `Tọa độ GPS: ${pos.lat.toFixed(6)}, ${pos.lng.toFixed(6)}`,
          `Bản đồ: https://maps.google.com/?q=${pos.lat.toFixed(6)},${pos.lng.toFixed(6)}`,
        ]
        : ['Tọa độ GPS: Chưa xác định được vị trí hiện tại'];
      const noteLine = sosNote.trim() ? [`Ghi chú: ${sosNote.trim()}`] : [];
      const shareMessage = [
        `CẦN HỖ TRỢ KHẨN CẤP (${sosType})`,
        `Chuyến đi: ${tripTitle}`,
        ...coordLines,
        ...noteLine,
      ].join('\n');

      await Share.share({
        title: 'Chia sẻ vị trí khẩn cấp',
        message: shareMessage,
      });
      setShowSosModal(false);
    } catch {
      Alert.alert('Không thể chia sẻ vị trí', 'Vui lòng thử lại hoặc gọi trực tiếp số khẩn cấp.');
    } finally {
      setIsSosSharing(false);
    }
  }, [userLocation, realTrip, sosType, sosNote]);

  // Check-in trạm dừng: Chỉ Trưởng đoàn mới được bấm
  const handlePressCheckIn = () => {
    if (!isLeader) {
      Alert.alert(
        'Quyền hạn hạn chế',
        'Chỉ Trưởng đoàn mới có quyền check-in xác nhận trạm dừng cho cả đoàn!'
      );
      return;
    }
    if (!nextTargetCoord) {
      Alert.alert('Chưa có trạm dừng', 'Chuyến đi hiện chưa có điểm dừng tiếp theo để đánh dấu.');
      return;
    }
    setShowCheckIn(true);
  };

  // Load chi tiết trip thật và đảm bảo trip đã được kích hoạt ở backend
  useEffect(() => {
    let isMounted = true;
    const fetchTrip = async () => {
      if (!tripId) {
        setLoadingTrip(false);
        return;
      }
      setTripLoadError('');
      try {
        const data = await tripService.getTripById(tripId);
        if (isMounted && data) {
          // Khôi phục lộ trình thật từ data hoặc AsyncStorage
          let tripRoute = (data as any)?.route;
          let waypoints = (data as any)?.waypoints || [];
          let polylineCoords = (data as any)?.polylineCoords || [];

          if (!tripRoute || waypoints.length === 0 || polylineCoords.length === 0) {
            const cachedRoute = getCachedRouteData(tripId);
            if (cachedRoute) {
              tripRoute = cachedRoute;
              waypoints = cachedRoute.waypoints || [];
              polylineCoords = cachedRoute.polylineCoords || [];
              (data as any).route = cachedRoute;
              (data as any).waypoints = waypoints;
              (data as any).polylineCoords = polylineCoords;
            }
          }

          setRealTrip({ ...data, waypoints, polylineCoords } as any);

          // Đồng bộ trạng thái chuyến đi ban đầu từ Backend
          const isUserLeader =
            isSameUserId(data.leaderId, currentUserId) ||
            String(data.myRole || '').toLowerCase() === 'leader';
          const tripStatus = (data.status || '').toLowerCase();
          if (tripStatus === 'stay') {
            setIsStayMode(true);
          } else if (tripStatus === 'completed') {
            setHasCompleted(true);
          } else if (isUserLeader && tripStatus === 'planning') {
            try {
              setActivatingTrip(true);
              await startTrip(tripId);
              data.status = 'ACTIVE';
              setRealTrip({ ...data, status: 'ACTIVE', waypoints, polylineCoords } as any);
            } catch (startErr: unknown) {
              if (isMounted) {
                setRealTrip(null);
                setTripLoadError(
                  getTripErrorMessage(
                    startErr,
                    'Không thể kích hoạt chuyến đi để bắt đầu theo dõi.'
                  )
                );
              }
              return;
            } finally {
              if (isMounted) setActivatingTrip(false);
            }
          }

          // Ánh xạ thành viên thật (không tạo tọa độ, tốc độ, pin, sóng, khoảng cách giả)
          const rawMembers = data.members && data.members.length > 0 ? data.members : [];
          const selfGps = userLocation || lastKnownGpsRef.current;

          const mapped: TrackingMember[] = rawMembers.map((m: TripMember, idx: number) => {
            const isSelfMember = isSameUserId(m.userId, currentUserId);
            const normalizedRole = String(m.role || '').toLowerCase();
            // Role 'admin' từ BE được đối xử như 'member' trên giao diện
            const memberRole: TrackingMember['role'] =
              normalizedRole === 'leader' || isSameUserId(m.userId, data.leaderId)
                ? 'leader'
                : normalizedRole === 'sweeper'
                  ? 'sweeper'
                  : 'member';
            const memberLngLat: [number, number] =
              isSelfMember && selfGps ? [selfGps.lng, selfGps.lat] : [0, 0];
            return {
              id: m.userId || String(idx),
              name: m.name || m.nickname || m.username || `Thành viên ${idx + 1}`,
              avatar: m.avatar || '',
              role: memberRole,
              status: 'normal' as MemberStatus,
              lngLat: memberLngLat,
              speed: null,
              battery: isSelfMember ? deviceBatteryRef.current : null,
              distanceToLeader: 0,
              signal: isSelfMember ? deviceSignalRef.current : null,
              locationDesc:
                tripStatus === 'stay'
                  ? 'Đang nghỉ ngơi'
                  : isSelfMember
                    ? selfGps
                      ? 'Vị trí của bạn'
                      : 'Đang lấy vị trí GPS...'
                    : 'Chưa có tín hiệu GPS',
            };
          });

          // Đảm bảo chính mình luôn có mặt trong danh sách đội hình
          const hasMe = mapped.some((m) => isSameUserId(m.id, currentUserId));
          if (!hasMe && currentUserId) {
            mapped.unshift({
              id: currentUserId,
              name: currentUser?.name || currentUser?.username || 'Bạn',
              avatar: currentUser?.avatar || '',
              role: isSameUserId(data.leaderId, currentUserId) ? 'leader' : 'member',
              status: 'normal',
              lngLat: selfGps ? [selfGps.lng, selfGps.lat] : [0, 0],
              speed: null,
              battery: deviceBatteryRef.current,
              distanceToLeader: 0,
              signal: deviceSignalRef.current,
              locationDesc:
                tripStatus === 'stay'
                  ? 'Đang nghỉ ngơi'
                  : selfGps
                    ? 'Vị trí của bạn'
                    : 'Đang lấy vị trí GPS...',
            });
          }

          if (mapped.length > 0) {
            setTrackedMembers(mapped);
          }
        }
      } catch (err: unknown) {
        if (isMounted) {
          setTripLoadError(
            getTripErrorMessage(
              err,
              'Không tìm thấy dữ liệu hành trình hoặc bạn chưa tham gia vào chuyến đi này.'
            )
          );
        }
      } finally {
        if (isMounted) setLoadingTrip(false);
      }
    };
    fetchTrip();
    return () => {
      isMounted = false;
    };
  }, [tripId, currentUserId, startTrip, tripRetryCount]);

  const isLeader = useMemo(() => {
    if (!realTrip || !currentUserId) return false;
    if (isSameUserId(realTrip.leaderId, currentUserId)) return true;
    return String(realTrip.myRole || '').toLowerCase() === 'leader';
  }, [realTrip, currentUserId]);

  useEffect(() => {
    isLeaderRef.current = isLeader;
  }, [isLeader]);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  useEffect(() => {
    const me = trackedMembers.find((m) => currentUserId && isSameUserId(m.id, currentUserId));
    if (me) {
      myMemberStatusRef.current = me.status;
    }
  }, [trackedMembers, currentUserId]);

  const pushMemberMarkerToMap = useCallback(
    (m: {
      id: string;
      name?: string;
      avatar?: string;
      role?: string;
      status: MemberStatus;
      lngLat: [number, number];
      isMe?: boolean;
    }) => {
      if (!isValidLngLat(m.lngLat)) return;
      webViewRef.current?.postMessage(
        JSON.stringify({
          type: 'UPDATE_POSITION',
          id: m.id,
          name: m.name || 'Thành viên',
          avatar: m.avatar || '',
          role: m.role === 'leader' ? 'leader' : 'member',
          status: m.status,
          lat: m.lngLat[1],
          lng: m.lngLat[0],
          isMe: Boolean(m.isMe),
        })
      );
    },
    []
  );

  // Xác nhận khi người dùng bấm Back lúc chuyến đi đang hoạt động (tránh vô tình thoát)
  const handleConfirmLeaveScreen = useCallback(() => {
    if (hasCompletedRef.current || String(realTrip?.status || '').toUpperCase() === 'COMPLETED') {
      navigation.goBack();
      return;
    }
    Alert.alert(
      'Rời khỏi bản đồ theo dõi?',
      'Kết nối trực tuyến sẽ tạm dừng cho đến khi bạn mở lại chuyến đi này.',
      [
        { text: 'Ở lại', style: 'cancel' },
        { text: 'Rời màn hình', style: 'destructive', onPress: () => navigation.goBack() },
      ]
    );
  }, [navigation, realTrip?.status]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (isSearchOpen) {
        setIsSearchOpen(false);
        return true;
      }
      if (showCelebrationModal || showStopConfirmModal || showStayConfirmModal || showCheckIn || showSosModal || showOffRouteModal || showWeakSignalModal || showDisconnectedModal) {
        return false;
      }
      if (!hasCompletedRef.current && String(realTrip?.status || '').toUpperCase() !== 'COMPLETED') {
        handleConfirmLeaveScreen();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [
    handleConfirmLeaveScreen,
    isSearchOpen,
    realTrip?.status,
    showCelebrationModal,
    showStopConfirmModal,
    showStayConfirmModal,
    showCheckIn,
    showSosModal,
    showOffRouteModal,
    showWeakSignalModal,
    showDisconnectedModal,
  ]);

  // Decode lộ trình thật từ Backend Trip Graph hoặc route đã lưu
  const routePolylineCoords = useMemo(() => {
    if (graphMainRouteCoords.length > 0) {
      return graphMainRouteCoords;
    }
    const crCoords = (realTrip as any)?.polylineCoords;
    if (Array.isArray(crCoords) && crCoords.length > 0) {
      return crCoords;
    }
    const tripRoute = (realTrip as any)?.route;
    if (tripRoute?.polylineCoords && tripRoute.polylineCoords.length > 0) {
      return tripRoute.polylineCoords;
    }
    if (tripRoute?.polyline) {
      try {
        return decodePolyline(tripRoute.polyline);
      } catch { }
    }
    return [];
  }, [graphMainRouteCoords, realTrip]);

  // Điểm đến cuối cùng (Destination) — ưu tiên graphMainWaypoints khớp assignedBranchId & nextTargetCoord
  const destinationCoord = useMemo(() => {
    const waypoints: any[] =
      graphMainWaypoints.length > 0
        ? graphMainWaypoints
        : (realTrip as any)?.waypoints || (realTrip as any)?.route?.waypoints || [];
    if (waypoints.length > 0) {
      const last = waypoints[waypoints.length - 1];
      if (Number.isFinite(last?.lat) && Number.isFinite(last?.lng)) {
        return { lat: last.lat, lng: last.lng, name: last.name || 'Điểm kết thúc' };
      }
    }
    return null;
  }, [realTrip, graphMainWaypoints]);

  // ── Bottom Sheet Gesture (3 Trạng thái: Thu nhỏ hẳn 68px, Vừa 38%, Mở rộng 78%) ──
  const EXPANDED_OFFSET = 0;
  const COLLAPSED_OFFSET = SHEET_EXPANDED_HEIGHT - SHEET_COLLAPSED_HEIGHT;
  const MINIMIZED_OFFSET = SHEET_EXPANDED_HEIGHT - SHEET_MIN_HEIGHT;

  type SheetState = 'minimized' | 'collapsed' | 'expanded';
  const currentSheetState = useRef<SheetState>('collapsed');
  const sheetY = useRef(new Animated.Value(COLLAPSED_OFFSET)).current;

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 5,
      onPanResponderMove: (_, g) => {
        let baseY = COLLAPSED_OFFSET;
        if (currentSheetState.current === 'expanded') baseY = EXPANDED_OFFSET;
        else if (currentSheetState.current === 'minimized') baseY = MINIMIZED_OFFSET;

        const next = baseY + g.dy;
        sheetY.setValue(Math.max(EXPANDED_OFFSET, Math.min(MINIMIZED_OFFSET, next)));
      },
      onPanResponderRelease: (_, g) => {
        let nextState: SheetState = 'collapsed';
        if (currentSheetState.current === 'expanded') {
          if (g.dy > 130) {
            nextState = 'minimized';
          } else if (g.dy > 45) {
            nextState = 'collapsed';
          } else {
            nextState = 'expanded';
          }
        } else if (currentSheetState.current === 'collapsed') {
          if (g.dy < -50) {
            nextState = 'expanded';
          } else if (g.dy > 50) {
            nextState = 'minimized';
          } else {
            nextState = 'collapsed';
          }
        } else {
          // currently minimized
          if (g.dy < -130) {
            nextState = 'expanded';
          } else if (g.dy < -35) {
            nextState = 'collapsed';
          } else {
            nextState = 'minimized';
          }
        }

        currentSheetState.current = nextState;
        const toVal =
          nextState === 'expanded'
            ? EXPANDED_OFFSET
            : nextState === 'minimized'
              ? MINIMIZED_OFFSET
              : COLLAPSED_OFFSET;

        Animated.spring(sheetY, {
          toValue: toVal,
          bounciness: 4,
          useNativeDriver: true,
        }).start();
      },
    })
  ).current;

  // Toggle theo chu kỳ khi bấm thanh nắm: minimized -> collapsed -> expanded -> collapsed
  const handleToggleSheet = useCallback(() => {
    const next: SheetState =
      currentSheetState.current === 'collapsed' ? 'expanded' : 'collapsed';
    currentSheetState.current = next;
    const toVal = next === 'expanded' ? EXPANDED_OFFSET : COLLAPSED_OFFSET;
    Animated.spring(sheetY, { toValue: toVal, bounciness: 4, useNativeDriver: true }).start();
  }, [sheetY, EXPANDED_OFFSET, COLLAPSED_OFFSET]);

  // ── WebSocket Connection theo module/tracking/model/message ────────────────
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const pendingInitialGpsRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastKnownGpsRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastSentPositionAtRef = useRef<number>(0);

  // Gửi thông điệp toạ độ lên WebSocket (module/tracking/model/message/PositionMessage.go)
  const sendPositionWs = useCallback((lat: number, lng: number, options?: { force?: boolean }) => {
    lastKnownGpsRef.current = { lat, lng };

    const socket = wsRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      pendingInitialGpsRef.current = { lat, lng };
      return;
    }

    const now = Date.now();
    if (!options?.force && now - lastSentPositionAtRef.current < MIN_POSITION_SEND_INTERVAL_MS) {
      return;
    }

    const payload: OutboundPositionPayload = {
      lat,
      lng,
      batteryPercent: Math.max(0, Math.min(100, Math.round(deviceBatteryRef.current))),
      signalDbm: signalBarsToDbm(deviceSignalRef.current),
    };
    const frame: TrackingOutboundFrame = {
      type: 'tracking.position',
      payload,
    };
    socket.send(JSON.stringify(frame));
    lastSentPositionAtRef.current = now;
    pendingInitialGpsRef.current = null;
  }, []);

  const sendPositionWsRef = useRef(sendPositionWs);
  useEffect(() => {
    sendPositionWsRef.current = sendPositionWs;
  }, [sendPositionWs]);

  // Hàm thử kết nối lại WebSocket thủ công
  const handleRetryWs = useCallback(() => {
    reconnectAttemptRef.current = 0;
    hasTriggeredDisconnectedRef.current = false;
    hasTriggeredWeakSignalRef.current = false;
    setShowDisconnectedModal(false);
    setWsStatus('connecting');
    setWsError(null);
    setReconnectTrigger((prev) => prev + 1);
  }, []);

  useEffect(() => {
    const rtStatus = String(realTrip?.status || '').toUpperCase();
    const canJoinTrackingRoom =
      !hasCompleted && (rtStatus === 'ACTIVE' || rtStatus === 'STAY');
    if (!tripId || loadingTrip || activatingTrip || !realTrip || !canJoinTrackingRoom) {
      if (!loadingTrip && !activatingTrip && realTrip && !canJoinTrackingRoom) {
        setWsStatus('disconnected');
        setWsError(
          hasCompleted || rtStatus === 'COMPLETED'
            ? 'Chuyến đi đã hoàn thành.'
            : 'Chuyến đi chưa bắt đầu.'
        );
      }
      return;
    }
    let activeSocket: WebSocket | null = null;
    let isCancelled = false;

    const clearReconnectTimer = () => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };

    const detachSocketHandlers = (socket: WebSocket) => {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
    };

    const scheduleReconnect = (closeCode: number) => {
      if (isCancelled) return;
      const attemptIndex = reconnectAttemptRef.current;
      if (attemptIndex >= WS_RECONNECT_DELAYS_MS.length) {
        setWsStatus('disconnected');
        setWsError(`Mất kết nối đồng bộ trực tiếp (mã: ${closeCode})`);
        if (!hasTriggeredDisconnectedRef.current) {
          hasTriggeredDisconnectedRef.current = true;
          setShowWeakSignalModal(false);
          setShowDisconnectedModal(true);
        }
        return;
      }

      const delayMs = WS_RECONNECT_DELAYS_MS[attemptIndex];
      const nextAttempt = attemptIndex + 1;
      reconnectAttemptRef.current = nextAttempt;
      setWsStatus('connecting');
      setWsError(`Đang kết nối lại (lần ${nextAttempt}/${WS_RECONNECT_DELAYS_MS.length})...`);

      // Gọi refresh token trước khi reconnect (giữ refreshToken mới nếu Backend xoay vòng)
      clearReconnectTimer();
      reconnectTimerRef.current = setTimeout(async () => {
        if (isCancelled) return;
        try {
          const refreshTok = await tokenStorage.getRefreshToken();
          if (refreshTok) {
            const refreshed = await authService.refreshToken(refreshTok);
            if (refreshed?.access_token) {
              await tokenStorage.saveTokens(
                refreshed.access_token,
                refreshed.refresh_token || refreshTok
              );
            }
          }
        } catch (refreshErr: unknown) {
          const status = (refreshErr as { response?: { status?: number } })?.response?.status;
          if (status === 401) {
            setWsStatus('disconnected');
            setWsError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
            return;
          }
          // Giữ access token hiện tại nếu lỗi mạng tạm thời
        }
        if (!isCancelled) {
          connectWs();
        }
      }, delayMs);
    };

    const connectWs = async () => {
      if (isCancelled) return;
      try {
        setWsStatus('connecting');
        if (reconnectAttemptRef.current === 0) {
          setWsError(null);
        }

        const token = await tokenStorage.getAccessToken();
        if (isCancelled) return;
        if (!token) {
          setWsStatus('disconnected');
          setWsError('Chưa có phiên đăng nhập hợp lệ.');
          return;
        }

        const wsHost = API_BASE_URL.replace(/^http/i, 'ws').replace(/\/v1\/?$/, '');
        // Backend LiftAccessToken.go yêu cầu param ?access_token=
        const wsUrl = `${wsHost}/v1/realtime/rooms/${tripId}?access_token=${encodeURIComponent(token)}`;

        if (activeSocket) {
          detachSocketHandlers(activeSocket);
          activeSocket.close(WS_NORMAL_CLOSE_CODE);
        }

        const socket = new WebSocket(wsUrl);
        activeSocket = socket;
        wsRef.current = socket;

        socket.onopen = () => {
          if (isCancelled || wsRef.current !== socket) {
            detachSocketHandlers(socket);
            socket.close(WS_NORMAL_CLOSE_CODE);
            return;
          }
          clearReconnectTimer();
          reconnectAttemptRef.current = 0;
          hasAttemptedAutoStayPublicRef.current = false;
          hasTriggeredDisconnectedRef.current = false;
          hasTriggeredWeakSignalRef.current = false;
          setShowDisconnectedModal(false);
          setIsOfflineMapActive(false);
          setWsStatus('connected');
          setWsError(null);

          // Gửi ngay vị trí GPS đầu tiên đã chờ trước khi WebSocket mở
          const queuedFix = pendingInitialGpsRef.current || lastKnownGpsRef.current;
          if (queuedFix) {
            sendPositionWsRef.current(queuedFix.lat, queuedFix.lng, { force: true });
          }
        };

        socket.onmessage = (event) => {
          if (isCancelled || wsRef.current !== socket) return;
          try {
            const frame = JSON.parse(event.data) as TrackingInboundFrame;
            if (!frame || typeof frame.type !== 'string') return;

            switch (frame.type) {
              case 'tracking.positions': {
                if (!Array.isArray(frame.payload)) return;
                const presentIds = new Set<string>();
                const selfUpdateItems = frame.payload;

                // Xử lý tín hiệu kết nối & trạng thái hoàn thành từ Backend cho chính mình
                for (const item of selfUpdateItems) {
                  if (!item.userId) continue;
                  const pId = item.userId.toLowerCase();
                  presentIds.add(pId);

                  if (isSameUserId(item.userId, currentUserId)) {
                    if (item.driveStatus === 'COMPLETED' && !hasCompletedRef.current) {
                      hasCompletedRef.current = true;
                      setHasCompleted(true);
                      setShowCelebrationModal(true);
                    }
                    if (item.connectionStatus === 'DISCONNECTED') {
                      if (!hasTriggeredDisconnectedRef.current) {
                        hasTriggeredDisconnectedRef.current = true;
                        setShowWeakSignalModal(false);
                        setShowDisconnectedModal(true);
                      }
                    } else if (item.connectionStatus === 'UNSTABLE' || item.signalBars === 1) {
                      if (!hasTriggeredWeakSignalRef.current && !hasTriggeredDisconnectedRef.current) {
                        hasTriggeredWeakSignalRef.current = true;
                        setShowWeakSignalModal(true);
                      }
                    }
                  }
                }

                setTrackedMembers((prev) => {
                  const updated = [...prev];
                  const leaderMember = updated.find((m) => isLeaderRole(m.role));

                  for (const p of selfUpdateItems) {
                    if (!p.userId) continue;
                    const pId = p.userId.toLowerCase();
                    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng) || (p.lat === 0 && p.lng === 0)) {
                      continue;
                    }

                    const isSelf = isSameUserId(p.userId, currentUserId);
                    const driveStatus: DriveStatus = p.driveStatus;
                    const connStatus: ConnectionStatus = p.connectionStatus;
                    const isDeviated = driveStatus === 'DEVIATED';
                    const isCompleted = driveStatus === 'COMPLETED';
                    const isDisconnected = connStatus === 'DISCONNECTED';
                    const isUnstable = connStatus === 'UNSTABLE';
                    const isReconnecting = connStatus === 'RECONNECTING';

                    memberTickMetaRef.current[pId] = {
                      driveStatus,
                      connectionStatus: connStatus,
                      seenOnTick: true,
                      missingTicks: 0,
                    };

                    let newStatus: MemberStatus = 'normal';
                    if (isCompleted) {
                      newStatus = 'normal';
                    } else if (isDisconnected) {
                      newStatus = isDeviated ? 'lost_and_no_signal' : 'no_signal';
                    } else if (isDeviated) {
                      newStatus = 'lost';
                    }

                    // Phân biệt rõ UNSTABLE (tín hiệu yếu 1 vạch) vs DISCONNECTED (mất sóng) vs RECONNECTING
                    const clampedBars = Math.max(0, Math.min(4, p.signalBars));
                    const displaySignal: number | null = isDisconnected
                      ? null
                      : isUnstable
                        ? 1
                        : isReconnecting
                          ? clampedBars > 0
                            ? 1
                            : null
                          : clampedBars;

                    let locationDesc = 'Đang di chuyển trên lộ trình';
                    if (isCompleted) {
                      locationDesc = 'Đã hoàn thành chuyến đi';
                    } else if (isDisconnected) {
                      locationDesc = isDeviated ? 'Lệch lộ trình, mất kết nối' : 'Mất kết nối trực tuyến';
                    } else if (isReconnecting) {
                      locationDesc = 'Đang kết nối lại...';
                    } else if (isDeviated && isUnstable) {
                      locationDesc = 'Đang lệch lộ trình, tín hiệu yếu';
                    } else if (isDeviated) {
                      locationDesc = 'Đang lệch khỏi lộ trình';
                    } else if (isUnstable) {
                      locationDesc = 'Tín hiệu không ổn định';
                    } else if (driveStatus === 'STOP') {
                      locationDesc = 'Đang tạm dừng';
                    } else if (driveStatus === 'StayPublic' || driveStatus === 'StayPrivate') {
                      locationDesc = 'Đang nghỉ ngơi';
                    }

                    const idx = updated.findIndex((m) => isSameUserId(m.id, p.userId));
                    const distToLeaderKm =
                      leaderMember &&
                        isValidLngLat(leaderMember.lngLat) &&
                        !isSameUserId(leaderMember.id, p.userId)
                        ? Number(
                          (
                            getDistanceMeters(
                              p.lat,
                              p.lng,
                              leaderMember.lngLat[1],
                              leaderMember.lngLat[0]
                            ) / 1000
                          ).toFixed(2)
                        )
                        : 0;

                    if (idx >= 0) {
                      updated[idx] = {
                        ...updated[idx],
                        lngLat: isSelf ? updated[idx].lngLat : [p.lng, p.lat],
                        status: newStatus,
                        battery: isSelf ? updated[idx].battery : p.batteryPercent,
                        signal: isSelf ? updated[idx].signal : displaySignal,
                        distanceToLeader: distToLeaderKm,
                        locationDesc,
                      };
                    } else if (!isSelf) {
                      // Tra cứu thông tin tên/avatar/vai trò thật từ danh sách thành viên trip
                      const tripMember = realTripMembersRef.current.find((tm) =>
                        isSameUserId(tm.userId, p.userId)
                      );
                      const rawRole = String(tripMember?.role || '').toLowerCase();
                      const resolvedRole: TrackingMember['role'] =
                        rawRole === 'leader'
                          ? 'leader'
                          : rawRole === 'sweeper'
                            ? 'sweeper'
                            : 'member';

                      updated.push({
                        id: p.userId,
                        name:
                          tripMember?.name ||
                          tripMember?.nickname ||
                          tripMember?.username ||
                          'Thành viên',
                        avatar: tripMember?.avatar || '',
                        role: resolvedRole,
                        status: newStatus,
                        lngLat: [p.lng, p.lat],
                        speed: null,
                        battery: p.batteryPercent,
                        distanceToLeader: distToLeaderKm,
                        signal: displaySignal,
                        locationDesc,
                      });
                    }

                    if (!isSelf) {
                      const matchedMember = updated.find((m) => isSameUserId(m.id, p.userId));
                      webViewRef.current?.postMessage(
                        JSON.stringify({
                          type: 'UPDATE_POSITION',
                          id: p.userId,
                          name: matchedMember?.name || 'Thành viên',
                          avatar: matchedMember?.avatar || '',
                          role: matchedMember?.role || 'member',
                          lat: p.lat,
                          lng: p.lng,
                          isMe: false,
                          status: newStatus,
                        })
                      );
                    }
                  }

                  // Xử lý các thành viên vắng mặt trong tick `tracking.positions` mới nhất
                  for (let i = 0; i < updated.length; i++) {
                    const member = updated[i];
                    const memberIdLower = member.id.toLowerCase();
                    if (presentIds.has(memberIdLower)) continue;

                    const meta = memberTickMetaRef.current[memberIdLower];
                    const nextMissing = (meta?.missingTicks ?? 0) + 1;
                    memberTickMetaRef.current[memberIdLower] = {
                      ...meta,
                      missingTicks: nextMissing,
                    };

                    if (meta?.driveStatus === 'COMPLETED') {
                      updated[i] = {
                        ...member,
                        status: 'normal',
                        locationDesc: 'Đã hoàn thành chuyến đi',
                      };
                      continue;
                    }

                    const isOfflineStatus =
                      member.status === 'no_signal' || member.status === 'lost_and_no_signal';

                    if (isStayModeRef.current && !isOfflineStatus) {
                      updated[i] = {
                        ...member,
                        status: 'normal',
                        locationDesc: 'Đang nghỉ ngơi',
                      };
                    } else if (
                      meta?.seenOnTick &&
                      nextMissing >= ABSENT_TICK_THRESHOLD &&
                      !isOfflineStatus
                    ) {
                      updated[i] = {
                        ...member,
                        locationDesc: 'Đã tạm dừng',
                      };
                    }
                  }

                  return updated;
                });
                break;
              }

              case 'stayMode':
              case 'tracking.stayMode': {
                if (!frame.payload) return;
                if (stayModePendingTimerRef.current) {
                  clearTimeout(stayModePendingTimerRef.current);
                  stayModePendingTimerRef.current = null;
                }
                const isModeStay = !!frame.payload.isChangeMode;
                setIsStayModePending(false);
                setIsStayMode(isModeStay);
                // Tự động bật chia sẻ vị trí khi nghỉ chân (tracking.userStayPublic: true) để cả đoàn vẫn thấy nhau trên bản đồ
                if (isModeStay && wsRef.current?.readyState === WebSocket.OPEN) {
                  try {
                    const pubFrame: TrackingOutboundFrame = {
                      type: 'tracking.userStayPublic',
                      payload: true,
                    };
                    wsRef.current.send(JSON.stringify(pubFrame));
                  } catch {
                    // ignore
                  }
                }

                setTrackedMembers((prev) =>
                  prev.map((m) => {
                    const meta = memberTickMetaRef.current[m.id.toLowerCase()];
                    if (meta?.driveStatus === 'COMPLETED') {
                      return m;
                    }
                    if (m.status === 'no_signal' || m.status === 'lost_and_no_signal') {
                      return m;
                    }
                    return {
                      ...m,
                      locationDesc: isModeStay
                        ? 'Đang nghỉ ngơi'
                        : 'Đang tiếp tục hành trình',
                    };
                  })
                );
                break;
              }

              case 'tracking.offRoute': {
                if (!frame.payload) return;
                const { userId, deviated, distanceM, lives, hopIndex } = frame.payload;
                const isSelf = isSameUserId(userId, currentUserId);
                if (isSelf) {
                  setMyLives(lives);
                  if (typeof hopIndex === 'number' && Number.isFinite(hopIndex)) {
                    setMyHopIndex(hopIndex);
                  }
                  setMyDeviationMeters(Math.round(distanceM || 0));
                  setShowOffRouteModal(deviated);
                }

                const metaKey = userId.toLowerCase();
                memberTickMetaRef.current[metaKey] = {
                  ...memberTickMetaRef.current[metaKey],
                  driveStatus: deviated ? 'DEVIATED' : 'OnROUTE',
                  missingTicks: 0,
                };

                setTrackedMembers((prev) =>
                  prev.map((m) => {
                    if (!isSameUserId(m.id, userId)) return m;
                    const wasOffline =
                      m.status === 'no_signal' || m.status === 'lost_and_no_signal';
                    const nextStatus: MemberStatus = wasOffline
                      ? deviated
                        ? 'lost_and_no_signal'
                        : 'no_signal'
                      : deviated
                        ? 'lost'
                        : 'normal';
                    const updatedMember = {
                      ...m,
                      status: nextStatus,
                      locationDesc: deviated
                        ? `Đang lệch lộ trình (${Math.round(distanceM || 0)}m)`
                        : 'Đã quay lại lộ trình chính',
                    };
                    pushMemberMarkerToMap({ ...updatedMember, isMe: isSelf });
                    return updatedMember;
                  })
                );
                break;
              }

              case 'tracking.life': {
                if (!frame.payload) return;
                const { userId, lives, immuneUntil, exhausted } = frame.payload;
                if (isSameUserId(userId, currentUserId)) {
                  setMyLives(lives);
                  if (immuneUntil) {
                    const untilMs = Date.parse(immuneUntil);
                    if (!Number.isNaN(untilMs) && untilMs > Date.now()) {
                      setImmuneUntilMs(untilMs);
                    }
                  }
                  if (exhausted) {
                    Alert.alert(
                      'Cảnh báo lệch lộ trình',
                      'Đã hết lượt cảnh báo lệch tuyến, đang chờ hệ thống tính đường quay lại tuyến.'
                    );
                  }
                }
                break;
              }

              case 'tracking.redirect': {
                if (!frame.payload) return;
                const { userId, status, reason, target, polyline: redirectPoly, distanceM, durationS } =
                  frame.payload;
                if (!isSameUserId(userId, currentUserId)) return;

                if (status === 'pending') {
                  setRedirectState((prev) => ({
                    status: 'pending',
                    reason,
                    targetName: target?.name ? decodeHtmlEntities(target.name) : prev?.targetName,
                    distanceM: reason === 'refresh' ? prev?.distanceM : undefined,
                    durationS: reason === 'refresh' ? prev?.durationS : undefined,
                  }));
                } else if (status === 'ready') {
                  const coords = redirectPoly ? decodePolyline(redirectPoly) : [];
                  if (coords.length >= 2) {
                    setRedirectCoords(coords);
                    webViewRef.current?.postMessage(
                      JSON.stringify({
                        type: 'SET_REDIRECT_ROUTE',
                        coords,
                      })
                    );
                    setRedirectState({
                      status: 'ready',
                      reason,
                      targetName: target?.name ? decodeHtmlEntities(target.name) : undefined,
                      distanceM,
                      durationS,
                    });
                  } else {
                    setRedirectCoords([]);
                    webViewRef.current?.postMessage(
                      JSON.stringify({ type: 'CLEAR_REDIRECT_ROUTE' })
                    );
                    setRedirectState({
                      status: 'failed',
                      reason: 'providerError',
                      targetName: target?.name ? decodeHtmlEntities(target.name) : undefined,
                      errorMessage: 'Không thể giải mã đường quay lại tuyến.',
                    });
                  }
                } else if (status === 'failed') {
                  if (reason !== 'refresh') {
                    setRedirectCoords([]);
                    webViewRef.current?.postMessage(
                      JSON.stringify({ type: 'CLEAR_REDIRECT_ROUTE' })
                    );
                  }
                  setRedirectState({
                    status: 'failed',
                    reason,
                    targetName: target?.name ? decodeHtmlEntities(target.name) : undefined,
                    errorMessage: getRedirectFailureMessage(reason),
                  });
                } else if (status === 'cleared') {
                  setRedirectCoords([]);
                  webViewRef.current?.postMessage(
                    JSON.stringify({ type: 'CLEAR_REDIRECT_ROUTE' })
                  );
                  setRedirectState(null);
                }
                break;
              }

              case 'tracking.connection': {
                if (!frame.payload) return;
                const { userId, connectionStatus } = frame.payload;
                const metaKey = userId.toLowerCase();
                memberTickMetaRef.current[metaKey] = {
                  ...memberTickMetaRef.current[metaKey],
                  connectionStatus,
                  missingTicks: memberTickMetaRef.current[metaKey]?.missingTicks ?? 0,
                };

                setTrackedMembers((prev) =>
                  prev.map((m) => {
                    if (!isSameUserId(m.id, userId)) return m;
                    if (memberTickMetaRef.current[metaKey]?.driveStatus === 'COMPLETED') {
                      return m;
                    }
                    const isLost = m.status === 'lost' || m.status === 'lost_and_no_signal';
                    if (connectionStatus === 'RECONNECTING') {
                      return {
                        ...m,
                        status: isLost ? 'lost' : 'normal',
                        locationDesc: 'Đang kết nối lại...',
                      };
                    }
                    if (connectionStatus === 'UNSTABLE') {
                      return {
                        ...m,
                        signal: 1,
                        status: isLost ? 'lost' : 'normal',
                        locationDesc: isLost
                          ? 'Đang lệch lộ trình, tín hiệu yếu'
                          : 'Tín hiệu không ổn định',
                      };
                    }
                    if (connectionStatus === 'DISCONNECTED') {
                      const updatedMember = {
                        ...m,
                        signal: null,
                        status: (isLost ? 'lost_and_no_signal' : 'no_signal') as MemberStatus,
                        locationDesc: 'Mất kết nối trực tuyến',
                      };
                      pushMemberMarkerToMap({
                        ...updatedMember,
                        isMe: isSameUserId(m.id, currentUserId),
                      });
                      return updatedMember;
                    }
                    return m;
                  })
                );
                break;
              }

              case 'system.presence': {
                if (!frame.payload) return;
                const { userId, online } = frame.payload;
                const metaKey = userId.toLowerCase();
                setTrackedMembers((prev) =>
                  prev.map((m) => {
                    if (!isSameUserId(m.id, userId)) return m;
                    if (memberTickMetaRef.current[metaKey]?.driveStatus === 'COMPLETED') {
                      return m;
                    }
                    const wasDeviated =
                      m.status === 'lost' ||
                      m.status === 'lost_and_no_signal' ||
                      memberTickMetaRef.current[metaKey]?.driveStatus === 'DEVIATED';

                    if (online) {
                      // Không tạo số vạch sóng giả và không ghi đè trạng thái lệch tuyến về normal
                      const restoredStatus: MemberStatus = wasDeviated ? 'lost' : 'normal';
                      const updatedMember = {
                        ...m,
                        status: restoredStatus,
                        locationDesc: wasDeviated
                          ? m.locationDesc
                          : isStayModeRef.current
                            ? 'Đang nghỉ ngơi'
                            : m.status === 'no_signal'
                              ? 'Đã kết nối lại'
                              : m.locationDesc,
                      };
                      pushMemberMarkerToMap({
                        ...updatedMember,
                        isMe: isSameUserId(m.id, currentUserId),
                      });
                      return updatedMember;
                    }

                    const offlineMember = {
                      ...m,
                      signal: null,
                      status: (wasDeviated ? 'lost_and_no_signal' : 'no_signal') as MemberStatus,
                      locationDesc: wasDeviated
                        ? 'Lệch lộ trình, mất kết nối'
                        : 'Mất kết nối trực tuyến',
                    };
                    pushMemberMarkerToMap({
                      ...offlineMember,
                      isMe: isSameUserId(m.id, currentUserId),
                    });
                    return offlineMember;
                  })
                );
                break;
              }

              case 'system.error':
              case 'tracking.success':
                break;

              case 'tracking.onLeave': {
                if (typeof frame.payload !== 'string') break;
                const match = frame.payload.match(
                  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
                );
                const leftUserId = match?.[0];
                if (!leftUserId) break;
                const metaKey = leftUserId.toLowerCase();
                memberTickMetaRef.current[metaKey] = {
                  ...memberTickMetaRef.current[metaKey],
                  connectionStatus: 'DISCONNECTED',
                  missingTicks: 0,
                };
                setTrackedMembers((prev) =>
                  prev.map((m) => {
                    if (!isSameUserId(m.id, leftUserId)) return m;
                    if (memberTickMetaRef.current[metaKey]?.driveStatus === 'COMPLETED') {
                      return m;
                    }
                    const isLost = m.status === 'lost' || m.status === 'lost_and_no_signal';
                    const leftMember = {
                      ...m,
                      signal: null,
                      status: (isLost ? 'lost_and_no_signal' : 'no_signal') as MemberStatus,
                      locationDesc: 'Đã rời phiên theo dõi',
                    };
                    pushMemberMarkerToMap({
                      ...leftMember,
                      isMe: isSameUserId(m.id, currentUserId),
                    });
                    return leftMember;
                  })
                );
                break;
              }

              case 'tracking.snapshot': {
                const snap = frame.payload as TrackingSnapshotPayload | undefined;
                if (!snap) break;
                const snapStatus = String(snap.status || '').toLowerCase();
                if (snapStatus === 'stay') {
                  setIsStayMode(true);
                  if (!hasAttemptedAutoStayPublicRef.current && wsRef.current?.readyState === WebSocket.OPEN) {
                    hasAttemptedAutoStayPublicRef.current = true;
                    try {
                      wsRef.current.send(
                        JSON.stringify({
                          type: 'tracking.userStayPublic',
                          payload: true,
                        } as TrackingOutboundFrame)
                      );
                    } catch {
                      // ignore
                    }
                  }
                } else if (snapStatus === 'active') {
                  setIsStayMode(false);
                  hasAttemptedAutoStayPublicRef.current = false;
                } else if (snapStatus === 'completed' && !hasCompletedRef.current) {
                  hasCompletedRef.current = true;
                  setHasCompleted(true);
                  setShowCelebrationModal(true);
                }

                const ridersMap = snap.riders;
                if (ridersMap && typeof ridersMap === 'object') {
                  if (currentUserId) {
                    const selfEntry = Object.entries(ridersMap).find(([rid]) =>
                      isSameUserId(rid, currentUserId)
                    );
                    if (selfEntry) {
                      const [, selfSnap] = selfEntry;
                      if (typeof selfSnap?.lives === 'number') {
                        setMyLives(selfSnap.lives);
                      }
                      if (typeof selfSnap?.hopIndex === 'number' && Number.isFinite(selfSnap.hopIndex)) {
                        setMyHopIndex(selfSnap.hopIndex);
                      }
                      if (selfSnap?.immuneUntil) {
                        const untilMs = Date.parse(selfSnap.immuneUntil);
                        if (!Number.isNaN(untilMs) && untilMs > Date.now()) {
                          setImmuneUntilMs(untilMs);
                        }
                      }
                      if (String(selfSnap?.trackingStatus || '') === 'COMPLETED' && !hasCompletedRef.current) {
                        hasCompletedRef.current = true;
                        setHasCompleted(true);
                        setShowCelebrationModal(true);
                      }
                      const snapRedirect = selfSnap?.redirect;
                      if (snapRedirect) {
                        const targetNameRaw = snapRedirect.target?.Name || snapRedirect.target?.name;
                        const targetName = targetNameRaw ? decodeHtmlEntities(targetNameRaw) : undefined;
                        if (snapRedirect.polyline) {
                          const decodedRedirect = decodePolyline(snapRedirect.polyline);
                          if (decodedRedirect.length >= 2) {
                            setRedirectCoords(decodedRedirect);
                            webViewRef.current?.postMessage(
                              JSON.stringify({
                                type: 'SET_REDIRECT_ROUTE',
                                coords: decodedRedirect,
                              })
                            );
                            setRedirectState({
                              status: 'ready',
                              reason: (snapRedirect.reason as RedirectReason) || 'confirmed',
                              targetName,
                              distanceM: snapRedirect.distanceM,
                              durationS: snapRedirect.durationS,
                            });
                          }
                        } else if (snapRedirect.pending) {
                          setRedirectState({
                            status: 'pending',
                            reason: (snapRedirect.reason as RedirectReason) || 'confirmed',
                            targetName,
                          });
                        } else if (snapRedirect.failed) {
                          setRedirectState({
                            status: 'failed',
                            reason: (snapRedirect.reason as RedirectReason) || 'providerError',
                            targetName,
                            errorMessage: getRedirectFailureMessage(snapRedirect.reason as RedirectReason),
                          });
                        }
                      }
                    }
                  }

                  setTrackedMembers((prev) =>
                    prev.map((m) => {
                      const entry = Object.entries(ridersMap).find(([rid]) =>
                        isSameUserId(rid, m.id)
                      );
                      if (!entry) return m;
                      const [rid, rState] = entry;
                      const hasCoords =
                        typeof rState?.lat === 'number' &&
                        typeof rState?.lng === 'number' &&
                        Number.isFinite(rState.lat) &&
                        Number.isFinite(rState.lng) &&
                        (Math.abs(rState.lat) >= 0.0001 || Math.abs(rState.lng) >= 0.0001);
                      const isSelf = isSameUserId(m.id, currentUserId);
                      const nextLngLat: [number, number] =
                        !isSelf && hasCoords ? [rState.lng!, rState.lat!] : m.lngLat;
                      const tStatus = String(rState?.trackingStatus || '') as DriveStatus;
                      const connStatus = String(rState?.connectionStatus || 'CONNECTING') as ConnectionStatus;
                      const isDeviated = tStatus === 'DEVIATED';
                      const isDisconnected = connStatus === 'DISCONNECTED';

                      memberTickMetaRef.current[rid.toLowerCase()] = {
                        driveStatus: tStatus,
                        connectionStatus: connStatus,
                        seenOnTick: hasCoords,
                        missingTicks: 0,
                      };

                      let nextStatus: MemberStatus = 'normal';
                      if (tStatus === 'COMPLETED') {
                        nextStatus = 'normal';
                      } else if (isDisconnected) {
                        nextStatus = isDeviated ? 'lost_and_no_signal' : 'no_signal';
                      } else if (isDeviated) {
                        nextStatus = 'lost';
                      }

                      let nextDesc = m.locationDesc;
                      if (tStatus === 'StayPrivate' || tStatus === 'StayPublic') {
                        nextDesc = 'Đang nghỉ ngơi';
                      } else if (tStatus === 'COMPLETED') {
                        nextDesc = 'Đã hoàn thành chuyến đi';
                      } else if (isDisconnected) {
                        nextDesc = isDeviated ? 'Lệch lộ trình, mất kết nối' : 'Mất kết nối trực tuyến';
                      } else if (isDeviated) {
                        nextDesc = 'Đang lệch khỏi lộ trình';
                      } else if (hasCoords && !isSelf) {
                        nextDesc = 'Đang di chuyển trên lộ trình';
                      }

                      const updatedMember: TrackingMember = {
                        ...m,
                        lngLat: nextLngLat,
                        status: nextStatus,
                        signal: isDisconnected ? null : m.signal,
                        locationDesc: nextDesc,
                      };
                      pushMemberMarkerToMap({ ...updatedMember, isMe: isSelf });
                      return updatedMember;
                    })
                  );
                }
                break;
              }

              default:
                break;
            }
          } catch {
            // Bỏ qua thông điệp WS không đúng định dạng JSON
          }
        };

        socket.onerror = () => {
          if (isCancelled || wsRef.current !== socket) return;
          if (reconnectAttemptRef.current === 0) {
            setWsStatus('connecting');
          }
        };

        socket.onclose = (e) => {
          if (isCancelled || wsRef.current !== socket) return;
          if (e.code === WS_NORMAL_CLOSE_CODE) {
            clearReconnectTimer();
            setWsStatus('disconnected');
            setWsError('Phòng theo dõi đã kết thúc');
            return;
          }
          scheduleReconnect(e.code);
        };
      } catch {
        if (!isCancelled) {
          scheduleReconnect(1006);
        }
      }
    };

    connectWs();

    return () => {
      isCancelled = true;
      clearReconnectTimer();
      if (activeSocket) {
        detachSocketHandlers(activeSocket);
        activeSocket.close(WS_NORMAL_CLOSE_CODE);
      }
      if (wsRef.current === activeSocket) {
        wsRef.current = null;
      }
    };
  }, [tripId, currentUserId, reconnectTrigger, loadingTrip, activatingTrip, realTrip?.status, hasCompleted, pushMemberMarkerToMap]);

  // Lắng nghe AppState (quay lại từ nền / mở khoá màn hình) -> gửi tracking.resync hoặc kết nối lại ngay
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      const rtStatus = String(realTrip?.status || '').toUpperCase();
      if (hasCompletedRef.current || (rtStatus !== 'ACTIVE' && rtStatus !== 'STAY')) return;
      const socket = wsRef.current;
      if (socket && socket.readyState === WebSocket.OPEN) {
        try {
          socket.send(
            JSON.stringify({
              type: 'tracking.resync',
              payload: {},
            } as TrackingOutboundFrame)
          );
        } catch {
          handleRetryWs();
        }
      } else {
        handleRetryWs();
      }
    });
    return () => sub.remove();
  }, [realTrip?.status, handleRetryWs]);

  // Dọn dẹp timeout chờ xác nhận Stay Mode & debounce tìm kiếm khi unmount
  useEffect(() => {
    return () => {
      if (stayModePendingTimerRef.current) {
        clearTimeout(stayModePendingTimerRef.current);
        stayModePendingTimerRef.current = null;
      }
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
    };
  }, []);

  // Leader chuyển đổi chế độ nghỉ chân — chờ server xác nhận qua broadcast `stayMode`
  const handleToggleStayMode = useCallback(() => {
    if (!isLeader) {
      Alert.alert(
        'Quyền hạn hạn chế',
        'Chỉ Trưởng đoàn mới có quyền chuyển chế độ nghỉ chân cho cả đoàn.'
      );
      return;
    }
    if (isStayModePending) return;
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      Alert.alert(
        'Chưa có kết nối trực tuyến',
        'Không thể chuyển chế độ nghỉ chân khi chưa có kết nối đồng bộ trực tiếp.'
      );
      return;
    }

    const nextStay = !isStayMode;
    const frame: TrackingOutboundFrame = {
      type: 'tracking.stayMode',
      payload: nextStay,
    };
    setIsStayModePending(true);
    wsRef.current.send(JSON.stringify(frame));

    if (stayModePendingTimerRef.current) {
      clearTimeout(stayModePendingTimerRef.current);
    }
    stayModePendingTimerRef.current = setTimeout(() => {
      setIsStayModePending(false);
      stayModePendingTimerRef.current = null;
    }, STAY_MODE_PENDING_TIMEOUT_MS);
  }, [isLeader, isStayMode, isStayModePending]);

  // Xử lý khi nhấn nút Nghỉ chân: Hiện popup báo tạm dừng cảnh báo & tối ưu pin
  const handlePressStayBtn = useCallback(() => {
    if (!isLeader) {
      Alert.alert(
        'Quyền hạn hạn chế',
        'Chỉ Trưởng đoàn mới có quyền chuyển chế độ nghỉ chân cho cả đoàn.'
      );
      return;
    }
    if (isStayModePending) return;
    if (isStayMode) {
      handleToggleStayMode();
    } else {
      setShowStayConfirmModal(true);
    }
  }, [isLeader, isStayMode, isStayModePending, handleToggleStayMode]);

  // Stationary heartbeat: gửi lại tọa độ GPS gần nhất mỗi ~5s khi WS mở và đang tracking (dừng khi STAY hoặc đã hoàn thành)
  useEffect(() => {
    if (!tripId || loadingTrip || activatingTrip || hasCompleted) return;
    const heartbeatTimer = setInterval(() => {
      if (isStayModeRef.current || hasCompletedRef.current) return;
      const socket = wsRef.current;
      const lastGps = lastKnownGpsRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN || !lastGps) {
        return;
      }
      if (Date.now() - lastSentPositionAtRef.current >= MIN_POSITION_SEND_INTERVAL_MS) {
        sendPositionWsRef.current(lastGps.lat, lastGps.lng);
      }
    }, STATIONARY_HEARTBEAT_INTERVAL_MS);

    return () => {
      clearInterval(heartbeatTimer);
    };
  }, [tripId, loadingTrip, activatingTrip, hasCompleted]);

  // Yêu cầu lại quyền GPS từ banner cảnh báo
  const handleRequestGpsPermission = useCallback(async () => {
    try {
      const res = await Location.requestForegroundPermissionsAsync();
      if (res.status === 'granted') {
        setGpsPermissionDenied(false);
        setGpsRetryTrigger((prev) => prev + 1);
      } else if (!res.canAskAgain) {
        await Linking.openSettings();
      }
    } catch {
      // Bỏ qua nếu không thể mở cài đặt hệ thống
    }
  }, []);

  // ── GPS Thật với expo-location (Live Realtime Tracking) ───────────────────
  useEffect(() => {
    const rtStatus = String(realTrip?.status || '').toUpperCase();
    if (
      loadingTrip ||
      !realTrip ||
      hasCompleted ||
      (rtStatus !== 'ACTIVE' && rtStatus !== 'STAY')
    ) {
      return;
    }
    let locSub: Location.LocationSubscription | null = null;
    let isMounted = true;

    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (!isMounted) return;
      if (status !== 'granted') {
        setGpsPermissionDenied(true);
        return;
      }
      setGpsPermissionDenied(false);

      try {
        // Lấy toạ độ ban đầu với timeout 6s để GPS yếu trong nhà không treo watchPositionAsync
        let initialLoc: Location.LocationObject | null = null;
        try {
          initialLoc = await Promise.race([
            Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000)),
          ]);
        } catch {
          initialLoc = null;
        }
        if (isMounted && initialLoc?.coords) {
          const { latitude, longitude } = initialLoc.coords;
          prevGpsCoordRef.current = { lat: latitude, lng: longitude };
          setUserLocation({ lat: latitude, lng: longitude });
          sendPositionWsRef.current(latitude, longitude);
          if (currentUserId) {
            pushMemberMarkerToMap({
              id: currentUserId,
              name: currentUserRef.current?.name || currentUserRef.current?.username || 'Bạn',
              avatar: currentUserRef.current?.avatar || '',
              role: isLeaderRef.current ? 'leader' : 'member',
              status: myMemberStatusRef.current,
              lngLat: [longitude, latitude],
              isMe: true,
            });
          }
        }

        // Theo dõi di chuyển liên tục
        locSub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            timeInterval: 2000,
            distanceInterval: 3,
          },
          (loc) => {
            if (!isMounted) return;
            const { latitude, longitude } = loc.coords;
            setUserLocation({ lat: latitude, lng: longitude });

            // Tích luỹ quãng đường cá nhân (không cộng dồn nhiễu GPS lúc đang nghỉ chân)
            if (!isStayModeRef.current && prevGpsCoordRef.current) {
              const deltaM = getDistanceMeters(
                prevGpsCoordRef.current.lat,
                prevGpsCoordRef.current.lng,
                latitude,
                longitude
              );
              if (deltaM >= 3 && deltaM < 3000) {
                setGpsTraveledKm((prev) => prev + deltaM / 1000);
              }
            }
            prevGpsCoordRef.current = { lat: latitude, lng: longitude };

            // Cập nhật marker bản thân bằng ref mới nhất (giữ đúng status lệch tuyến & vai trò Trưởng đoàn!)
            if (currentUserId) {
              pushMemberMarkerToMap({
                id: currentUserId,
                name: currentUserRef.current?.name || currentUserRef.current?.username || 'Bạn',
                avatar: currentUserRef.current?.avatar || '',
                role: isLeaderRef.current ? 'leader' : 'member',
                status: myMemberStatusRef.current,
                lngLat: [longitude, latitude],
                isMe: true,
              });
            }

            // Gửi toạ độ qua WebSocket theo chuẩn PositionMessage.go
            sendPositionWsRef.current(latitude, longitude);
          }
        );
      } catch {
        // Bỏ qua nếu thiết bị tạm thời không lấy được GPS
      }
    })();

    return () => {
      isMounted = false;
      locSub?.remove();
    };
  }, [currentUserId, gpsRetryTrigger, hasCompleted, loadingTrip, realTrip?.status, pushMemberMarkerToMap]);

  // ── Quay lại vị trí GPS hiện tại của bản thân trên bản đồ ─────────────────
  const handleRecenterMap = useCallback(() => {
    let targetLat = userLocation?.lat ?? null;
    let targetLng = userLocation?.lng ?? null;

    if (targetLat == null || targetLng == null) {
      const me = trackedMembers.find(
        (m) => currentUserId && isSameUserId(m.id, currentUserId)
      );
      if (me && isValidLngLat(me.lngLat)) {
        targetLng = me.lngLat[0];
        targetLat = me.lngLat[1];
      }
    }

    if (targetLat != null && targetLng != null && webViewRef.current) {
      webViewRef.current.postMessage(
        JSON.stringify({
          type: 'RECENTER',
          lat: targetLat,
          lng: targetLng,
          zoom: 15,
        })
      );
    } else {
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
        .then((loc) => {
          if (loc?.coords && webViewRef.current) {
            setUserLocation({ lat: loc.coords.latitude, lng: loc.coords.longitude });
            webViewRef.current.postMessage(
              JSON.stringify({
                type: 'RECENTER',
                lat: loc.coords.latitude,
                lng: loc.coords.longitude,
                zoom: 15,
              })
            );
          } else {
            Alert.alert('Chưa có tín hiệu GPS', 'Thiết bị chưa xác định được tọa độ GPS hiện tại.');
          }
        })
        .catch(() => {
          Alert.alert('Chưa có tín hiệu GPS', 'Thiết bị chưa xác định được tọa độ GPS hiện tại.');
        });
    }
  }, [userLocation, trackedMembers, currentUserId]);

  // Xử lý dừng chuyến đi giữa chừng (Chỉ trưởng đoàn)
  const handlePressStopTrip = () => {
    if (!isLeader) {
      Alert.alert('Quyền hạn hạn chế', 'Chỉ Trưởng đoàn mới có quyền dừng chuyến đi giữa chừng.');
      return;
    }
    setShowStopConfirmModal(true);
  };

  const handleConfirmStopTrip = async () => {
    if (!isLeader) {
      setShowStopConfirmModal(false);
      Alert.alert('Quyền hạn hạn chế', 'Chỉ Trưởng đoàn mới có quyền dừng chuyến đi.');
      return;
    }
    if (isCompletingTrip || activatingTrip) return;
    const targetId = tripId || realTrip?.id;
    if (!targetId) {
      setShowStopConfirmModal(false);
      navigation.navigate('Home');
      return;
    }

    setIsCompletingTrip(true);
    try {
      await stopTripMidway(targetId);
      setShowStopConfirmModal(false);
      navigation.navigate('Home');
    } catch (err) {
      showTripErrorAlert(
        'Không thể dừng chuyến đi',
        err,
        'Không thể kết thúc chuyến đi. Vui lòng thử lại.'
      );
    } finally {
      setIsCompletingTrip(false);
    }
  };

  // Xử lý hoàn thành chuyến đi khi về đích (chỉ Trưởng đoàn mới gọi API completeTrip)
  const handleConfirmCompleteCelebration = async () => {
    if (isCompletingTrip || activatingTrip) return;
    const targetId = tripId || realTrip?.id;
    if (!targetId) {
      setShowCelebrationModal(false);
      navigation.navigate('Home');
      return;
    }

    if (!isLeader) {
      setShowCelebrationModal(false);
      try {
        await useTripStore.getState().fetchTrips();
      } catch {
        // Bỏ qua lỗi đồng bộ nền khi rời màn hình
      }
      navigation.navigate('Home');
      return;
    }

    setIsCompletingTrip(true);
    try {
      await completeTrip(targetId);
      setShowCelebrationModal(false);
      navigation.navigate('Home');
    } catch (err) {
      showTripErrorAlert(
        'Không thể hoàn thành chuyến đi',
        err,
        'Không thể xác nhận hoàn thành chuyến đi. Vui lòng thử lại.'
      );
    } finally {
      setIsCompletingTrip(false);
    }
  };

  const alertCount = trackedMembers.filter((m) => m.status !== 'normal').length;

  // Tính độ giãn cách đội hình chỉ trên các thành viên có tọa độ GPS thật (khác 0,0)
  const convSpreadText = useMemo(() => {
    const membersWithGps = trackedMembers.filter((m) => isValidLngLat(m.lngLat));
    if (membersWithGps.length < 2) return 'Cự ly đoàn: Chờ tín hiệu';
    let maxDistM = 0;
    for (let i = 0; i < membersWithGps.length; i++) {
      for (let j = i + 1; j < membersWithGps.length; j++) {
        const m1 = membersWithGps[i];
        const m2 = membersWithGps[j];
        const d = getDistanceMeters(m1.lngLat[1], m1.lngLat[0], m2.lngLat[1], m2.lngLat[0]);
        if (d > maxDistM) maxDistM = d;
      }
    }
    if (maxDistM < 1000) return `Cự ly đoàn: ${Math.round(maxDistM)} m`;
    return `Cự ly đoàn: ${(maxDistM / 1000).toFixed(1)} km`;
  }, [trackedMembers]);

  // Tính khoảng cách từ vị trí GPS thật của mình tới thành viên có tọa độ thật
  const getMemberDistanceFromMe = useCallback(
    (m: TrackingMember): string | undefined => {
      if (!isValidLngLat(m?.lngLat)) return undefined;
      let myLat = userLocation?.lat;
      let myLng = userLocation?.lng;
      if (myLat == null || myLng == null || (myLat === 0 && myLng === 0)) {
        const me = trackedMembers.find(
          (item) => currentUserId && isSameUserId(item.id, currentUserId)
        );
        if (me && isValidLngLat(me.lngLat)) {
          myLng = me.lngLat[0];
          myLat = me.lngLat[1];
        } else {
          return undefined;
        }
      }
      const distM = getDistanceMeters(myLat, myLng, m.lngLat[1], m.lngLat[0]);
      if (distM < 15) return '< 15 m';
      if (distM < 1000) return `${Math.round(distM)} m`;
      return `${(distM / 1000).toFixed(1)} km`;
    },
    [userLocation, trackedMembers, currentUserId]
  );

  const handleFocusMemberOnMap = useCallback((m: TrackingMember) => {
    if (!isValidLngLat(m?.lngLat)) {
      Alert.alert('Chưa có tín hiệu GPS', `${m.name} hiện chưa có toạ độ GPS trên bản đồ.`);
      return;
    }
    if (!webViewRef.current) return;
    webViewRef.current.postMessage(
      JSON.stringify({
        type: 'FLY_TO',
        lat: m.lngLat[1],
        lng: m.lngLat[0],
        zoom: 16,
      })
    );
  }, []);

  // Fit toàn bộ đội hình đang có tọa độ GPS thật lên màn hình bản đồ
  const handleFitConvoyOnMap = useCallback(() => {
    if (!webViewRef.current) return;
    const coords: [number, number][] = trackedMembers
      .filter((m) => isValidLngLat(m.lngLat))
      .map((m) => m.lngLat);
    const selfAlreadyIncluded = trackedMembers.some(
      (m) => currentUserId && isSameUserId(m.id, currentUserId) && isValidLngLat(m.lngLat)
    );
    if (!selfAlreadyIncluded && userLocation && (userLocation.lat !== 0 || userLocation.lng !== 0)) {
      coords.push([userLocation.lng, userLocation.lat]);
    }
    if (coords.length >= 2) {
      webViewRef.current.postMessage(
        JSON.stringify({
          type: 'FOCUS_BRANCH',
          coords,
        })
      );
    } else if (coords.length === 1) {
      webViewRef.current.postMessage(
        JSON.stringify({
          type: 'RECENTER',
          lat: coords[0][1],
          lng: coords[0][0],
          zoom: 15,
        })
      );
    } else {
      handleRecenterMap();
    }
  }, [trackedMembers, userLocation, currentUserId, handleRecenterMap]);

  // Waypoints cho GoongMap (Ưu tiên số 1: Trạm dừng từ Backend Trip Graph)
  const mapWaypoints: MapWaypoint[] = useMemo(() => {
    if (graphMainWaypoints.length > 0) {
      return graphMainWaypoints;
    }
    const waypoints: any[] = (realTrip as any)?.waypoints || (realTrip as any)?.route?.waypoints || [];
    if (waypoints.length > 0) {
      return waypoints.map((wp: any, idx: number) => ({
        id: wp.id || wp.place_id || String(idx),
        name: wp.name || (idx === 0 ? 'Điểm xuất phát' : idx === waypoints.length - 1 ? 'Điểm đến' : `Trạm ${idx}`),
        lat: wp.lat,
        lng: wp.lng,
        type: (idx === 0 ? 'start' : idx === waypoints.length - 1 ? 'end' : 'stop') as 'start' | 'stop' | 'end',
      }));
    }
    return [];
  }, [graphMainWaypoints, realTrip]);

  const handleFitRouteOnMap = useCallback(() => {
    if (!webViewRef.current) return;
    const hasBranchCoords = liveBranches.some((b) => Array.isArray(b.coords) && b.coords.length >= 2);
    if (routePolylineCoords.length < 2 && mapWaypoints.length === 0 && !hasBranchCoords) {
      return;
    }
    webViewRef.current.postMessage(
      JSON.stringify({
        type: 'FIT_ALL_ROUTES',
        routeCoords: routePolylineCoords,
        waypoints: mapWaypoints,
        branches: liveBranches.map((b) => ({ coords: b.coords || [] })),
        padding: { top: 110, bottom: 80, left: 44, right: 44 },
        maxZoom: 14.5,
      })
    );
  }, [routePolylineCoords, mapWaypoints, liveBranches]);

  // Vị trí tâm khởi tạo ổn định (không reload lại WebView khi GPS / simulation tick)
  const hasMapRouteData = routePolylineCoords.length > 0 || mapWaypoints.length > 0 || !!userLocation;

  const mapInitialCenter = useMemo<[number, number]>(() => {
    if (routePolylineCoords.length > 0) {
      return routePolylineCoords[0];
    }
    if (mapWaypoints.length > 0) {
      return [mapWaypoints[0].lng, mapWaypoints[0].lat];
    }
    if (userLocation) {
      return [userLocation.lng, userLocation.lat];
    }
    return [106.66, 16.05];
  }, [
    routePolylineCoords.length > 0 ? `${routePolylineCoords[0][0]},${routePolylineCoords[0][1]}` : '',
    mapWaypoints.length > 0 ? `${mapWaypoints[0].lng},${mapWaypoints[0].lat}` : '',
  ]);

  const mapMembers: MapMember[] = useMemo(() => {
    return trackedMembers
      .filter((m) => isValidLngLat(m.lngLat))
      .map((m) => ({
        id: m.id,
        name: m.name,
        avatar: m.avatar,
        lng: m.lngLat[0],
        lat: m.lngLat[1],
        role: m.role,
        status: m.status,
        hasSOS: m.hasSOS,
      }));
  }, [trackedMembers]);

  const totalDist = graphTotalDistKm > 0 ? graphTotalDistKm : realTrip?.distanceKm || 0;
  // Quãng đường đã đi tính theo GPS thực tế của người dùng
  const personalTraveledKm = gpsTraveledKm;
  const currentTraveled = personalTraveledKm > 0 ? personalTraveledKm : 0;
  const progressPct =
    totalDist > 0 ? Math.min(100, Math.round((currentTraveled / totalDist) * 100)) : 0;

  // Điểm đến tiếp theo (ưu tiên mapWaypoints đầy đủ từ Backend Trip Graph để không bỏ qua trạm dừng trung gian!)
  const nextTargetCoord = useMemo(() => {
    const waypoints: any[] =
      mapWaypoints.length > 0
        ? mapWaypoints
        : (realTrip as any)?.waypoints || (realTrip as any)?.route?.waypoints || [];
    if (waypoints.length > 1) {
      const startIdx = Math.min(Math.max(1, myHopIndex + 1), waypoints.length - 1);
      for (let i = startIdx; i < waypoints.length; i++) {
        if (checkedInStopIndices.has(i) && i < waypoints.length - 1) {
          continue;
        }
        const wp = waypoints[i];
        return {
          lat: wp.lat,
          lng: wp.lng,
          name: wp.name || (i === waypoints.length - 1 ? 'Điểm kết thúc' : `Trạm ${i}`),
          isFinal: i === waypoints.length - 1,
          index: i,
        };
      }

      const last = waypoints[waypoints.length - 1];
      return {
        lat: last.lat,
        lng: last.lng,
        name: last.name || 'Điểm kết thúc',
        isFinal: true,
        index: waypoints.length - 1,
      };
    }

    if (waypoints.length === 1) {
      return {
        lat: waypoints[0].lat,
        lng: waypoints[0].lng,
        name: waypoints[0].name || 'Điểm kết thúc',
        isFinal: true,
        index: 0,
      };
    }

    return null;
  }, [realTrip, mapWaypoints, myHopIndex, checkedInStopIndices]);

  // Khoảng cách còn lại đến điểm đến tiếp theo
  const remainingDistanceKm = useMemo(() => {
    let myLat = userLocation?.lat || null;
    let myLng = userLocation?.lng || null;

    if (myLat == null || myLng == null) {
      const me = trackedMembers.find(
        (m) => currentUserId && isSameUserId(m.id, currentUserId)
      );
      if (me && isValidLngLat(me.lngLat)) {
        myLng = me.lngLat[0];
        myLat = me.lngLat[1];
      }
    }

    if (myLat != null && myLng != null && nextTargetCoord?.lat != null && nextTargetCoord?.lng != null) {
      const distMeters = getDistanceMeters(myLat, myLng, nextTargetCoord.lat, nextTargetCoord.lng);
      if (distMeters < 1000) {
        return `${Math.round(distMeters)} m`;
      }
      return `${(distMeters / 1000).toFixed(1)} km`;
    }

    if (totalDist > 0) {
      const rem = Math.max(0, totalDist - currentTraveled);
      return `${rem.toFixed(1)} km`;
    }
    return null;
  }, [userLocation, trackedMembers, currentUserId, nextTargetCoord, totalDist, currentTraveled]);

  if (loadingTrip || activatingTrip) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.loadingText}>
          {activatingTrip ? 'Đang kích hoạt chuyến đi...' : 'Đang kết nối hành trình...'}
        </Text>
      </View>
    );
  }

  // Báo lỗi rõ ràng nếu không chạy được Backend Live hoặc không có thông tin trip
  if (!realTrip) {
    const displayedLoadError =
      tripLoadError ||
      'Không tìm thấy dữ liệu hành trình hoặc bạn chưa tham gia vào chuyến đi này.';
    return (
      <SafeAreaView style={[styles.container, styles.errorScreenContainer]}>
        <StatusBar barStyle="dark-content" />
        <View style={styles.errorScreenContent}>
          <Ionicons name="alert-circle-outline" size={60} color={colors.error} />
          <Text style={styles.errorScreenTitle}>Không thể kết nối chuyến đi</Text>
          <Text selectable style={styles.errorScreenSubtitle}>
            {displayedLoadError}
          </Text>
          <View style={styles.errorScreenActions}>
            <TouchableOpacity
              style={styles.errorScreenBackBtn}
              onPress={() => navigation.goBack()}
              activeOpacity={0.8}
            >
              <Text style={styles.errorScreenBackText}>Quay lại</Text>
            </TouchableOpacity>
            {!!tripId && (
              <TouchableOpacity
                style={styles.errorScreenRetryBtn}
                onPress={() => {
                  setLoadingTrip(true);
                  setTripRetryCount((c) => c + 1);
                }}
                activeOpacity={0.8}
              >
                <Text style={styles.errorScreenRetryText}>Thử lại</Text>
              </TouchableOpacity>
            )}
          </View>
          <TouchableOpacity
            style={styles.errorScreenCopyBtn}
            onPress={() => {
              void copyOrShareErrorReport('Không thể kết nối chuyến đi', displayedLoadError);
            }}
            activeOpacity={0.8}
          >
            <Feather name="copy" size={14} color={colors.primary} style={{ marginRight: 6 }} />
            <Text style={styles.errorScreenCopyText}>Sao chép / Gửi lỗi</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" />

      {/* ── BẢN ĐỒ GOONG TONE NÂU ĐẬM CAO CẤP ── */}
      <View style={styles.mapContainer}>
        <SharedGoongMap
          ref={webViewRef}
          style={styles.webview}
          initialCenter={mapInitialCenter}
          initialZoom={hasMapRouteData ? 13 : 5.5}
          waypoints={mapWaypoints}
          routeCoords={routePolylineCoords}
          secondaryRouteCoords={secondaryRouteCoords}
          branchRoutes={liveBranches.map((b) => ({
            id: b.id,
            name: b.name,
            color: b.color,
            coords: b.coords || [],
          }))}
          searchedMarker={searchedPlace ? { lat: searchedPlace.lat, lng: searchedPlace.lng } : null}
          members={mapMembers}
          variant="default"
          onMapLongPress={handleMapLongPress}
          onMarkerPress={(memberId) => {
            const member = trackedMembers.find((m) => isSameUserId(m.id, memberId));
            if (member) {
              Alert.alert(
                member.name,
                `Trạng thái: ${STATUS_COLORS[member.status as MemberStatus]?.label || 'Bình thường'}\n${member.locationDesc}`
              );
            }
          }}
        />

        {/* OVERLAY: Top Header & Actions */}
        <SafeAreaView style={styles.mapOverlaySafe} edges={['top']} pointerEvents="box-none">
          {/* Header Bar */}
          <View style={styles.mapHeader} pointerEvents="box-none">
            <TouchableOpacity
              style={styles.headerIconButton}
              onPress={handleConfirmLeaveScreen}
              activeOpacity={0.8}
            >
              <Ionicons name="arrow-back" size={20} color={colors.textPrimary} />
            </TouchableOpacity>

            {/* Trạng thái kết nối Trực tiếp Backend + lối mở nhanh Chi tiết chuyến đi */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={styles.liveStatusBadge}>
                <View
                  style={[
                    styles.liveStatusDot,
                    wsStatus === 'connected'
                      ? styles.liveStatusDotConnected
                      : wsStatus === 'connecting'
                        ? styles.liveStatusDotConnecting
                        : styles.liveStatusDotError,
                  ]}
                />
                <Text style={styles.liveStatusText}>
                  {wsStatus === 'connected'
                    ? 'Trực tiếp'
                    : wsStatus === 'connecting'
                      ? 'Đang kết nối...'
                      : 'Mất kết nối'}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.headerIconButton}
                onPress={() => {
                  const targetTripId = tripId || realTrip?.id;
                  if (targetTripId) {
                    navigation.navigate('TripDetails', { tripId: targetTripId });
                  }
                }}
                activeOpacity={0.8}
                accessibilityLabel="Xem chi tiết chuyến đi"
              >
                <Ionicons name="information-circle-outline" size={20} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>

            {/* Nút Nghỉ Chân (Chỉ Trưởng Đoàn) — chờ server xác nhận */}
            {isLeader ? (
              <TouchableOpacity
                style={[
                  styles.stayModeBtnTop,
                  isStayMode && styles.stayModeBtnTopActive,
                  isStayModePending && { opacity: 0.7 },
                ]}
                onPress={handlePressStayBtn}
                disabled={isStayModePending}
                activeOpacity={0.8}
              >
                {isStayModePending ? (
                  <ActivityIndicator
                    size="small"
                    color={isStayMode ? colors.textLight : colors.primary}
                  />
                ) : (
                  <Ionicons
                    name={isStayMode ? 'play-circle-outline' : 'pause-circle-outline'}
                    size={15}
                    color={isStayMode ? colors.textLight : colors.textPrimary}
                  />
                )}
                <Text style={[styles.stayModeBtnTopText, isStayMode && styles.stayModeBtnTopTextActive]}>
                  {isStayModePending ? 'Đang xử lý...' : isStayMode ? 'Tiếp tục' : 'Nghỉ chân'}
                </Text>
              </TouchableOpacity>
            ) : (
              <View style={{ width: 40 }} />
            )}
          </View>

          {/* Banner cố định khi bị từ chối quyền GPS */}
          {gpsPermissionDenied && (
            <View style={styles.connectionErrorBanner} pointerEvents="box-none">
              <Ionicons
                name="alert-circle-outline"
                size={16}
                color={colors.error}
                style={{ marginRight: 6 }}
              />
              <Text style={styles.connectionErrorText} numberOfLines={2}>
                Chưa cấp quyền vị trí. Vị trí của bạn không được chia sẻ với đoàn.
              </Text>
              <TouchableOpacity
                style={styles.retryConnectionBtn}
                onPress={handleRequestGpsPermission}
                activeOpacity={0.8}
              >
                <Text style={styles.retryConnectionBtnText}>Cấp quyền</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Banner trạng thái theo dõi GPS cục bộ khi mất kết nối */}
          {isOfflineMapActive && (
            <View style={styles.offlineBanner} pointerEvents="none">
              <MaterialCommunityIcons
                name="cloud-off-outline"
                size={15}
                color={colors.textLight}
                style={{ marginRight: 6 }}
              />
              <Text style={styles.offlineBannerText}>Mất kết nối, đang định vị bằng GPS trên thiết bị</Text>
            </View>
          )}

          {/* Cảnh báo trạng thái kết nối Realtime Backend (ẩn khi chuyến đã hoàn thành) */}
          {wsStatus !== 'connected' && !hasCompleted && String(realTrip?.status || '').toUpperCase() !== 'COMPLETED' && (
            <View style={styles.connectionErrorBanner} pointerEvents="box-none">
              <Ionicons
                name={wsStatus === 'connecting' ? 'sync-outline' : 'alert-circle-outline'}
                size={16}
                color={wsStatus === 'connecting' ? colors.warning : colors.error}
                style={{ marginRight: 6 }}
              />
              <Text style={styles.connectionErrorText} numberOfLines={1}>
                {wsStatus === 'connecting'
                  ? wsError || 'Đang khôi phục kết nối trực tuyến...'
                  : wsError || 'Mất kết nối trực tuyến'}
              </Text>
              <TouchableOpacity
                style={styles.retryConnectionBtn}
                onPress={handleRetryWs}
                activeOpacity={0.8}
              >
                <Text style={styles.retryConnectionBtnText}>Thử lại</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Sub Header: SOS + Search location */}
          <View style={styles.subHeaderRow} pointerEvents="box-none">
            <TouchableOpacity
              style={styles.sosButton}
              onPress={() => setShowSosModal(true)}
              activeOpacity={0.8}
            >
              <Ionicons name="alert-circle-outline" size={16} color={colors.textLight} />
              <Text style={styles.sosText}>SOS</Text>
            </TouchableOpacity>

            {/* Nút Tìm kiếm địa điểm trên bản đồ */}
            <TouchableOpacity
              style={[styles.headerIconButton, isSearchOpen && { backgroundColor: colors.primary }]}
              onPress={() => setIsSearchOpen((prev) => !prev)}
              activeOpacity={0.8}
            >
              <Ionicons
                name="search-outline"
                size={20}
                color={isSearchOpen ? colors.textLight : colors.textPrimary}
              />
            </TouchableOpacity>
          </View>

          {/* Panel Tìm kiếm địa điểm nổi trên bản đồ */}
          {isSearchOpen && (
            <View
              style={[
                styles.searchFloatingPanel,
                isKeyboardVisible && {
                  maxHeight: Math.max(150, SCREEN_HEIGHT - keyboardHeight - 160),
                },
              ]}
            >
              <View style={styles.searchBarRow}>
                <Ionicons name="search" size={17} color={colors.primary} style={{ marginRight: 8 }} />
                <TextInput
                  style={styles.searchBarInput}
                  placeholder="Tìm địa điểm trên bản đồ..."
                  placeholderTextColor={colors.textMuted}
                  value={searchQuery}
                  onChangeText={handleSearchQueryChange}
                  autoFocus
                  returnKeyType="search"
                />
                {isSearching ? (
                  <ActivityIndicator size="small" color={colors.primary} style={{ marginHorizontal: 4 }} />
                ) : searchQuery.length > 0 ? (
                  <TouchableOpacity
                    onPress={() => {
                      setSearchQuery('');
                      setSearchPredictions([]);
                    }}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="close-circle" size={18} color={colors.textMuted} />
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity
                  style={styles.searchBarCloseBtn}
                  onPress={() => {
                    Keyboard.dismiss();
                    setIsSearchOpen(false);
                    setSearchQuery('');
                    setSearchPredictions([]);
                  }}
                >
                  <Text style={styles.searchBarCloseText}>Đóng</Text>
                </TouchableOpacity>
              </View>

              {/* Danh sách gợi ý Autocomplete */}
              {searchPredictions.length > 0 && (
                <ScrollView
                  style={[
                    styles.searchPredList,
                    isKeyboardVisible && {
                      maxHeight: Math.max(100, SCREEN_HEIGHT - keyboardHeight - 220),
                    },
                  ]}
                  keyboardShouldPersistTaps="handled"
                  nestedScrollEnabled
                  bounces={false}
                >
                  {searchPredictions.map((pred) => (
                    <TouchableOpacity
                      key={pred.place_id}
                      style={styles.searchPredItem}
                      onPress={() => handleSelectSearchedPlace(pred)}
                      activeOpacity={0.7}
                    >
                      <Ionicons
                        name="location-outline"
                        size={18}
                        color={colors.primary}
                        style={{ marginRight: 10, marginTop: 2 }}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.searchPredTitle} numberOfLines={1}>
                          {pred.structured_formatting?.main_text || pred.description}
                        </Text>
                        <Text style={styles.searchPredSub} numberOfLines={1}>
                          {pred.structured_formatting?.secondary_text || pred.description}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              )}
            </View>
          )}

          {/* Banner thông báo chế độ nghỉ chân khi server đã xác nhận */}
          {isStayMode && (
            <View style={styles.stayModeBanner} pointerEvents="none">
              <View style={styles.stayModeBannerInner}>
                <Ionicons name="pause-circle-outline" size={15} color={colors.primary} />
                <Text style={styles.stayModeBannerText}>Đoàn đang tạm dừng nghỉ ngơi</Text>
              </View>
            </View>
          )}

          {/* Đếm ngược thời gian miễn nhiễm lệch tuyến từ `tracking.life` */}
          {immuneRemainingSec > 0 && (
            <View style={styles.stayModeBanner} pointerEvents="none">
              <View style={styles.stayModeBannerInner}>
                <Ionicons name="shield-checkmark-outline" size={15} color={colors.primary} />
                <Text style={styles.stayModeBannerText}>
                  Miễn nhiễm lệch tuyến: {immuneRemainingSec}s
                </Text>
              </View>
            </View>
          )}

          {/* Banner dẫn đường quay lại tuyến từ Backend `tracking.redirect` */}
          {redirectState && redirectState.status === 'pending' && (
            <View style={styles.searchedRouteBtnRow} pointerEvents="none">
              <View style={styles.searchedRouteBtn}>
                <ActivityIndicator
                  size="small"
                  color="#FFD54F"
                  style={{ marginRight: 8, flexShrink: 0 }}
                />
                <View style={{ flex: 1, justifyContent: 'center' }}>
                  <Text style={styles.searchedRouteBtnText} numberOfLines={1}>
                    Đang tính đường quay lại tuyến...
                  </Text>
                  {redirectState.targetName ? (
                    <Text style={styles.searchedRouteSubText} numberOfLines={1}>
                      Hướng về: {redirectState.targetName}
                    </Text>
                  ) : null}
                </View>
              </View>
            </View>
          )}

          {redirectState && redirectState.status === 'ready' && (
            <View style={styles.searchedRouteBtnRow} pointerEvents="none">
              <View style={[styles.searchedRouteBtn, styles.searchedRouteBtnActive]}>
                <Ionicons
                  name="navigate-outline"
                  size={16}
                  color="#FFD54F"
                  style={{ marginRight: 8, flexShrink: 0 }}
                />
                <View style={{ flex: 1, justifyContent: 'center' }}>
                  <Text style={styles.searchedRouteBtnText} numberOfLines={1} ellipsizeMode="tail">
                    Quay lại tuyến: {redirectState.targetName || 'Trạm tiếp theo'}
                  </Text>
                  <Text style={styles.searchedRouteSubText} numberOfLines={1}>
                    {formatDistanceMeters(redirectState.distanceM ?? 0)}, {formatDurationSeconds(redirectState.durationS ?? 0)}
                  </Text>
                </View>
              </View>
            </View>
          )}

          {redirectState && redirectState.status === 'failed' && (
            <View style={styles.connectionErrorBanner} pointerEvents="box-none">
              <Ionicons
                name="alert-circle-outline"
                size={16}
                color={colors.error}
                style={{ marginRight: 6 }}
              />
              <Text style={styles.connectionErrorText} numberOfLines={2}>
                {redirectState.errorMessage}
              </Text>
              <TouchableOpacity
                onPress={() => setRedirectState(null)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={{ marginLeft: 8 }}
              >
                <Ionicons name="close-circle" size={18} color={colors.error} />
              </TouchableOpacity>
            </View>
          )}

          {/* Button xem đường đi tới điểm vừa tìm */}
          {searchedPlace && (
            <View style={styles.searchedRouteBtnRow} pointerEvents="box-none">
              <TouchableOpacity
                style={[
                  styles.searchedRouteBtn,
                  secondaryRouteCoords.length > 0 && styles.searchedRouteBtnActive,
                ]}
                onPress={handleToggleSearchedRoute}
                activeOpacity={0.85}
              >
                <Ionicons
                  name={secondaryRouteCoords.length > 0 ? 'git-branch' : 'git-branch-outline'}
                  size={16}
                  color="#FFD54F"
                  style={{ marginRight: 8, flexShrink: 0 }}
                />
                <View style={{ flex: 1, justifyContent: 'center' }}>
                  <Text
                    style={styles.searchedRouteBtnText}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                  >
                    {secondaryRouteCoords.length > 0
                      ? `Đang xem đường tới: ${searchedPlace.name}`
                      : `Xem đường đi tới: ${searchedPlace.name}`}
                  </Text>
                  {searchedPlaceDistance ? (
                    <Text style={styles.searchedRouteSubText} numberOfLines={1}>
                      ~{searchedPlaceDistance}, {searchedPlaceDuration}
                      {draftSavedStatus === 'saving' ? ', đang lưu nháp...' : ''}
                      {draftSavedStatus === 'saved' ? ', đã lưu nháp' : ''}
                    </Text>
                  ) : draftSavedStatus === 'saved' ? (
                    <Text style={styles.searchedRouteSubText} numberOfLines={1}>
                      Đã lưu địa điểm vào danh sách nháp
                    </Text>
                  ) : null}
                </View>
                {isCalculatingSecondaryRoute && (
                  <ActivityIndicator size="small" color="#FFD54F" style={{ marginLeft: 6, flexShrink: 0 }} />
                )}
                <TouchableOpacity
                  style={styles.searchedRouteCloseBtn}
                  onPress={(e) => {
                    e.stopPropagation();
                    handleClearSearchedPlace();
                  }}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close-circle" size={18} color="#FFD54F" />
                </TouchableOpacity>
              </TouchableOpacity>
            </View>
          )}

          {/* Pill Điểm đến tiếp theo (ẩn khi mở bảng tìm kiếm hoặc khi chưa có lộ trình) */}
          {!isSearchOpen && nextTargetCoord ? (
            <View style={styles.nextStopPill} pointerEvents="none">
              <View style={styles.nextStopIconWrap}>
                <Ionicons name="location-outline" size={15} color={colors.primary} />
              </View>
              <View style={styles.nextStopTextCol}>
                <Text style={styles.nextStopLabel} numberOfLines={1}>
                  {nextTargetCoord.isFinal ? 'Đích đến tiếp theo' : 'Trạm dừng tiếp theo'}
                </Text>
                <Text style={styles.nextStopName} numberOfLines={1} ellipsizeMode="tail">
                  {nextTargetCoord.name}
                </Text>
              </View>
              {remainingDistanceKm ? (
                <View style={styles.nextStopDistBadge}>
                  <Text style={styles.nextStopDistValue}>{remainingDistanceKm}</Text>
                </View>
              ) : null}
            </View>
          ) : !isSearchOpen &&
            graphFetchStatus !== 'loading' &&
            routePolylineCoords.length === 0 &&
            mapWaypoints.length === 0 &&
            liveBranches.length === 0 ? (
            <View style={styles.emptyRouteOverlayCard}>
              <View style={styles.emptyRouteOverlayHeader}>
                <Ionicons name="map-outline" size={16} color={colors.primary} style={{ marginRight: 6 }} />
                <Text style={styles.emptyRouteOverlayTitle}>Chưa có lộ trình</Text>
              </View>
              <Text style={styles.emptyRouteOverlaySub}>
                Chuyến đi chưa có dữ liệu lộ trình hoặc điểm dừng.
              </Text>
              <View style={styles.emptyRouteOverlayActions}>
                <TouchableOpacity
                  style={styles.emptyRouteReloadBtn}
                  onPress={() => setGraphReloadTick((c) => c + 1)}
                  activeOpacity={0.8}
                >
                  <Ionicons name="refresh" size={13} color={colors.primary} style={{ marginRight: 4 }} />
                  <Text style={styles.emptyRouteReloadBtnText}>Tải lại</Text>
                </TouchableOpacity>
                {isLeader && String(realTrip?.status || '').toUpperCase() === 'PLANNING' && (
                  <TouchableOpacity
                    style={styles.emptyRoutePickBtn}
                    onPress={() =>
                      navigation.navigate('CreateRoute', {
                        initialTripName: realTrip?.name,
                        attachToTripId: tripId || realTrip?.id,
                      })
                    }
                    activeOpacity={0.85}
                  >
                    <Ionicons name="location-outline" size={13} color={colors.textLight} style={{ marginRight: 4 }} />
                    <Text style={styles.emptyRoutePickBtnText}>Chọn điểm trên bản đồ</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          ) : null}
        </SafeAreaView>
      </View>

      {/* ── THANH HÀNH ĐỘNG NỔI TRÊN CỬA SỔ ĐỘI HÌNH: TOÀN ĐOÀN + DỪNG TRIP + CHẤM NÂU GPS ── */}
      <Animated.View
        style={[
          styles.floatingActionRow,
          {
            transform: [
              {
                translateY: Animated.subtract(sheetY, COLLAPSED_OFFSET),
              },
            ],
          },
        ]}
        pointerEvents="box-none"
      >
        {/* Nút Thu phóng Toàn Đoàn (Convoy Radar Fit) bên trái */}
        <TouchableOpacity
          style={styles.recenterGpsBtn}
          onPress={handleFitConvoyOnMap}
          activeOpacity={0.8}
          accessibilityLabel="Xem toàn bộ đội hình trên bản đồ"
        >
          <Ionicons name="people-outline" size={20} color={colors.primary} />
        </TouchableOpacity>

        {routePolylineCoords.length >= 2 || mapWaypoints.length >= 1 || liveBranches.some((b) => Array.isArray(b.coords) && b.coords.length >= 2) ? (
          <TouchableOpacity
            style={[styles.recenterGpsBtn, { marginLeft: 8 }]}
            onPress={handleFitRouteOnMap}
            activeOpacity={0.8}
            accessibilityLabel="Căn giữa toàn bộ lộ trình"
          >
            <Ionicons name="scan-outline" size={18} color={colors.heading} />
          </TouchableOpacity>
        ) : null}

        {/* Nút Dừng Chuyến Đi ở giữa màn hình (Chỉ Trưởng Đoàn) */}
        {isLeader && (
          <View style={styles.stopTripCenterWrap} pointerEvents="box-none">
            <TouchableOpacity
              style={styles.stopTripFloatingBtn}
              onPress={handlePressStopTrip}
              activeOpacity={0.85}
            >
              <Ionicons name="stop-circle" size={17} color={colors.textLight} />
              <Text style={styles.stopTripFloatingText}>Dừng trip</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Spacer để giữ nút GPS luôn ở mép phải */}
        <View style={{ flex: 1 }} pointerEvents="none" />

        {/* Nút Dấu Chấm Nâu Định Vị GPS Bản Thân */}
        <TouchableOpacity
          style={styles.recenterGpsBtn}
          onPress={handleRecenterMap}
          activeOpacity={0.8}
          accessibilityLabel="Quay lại vị trí GPS hiện tại"
        >
          <View style={styles.recenterDotRing}>
            <View style={styles.recenterDotCore} />
          </View>
        </TouchableOpacity>
      </Animated.View>

      {/* ── BOTTOM SHEET THEO DÕI ĐỘI HÌNH (gắn PanResponder vào riêng thanh nắm + header để ScrollView cuộn mượt) ── */}
      <Animated.View
        style={[styles.bottomSheet, { transform: [{ translateY: sheetY }] }]}
      >
        <View {...panResponder.panHandlers}>
          <TouchableOpacity
            onPress={handleToggleSheet}
            activeOpacity={0.7}
            style={{ width: '100%', alignItems: 'center', paddingVertical: 6 }}
          >
            <View style={styles.dragHandle} />
          </TouchableOpacity>

          <View style={styles.sheetHeader}>
            <View style={{ flex: 1, marginRight: 10 }}>
              <Text style={styles.sheetTitle} numberOfLines={1}>
                Đội hình ({trackedMembers.length} người)
              </Text>
              <Text style={styles.sheetSubtitle} numberOfLines={1} ellipsizeMode="tail">
                {convSpreadText}, nhấn thành viên để định vị
              </Text>
            </View>
            <View style={styles.signalSummary}>
              <Ionicons
                name={alertCount === 0 ? 'checkmark-circle-outline' : 'alert-circle-outline'}
                size={14}
                color={alertCount === 0 ? colors.success : colors.warning}
              />
              <Text
                style={[
                  styles.signalText,
                  { color: alertCount === 0 ? colors.success : colors.warning },
                ]}
                numberOfLines={1}
              >
                {`${alertCount} cảnh báo`}
              </Text>
            </View>
          </View>
        </View>

        {/* Progress Bar */}
        <View style={styles.progressSection}>
          <View style={styles.progressBarBg}>
            <View style={[styles.progressBarFill, { width: `${progressPct}%` as any }]} />
          </View>
          <View style={styles.progressLabels}>
            <Text style={styles.progressTextTraveled} numberOfLines={1}>
              Đã đi: {currentTraveled.toFixed(1)} km
            </Text>
            <Text
              style={styles.progressTextDest}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              Đích đến: {destinationCoord?.name || 'Chưa có lộ trình'}{totalDist > 0 ? ` (${totalDist} km)` : ''}
            </Text>
          </View>
        </View>

        {/* Member Scroll List */}
        <ScrollView style={styles.memberList} showsVerticalScrollIndicator={false} bounces={false}>
          {trackedMembers.map((m) => {
            const isSelf = isSameUserId(m.id, currentUserId);
            return (
              <MemberRow
                key={m.id}
                member={m}
                isMe={isSelf}
                distanceFromMeText={isSelf ? undefined : getMemberDistanceFromMe(m)}
                onPress={() => handleFocusMemberOnMap(m)}
              />
            );
          })}
          <View style={{ height: 24 }} />
        </ScrollView>

        {/* Sheet Footer: Nhắn tin đoàn nhanh (và Check-in trạm dừng chỉ cho Trưởng đoàn) */}
        <View style={[styles.sheetFooter, { flexDirection: 'row', gap: 10 }]}>
          <TouchableOpacity
            style={[
              styles.arriveBtn,
              {
                flex: isLeader ? 0.42 : 1,
                backgroundColor: colors.background,
                borderWidth: 1.5,
                borderColor: colors.primary,
              },
            ]}
            onPress={async () => {
              if (openingChatRef.current) return;
              const targetTripId = tripId || realTrip.id;
              if (!targetTripId) return;
              openingChatRef.current = true;
              try {
                const conv = await chatService.findConversationByTripId(targetTripId);
                if (!conv?.id) {
                  Alert.alert(
                    'Chưa có nhóm trò chuyện',
                    'Không tìm thấy phòng trò chuyện của chuyến đi này. Hãy mở tab Chat để kiểm tra.'
                  );
                  return;
                }
                navigation.navigate('Conversation', {
                  chatId: conv.id,
                  chatName: conv.name || realTrip?.name || 'Nhóm chat chuyến đi',
                  tripId: targetTripId,
                  isDirect: false,
                  memberCount: trackedMembers.length || realTrip?.members?.length || conv.activeMemberCount || 1,
                });
              } catch (err: unknown) {
                showTripErrorAlert('Không thể mở chat đoàn', err, 'Vui lòng thử lại sau.');
              } finally {
                openingChatRef.current = false;
              }
            }}
          >
            <Ionicons name="chatbubbles-outline" size={17} color={colors.primary} />
            <Text
              style={[styles.arriveBtnText, { color: colors.primary }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              allowFontScaling={false}
            >
              Chat đoàn
            </Text>
          </TouchableOpacity>
          {isLeader && (
            <TouchableOpacity style={[styles.arriveBtn, { flex: 0.58 }]} onPress={handlePressCheckIn}>
              <Feather name="check-circle" size={17} color={colors.textLight} />
              <Text
                style={styles.arriveBtnText}
                numberOfLines={1}
                adjustsFontSizeToFit
                allowFontScaling={false}
              >
                Check-in trạm dừng
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </Animated.View>

      {/* ── MODAL CẢNH BÁO LỆCH LỘ TRÌNH ── */}
      <Modal
        visible={showOffRouteModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowOffRouteModal(false)}
      >
        <View style={styles.customModalOverlay}>
          <View style={styles.customModalBox}>
            <View style={[styles.customModalIconWrap, { backgroundColor: colors.surface }]}>
              <Ionicons name="navigate-circle-outline" size={38} color={colors.primary} />
            </View>
            <Text style={styles.customModalTitle}>Phát hiện lệch lộ trình</Text>
            <Text style={styles.customModalMessage}>
              {myDeviationMeters > 0
                ? `Hệ thống ghi nhận bạn đang di chuyển lệch khỏi tuyến đường chính khoảng ${myDeviationMeters}m. Bạn có muốn xem chỉ dẫn quay trở lại lộ trình chính không?`
                : 'Hệ thống ghi nhận bạn đang di chuyển lệch khỏi tuyến đường chính của đoàn. Bạn có muốn xem chỉ dẫn quay trở lại lộ trình chính không?'}
            </Text>
            <View style={styles.customModalBtnColumn}>
              <TouchableOpacity
                style={[styles.customModalPrimaryBtn, { backgroundColor: colors.primary }]}
                onPress={handleRerouteBackToMain}
                activeOpacity={0.85}
              >
                <Ionicons
                  name="compass-outline"
                  size={18}
                  color={colors.textLight}
                  style={{ marginRight: 6 }}
                />
                <Text style={styles.customModalPrimaryBtnText}>Dẫn đường về tuyến gốc</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.customModalSecondaryBtn}
                onPress={() => setShowOffRouteModal(false)}
                activeOpacity={0.7}
              >
                <Text style={styles.customModalSecondaryBtnText}>Tiếp tục đường hiện tại</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── MODAL CẢNH BÁO TÍN HIỆU MẠNG YẾU ── */}
      <Modal
        visible={showWeakSignalModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowWeakSignalModal(false)}
      >
        <View style={styles.customModalOverlay}>
          <View style={styles.customModalBox}>
            <View style={[styles.customModalIconWrap, { backgroundColor: '#FEF3C7' }]}>
              <MaterialCommunityIcons name="signal-cellular-1" size={38} color="#D97706" />
            </View>
            <Text style={styles.customModalTitle}>Tín hiệu mạng yếu</Text>
            <Text style={styles.customModalMessage}>
              Tín hiệu mạng đang yếu hoặc không ổn định. Lộ trình hiện tại và định vị GPS trên thiết bị vẫn được giữ để bạn tiếp tục theo dõi.
            </Text>
            <View style={styles.customModalBtnColumn}>
              <TouchableOpacity
                style={[styles.customModalPrimaryBtn, { backgroundColor: '#D97706' }]}
                onPress={() => setShowWeakSignalModal(false)}
                activeOpacity={0.85}
              >
                <Ionicons
                  name="navigate-outline"
                  size={18}
                  color={colors.textLight}
                  style={{ marginRight: 6 }}
                />
                <Text style={styles.customModalPrimaryBtnText}>Tiếp tục theo dõi GPS</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── MODAL MẤT KẾT NỐI MÁY CHỦ ── */}
      <Modal
        visible={showDisconnectedModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDisconnectedModal(false)}
      >
        <View style={styles.customModalOverlay}>
          <View style={styles.customModalBox}>
            <View style={[styles.customModalIconWrap, { backgroundColor: colors.dangerBg }]}>
              <MaterialCommunityIcons name="cloud-off-outline" size={38} color={colors.danger} />
            </View>
            <Text style={styles.customModalTitle}>Đã mất kết nối mạng</Text>
            <Text style={styles.customModalMessage}>
              Không thể đồng bộ vị trí trực tuyến lúc này (do mất sóng, thiết bị ngoại tuyến hoặc gián đoạn mạng). Bạn có muốn tiếp tục theo dõi bằng GPS trên thiết bị không?
            </Text>
            <View style={styles.customModalBtnColumn}>
              <TouchableOpacity
                style={[styles.customModalPrimaryBtn, { backgroundColor: '#2E7D32' }]}
                onPress={handleActivateOfflineMap}
                activeOpacity={0.85}
              >
                <Ionicons
                  name="navigate-outline"
                  size={18}
                  color={colors.textLight}
                  style={{ marginRight: 6 }}
                />
                <Text style={styles.customModalPrimaryBtnText}>Tiếp tục bằng GPS thiết bị</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.customModalSecondaryBtn}
                onPress={handleRetryWs}
                activeOpacity={0.7}
              >
                <Ionicons
                  name="refresh-outline"
                  size={16}
                  color={colors.textPrimary}
                  style={{ marginRight: 6 }}
                />
                <Text style={styles.customModalSecondaryBtnText}>Thử kết nối lại</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── MODAL CHÚC MỪNG HOÀN THÀNH CHUYẾN ĐI (BACKEND XÁC NHẬN COMPLETED) ── */}
      <Modal
        visible={showCelebrationModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isCompletingTrip) {
            setShowCelebrationModal(false);
            if (String(realTrip?.status || '').toUpperCase() !== 'COMPLETED') {
              hasCompletedRef.current = false;
              setHasCompleted(false);
            }
          }
        }}
      >
        <View style={styles.customModalOverlay}>
          <View style={styles.celebrationModalBox}>
            <View style={styles.celebrationIconWrap}>
              <Ionicons name="flag-outline" size={42} color={colors.primary} />
            </View>
            <Text style={styles.celebrationTitle}>Đã hoàn thành hành trình</Text>
            <Text style={styles.celebrationSub}>
              Hệ thống xác nhận bạn đã tới điểm kết thúc
              {destinationCoord?.name ? ` (${destinationCoord.name})` : ''} an toàn.
            </Text>
            <View style={styles.celebrationCard}>
              <Text style={styles.celebrationCardText}>
                Hành trình đã được đánh dấu là hoàn thành và lưu vào danh sách các chuyến đi đã đi của bạn.
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.celebrationBtn, (isCompletingTrip || activatingTrip) && { opacity: 0.7 }]}
              onPress={handleConfirmCompleteCelebration}
              disabled={isCompletingTrip || activatingTrip}
            >
              {isCompletingTrip ? (
                <ActivityIndicator size="small" color={colors.textLight} />
              ) : (
                <Text style={styles.celebrationBtnText}>Về trang chủ</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── MODAL XÁC NHẬN DỪNG CHUYẾN ĐI GIỮA CHỪNG (CHỈ TRƯỞNG ĐOÀN) ── */}
      <Modal
        visible={showStopConfirmModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isCompletingTrip) setShowStopConfirmModal(false);
        }}
      >
        <View style={styles.customModalOverlay}>
          <View style={styles.customModalBox}>
            <View style={[styles.customModalIconWrap, { backgroundColor: colors.dangerBg }]}>
              <Ionicons name="stop-circle-outline" size={38} color="#C62828" />
            </View>
            <Text style={styles.customModalTitle}>Dừng chuyến đi</Text>
            <Text style={styles.customModalMessage}>
              Bạn có chắc chắn muốn kết thúc chuyến đi này không? Chuyến đi sẽ kết thúc ngay lập tức và được lưu vào danh sách chuyến đi đã đi.
            </Text>
            <View style={styles.customModalBtnColumn}>
              <TouchableOpacity
                style={[
                  styles.customModalPrimaryBtn,
                  { backgroundColor: '#C62828' },
                  (isCompletingTrip || activatingTrip) && { opacity: 0.7 },
                ]}
                onPress={handleConfirmStopTrip}
                disabled={isCompletingTrip || activatingTrip}
              >
                {isCompletingTrip ? (
                  <ActivityIndicator size="small" color={colors.textLight} />
                ) : (
                  <Text style={styles.customModalPrimaryBtnText}>Xác nhận dừng chuyến</Text>
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.customModalSecondaryBtn, isCompletingTrip && { opacity: 0.5 }]}
                onPress={() => setShowStopConfirmModal(false)}
                disabled={isCompletingTrip}
              >
                <Text style={styles.customModalSecondaryBtnText}>Tiếp tục hành trình</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── MODAL THÔNG BÁO CHẾ ĐỘ NGHỈ CHÂN (TỐI ƯU PIN & TẠM DỪNG CẢNH BÁO) ── */}
      <Modal
        visible={showStayConfirmModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowStayConfirmModal(false)}
      >
        <View style={styles.customModalOverlay}>
          <View style={styles.customModalBox}>
            <View style={[styles.customModalIconWrap, { backgroundColor: colors.surface }]}>
              <Ionicons name="pause-circle-outline" size={38} color={colors.primary} />
            </View>
            <Text style={styles.customModalTitle}>Chế độ nghỉ chân</Text>
            <Text style={styles.customModalMessage}>
              Ở chế độ nghỉ chân, cảnh báo lệch tuyến tạm dừng trong lúc cả đoàn dừng nghỉ. Vị trí các thành viên vẫn hiển thị công khai trên bản đồ để dễ tập hợp lại.
            </Text>
            <View style={styles.customModalBtnColumn}>
              <TouchableOpacity
                style={[styles.customModalPrimaryBtn, { backgroundColor: colors.primary }]}
                onPress={() => {
                  setShowStayConfirmModal(false);
                  handleToggleStayMode();
                }}
              >
                <Text style={styles.customModalPrimaryBtnText}>Bắt đầu nghỉ chân</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.customModalSecondaryBtn}
                onPress={() => setShowStayConfirmModal(false)}
              >
                <Text style={styles.customModalSecondaryBtnText}>Tiếp tục đi</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── MODAL CHECK-IN TRẠM DỪNG (ĐÁNH DẤU TRÊN THIẾT BỊ) ── */}
      <Modal visible={showCheckIn} transparent animationType="fade" onRequestClose={() => setShowCheckIn(false)}>
        <View style={styles.customModalOverlay}>
          <View style={styles.customModalBox}>
            <View style={[styles.customModalIconWrap, { backgroundColor: '#E8F5E9' }]}>
              <Ionicons name="checkmark-circle-outline" size={38} color="#2E7D32" />
            </View>
            <Text style={styles.customModalTitle}>Xác nhận đến trạm dừng</Text>
            <Text style={styles.checkInStopName}>
              {nextTargetCoord?.name || 'Trạm dừng'}
            </Text>
            <Text style={styles.customModalMessage}>
              {nextTargetCoord?.isFinal
                ? 'Xác nhận đã tới điểm kết thúc cuối cùng để hoàn tất chuyến đi trên hệ thống.'
                : 'Đánh dấu đã đi qua trạm dừng này trên thiết bị để chuyển hướng dẫn sang chặng tiếp theo.'}
            </Text>
            <View style={styles.customModalBtnColumn}>
              <TouchableOpacity
                style={[styles.customModalPrimaryBtn, { backgroundColor: '#2E7D32' }]}
                onPress={() => {
                  setShowCheckIn(false);
                  if (!nextTargetCoord) return;
                  setCheckedInStopIndices((prev) => new Set([...prev, nextTargetCoord.index]));
                  if (nextTargetCoord.isFinal) {
                    setHasCompleted(true);
                    setShowCelebrationModal(true);
                  } else {
                    Alert.alert(
                      'Đã đánh dấu trạm dừng trên thiết bị',
                      `Đã đánh dấu đi qua ${nextTargetCoord.name} trên thiết bị để chuyển sang chặng kế tiếp.`
                    );
                  }
                }}
              >
                <Text style={styles.customModalPrimaryBtnText}>Xác nhận đến trạm</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.customModalSecondaryBtn}
                onPress={() => setShowCheckIn(false)}
              >
                <Text style={styles.customModalSecondaryBtnText}>Đóng</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── MODAL GỌI & CHIA SẺ VỊ TRÍ KHẨN CẤP (SOS) ── */}
      <Modal visible={showSosModal} transparent animationType="fade" onRequestClose={() => setShowSosModal(false)}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[
            styles.customModalOverlay,
            isKeyboardVisible && styles.customModalOverlayKeyboard,
          ]}
        >
          <View
            style={[
              styles.customModalBox,
              isKeyboardVisible
                ? {
                  maxHeight: Math.max(240, SCREEN_HEIGHT - keyboardHeight - 40),
                  padding: 16,
                }
                : { maxHeight: SCREEN_HEIGHT * 0.84 },
            ]}
          >
            <ScrollView
              style={styles.sosModalScroll}
              contentContainerStyle={styles.sosModalScrollContent}
              showsVerticalScrollIndicator={false}
              bounces={false}
              overScrollMode="never"
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
            >
              {!isKeyboardVisible && (
                <View style={[styles.customModalIconWrap, { backgroundColor: colors.dangerBg }]}>
                  <Ionicons name="warning-outline" size={38} color={colors.danger} />
                </View>
              )}
              <Text
                style={[
                  styles.customModalTitle,
                  { color: colors.danger },
                  isKeyboardVisible && { fontSize: 16, marginBottom: 6 },
                ]}
              >
                Gọi và chia sẻ vị trí khẩn cấp
              </Text>
              {!isKeyboardVisible && (
                <>
                  <Text style={styles.customModalMessage}>
                    Gọi trực tiếp số khẩn cấp hoặc chia sẻ tọa độ GPS hiện tại của bạn qua ứng dụng nhắn tin/điện thoại.
                  </Text>
                  <View style={styles.sosNoticeBox}>
                    <Ionicons
                      name="information-circle-outline"
                      size={16}
                      color={colors.heading}
                      style={styles.sosNoticeIcon}
                    />
                    <Text style={styles.sosNoticeText}>
                      Bạn có thể gọi khẩn cấp hoặc chia sẻ toạ độ GPS hiện tại ngay lập tức tới người thân và cả đoàn.
                    </Text>
                  </View>
                </>
              )}

              {/* Gọi nhanh số khẩn cấp */}
              <Text style={styles.sosSectionLabel}>Gọi số khẩn cấp</Text>
              <View style={styles.sosOptionRow}>
                {EMERGENCY_NUMBERS.map((item) => (
                  <TouchableOpacity
                    key={item.number}
                    style={styles.sosDialChip}
                    onPress={() => handleDialEmergency(item.number)}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="call-outline" size={14} color={colors.danger} />
                    <Text style={styles.sosDialChipText}>{item.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Gọi số người thân / liên hệ khẩn cấp */}
              <View style={styles.sosPhoneRow}>
                <TextInput
                  style={styles.sosPhoneInput}
                  placeholder="Số điện thoại người thân / Trưởng đoàn..."
                  placeholderTextColor={colors.textMuted}
                  value={emergencyPhone}
                  onChangeText={setEmergencyPhone}
                  keyboardType="phone-pad"
                />
                <TouchableOpacity
                  style={[
                    styles.sosPhoneCallBtn,
                    !emergencyPhone.trim() && { opacity: 0.5 },
                  ]}
                  disabled={!emergencyPhone.trim()}
                  onPress={() => handleDialEmergency(emergencyPhone)}
                  activeOpacity={0.8}
                >
                  <Ionicons name="call-outline" size={15} color={colors.textLight} />
                  <Text
                    style={styles.sosPhoneCallBtnText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    allowFontScaling={false}
                  >
                    Gọi
                  </Text>
                </TouchableOpacity>
              </View>

              {/* Lựa chọn loại sự cố để đính kèm khi chia sẻ vị trí */}
              <Text style={styles.sosSectionLabel}>Sự cố gặp phải</Text>
              <View style={styles.sosOptionRow}>
                {['Hỏng xe', 'Tai nạn', 'Mất sóng', 'Vấn đề sức khoẻ', 'Khác'].map((reason) => (
                  <TouchableOpacity
                    key={reason}
                    style={[styles.sosOptionChip, sosType === reason && styles.sosOptionChipActive]}
                    onPress={() => setSosType(reason)}
                  >
                    <Text style={[styles.sosOptionChipText, sosType === reason && styles.sosOptionChipTextActive]}>
                      {reason}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {/* Ghi chú đi kèm khi chia sẻ tọa độ */}
              <Text style={styles.sosSectionLabel}>Ghi chú đính kèm</Text>
              <TextInput
                style={styles.sosTextInput}
                placeholder="VD: Xe bị thủng lốp, cần hỗ trợ tại vị trí này..."
                placeholderTextColor={colors.textMuted}
                value={sosNote}
                onChangeText={setSosNote}
                multiline
                numberOfLines={2}
              />

              <View style={styles.customModalBtnColumn}>
                <TouchableOpacity
                  style={[styles.customModalPrimaryBtn, { backgroundColor: colors.danger }]}
                  disabled={isSosSharing}
                  onPress={handleShareEmergencyLocation}
                >
                  {isSosSharing ? (
                    <ActivityIndicator size="small" color={colors.textLight} />
                  ) : (
                    <>
                      <Ionicons
                        name="share-social-outline"
                        size={17}
                        color={colors.textLight}
                        style={{ marginRight: 6 }}
                      />
                      <Text
                        style={styles.customModalPrimaryBtnText}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        allowFontScaling={false}
                      >
                        Chia sẻ vị trí khẩn cấp
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.customModalSecondaryBtn}
                  onPress={() => {
                    Keyboard.dismiss();
                    setShowSosModal(false);
                  }}
                >
                  <Text
                    style={styles.customModalSecondaryBtnText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    allowFontScaling={false}
                  >
                    Đóng
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
};

// ------------------------------------------------------------------
// Styles Tuân Thủ Hệ Thống Thiết Kế Road2D (colors.ts)
// ------------------------------------------------------------------
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.background,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  mapContainer: {
    flex: 1,
    position: 'relative',
  },
  webview: {
    flex: 1,
    backgroundColor: colors.background,
  },
  mapOverlaySafe: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 0,
  },
  mapHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  headerIconButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.card,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    elevation: 3,
  },
  liveStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
    elevation: 2,
  },
  liveStatusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  liveStatusDotConnected: {
    backgroundColor: '#34A853',
  },
  liveStatusDotConnecting: {
    backgroundColor: colors.warning,
  },
  liveStatusDotError: {
    backgroundColor: colors.error,
  },
  liveStatusText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2E7D32',
    marginHorizontal: 16,
    marginTop: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 3,
    elevation: 3,
  },
  offlineBannerText: {
    fontSize: 12,
    color: colors.textLight,
    fontWeight: '700',
  },
  connectionErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.dangerBg,
    borderWidth: 1,
    borderColor: '#FFCDD2',
    marginHorizontal: 16,
    marginTop: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 2,
  },
  connectionErrorText: {
    flex: 1,
    fontSize: 12,
    color: colors.danger,
    fontWeight: '600',
  },
  retryConnectionBtn: {
    backgroundColor: colors.danger,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    marginLeft: 8,
  },
  retryConnectionBtnText: {
    color: colors.textLight,
    fontSize: 11,
    fontWeight: '700',
  },
  errorScreenContainer: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  errorScreenContent: {
    alignItems: 'center',
    maxWidth: 360,
  },
  errorScreenTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.textPrimary,
    marginTop: 16,
    textAlign: 'center',
  },
  errorScreenSubtitle: {
    fontSize: 14,
    color: colors.textSecondary,
    marginTop: 8,
    textAlign: 'center',
    lineHeight: 20,
  },
  errorScreenActions: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 24,
  },
  errorScreenBackBtn: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  errorScreenBackText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  errorScreenRetryBtn: {
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: colors.primary,
  },
  errorScreenRetryText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textLight,
  },
  errorScreenCopyBtn: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  errorScreenCopyText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.primary,
  },
  stayModeBtnTop: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 18,
    gap: 4,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
    elevation: 2,
  },
  stayModeBtnTopActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  stayModeBtnTopText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  stayModeBtnTopTextActive: {
    color: colors.textLight,
  },
  subHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginTop: 8,
  },
  sosButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#C62828', // Đỏ đậm sang trọng (Material Red 800)
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    gap: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 4,
  },
  sosText: {
    color: colors.textLight,
    fontWeight: '800',
    fontSize: 13,
  },
  stayModeBanner: {
    alignItems: 'center',
    marginTop: 8,
  },
  stayModeBannerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 8,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
  },
  stayModeBannerText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textPrimary,
  },

  // ── Panel Tìm kiếm địa điểm nhanh ──
  searchFloatingPanel: {
    marginHorizontal: 16,
    marginTop: 8,
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 8,
    borderWidth: 1,
    borderColor: colors.border,
    maxHeight: 280,
    overflow: 'hidden',
  },
  searchBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  searchBarInput: {
    flex: 1,
    fontSize: 14,
    color: colors.textPrimary,
    paddingVertical: 6,
  },
  searchBarCloseBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginLeft: 4,
  },
  searchBarCloseText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  searchPredList: {
    maxHeight: 210,
    marginTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 4,
  },
  searchPredItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.borderLight,
  },
  searchPredTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 2,
  },
  searchPredSub: {
    fontSize: 11.5,
    color: colors.textSecondary,
  },

  // ── Button Xem đường đi tới điểm vừa tìm ──
  searchedRouteBtnRow: {
    alignItems: 'center',
    marginTop: 8,
  },
  searchedRouteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.textPrimary, // Nâu espresso đậm làm nổi bật viền vàng
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    maxWidth: SCREEN_WIDTH * 0.88,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 5,
    borderWidth: 1.5,
    borderColor: '#FFC107', // Viền vàng sáng đồng bộ màu tuyến phụ
  },
  searchedRouteBtnActive: {
    backgroundColor: '#26150F',
    borderColor: '#FFD54F',
  },
  searchedRouteBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textLight,
  },
  searchedRouteSubText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFD54F',
    marginTop: 2,
  },
  searchedRouteCloseBtn: {
    marginLeft: 8,
    padding: 2,
    flexShrink: 0,
  },
  nextStopPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    backgroundColor: 'rgba(54, 32, 24, 0.94)',
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginTop: 8,
    gap: 8,
    maxWidth: SCREEN_WIDTH * 0.74,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 6,
    borderWidth: 1,
    borderColor: 'rgba(205, 133, 84, 0.35)',
  },
  nextStopIconWrap: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(205, 133, 84, 0.22)',
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  nextStopTextCol: {
    flexShrink: 1,
    justifyContent: 'center',
  },
  nextStopLabel: {
    fontSize: 10,
    color: '#D4B8A5',
    fontWeight: '700',
    marginBottom: 1,
  },
  nextStopName: {
    fontSize: 12,
    color: colors.textLight,
    fontWeight: '700',
  },
  nextStopDistBadge: {
    backgroundColor: 'rgba(205, 133, 84, 0.25)',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(205, 133, 84, 0.45)',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextStopDistValue: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFDEBD',
    letterSpacing: 0.2,
  },
  floatingActionRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: SHEET_COLLAPSED_HEIGHT + 14,
    zIndex: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingHorizontal: 18,
  },
  stopTripCenterWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopTripFloatingBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#C62828', // Đỏ đậm cùng tone với SOS
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 22,
    gap: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 6,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  stopTripFloatingText: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.textLight,
    letterSpacing: 0.3,
  },
  recenterGpsBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.border,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.18,
    shadowRadius: 5,
    elevation: 6,
  },
  recenterDotRing: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2.2,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recenterDotCore: {
    width: 8.5,
    height: 8.5,
    borderRadius: 4.25,
    backgroundColor: colors.primary,
  },
  bottomSheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: SHEET_EXPANDED_HEIGHT,
    backgroundColor: colors.card,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingTop: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 20,
    overflow: 'hidden',
  },
  dragHandle: {
    width: 36,
    height: 4,
    backgroundColor: colors.border,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 12,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  sheetSubtitle: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  signalSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 16,
    gap: 4,
    borderWidth: 1,
    borderColor: colors.border,
    flexShrink: 0,
  },
  signalText: {
    fontSize: 11,
    fontWeight: '600',
  },
  progressSection: {
    paddingHorizontal: 20,
    marginBottom: 12,
  },
  progressBarBg: {
    height: 6,
    backgroundColor: colors.cardBg,
    borderRadius: 3,
    overflow: 'hidden',
    marginBottom: 6,
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: colors.primary,
    borderRadius: 3,
  },
  progressLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  progressTextTraveled: {
    fontSize: 11,
    color: colors.textSecondary,
    fontWeight: '600',
    flexShrink: 0,
  },
  progressTextDest: {
    fontSize: 11,
    color: colors.textSecondary,
    fontWeight: '600',
    flex: 1,
    textAlign: 'right',
  },
  memberList: {
    flex: 1,
    paddingHorizontal: 16,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    padding: 10,
    borderRadius: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  memberAvatarWrap: {
    position: 'relative',
    marginRight: 12,
  },
  memberAvatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
  },
  leaderBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    backgroundColor: colors.card,
    borderRadius: 8,
    padding: 1,
  },
  memberInfo: {
    flex: 1,
  },
  memberNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 2,
  },
  memberName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  memberSub: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  memberRight: {
    alignItems: 'flex-end',
    gap: 4,
    minWidth: 54,
  },
  signalBarsWrap: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 1.5,
  },
  signalBar: {
    width: 3,
    borderRadius: 1,
  },
  batteryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  batteryText: {
    fontSize: 11,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  sheetFooter: {
    paddingHorizontal: 20,
    paddingBottom: Platform.OS === 'ios' ? 28 : 18,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  arriveBtn: {
    backgroundColor: colors.primary,
    height: 48,
    borderRadius: 14,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3,
    overflow: 'hidden',
  },
  arriveBtnText: {
    color: colors.textLight,
    fontSize: 15,
    fontWeight: '700',
  },

  // Modals Styling
  customModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  customModalOverlayKeyboard: {
    justifyContent: 'flex-end',
    paddingBottom: 14,
  },
  customModalBox: {
    width: '100%',
    backgroundColor: colors.card,
    borderRadius: 22,
    padding: 22,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 8,
    overflow: 'hidden',
  },
  customModalIconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  customModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
    marginBottom: 8,
    textAlign: 'center',
  },
  checkInStopName: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '800',
    color: colors.primary,
    textAlign: 'center',
    marginTop: -4,
    marginBottom: 8,
  },
  customModalMessage: {
    fontSize: 13.5,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 18,
  },
  customModalPrimaryBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 12,
    borderRadius: 12,
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  customModalPrimaryBtnText: {
    color: colors.textLight,
    fontSize: 14.5,
    fontWeight: '700',
  },
  customModalBtnColumn: {
    width: '100%',
    gap: 10,
  },
  customModalSecondaryBtn: {
    backgroundColor: colors.cardBg,
    paddingVertical: 12,
    borderRadius: 12,
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  customModalSecondaryBtnText: {
    color: colors.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },

  // Celebration Modal
  celebrationModalBox: {
    width: '100%',
    backgroundColor: colors.card,
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.2,
    shadowRadius: 16,
    elevation: 10,
    overflow: 'hidden',
  },
  celebrationIconWrap: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.cardBg,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  celebrationTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: colors.textPrimary,
    textAlign: 'center',
    marginBottom: 8,
  },
  celebrationSub: {
    fontSize: 13.5,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 14,
  },
  celebrationCard: {
    backgroundColor: colors.background,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 18,
    width: '100%',
  },
  celebrationCardText: {
    fontSize: 12.5,
    color: colors.textPrimary,
    textAlign: 'center',
    fontWeight: '500',
    lineHeight: 17,
  },
  celebrationBtn: {
    backgroundColor: colors.primary,
    width: '100%',
    height: 48,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  celebrationBtnText: {
    color: colors.textLight,
    fontSize: 15,
    fontWeight: '700',
  },

  // SOS Modal Styles
  sosModalScroll: {
    width: '100%',
  },
  sosModalScrollContent: {
    alignItems: 'center',
    paddingBottom: 4,
  },
  sosNoticeBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    width: '100%',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 14,
    overflow: 'hidden',
  },
  sosNoticeIcon: {
    marginRight: 6,
    marginTop: 1,
  },
  sosNoticeText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: colors.heading,
    fontWeight: '500',
  },
  sosSectionLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textSecondary,
    alignSelf: 'flex-start',
    marginBottom: 8,
  },
  sosOptionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
    width: '100%',
  },
  sosOptionChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  sosOptionChipActive: {
    backgroundColor: colors.dangerBg,
    borderColor: colors.danger,
  },
  sosOptionChipText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.heading,
  },
  sosOptionChipTextActive: {
    color: colors.danger,
    fontWeight: '700',
  },
  sosTextInput: {
    width: '100%',
    minHeight: 62,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 10,
    fontSize: 13,
    lineHeight: 18,
    color: colors.textPrimary,
    backgroundColor: colors.surface,
    textAlignVertical: 'top',
    marginBottom: 16,
    overflow: 'hidden',
  },
  sosDialChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#FFCDD2',
    backgroundColor: colors.dangerBg,
    overflow: 'hidden',
  },
  sosDialChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.danger,
  },
  sosPhoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    gap: 8,
    marginBottom: 14,
  },
  sosPhoneInput: {
    flex: 1,
    height: 40,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 10,
    fontSize: 13,
    color: colors.textPrimary,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  sosPhoneCallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: colors.danger,
    overflow: 'hidden',
  },
  sosPhoneCallBtnText: {
    color: colors.textLight,
    fontSize: 13,
    fontWeight: '700',
  },
  emptyRouteOverlayCard: {
    marginHorizontal: 16,
    marginTop: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
    elevation: 4,
    overflow: 'hidden',
  },
  emptyRouteOverlayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  emptyRouteOverlayTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.heading,
  },
  emptyRouteOverlaySub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 4,
    lineHeight: 17,
  },
  emptyRouteOverlayActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  emptyRouteReloadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  emptyRouteReloadBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  emptyRoutePickBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  emptyRoutePickBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textLight,
  },
});

export default LiveTrackingScreen;
