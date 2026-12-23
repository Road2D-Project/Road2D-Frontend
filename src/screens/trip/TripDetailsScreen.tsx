import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Platform,
  StatusBar,
  ActivityIndicator,
  Share,
  Modal,
  RefreshControl,
  TextInput,
  KeyboardAvoidingView,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation, useRoute, useFocusEffect } from '@react-navigation/native';
import QRCode from 'react-native-qrcode-svg';
import * as ImagePicker from 'expo-image-picker';
import { LoadingScreen, ListLoadingState } from '../../components/common/LoadingScreen';
import { AppToast } from '../../components/common/AppToast';
import { showToast } from '../../store/useToastStore';

import type { TripDetailsScreenNavigationProp, TripDetailsRouteProp } from '../../types/navigation';
import type { Trip } from '../../types';
import tripService, {
  BackendTravelResponse,
  BackendStopResponse,
  assignUnassignedMembersToBranch,
  partitionTripGraphBranches,
} from '../../services/api/tripService';
import planningService from '../../services/api/planningService';
import chatService from '../../services/api/chatService';
import { decodePolyline } from '../../services/api/goongMapService';
import { CardScrimGradient, TerracottaCoverGradient } from '../../components/common/SvgGradientOverlay';
import { ResilientImage } from '../../components/common/ResilientImage';
import { Avatar } from '../../components/ui/Avatar';
import { UserProfileModal } from '../../components/common/UserProfileModal';
import { useTripStore } from '../../store/useTripStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';
import { getTripErrorMessage, showTripErrorAlert } from '../../utils/tripError';
import { copyOrShareErrorReport } from '../../utils/apiError';
import { isLeaderOrAdminRole, isLeaderRole, isSameId, normalizeTripStatus } from '../../utils/idUtils';
import { runtimeTripBranchesCache, runtimeCreatedReturnTripIds } from '../../services/storage/runtimeCache';
import { SharedGoongMap, MapWaypoint } from '../../components/map/SharedGoongMap';
import { BRANCH_PALETTES } from './CreateBranchScreen';
import { colors } from '../../theme/colors';

// ─── Đa Nhánh Hành Trình Model & Color Palette ───────────────────────────────
export interface TripBranch {
  id: string;
  name: string;        // Tên nhánh
  purpose: string;     // Mục đích phân nhánh
  color: string;       // Mã màu HEX hiển thị đường đi trên bản đồ
  memberIds: string[]; // Danh sách ID thành viên tham gia nhánh này
  coords?: [number, number][]; // Tọa độ route của nhánh
  splitFromDestinationId?: string;
  mergeToDestinationId?: string;
  stops?: any[];
  distanceM?: number;
  durationS?: number;
}

function formatDurationVietnamese(seconds: number): string {
  if (!seconds || seconds <= 0) return '';
  const totalMins = Math.round(seconds / 60);
  if (totalMins < 60) return `${totalMins} phút`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `${hours} giờ ${mins} phút` : `${hours} giờ`;
}

function sumTravelsMetrics(travels?: Array<BackendTravelResponse | null>): {
  distanceM: number;
  durationS: number;
} {
  if (!Array.isArray(travels) || travels.length === 0) {
    return { distanceM: 0, durationS: 0 };
  }
  return travels.reduce(
    (acc, leg) => {
      if (!leg) return acc;
      return {
        distanceM: acc.distanceM + (Number(leg.distanceM) || 0),
        durationS: acc.durationS + (Number(leg.durationS) || 0),
      };
    },
    { distanceM: 0, durationS: 0 }
  );
}

export const BRANCH_COLOR_PALETTE = BRANCH_PALETTES.map((p) => ({
  label: p.label,
  color: p.hex,
}));


// Định dạng ngày giờ có dấu phẩy giữa giờ và ngày: "08:30, 24/12/2026"
function formatTripDate(isoString?: string): string {
  if (!isoString) return 'Chưa định ngày';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return 'Chưa định ngày';
    const hours = String(d.getHours()).padStart(2, '0');
    const mins = String(d.getMinutes()).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${hours}:${mins}, ${day}/${month}/${year}`;
  } catch {
    return 'Chưa định ngày';
  }
}

const TripDetailsScreen = () => {
  const navigation = useNavigation<TripDetailsScreenNavigationProp>();
  const route = useRoute<TripDetailsRouteProp>();
  const tripId = route.params?.tripId;

  const currentUserId = useAuthStore((s) => s.user?.id);
  const leaveTripInStore = useTripStore((s) => s.leaveTrip);
  const deleteTripInStore = useTripStore((s) => s.deleteTrip);
  const updateTripStatus = useTripStore((s) => s.updateTripStatus);
  const { isKeyboardVisible } = useKeyboardHeight();

  const [trip, setTrip] = useState<Trip | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Modals
  const [showQrModal, setShowQrModal] = useState(false);
  const [showMenuModal, setShowMenuModal] = useState(false);
  const [showNoticeModal, setShowNoticeModal] = useState(false);
  const [joinRequests, setJoinRequests] = useState<any[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);

  // Join Public Trip Modal (POST /v1/trips/:tripId/join with optional message)
  const [showJoinPublicModal, setShowJoinPublicModal] = useState(false);
  const [joinIntroInput, setJoinIntroInput] = useState('');
  const [isSubmittingJoin, setIsSubmittingJoin] = useState(false);

  // Edit Trip & Draft Destinations & Cover Upload state
  const [showEditTripModal, setShowEditTripModal] = useState(false);
  const [editTripName, setEditTripName] = useState('');
  const [editTripNote, setEditTripNote] = useState('');
  const [editTripPublic, setEditTripPublic] = useState(true);
  const [isSavingTrip, setIsSavingTrip] = useState(false);
  const [isUploadingCover, setIsUploadingCover] = useState(false);
  const [isDeletingCover, setIsDeletingCover] = useState(false);
  const [isLoadingInvite, setIsLoadingInvite] = useState(false);

  // Stored travels (GET /v1/trips/:tripId/travels)
  const [storedMainDistanceM, setStoredMainDistanceM] = useState<number>(0);
  const [storedMainDurationS, setStoredMainDurationS] = useState<number>(0);

  // Custom Styled Popup Modal (ScanQR Style)
  const [confirmModal, setConfirmModal] = useState<{
    visible: boolean;
    type: 'leave' | 'delete' | 'success' | 'error' | 'start' | 'complete' | 'notice';
    title: string;
    message: string;
    confirmText: string;
    onConfirm?: () => void;
  }>({
    visible: false,
    type: 'leave',
    title: '',
    message: '',
    confirmText: 'Đồng ý',
  });

  const [isActionLoading, setIsActionLoading] = useState(false);

  // ── Đa Nhánh Hành Trình State (Lấy thực tế từ Backend GET /trips/:tripId/graph) ────
  const [branches, setBranches] = useState<TripBranch[]>([]);
  const [mainRouteCoords, setMainRouteCoords] = useState<[number, number][]>([]);
  const [mainWaypoints, setMainWaypoints] = useState<MapWaypoint[]>([]);
  const [mainBranchId, setMainBranchId] = useState<string>('');
  const [mainStops, setMainStops] = useState<BackendStopResponse[]>([]);
  const [assigningBranchId, setAssigningBranchId] = useState<string | null>(null);
  const [reorderingStopId, setReorderingStopId] = useState<string | null>(null);
  const [editingStop, setEditingStop] = useState<BackendStopResponse | null>(null);
  const [editStopName, setEditStopName] = useState('');
  const [editStopStayMinutes, setEditStopStayMinutes] = useState('0');
  const [isSavingStop, setIsSavingStop] = useState(false);
  const [showMainStopsList, setShowMainStopsList] = useState(true);
  const [graphLoading, setGraphLoading] = useState(true);
  const [graphError, setGraphError] = useState<string | null>(null);
  const [selectedBranchDetail, setSelectedBranchDetail] = useState<TripBranch | null>(null);
  const [editingBranchMeta, setEditingBranchMeta] = useState<TripBranch | null>(null);
  const [editBranchDescription, setEditBranchDescription] = useState('');
  const [editBranchColor, setEditBranchColor] = useState<string>(BRANCH_COLOR_PALETTE[0].color);
  const [isSavingBranchMeta, setIsSavingBranchMeta] = useState(false);
  const [profileModalState, setProfileModalState] = useState<{
    visible: boolean;
    userId: string | null;
    username?: string;
    displayName?: string;
    avatarUrl?: string | null;
  }>({ visible: false, userId: null });
  const reopenModalRef = useRef<'notice' | 'branch' | null>(null);
  const modalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [graphRefreshKey, setGraphRefreshKey] = useState(0);
  const mapRef = useRef<any>(null);

  useEffect(() => {
    return () => {
      if (modalTimerRef.current) clearTimeout(modalTimerRef.current);
    };
  }, []);

  const openMemberProfileFromTrip = (
    target: { userId?: string; username?: string; nickname?: string; name?: string; avatar?: string; avatarUrl?: string },
    sourceModal?: 'notice' | 'branch'
  ) => {
    if (!target.userId) return;
    if (sourceModal === 'notice') {
      reopenModalRef.current = 'notice';
      setShowNoticeModal(false);
    } else if (sourceModal === 'branch') {
      reopenModalRef.current = 'branch';
      setSelectedBranchDetail(null);
    } else {
      reopenModalRef.current = null;
    }
    const delay = sourceModal && Platform.OS === 'ios' ? 220 : 0;
    if (modalTimerRef.current) clearTimeout(modalTimerRef.current);
    modalTimerRef.current = setTimeout(() => {
      setProfileModalState({
        visible: true,
        userId: target.userId || null,
        username: target.username,
        displayName: target.nickname || target.name || target.username,
        avatarUrl: target.avatarUrl || target.avatar || null,
      });
    }, delay);
  };

  const closeMemberProfileModal = (opts?: { navigating?: boolean }) => {
    const reopen = reopenModalRef.current;
    reopenModalRef.current = null;
    setProfileModalState({ visible: false, userId: null });
    if (!opts?.navigating && reopen === 'notice') {
      const delay = Platform.OS === 'ios' ? 220 : 0;
      if (modalTimerRef.current) clearTimeout(modalTimerRef.current);
      modalTimerRef.current = setTimeout(() => setShowNoticeModal(true), delay);
    }
  };

  // Tự động fetch đồ thị nhánh thực tế từ backend mỗi khi màn hình được focus
  useFocusEffect(
    useCallback(() => {
      let isMounted = true;
      const fetchBranches = async () => {
        if (!trip?.id) return;
        const memberAccess = Boolean(
          trip.myRole ||
          trip.myMembershipStatus === 'active' ||
          (currentUserId && isSameId(trip.leaderId, currentUserId))
        );
        if (!memberAccess) {
          const viewerWps: MapWaypoint[] = [];
          if (trip.origin) {
            viewerWps.push({
              id: trip.origin.destinationId || 'origin',
              name: trip.origin.name || 'Điểm xuất phát',
              lat: trip.origin.lat,
              lng: trip.origin.lng,
              type: 'start',
            });
          }
          if (
            trip.destination &&
            (!trip.origin || trip.destination.destinationId !== trip.origin.destinationId)
          ) {
            viewerWps.push({
              id: trip.destination.destinationId || 'dest',
              name: trip.destination.name || 'Điểm đến',
              lat: trip.destination.lat,
              lng: trip.destination.lng,
              type: 'end',
            });
          }
          setMainWaypoints(viewerWps);
          setMainRouteCoords([]);
          setMainStops([]);
          setBranches([]);
          setGraphLoading(false);
          return;
        }
        setGraphLoading(true);
        setGraphError(null);
        try {
          const [graphRes, storedRes] = await Promise.allSettled([
            tripService.getTripGraph(trip.id),
            tripService.getStoredTravels(trip.id),
          ]);
          if (!isMounted) return;

          if (graphRes.status === 'rejected') {
            setGraphError(
              getTripErrorMessage(graphRes.reason, 'Không thể tải lộ trình chuyến đi.')
            );
          }

          const graph = graphRes.status === 'fulfilled' ? graphRes.value : null;
          const storedTravels =
            storedRes.status === 'fulfilled' ? storedRes.value : { branches: [] };
          const storedBranches = Array.isArray(storedTravels?.branches)
            ? storedTravels.branches
            : [];

          if (graph && Array.isArray(graph.branches) && graph.branches.length > 0) {
            const { mainBranch, mainIndex, subBranches } = partitionTripGraphBranches(
              graph.branches
            );
            const mainStoredLegs =
              storedBranches.length === graph.branches.length && mainIndex >= 0
                ? storedBranches[mainIndex] || []
                : [];
            const mainStoredMetrics = sumTravelsMetrics(mainStoredLegs);

            if (mainBranch) {
              const effectiveMainTravels =
                Array.isArray(mainBranch.travels) && mainBranch.travels.some(Boolean)
                  ? mainBranch.travels
                  : mainStoredLegs;
              const mainMetrics =
                sumTravelsMetrics(effectiveMainTravels).distanceM > 0 ||
                  sumTravelsMetrics(effectiveMainTravels).durationS > 0
                  ? sumTravelsMetrics(effectiveMainTravels)
                  : mainStoredMetrics;
              setStoredMainDistanceM(mainMetrics.distanceM);
              setStoredMainDurationS(mainMetrics.durationS);

              let coords: [number, number][] = [];
              if (effectiveMainTravels.length > 0) {
                effectiveMainTravels.forEach((t) => {
                  if (t?.polyline) {
                    coords.push(...decodePolyline(t.polyline));
                  }
                });
              }
              if (coords.length === 0 && mainBranch.stops && mainBranch.stops.length > 0) {
                mainBranch.stops.forEach((s) => {
                  if (Number.isFinite(s.lng) && Number.isFinite(s.lat)) {
                    coords.push([s.lng, s.lat]);
                  }
                });
              }
              setMainRouteCoords(coords);

              setMainBranchId(mainBranch.id || '');
              if (mainBranch.stops && mainBranch.stops.length > 0) {
                const sortedMainStops = [...mainBranch.stops].sort(
                  (a, b) => (a.orderInBranch ?? 0) - (b.orderInBranch ?? 0)
                );
                setMainStops(sortedMainStops);
                const wps: MapWaypoint[] = sortedMainStops.map((s, idx) => ({
                  id: s.destinationId || String(idx),
                  name: s.name || (idx === 0 ? 'Điểm xuất phát' : idx === sortedMainStops.length - 1 ? 'Điểm đến' : `Trạm ${idx + 1}`),
                  lat: s.lat,
                  lng: s.lng,
                  type: (idx === 0 ? 'start' : idx === sortedMainStops.length - 1 ? 'end' : 'stop') as 'start' | 'stop' | 'end',
                }));
                setMainWaypoints(wps);
              } else {
                setMainStops([]);
                setMainWaypoints([]);
              }
            }

            const formatted: TripBranch[] = subBranches
              .map(({ branch: b, originalIndex }, idx) => {
                const storedSubLegs =
                  storedBranches.length === graph.branches.length
                    ? storedBranches[originalIndex] || []
                    : [];
                const effectiveSubTravels =
                  Array.isArray(b.travels) && b.travels.some(Boolean)
                    ? b.travels
                    : storedSubLegs;
                const subMetrics = sumTravelsMetrics(effectiveSubTravels);

                const coords: [number, number][] = [];
                if (effectiveSubTravels.length > 0) {
                  effectiveSubTravels.forEach((t) => {
                    if (t?.polyline) {
                      coords.push(...decodePolyline(t.polyline));
                    }
                  });
                }
                if (coords.length === 0 && b.stops && b.stops.length > 0) {
                  b.stops.forEach((s) => {
                    if (Number.isFinite(s.lng) && Number.isFinite(s.lat)) {
                      coords.push([s.lng, s.lat]);
                    }
                  });
                }

                const palColor = b.color || BRANCH_PALETTES[idx % BRANCH_PALETTES.length].hex;
                const assignedMembers = (trip.members || []).filter(
                  (m: any) => isSameId(m.assignedBranchId, b.id)
                );

                return {
                  id: b.id,
                  name: b.description || b.label || `Nhánh ${idx + 1}`,
                  purpose: b.description || (b as any).purpose || `Khám phá cung đường nhánh ${idx + 1}`,
                  color: palColor,
                  memberIds: assignedMembers.map((m: any) => m.userId || m.id),
                  coords,
                  splitFromDestinationId: b.splitFromDestinationId,
                  mergeToDestinationId: b.mergeToDestinationId,
                  stops: Array.isArray(b.stops)
                    ? [...b.stops].sort((a, c) => (a.orderInBranch ?? 0) - (c.orderInBranch ?? 0))
                    : [],
                  distanceM: subMetrics.distanceM,
                  durationS: subMetrics.durationS,
                };
              })
              .filter((b) => b.coords && b.coords.length >= 2);

            setBranches(formatted);
            runtimeTripBranchesCache.set(trip.id, formatted);
          } else {
            const fallbackMain = storedBranches[0] || [];
            const fallbackMetrics = sumTravelsMetrics(fallbackMain);
            if (fallbackMetrics.distanceM > 0 || fallbackMetrics.durationS > 0) {
              setStoredMainDistanceM(fallbackMetrics.distanceM);
              setStoredMainDurationS(fallbackMetrics.durationS);
            }
            setMainBranchId('');
            setMainStops([]);
            setMainWaypoints([]);
            setMainRouteCoords([]);
            setBranches([]);
            runtimeTripBranchesCache.set(trip.id, []);
          }
        } catch {
          // Không gián đoạn màn hình khi graph chưa sẵn sàng
        } finally {
          if (isMounted) setGraphLoading(false);
        }
      };

      fetchBranches();
      return () => {
        isMounted = false;
      };
    }, [
      trip?.id,
      trip?.members,
      trip?.myRole,
      trip?.myMembershipStatus,
      trip?.leaderId,
      trip?.origin,
      trip?.destination,
      currentUserId,
      graphRefreshKey,
    ])
  );

  const handleFocusBranch = (branch: TripBranch) => {
    if (branch.coords && branch.coords.length >= 2) {
      mapRef.current?.postMessage(
        JSON.stringify({
          type: 'FOCUS_BRANCH',
          coords: branch.coords,
        })
      );
    }
  };

  const fetchTripDetail = useCallback(async () => {
    if (!tripId) {
      setError('Không tìm thấy thông tin chuyến đi.');
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const data = await tripService.getTripById(tripId);
      if (!data) {
        setError('Không tìm thấy thông tin chuyến đi này.');
      } else {
        setTrip(data);
      }
    } catch (err: unknown) {
      setError(getTripErrorMessage(err, 'Không thể tải thông tin chuyến đi.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [tripId]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    fetchTripDetail();
  }, [fetchTripDetail]);

  // Load join requests for notification bell
  const fetchJoinRequests = useCallback(async () => {
    if (!tripId) return;
    setLoadingRequests(true);
    try {
      const reqs = await tripService.getJoinRequests(tripId);
      setJoinRequests(reqs);
    } catch {
      setJoinRequests([]);
    } finally {
      setLoadingRequests(false);
    }
  }, [tripId]);

  const isLeader = Boolean(
    isSameId(trip?.leaderId, currentUserId) ||
    isLeaderRole(trip?.myRole) ||
    (trip?.members ?? []).some((m) => isSameId(m.userId, currentUserId) && isLeaderRole(m.role))
  );
  const isActiveMember = Boolean(
    trip?.myRole || trip?.myMembershipStatus === 'active' || isLeader
  );
  const isTripActive =
    trip?.status === 'ACTIVE' ||
    (trip?.status as string) === 'active' ||
    trip?.status === 'STAY' ||
    (trip?.status as string) === 'stay';
  const isTripCompleted = trip?.status === 'COMPLETED' || (trip?.status as string) === 'completed';
  const isTripPlanning = normalizeTripStatus(trip?.status) === 'PLANNING';
  const isTripLocked = normalizeTripStatus(trip?.status) === 'LOCKED';
  const canEditBranchMetadata = Boolean(
    !isTripCompleted &&
    (isLeader ||
      isLeaderOrAdminRole(trip?.myRole) ||
      (trip?.members ?? []).some(
        (m) => isSameId(m.userId, currentUserId) && isLeaderOrAdminRole(m.role)
      ))
  );
  const [togglingHidden, setTogglingHidden] = useState(false);

  const handleToggleTripHidden = async () => {
    if (!trip || togglingHidden) return;
    setShowMenuModal(false);
    setTogglingHidden(true);
    const nextHidden = !trip.hidden;
    try {
      await useTripStore.getState().setTripHidden(trip.id, nextHidden);
      setTrip((prev) => (prev ? { ...prev, hidden: nextHidden } : null));
      Alert.alert(
        nextHidden ? 'Đã ẩn chuyến đi' : 'Đã hiện lại chuyến đi',
        nextHidden
          ? 'Chuyến đi đã được chuyển vào mục Chuyến đi đã ẩn của riêng bạn.'
          : 'Chuyến đi đã hiển thị trở lại trong danh sách của bạn.'
      );
    } catch (err: unknown) {
      showTripErrorAlert('Không thể cập nhật hiển thị', err, 'Vui lòng thử lại sau.');
    } finally {
      setTogglingHidden(false);
    }
  };

  // Tự động làm mới chi tiết chuyến đi và yêu cầu chờ duyệt khi màn hình focus (quay lại từ TeamRoster, CreateBranch, LiveTracking)
  useFocusEffect(
    useCallback(() => {
      fetchTripDetail();
      if (isLeader && tripId) {
        fetchJoinRequests();
      }
    }, [fetchTripDetail, isLeader, tripId, fetchJoinRequests])
  );

  const handleSubmitJoinPublicTrip = async () => {
    if (!trip || isSubmittingJoin) return;
    setIsSubmittingJoin(true);
    try {
      await tripService.joinPublicTrip(trip.id, joinIntroInput);
      setShowJoinPublicModal(false);
      setJoinIntroInput('');
      setTrip((prev) =>
        prev
          ? {
            ...prev,
            myMembershipStatus: 'pending',
            canRequestJoin: false,
          }
          : prev
      );
      setConfirmModal({
        visible: true,
        type: 'success',
        title: 'Đã gửi yêu cầu tham gia',
        message:
          'Yêu cầu của bạn đã được chuyển tới Trưởng đoàn để xét duyệt.',
        confirmText: 'Đã hiểu',
      });
    } catch (err: unknown) {
      showTripErrorAlert(
        'Không thể gửi yêu cầu',
        err,
        'Không thể gửi yêu cầu tham gia chuyến đi công khai lúc này.'
      );
    } finally {
      setIsSubmittingJoin(false);
    }
  };

  const handleAcceptTripInvitation = async () => {
    if (!trip || isSubmittingJoin) return;
    setIsSubmittingJoin(true);
    try {
      await tripService.respondTripInvitation(trip.id, 'accept');
      await useTripStore.getState().fetchTrips();
      await fetchTripDetail();
      setGraphRefreshKey((k) => k + 1);
      setConfirmModal({
        visible: true,
        type: 'success',
        title: 'Đã tham gia chuyến đi',
        message: `Chào mừng bạn đã gia nhập hành trình "${trip.name}".`,
        confirmText: 'Đã hiểu',
      });
    } catch (err: unknown) {
      showTripErrorAlert(
        'Không thể chấp nhận lời mời',
        err,
        'Vui lòng thử lại sau.'
      );
    } finally {
      setIsSubmittingJoin(false);
    }
  };

  const handleOpenEditTripModal = () => {
    if (!trip) return;
    setShowMenuModal(false);
    setEditTripName(trip.name || '');
    setEditTripNote(trip.note || '');
    setEditTripPublic(!!trip.isPublic);
    setShowEditTripModal(true);
  };

  const handleSaveTripEdit = async () => {
    if (!trip || !editTripName.trim()) return;
    setIsSavingTrip(true);
    try {
      const updated = await tripService.updateTrip(trip.id, {
        name: editTripName.trim(),
        note: editTripNote.trim(),
        visibility: editTripPublic,
        preserveMeta: {
          distanceKm: trip.distanceKm,
          durationDays: trip.durationDays,
        },
      });
      setTrip((prev) =>
        prev
          ? {
            ...prev,
            name: updated.name || editTripName.trim(),
            note: updated.note ?? editTripNote.trim(),
            isPublic: editTripPublic,
          }
          : null
      );
      setShowEditTripModal(false);
      useTripStore.getState().fetchTrips();
    } catch (err: unknown) {
      showTripErrorAlert('Lỗi cập nhật chuyến đi', err, 'Không thể cập nhật thông tin chuyến đi.');
    } finally {
      setIsSavingTrip(false);
    }
  };

  const handleUploadTripCover = async (fromMenu = false) => {
    if (!trip || isUploadingCover) return;
    if (fromMenu) {
      setShowMenuModal(false);
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [16, 9],
        quality: 0.85,
      });
      if (picked.canceled || !picked.assets?.[0]?.uri) return;
      const asset = picked.assets[0];
      setIsUploadingCover(true);
      const url = await tripService.uploadTripImageFromUri(
        trip.id,
        asset.uri,
        asset.mimeType || 'image/jpeg',
        asset.fileSize
      );
      setTrip((prev) => (prev ? { ...prev, coverImage: url } : null));
      useTripStore.getState().fetchTrips();
      showToast('Đã cập nhật ảnh bìa chuyến đi');
    } catch (err: unknown) {
      showTripErrorAlert('Không thể tải ảnh bìa', err, 'Không thể tải ảnh bìa lên lúc này.');
    } finally {
      setIsUploadingCover(false);
    }
  };

  const handleDeleteTripCover = () => {
    if (!trip || !trip.coverImage) return;
    setShowMenuModal(false);
    Alert.alert(
      'Xoá ảnh bìa chuyến đi',
      'Bạn có chắc chắn muốn xoá ảnh bìa hiện tại của chuyến đi này không?',
      [
        { text: 'Huỷ', style: 'cancel' },
        {
          text: 'Xoá ảnh bìa',
          style: 'destructive',
          onPress: async () => {
            setIsDeletingCover(true);
            try {
              await tripService.deleteTripImage(trip.id);
              setTrip((prev) => (prev ? { ...prev, coverImage: undefined } : null));
              useTripStore.getState().fetchTrips();
              showToast('Đã xoá ảnh bìa chuyến đi');
            } catch (err: unknown) {
              showTripErrorAlert('Lỗi xoá ảnh bìa', err, 'Không thể xoá ảnh bìa lúc này.');
            } finally {
              setIsDeletingCover(false);
            }
          },
        },
      ]
    );
  };

  const ensureInviteCode = async (): Promise<string> => {
    if (!trip) return '';
    if (trip.inviteCode) return trip.inviteCode;
    if (!isLeader) return '';
    setIsLoadingInvite(true);
    try {
      const token = await tripService.getOrCreateInviteLink(trip.id);
      if (token) {
        setTrip((prev) => (prev ? { ...prev, inviteCode: token } : null));
      }
      return token;
    } catch (err: unknown) {
      showTripErrorAlert('Lỗi mã mời', err, 'Không thể lấy mã mời của chuyến đi.');
      return '';
    } finally {
      setIsLoadingInvite(false);
    }
  };

  const handleOpenQrModal = async () => {
    const code = await ensureInviteCode();
    if (code) {
      setShowQrModal(true);
    }
  };

  const executeRotateInviteCode = async () => {
    if (!trip) return;
    setIsLoadingInvite(true);
    try {
      const newToken = await tripService.createOrRotateInviteLink(trip.id, true);
      if (newToken) {
        setTrip((prev) => (prev ? { ...prev, inviteCode: newToken } : null));
        showToast('Đã làm mới mã mời chuyến đi');
      }
    } catch (err: unknown) {
      showTripErrorAlert('Lỗi làm mới mã mời', err, 'Không thể làm mới mã mời.');
    } finally {
      setIsLoadingInvite(false);
    }
  };

  const handleRotateInviteCode = () => {
    if (!trip || isLoadingInvite) return;
    Alert.alert(
      'Đổi mã mời',
      'Khi đổi mã mời mới, liên kết và mã QR cũ sẽ không còn hiệu lực. Bạn có chắc chắn muốn tiếp tục?',
      [
        { text: 'Huỷ', style: 'cancel' },
        {
          text: 'Đổi mã mời',
          style: 'destructive',
          onPress: executeRotateInviteCode,
        },
      ]
    );
  };

  const handleOpenNoticeModal = () => {
    setShowNoticeModal(true);
    fetchJoinRequests();
  };

  const handleRespondRequest = async (userId: string, action: 'accept' | 'reject') => {
    if (!tripId || isActionLoading) return;
    setIsActionLoading(true);
    try {
      await tripService.respondJoinRequest(tripId, userId, action);
      setJoinRequests((prev) => prev.filter((r) => r.userId !== userId));
      showToast(action === 'accept' ? 'Đã duyệt yêu cầu tham gia' : 'Đã từ chối yêu cầu');
      fetchTripDetail();
    } catch (err: unknown) {
      showTripErrorAlert(
        'Lỗi xử lý yêu cầu',
        err,
        'Không thể phản hồi yêu cầu tham gia chuyến đi.'
      );
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleAssignSelfToBranch = async (targetBranchId: string) => {
    if (!trip?.id || !currentUserId || !targetBranchId) return;
    setAssigningBranchId(targetBranchId);
    try {
      await tripService.assignMemberToBranch(trip.id, currentUserId, targetBranchId);
      await fetchTripDetail();
      setGraphRefreshKey((k) => k + 1);
      showToast('Đã cập nhật nhánh di chuyển');
    } catch (err: unknown) {
      showTripErrorAlert('Không thể đổi nhánh', err, 'Vui lòng thử lại sau.');
    } finally {
      setAssigningBranchId(null);
    }
  };

  const handleMoveMainStop = async (stop: BackendStopResponse, targetOrder: number) => {
    if (!trip?.id || !mainBranchId || !stop.destinationId) return;
    if (targetOrder < 0 || targetOrder >= mainStops.length) return;
    setReorderingStopId(stop.destinationId);
    try {
      await tripService.updateBranchStop(trip.id, mainBranchId, stop.destinationId, {
        orderInBranch: targetOrder,
      });
      try {
        await tripService.computeStoredTravels(trip.id);
      } catch (recomputeErr: unknown) {
        showTripErrorAlert(
          'Chưa thể tính lại quãng đường',
          recomputeErr,
          'Thứ tự điểm dừng đã lưu nhưng quãng đường chưa cập nhật.'
        );
      }
      await fetchTripDetail();
      setGraphRefreshKey((k) => k + 1);
      showToast('Đã đổi thứ tự điểm dừng');
    } catch (err: unknown) {
      showTripErrorAlert('Không thể sắp xếp lại', err, 'Không thể đổi thứ tự điểm dừng.');
    } finally {
      setReorderingStopId(null);
    }
  };

  const openEditBranchMetaModal = (branch: TripBranch, fromDetailModal = false) => {
    const startOpen = () => {
      setEditBranchDescription(branch.purpose || '');
      const rawColor = String(branch.color || '').trim();
      setEditBranchColor(
        /^#[0-9A-Fa-f]{3}([0-9A-Fa-f]{3})?$/.test(rawColor)
          ? rawColor
          : BRANCH_COLOR_PALETTE[0].color
      );
      setEditingBranchMeta(branch);
    };

    if (fromDetailModal) {
      setSelectedBranchDetail(null);
      if (Platform.OS === 'ios') {
        if (modalTimerRef.current) clearTimeout(modalTimerRef.current);
        modalTimerRef.current = setTimeout(startOpen, 220);
        return;
      }
    }
    startOpen();
  };

  const handleSaveBranchMeta = async () => {
    if (!trip?.id || !editingBranchMeta?.id || isSavingBranchMeta) return;
    const trimmedDesc = editBranchDescription.trim();
    const nextColor = editBranchColor;
    const targetBranchId = editingBranchMeta.id;
    setIsSavingBranchMeta(true);
    try {
      await tripService.updateBranchMetadata(trip.id, targetBranchId, {
        description: trimmedDesc,
        color: nextColor,
      });
      setBranches((prev) => {
        const updated = prev.map((b) =>
          isSameId(b.id, targetBranchId)
            ? {
                ...b,
                purpose: trimmedDesc,
                color: nextColor,
                name: trimmedDesc || b.name,
              }
            : b
        );
        runtimeTripBranchesCache.set(trip.id, updated);
        return updated;
      });
      setEditingBranchMeta(null);
      setGraphRefreshKey((k) => k + 1);
      showToast('Đã cập nhật thông tin nhánh');
    } catch (err: unknown) {
      showTripErrorAlert(
        'Không thể cập nhật nhánh',
        err,
        'Không thể lưu mô tả và màu nhánh lúc này.'
      );
    } finally {
      setIsSavingBranchMeta(false);
    }
  };

  const handleOpenEditStop = (stop: BackendStopResponse) => {
    setEditingStop(stop);
    setEditStopName(stop.name || '');
    setEditStopStayMinutes(String(stop.stayOverTime ?? 0));
  };

  const handleSaveStopEdit = async () => {
    if (!editingStop?.destinationId) return;
    const trimmedName = editStopName.trim();
    if (!trimmedName) {
      Alert.alert('Thiếu tên điểm dừng', 'Vui lòng nhập tên điểm dừng hợp lệ.');
      return;
    }
    const parsedStay = Math.max(0, Number.parseInt(editStopStayMinutes, 10) || 0);
    setIsSavingStop(true);
    try {
      await planningService.patchDestination(editingStop.destinationId, {
        name: trimmedName,
        stayOverTime: parsedStay,
      });
      setEditingStop(null);
      await fetchTripDetail();
      setGraphRefreshKey((k) => k + 1);
      showToast('Đã cập nhật điểm dừng');
    } catch (err: unknown) {
      showTripErrorAlert('Không thể cập nhật điểm dừng', err, 'Vui lòng thử lại sau.');
    } finally {
      setIsSavingStop(false);
    }
  };

  const handleConfirmDeleteMainStop = (stop: BackendStopResponse) => {
    if (!trip?.id || !mainBranchId || !stop.destinationId) return;
    if (mainStops.length <= 2) {
      Alert.alert(
        'Không thể xoá điểm dừng',
        'Lộ trình chính phải giữ lại tối thiểu 2 điểm (điểm xuất phát và điểm đến).'
      );
      return;
    }
    Alert.alert(
      'Xoá điểm dừng',
      `Bạn có chắc chắn muốn xoá điểm "${stop.name}" khỏi lộ trình chính?`,
      [
        { text: 'Huỷ', style: 'cancel' },
        {
          text: 'Xoá điểm dừng',
          style: 'destructive',
          onPress: async () => {
            setReorderingStopId(stop.destinationId);
            try {
              await tripService.deleteBranchStop(trip.id, mainBranchId, stop.destinationId);
              try {
                await tripService.computeStoredTravels(trip.id);
              } catch (recomputeErr: unknown) {
                showTripErrorAlert(
                  'Chưa thể tính lại quãng đường',
                  recomputeErr,
                  'Điểm dừng đã xoá nhưng quãng đường chưa cập nhật.'
                );
              }
              await fetchTripDetail();
              setGraphRefreshKey((k) => k + 1);
              showToast('Đã xoá điểm dừng');
            } catch (err: unknown) {
              showTripErrorAlert('Không thể xoá điểm dừng', err, 'Vui lòng thử lại sau.');
            } finally {
              setReorderingStopId(null);
            }
          },
        },
      ]
    );
  };

  const handleShare = async () => {
    if (!trip) return;
    try {
      const code = trip.inviteCode || (isLeader ? await ensureInviteCode() : '');
      const inviteMsg = code
        ? `\nMã mời tham gia: ${code}\nLink: road2d://join/${code}`
        : '';
      await Share.share({
        message: `Tham gia chuyến đi "${trip.name}" trên Road2D cùng mình!${inviteMsg}`,
      });
    } catch { }
  };

  const triggerCompleteConfirm = () => {
    if (!trip || !isTripActive) return;
    if (!isLeader) {
      setConfirmModal({
        visible: true,
        type: 'error',
        title: 'Quyền hạn hạn chế',
        message: 'Chỉ Trưởng đoàn mới có quyền hoàn thành chuyến đi.',
        confirmText: 'Đã hiểu',
      });
      return;
    }
    setShowMenuModal(false);
    setConfirmModal({
      visible: true,
      type: 'complete',
      title: 'Hoàn thành chuyến đi',
      message:
        'Xác nhận kết thúc chuyến đi này? Trạng thái sẽ chuyển sang Đã hoàn thành và lưu lại lịch sử hành trình cho toàn đoàn.',
      confirmText: 'Hoàn thành chuyến đi',
      onConfirm: async () => {
        setIsActionLoading(true);
        try {
          await tripService.completeTrip(trip.id);
          setTrip((prev) => (prev ? { ...prev, status: 'COMPLETED' } : null));
          useTripStore.getState().fetchTrips();
          setConfirmModal({
            visible: true,
            type: 'success',
            title: 'Đã hoàn thành chuyến đi',
            message: 'Chuyến đi đã được kết thúc và lưu vào lịch sử hành trình.',
            confirmText: 'Đóng',
          });
        } catch (err: unknown) {
          setConfirmModal({
            visible: true,
            type: 'error',
            title: 'Không thể hoàn thành chuyến đi',
            message: getTripErrorMessage(err, 'Không thể kết thúc chuyến đi lúc này.'),
            confirmText: 'Đóng',
          });
        } finally {
          setIsActionLoading(false);
        }
      },
    });
  };

  // Kiểm tra chuyến đi này đã tạo chuyến đi về chưa (trong RAM hoặc danh sách trip hiện có)
  const [hasReturnTrip, setHasReturnTrip] = useState<boolean>(() => {
    return trip?.id ? runtimeCreatedReturnTripIds.has(trip.id) : false;
  });
  useEffect(() => {
    if (trip?.id) {
      setHasReturnTrip(runtimeCreatedReturnTripIds.has(trip.id));
    }
  }, [trip?.id]);

  // Tạo chuyến đi về: đảo ngược điểm đầu, điểm cuối, các trạm dừng thực tế (giữ nguyên stayOverTime từ mainStops) và clone thành viên
  const handleCreateReturnTrip = async () => {
    if (!trip) return;

    const rawWaypoints =
      mainStops.length >= 2
        ? mainStops.map((s) => ({
          id: s.destinationId,
          place_id: s.destinationId,
          locationId: (s as { locationId?: string }).locationId,
          name: s.name,
          address: s.name,
          lat: s.lat,
          lng: s.lng,
          stayMinutes: typeof s.stayOverTime === 'number' ? s.stayOverTime : 15,
        }))
        : mainWaypoints.length >= 2
          ? mainWaypoints
          : trip.waypoints || (trip as any).route?.waypoints || [];
    let originDetail = null;
    let destDetail = null;
    let stopWaypoints: any[] = [];

    if (Array.isArray(rawWaypoints) && rawWaypoints.length >= 2) {
      const oldStart = rawWaypoints[0];
      const oldEnd = rawWaypoints[rawWaypoints.length - 1];

      // Đảo ngược: Điểm xuất phát mới = điểm đến cũ
      originDetail = {
        place_id: oldEnd.place_id || oldEnd.id || `origin_${trip.id}`,
        locationId: oldEnd.locationId,
        name: oldEnd.name || 'Điểm xuất phát mới',
        address: oldEnd.address || oldEnd.name || '',
        lat: oldEnd.lat,
        lng: oldEnd.lng,
      };

      // Điểm đến mới = điểm xuất phát cũ
      destDetail = {
        place_id: oldStart.place_id || oldStart.id || `dest_${trip.id}`,
        locationId: oldStart.locationId,
        name: oldStart.name || 'Điểm đến mới',
        address: oldStart.address || oldStart.name || '',
        lat: oldStart.lat,
        lng: oldStart.lng,
      };

      // Đảo ngược thứ tự các trạm dừng ở giữa (giữ đúng stayMinutes thật)
      if (rawWaypoints.length > 2) {
        const intermediateStops = rawWaypoints.slice(1, -1);
        stopWaypoints = [...intermediateStops].reverse().map((w: any, idx: number) => ({
          place_id: w.place_id || w.id || `stop_${idx}`,
          locationId: w.locationId,
          name: w.name || `Trạm dừng ${idx + 1}`,
          address: w.address || w.name || '',
          lat: w.lat,
          lng: w.lng,
          stayMinutes: typeof w.stayMinutes === 'number' ? w.stayMinutes : 15,
        }));
      }
    } else {
      originDetail = undefined;
      destDetail = undefined;
    }

    const returnTripName = trip.name
      ? (/\u2192|\s-\s/.test(trip.name)
        ? trip.name.split(/\u2192|\s-\s/).map((p) => p.trim()).reverse().join(' - ')
        : `${trip.name} (Chiều về)`)
      : 'Chuyến đi về';

    // Chuyển sang CreateRouteScreen với dữ liệu đã đảo ngược để user xem trước & chỉnh sửa
    (navigation as any).navigate('CreateRoute', {
      initialOrigin: originDetail,
      initialDestination: destDetail,
      initialStops: stopWaypoints,
      initialTripName: returnTripName,
      initialMembers: trip.members || [],
    });
  };

  // Xuất phát ngay (CÂU 1: CHỈ TRƯỞNG ĐOÀN MỚI ĐƯỢC XUẤT PHÁT TRƯỚC GIỜ)
  const handleStartImmediately = () => {
    if (!trip) return;
    if (isTripCompleted) {
      setConfirmModal({
        visible: true,
        type: 'notice',
        title: 'Chuyến đi đã hoàn thành',
        message: 'Hành trình này đã kết thúc và được lưu vào danh sách các chuyến đi đã đi.',
        confirmText: 'Đã hiểu',
      });
      return;
    }
    if (isTripActive) {
      navigation.navigate('LiveTracking', { tripId: trip.id });
      return;
    }

    // RÀNG BUỘC: Mỗi thời điểm chỉ được phép CÓ DUY NHẤT 1 chuyến đi đang hoạt động
    const allTrips = useTripStore.getState().trips;
    const existingActiveTrip = allTrips.find((t) => {
      const s = normalizeTripStatus(t.status);
      return (s === 'ACTIVE' || s === 'STAY') && !isSameId(t.id, trip.id);
    });
    if (existingActiveTrip) {
      setConfirmModal({
        visible: true,
        type: 'error',
        title: 'Đang có chuyến đi hoạt động',
        message: `Bạn đang có chuyến đi "${existingActiveTrip.name}" đang diễn ra. Mỗi thời điểm chỉ được phép có 1 chuyến đi trực tiếp. Vui lòng hoàn thành chuyến đi hiện tại trước khi bắt đầu chuyến mới.`,
        confirmText: 'Đã hiểu',
      });
      return;
    }

    if (!isLeader) {
      setConfirmModal({
        visible: true,
        type: 'error',
        title: 'Quyền hạn hạn chế',
        message: 'Chỉ Trưởng đoàn mới có quyền xuất phát chuyến đi trước thời gian khởi hành.',
        confirmText: 'Đã hiểu',
      });
      return;
    }

    setConfirmModal({
      visible: true,
      type: 'start',
      title: 'Xác nhận xuất phát',
      message: 'Bạn có chắc chắn muốn xuất phát ngay bây giờ không? Chuyến đi sẽ bắt đầu ngay và chuyển sang chế độ theo dõi vị trí trực tiếp cho toàn đoàn.',
      confirmText: 'Bắt đầu ngay',
      onConfirm: async () => {
        setIsActionLoading(true);
        try {
          // Pre-flight check bắt buộc trước khi kích hoạt chuyến (vì Backend khoá route & roster sau khi ACTIVE)
          let graph = await tripService.getTripGraph(trip.id);
          const freshMembers = await tripService.getTripMembers(trip.id);
          const initialPartition = partitionTripGraphBranches(graph?.branches);
          const mainBranch = initialPartition.mainBranch;
          if (!graph || !mainBranch || !Array.isArray(mainBranch.stops) || mainBranch.stops.length < 2) {
            setConfirmModal({
              visible: true,
              type: 'error',
              title: 'Chưa có lộ trình hợp lệ',
              message:
                'Chuyến đi chưa có đủ điểm xuất phát và điểm đến trên tuyến chính. Vui lòng thiết lập lộ trình trước khi xuất phát.',
              confirmText: 'Đã hiểu',
            });
            return;
          }

          // Kiểm tra xem mọi chặng trên các nhánh thật có đủ polyline đã tính chưa; nếu thiếu thì tự động tính trước khi start
          const branchesList = [
            mainBranch,
            ...initialPartition.subBranches.map((item) => item.branch),
          ].filter((b) => !b.isDraft && Array.isArray(b.stops) && b.stops.length >= 2);
          const needsCompute = branchesList.some((b) => {
            const stopCount = Array.isArray(b.stops) ? b.stops.length : 0;
            if (stopCount < 2) return false;
            const hopCount = stopCount - 1;
            if (!Array.isArray(b.travels) || b.travels.length < hopCount) return true;
            for (let i = 0; i < hopCount; i++) {
              if (!b.travels[i]?.polyline) return true;
            }
            return false;
          });

          if (needsCompute) {
            await tripService.computeStoredTravels(trip.id);
            const refreshedGraph = await tripService.getTripGraph(trip.id);
            if (refreshedGraph?.branches?.length) {
              graph = refreshedGraph;
            }
          }

          // Tự động gán toàn bộ thành viên chưa có nhánh (hoặc trỏ vào UUID cũ) về nhánh chính trước khi khoá roster
          const finalPartition = partitionTripGraphBranches(graph?.branches);
          const targetMainBranchId = finalPartition.mainBranch?.id || mainBranch.id;
          const realRouteBranchIds = [
            finalPartition.mainBranch?.id,
            ...finalPartition.subBranches.map((item) => item.branch.id),
          ].filter((id): id is string => Boolean(id));
          const validBranchIds = new Set(
            realRouteBranchIds.length > 0
              ? realRouteBranchIds
              : branchesList.map((b) => b.id).filter(Boolean)
          );
          await assignUnassignedMembersToBranch(
            trip.id,
            targetMainBranchId,
            freshMembers,
            validBranchIds
          );

          await updateTripStatus(trip.id, 'ACTIVE');
          setTrip((prev) => (prev ? { ...prev, status: 'ACTIVE' } : null));
          setConfirmModal((prev) => ({ ...prev, visible: false }));
          navigation.navigate('LiveTracking', { tripId: trip.id });
        } catch (err: unknown) {
          setConfirmModal({
            visible: true,
            type: 'error',
            title: 'Lỗi',
            message: getTripErrorMessage(err, 'Không thể cập nhật trạng thái xuất phát.'),
            confirmText: 'Đóng',
          });
        } finally {
          setIsActionLoading(false);
        }
      },
    });
  };

  // Popup xác nhận rời chuyến
  const triggerLeaveConfirm = () => {
    setShowMenuModal(false);
    setConfirmModal({
      visible: true,
      type: 'leave',
      title: 'Rời chuyến đi',
      message: isLeader
        ? 'Bạn là Trưởng đoàn. Khi rời đi, quyền trưởng đoàn sẽ chuyển cho thành viên tiếp theo. Bạn có chắc chắn muốn rời?'
        : 'Bạn có chắc chắn muốn rời khỏi chuyến đi này không?',
      confirmText: 'Rời chuyến đi',
      onConfirm: async () => {
        if (!trip) return;
        setIsActionLoading(true);
        try {
          await leaveTripInStore(trip.id);
          setConfirmModal({
            visible: true,
            type: 'success',
            title: 'Đã rời chuyến đi',
            message: 'Bạn đã rời khỏi chuyến đi thành công.',
            confirmText: 'Về trang chủ',
            onConfirm: () => {
              setConfirmModal((prev) => ({ ...prev, visible: false }));
              navigation.navigate('Home');
            },
          });
        } catch (err: unknown) {
          setConfirmModal({
            visible: true,
            type: 'error',
            title: 'Lỗi',
            message: getTripErrorMessage(err, 'Không thể rời chuyến đi.'),
            confirmText: 'Đóng',
          });
        } finally {
          setIsActionLoading(false);
        }
      },
    });
  };

  // Popup xác nhận huỷ chuyến
  const triggerDeleteConfirm = () => {
    setShowMenuModal(false);
    setConfirmModal({
      visible: true,
      type: 'delete',
      title: 'Huỷ chuyến đi',
      message: 'Hành động này sẽ xoá hoàn toàn chuyến đi và không thể khôi phục. Bạn có chắc chắn muốn huỷ chuyến?',
      confirmText: 'Huỷ chuyến',
      onConfirm: async () => {
        if (!trip) return;
        setIsActionLoading(true);
        try {
          await deleteTripInStore(trip.id);
          setConfirmModal({
            visible: true,
            type: 'success',
            title: 'Đã huỷ chuyến đi',
            message: 'Chuyến đi đã được xoá hoàn toàn.',
            confirmText: 'Về trang chủ',
            onConfirm: () => {
              setConfirmModal((prev) => ({ ...prev, visible: false }));
              navigation.navigate('Home');
            },
          });
        } catch (err: unknown) {
          setConfirmModal({
            visible: true,
            type: 'error',
            title: 'Lỗi',
            message: getTripErrorMessage(err, 'Không thể huỷ chuyến đi.'),
            confirmText: 'Đóng',
          });
        } finally {
          setIsActionLoading(false);
        }
      },
    });
  };

  // ── Render Loading State ──────────────────────────────────────────────────
  if (loading && !trip) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <StatusBar barStyle="dark-content" />
        <LoadingScreen message="Đang tải chi tiết chuyến đi..." />
      </SafeAreaView>
    );
  }

  // ── Render Error State ────────────────────────────────────────────────────
  if (error && !trip) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <TouchableOpacity style={styles.headerBtn} onPress={() => navigation.goBack()}>
            <Feather name="arrow-left" size={24} color={colors.heading} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Chi tiết chuyến đi</Text>
          <View style={{ width: 40 }} />
        </View>
        <View style={styles.centerBox}>
          <View style={styles.errorIconWrap}>
            <Ionicons name="alert-circle-outline" size={48} color={colors.primary} />
          </View>
          <Text style={styles.errorTitle}>Không thể tải chuyến đi</Text>
          <Text selectable style={styles.errorSub}>{error}</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity style={styles.retryBtn} onPress={fetchTripDetail}>
              <Ionicons name="refresh" size={16} color="#FFF" style={{ marginRight: 6 }} />
              <Text style={styles.retryBtnText}>Thử lại</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.retryBtn,
                { backgroundColor: '#FAF5EE', borderWidth: 1, borderColor: colors.border },
              ]}
              onPress={() => {
                void copyOrShareErrorReport('Không thể tải chuyến đi', error);
              }}
            >
              <Feather name="copy" size={15} color={colors.primary} style={{ marginRight: 6 }} />
              <Text style={[styles.retryBtnText, { color: colors.primary }]}>Sao chép lỗi</Text>
            </TouchableOpacity>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  if (!trip) return null;

  const qrPayload = trip.inviteCode ? `road2d://join/${trip.inviteCode}` : '';
  const leaderMember = trip.members?.find((m) => m.role === 'LEADER' || (m.role as string) === 'leader');
  const displayDistanceKm =
    storedMainDistanceM > 0
      ? Math.round((storedMainDistanceM / 1000) * 10) / 10
      : trip.distanceKm > 0
        ? trip.distanceKm
        : 0;
  const storedDurationText = formatDurationVietnamese(storedMainDurationS);
  const memberCountDisplay =
    trip.members && trip.members.length > 0
      ? `${trip.members.length}/${trip.maxMembers}`
      : trip.currentMembers && trip.currentMembers > 0
        ? `${trip.currentMembers}/${trip.maxMembers}`
        : `Tối đa ${trip.maxMembers}`;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <StatusBar barStyle="dark-content" />

      {/* Header Bar */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.headerBtn} onPress={() => navigation.goBack()}>
          <Feather name="arrow-left" size={24} color={colors.heading} />
        </TouchableOpacity>

        {/* Tiêu đề căn trái nhẹ */}
        <Text style={styles.headerTitle} numberOfLines={1}>
          Chi tiết chuyến đi
        </Text>

        {/* Nhóm action bên phải: Chuông thông báo -> Share -> 3 chấm */}
        <View style={styles.headerRightActions}>
          {isLeader && (
            <TouchableOpacity style={styles.headerActionBtn} onPress={handleOpenNoticeModal}>
              <Feather name="bell" size={20} color={colors.heading} />
              {joinRequests.length > 0 && <View style={styles.bellBadgeDot} />}
            </TouchableOpacity>
          )}

          {isActiveMember && !isTripCompleted && (
            <TouchableOpacity style={styles.headerActionBtn} onPress={handleShare}>
              <Feather name="share-2" size={20} color={colors.heading} />
            </TouchableOpacity>
          )}

          {isActiveMember && (
            <TouchableOpacity style={styles.headerActionBtn} onPress={() => setShowMenuModal(true)}>
              <Feather name="more-vertical" size={20} color={colors.heading} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.container}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primary]} />}
      >
        {/* Cover / Hero Card */}
        <View style={styles.heroCard}>
          {trip.coverImage ? (
            <ResilientImage
              uri={trip.coverImage}
              style={styles.heroImage}
              containerStyle={StyleSheet.absoluteFill}
              overlay={
                <CardScrimGradient
                  id={`tripHeroScrim_${trip.id}`}
                  opacityTop={0.22}
                  opacityMid={0.36}
                  opacityBottom={0.82}
                />
              }
              fallback={
                <TerracottaCoverGradient
                  variant="hero"
                  id={`tripHeroGrad_${trip.id}`}
                />
              }
            />
          ) : (
            <TerracottaCoverGradient variant="hero" id={`tripHeroGrad_${trip.id}`} />
          )}

          {/* Badges on top */}
          <View style={styles.heroBadgeRow}>
            <View>
              {isTripActive ? (
                <View style={[styles.statusBadge, { backgroundColor: colors.success }]}>
                  <View style={styles.statusDot} />
                  <Text style={styles.statusBadgeText}>Đang diễn ra</Text>
                </View>
              ) : isTripCompleted ? (
                <View style={[styles.statusBadge, { backgroundColor: colors.heading }]}>
                  <Text style={styles.statusBadgeText}>Đã hoàn thành</Text>
                </View>
              ) : String(trip.status || '').toUpperCase() === 'LOCKED' ? (
                <View style={[styles.statusBadge, { backgroundColor: colors.secondary }]}>
                  <View style={styles.statusDot} />
                  <Text style={styles.statusBadgeText}>Đã chốt đoàn</Text>
                </View>
              ) : null}
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {/* Số ngày ở lại */}
              {trip.durationDays && trip.durationDays > 0 ? (
                <View style={styles.durationBadge}>
                  <Text style={styles.durationBadgeText}>
                    {trip.durationDays === 1 ? '1 ngày' : `${trip.durationDays}N${trip.durationDays - 1}Đ`}
                  </Text>
                </View>
              ) : null}

              {isLeader && !isTripCompleted && (
                <TouchableOpacity
                  style={styles.heroCoverCameraBtn}
                  onPress={() => handleUploadTripCover(false)}
                  disabled={isUploadingCover}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel="Đổi ảnh bìa chuyến đi"
                >
                  {isUploadingCover ? (
                    <ActivityIndicator size="small" color="#FFF" />
                  ) : (
                    <Feather name="camera" size={14} color="#FFF" />
                  )}
                </TouchableOpacity>
              )}
            </View>
          </View>

          {/* Hero Bottom Info */}
          <View style={styles.heroBottomInfo}>
            <Text style={styles.heroTitle} numberOfLines={2}>{trip.name}</Text>
            <View style={styles.heroMetaRow}>
              <View style={[styles.heroMetaItem, { marginRight: 14 }]}>
                <Feather name={trip.isPublic ? 'globe' : 'lock'} size={12} color="#FFF" />
                <Text style={styles.heroMetaText}>{trip.isPublic ? 'Công khai' : 'Riêng tư'}</Text>
              </View>
              <View style={styles.heroMetaItem}>
                <MaterialCommunityIcons name="motorbike" size={14} color="#FFF" />
                <Text style={styles.heroMetaText}>{trip.vehicle || 'Xe máy'}</Text>
              </View>
            </View>
          </View>
        </View>

        {/* Metric Strip (4 metrics) */}
        <View style={styles.metricCard}>
          {/* Quãng đường */}
          <View style={styles.metricItem}>
            <MaterialCommunityIcons name="map-marker-distance" size={20} color={colors.primary} />
            <Text style={styles.metricVal} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
              {displayDistanceKm > 0 ? `${displayDistanceKm} km` : 'Chưa có'}
            </Text>
            <Text style={styles.metricLbl}>Quãng đường</Text>
          </View>

          <View style={styles.metricDivider} />

          {/* Thời gian */}
          <View style={styles.metricItem}>
            <Feather name="calendar" size={18} color={colors.primary} />
            <Text style={styles.metricVal} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
              {formatTripDate(trip.startAt).includes(',')
                ? formatTripDate(trip.startAt).split(',')[1]?.trim()
                : formatTripDate(trip.startAt)}
            </Text>
            <Text style={styles.metricLbl}>Khởi hành</Text>
          </View>

          <View style={styles.metricDivider} />

          {/* Thành viên */}
          <View style={styles.metricItem}>
            <Feather name="users" size={18} color={colors.primary} />
            <Text style={styles.metricVal} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
              {memberCountDisplay}
            </Text>
            <Text style={styles.metricLbl}>Thành viên</Text>
          </View>

          <View style={styles.metricDivider} />

          {/* Phương tiện */}
          <View style={styles.metricItem}>
            <MaterialCommunityIcons name="motorbike" size={20} color={colors.primary} />
            <Text style={styles.metricVal} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
              {trip.vehicle || 'Xe máy'}
            </Text>
            <Text style={styles.metricLbl}>Phương tiện</Text>
          </View>
        </View>

        {/* Mã mời & Mã QR tham gia (chỉ gọi POST /invite-link khi Trưởng đoàn mở QR) */}
        {trip.inviteCode ? (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <View style={styles.sectionHeaderLeft}>
                <Text style={styles.sectionTitleNoIcon} numberOfLines={1}>
                  Mã tham gia chuyến đi
                </Text>
              </View>
              <TouchableOpacity
                style={styles.qrMiniBtn}
                onPress={handleOpenQrModal}
                activeOpacity={0.8}
              >
                <MaterialCommunityIcons name="qrcode" size={14} color={colors.primary} />
                <Text style={styles.qrMiniBtnText}>Xem QR</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.inviteBoxRow}>
              <View style={styles.inviteCodeWrap}>
                <Text style={styles.inviteCodeLabel}>Mã mời</Text>
                <Text style={styles.inviteCodeText} numberOfLines={2} ellipsizeMode="middle" selectable>
                  {trip.inviteCode}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <TouchableOpacity
                    style={styles.copyPill}
                    activeOpacity={0.7}
                    onPress={() => {
                      Share.share({
                        message: trip.inviteCode,
                        title: 'Mã mời chuyến đi Road2D',
                      }).catch(() => { });
                    }}
                  >
                    <Feather name="share-2" size={13} color={colors.primary} style={{ marginRight: 6 }} />
                    <Text style={styles.copyPillText}>Chia sẻ</Text>
                  </TouchableOpacity>
                  {isLeader && (
                    <TouchableOpacity
                      style={[styles.copyPill, isLoadingInvite && { opacity: 0.6 }]}
                      activeOpacity={0.7}
                      disabled={isLoadingInvite}
                      onPress={handleRotateInviteCode}
                    >
                      <Feather name="refresh-cw" size={12} color={colors.primary} style={{ marginRight: 4 }} />
                      <Text style={styles.copyPillText}>Đổi mã</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>

              <TouchableOpacity style={styles.qrThumbWrap} onPress={handleOpenQrModal}>
                <QRCode value={qrPayload} size={86} color={colors.heading} backgroundColor="#FFF" />
              </TouchableOpacity>
            </View>
          </View>
        ) : isLeader ? (
          <View style={styles.sectionCard}>
            <View style={[styles.sectionHeader, { marginBottom: 8 }]}>
              <View style={styles.sectionHeaderLeft}>
                <Text style={styles.sectionTitleNoIcon} numberOfLines={1}>
                  Mã tham gia chuyến đi
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.qrMiniBtn, isLoadingInvite && { opacity: 0.6 }]}
                onPress={handleOpenQrModal}
                disabled={isLoadingInvite}
                activeOpacity={0.8}
              >
                {isLoadingInvite ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <>
                    <MaterialCommunityIcons name="qrcode" size={14} color={colors.primary} />
                    <Text style={styles.qrMiniBtnText}>Mở mã mời & QR</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
            <Text style={styles.noteContent}>
              Nhấn "Mở mã mời & QR" để lấy mã tham gia chia sẻ cho bạn bè.
            </Text>
          </View>
        ) : null}

        {/* Thông tin chuyến đi */}
        <View style={styles.sectionCard}>
          <View style={[styles.sectionHeaderLeft, { marginBottom: 4 }]}>
            <Text style={styles.sectionTitleNoIcon}>Thông tin hành trình</Text>
          </View>

          {/* Trưởng đoàn: Hiển thị đầy đủ không bao giờ bị cắt chữ */}
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Trưởng đoàn</Text>
            <View style={styles.infoValueWrap}>
              <Text style={styles.infoValue} numberOfLines={1}>
                {leaderMember?.name || 'Trưởng nhóm'}
              </Text>
            </View>
          </View>

          {/* Vai trò của bạn: Hiển thị trọn vẹn badge pill */}
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Vai trò của bạn</Text>
            <View style={styles.infoValueWrap}>
              <View style={[styles.rolePill, isLeader && styles.leaderRolePill]}>
                <Text style={[styles.rolePillText, isLeader && styles.leaderRolePillText]}>
                  {isLeader
                    ? 'Trưởng đoàn'
                    : isActiveMember
                      ? 'Thành viên'
                      : trip.myMembershipStatus === 'pending'
                        ? 'Đang chờ duyệt'
                        : trip.myMembershipStatus === 'invited'
                          ? 'Đã được mời'
                          : 'Khách xem công khai'}
                </Text>
              </View>
            </View>
          </View>

          {/* Thời gian xuất phát đầy đủ giờ và ngày, có dấu phẩy */}
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Thời gian xuất phát</Text>
            <View style={styles.infoValueWrap}>
              <Text style={styles.infoValue}>
                {formatTripDate(trip.startAt)}
              </Text>
            </View>
          </View>

          {/* Thời gian di chuyển dự kiến (từ GET /v1/trips/:id/travels) */}
          {storedDurationText ? (
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Thời gian di chuyển dự kiến</Text>
              <View style={styles.infoValueWrap}>
                <Text style={styles.infoValue}>{storedDurationText}</Text>
              </View>
            </View>
          ) : null}

          {/* Chế độ hiển thị: Công khai / Riêng tư đầy đủ chữ */}
          <View style={styles.infoRow}>
            <Text style={styles.infoLabel}>Chế độ hiển thị</Text>
            <View style={styles.infoValueWrap}>
              <Text style={styles.infoValue}>
                {trip.isPublic ? 'Công khai' : 'Riêng tư'}
              </Text>
            </View>
          </View>

          {/* Ghi chú */}
          <View style={styles.noteBox}>
            <Text style={styles.noteTitle}>Ghi chú từ Trưởng đoàn</Text>
            <Text style={styles.noteContent}>
              {trip.note ? trip.note : 'Chưa có ghi chú đặc biệt cho chuyến đi này.'}
            </Text>
          </View>
        </View>

        {/* ── ĐA NHÁNH HÀNH TRÌNH (TRÊN KHỐI THÀNH VIÊN) ───────────────────── */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <View style={[styles.sectionHeaderLeft, { flex: 1, marginRight: 0 }]}>
              <Text style={[styles.sectionTitleNoIcon, { flex: 1 }]} numberOfLines={1}>
                Lộ trình & Đa nhánh {branches.length > 0 ? `(${branches.length})` : ''}
              </Text>
            </View>
          </View>

          {graphLoading &&
            mainRouteCoords.length === 0 &&
            mainWaypoints.length === 0 &&
            branches.length === 0 ? (
            <ListLoadingState message="Đang tải lộ trình chuyến đi..." count={2} />
          ) : mainRouteCoords.length === 0 &&
            mainWaypoints.length === 0 &&
            branches.length === 0 &&
            (!trip.waypoints || trip.waypoints.length === 0) ? (
            <View style={styles.emptyRouteNoticeBox}>
              <Ionicons name="map-outline" size={30} color={colors.primary} />
              <Text style={styles.emptyRouteNoticeTitle}>Chưa có lộ trình</Text>
              <Text style={styles.emptyRouteNoticeSub}>
                Chuyến đi hiện chưa có dữ liệu lộ trình hoặc điểm dừng.
              </Text>
              <View style={styles.emptyRouteActionsRow}>
                <TouchableOpacity
                  style={styles.emptyRouteSecondaryBtn}
                  onPress={() => {
                    fetchTripDetail();
                    setGraphRefreshKey((k) => k + 1);
                  }}
                  activeOpacity={0.8}
                >
                  <Ionicons name="refresh" size={14} color={colors.primary} style={{ marginRight: 5 }} />
                  <Text style={styles.emptyRouteSecondaryBtnText}>Tải lại</Text>
                </TouchableOpacity>
                {isLeader && isTripPlanning ? (
                  <TouchableOpacity
                    style={styles.emptyRoutePrimaryBtn}
                    onPress={() =>
                      navigation.navigate('CreateRoute', {
                        initialTripName: trip.name,
                        attachToTripId: trip.id,
                      })
                    }
                    activeOpacity={0.85}
                  >
                    <Ionicons name="location-outline" size={14} color="#FFF" style={{ marginRight: 5 }} />
                    <Text style={styles.emptyRoutePrimaryBtnText}>Chọn điểm trên bản đồ</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
          ) : null}

          {/* Bản đồ lộ trình chính & các nhánh rẽ */}
          {(branches.length > 0 || mainRouteCoords.length > 0 || mainWaypoints.length > 0) && (
            <View style={styles.branchMapWrap}>
              <SharedGoongMap
                ref={mapRef}
                style={styles.branchMapPreview}
                initialCenter={
                  mainRouteCoords.length > 0
                    ? mainRouteCoords[0]
                    : mainWaypoints.length > 0
                      ? [mainWaypoints[0].lng, mainWaypoints[0].lat]
                      : trip.waypoints?.[0]
                        ? [trip.waypoints[0].lng, trip.waypoints[0].lat]
                        : [106.66, 16.05]
                }
                waypoints={
                  mainWaypoints.length > 0
                    ? mainWaypoints
                    : trip.waypoints?.map((w, idx) => ({
                      id: w.id || `wp-${idx}`,
                      lat: w.lat,
                      lng: w.lng,
                      name: w.name,
                      label: w.name,
                      type: (idx === 0 ? 'start' : idx === (trip.waypoints?.length || 1) - 1 ? 'end' : 'stop') as 'start' | 'stop' | 'end',
                    })) || []
                }
                routeCoords={
                  mainRouteCoords.length > 0
                    ? mainRouteCoords
                    : trip.route && trip.route.polyline
                      ? (typeof trip.route.polyline === 'string' ? decodePolyline(trip.route.polyline) : trip.route.polyline)
                      : []
                }
                branchRoutes={branches.map((b) => ({
                  id: b.id,
                  name: b.name,
                  color: b.color,
                  coords: b.coords || [],
                }))}
                interactive={true}
                showFocusRouteButton
                variant="default"
              />
              <View style={styles.branchMapOverlayTag}>
                <MaterialCommunityIcons name="routes" size={13} color="#FFF" style={{ marginRight: 4 }} />
                <Text style={styles.branchMapOverlayTagText}>
                  {branches.length > 0 ? 'Bản đồ đa nhánh' : 'Bản đồ lộ trình'}
                </Text>
              </View>
            </View>
          )}

          {/* Tóm tắt điểm xuất phát / điểm đến cho khách xem công khai */}
          {!isActiveMember && (trip.origin?.name || trip.destination?.name) ? (
            <View style={styles.viewerEndpointsBox}>
              <Ionicons name="navigate-outline" size={16} color={colors.primary} style={{ marginRight: 8 }} />
              <Text style={styles.viewerEndpointsText} numberOfLines={2}>
                {trip.origin?.name || 'Điểm xuất phát'}
              </Text>
              <Ionicons name="arrow-forward" size={14} color={colors.primary} style={{ marginHorizontal: 6 }} />
              <Text style={styles.viewerEndpointsText} numberOfLines={2}>
                {trip.destination?.name || 'Điểm đến'}
              </Text>
            </View>
          ) : null}

          {/* Danh sách điểm dừng tuyến chính & tự chọn tuyến chính */}
          {mainStops.length > 0 && (() => {
            const myMemberRecord = (trip.members || []).find((m) => isSameId(m.userId, currentUserId));
            const myAssignedBranchId = myMemberRecord?.assignedBranchId;
            const isOnMainBranch = !myAssignedBranchId || isSameId(myAssignedBranchId, mainBranchId);
            const canEditStops = isLeader && isTripPlanning;
            const canSelfAssign = isTripPlanning && !!currentUserId && (!!myMemberRecord || isLeader);

            return (
              <View style={styles.mainStopsBox}>
                <TouchableOpacity
                  style={styles.mainStopsHeaderRow}
                  onPress={() => setShowMainStopsList((prev) => !prev)}
                  activeOpacity={0.75}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                    <Ionicons name="flag-outline" size={15} color={colors.primary} style={{ marginRight: 6 }} />
                    <Text style={styles.mainStopsHeaderTitle}>
                      Điểm dừng tuyến chính ({mainStops.length})
                    </Text>
                  </View>
                  <Ionicons
                    name={showMainStopsList ? 'chevron-up' : 'chevron-down'}
                    size={16}
                    color={colors.textSecondary}
                  />
                </TouchableOpacity>

                {canSelfAssign && mainBranchId ? (
                  <View style={styles.mainBranchAssignRow}>
                    <Text style={styles.mainBranchAssignText}>
                      {isOnMainBranch ? 'Bạn đang đi theo tuyến chính' : 'Bạn đang ở một nhánh phụ'}
                    </Text>
                    {!isOnMainBranch && (
                      <TouchableOpacity
                        style={styles.branchSelfAssignBtn}
                        onPress={() => handleAssignSelfToBranch(mainBranchId)}
                        disabled={assigningBranchId !== null}
                        activeOpacity={0.8}
                      >
                        {assigningBranchId === mainBranchId ? (
                          <ActivityIndicator size="small" color={colors.primary} />
                        ) : (
                          <Text style={styles.branchSelfAssignBtnText}>Về tuyến chính</Text>
                        )}
                      </TouchableOpacity>
                    )}
                  </View>
                ) : null}

                {showMainStopsList &&
                  mainStops.map((st, stIdx) => {
                    const isBusy = reorderingStopId === st.destinationId;
                    return (
                      <View key={st.destinationId || stIdx} style={styles.mainStopRow}>
                        <View
                          style={[
                            styles.mainStopOrderBadge,
                            stIdx === 0 && { backgroundColor: colors.success },
                            stIdx === mainStops.length - 1 && stIdx > 0 && { backgroundColor: colors.primaryDark },
                          ]}
                        >
                          <Text style={styles.mainStopOrderText}>{stIdx + 1}</Text>
                        </View>
                        <View style={{ flex: 1, marginRight: 6 }}>
                          <Text style={styles.mainStopName} numberOfLines={1}>
                            {st.name || `Điểm dừng ${stIdx + 1}`}
                          </Text>
                          {Number(st.stayOverTime) > 0 && (
                            <Text style={styles.mainStopMeta}>Nghỉ {st.stayOverTime} phút</Text>
                          )}
                        </View>
                        {canEditStops && (
                          <View style={styles.mainStopActions}>
                            <TouchableOpacity
                              style={[styles.mainStopIconBtn, (stIdx === 0 || isBusy) && { opacity: 0.35 }]}
                              disabled={stIdx === 0 || isBusy}
                              onPress={() => handleMoveMainStop(st, stIdx - 1)}
                            >
                              <Ionicons name="arrow-up" size={14} color={colors.heading} />
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={[
                                styles.mainStopIconBtn,
                                (stIdx === mainStops.length - 1 || isBusy) && { opacity: 0.35 },
                              ]}
                              disabled={stIdx === mainStops.length - 1 || isBusy}
                              onPress={() => handleMoveMainStop(st, stIdx + 1)}
                            >
                              <Ionicons name="arrow-down" size={14} color={colors.heading} />
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.mainStopIconBtn}
                              disabled={isBusy}
                              onPress={() => handleOpenEditStop(st)}
                            >
                              <Feather name="edit-2" size={13} color={colors.primary} />
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.mainStopIconBtn}
                              disabled={isBusy}
                              onPress={() => handleConfirmDeleteMainStop(st)}
                            >
                              <Ionicons name="trash-outline" size={14} color={colors.danger} />
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>
                    );
                  })}
              </View>
            );
          })()}

          {/* Thông báo nếu không tải được đồ thị lộ trình */}
          {graphError ? (
            <View style={styles.graphErrorBanner}>
              <Text selectable style={styles.graphErrorText}>
                {graphError}
              </Text>
              <TouchableOpacity
                onPress={() => setGraphRefreshKey((k) => k + 1)}
                style={styles.graphRetryBtn}
              >
                <Text style={styles.graphRetryText} numberOfLines={1}>
                  Thử lại
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {/* Danh sách các nhánh rẽ */}
          {branches.length === 0 ? (
            <View style={styles.emptyBranchBox}>
              <MaterialCommunityIcons name="source-branch" size={32} color={colors.border} />
              <Text style={styles.emptyBranchText}>Chưa có nhánh rẽ nào được thiết lập.</Text>
              <Text style={styles.emptyBranchSubText}>
                Thêm đa nhánh để phân công các nhóm thành viên thực hiện mục đích khác nhau trên cung đường.
              </Text>
            </View>
          ) : (
            <View style={styles.branchListContainer}>
              {branches.map((b, idx) => {
                const assignedMembers = (trip.members || []).filter((m) =>
                  b.memberIds.some((mid) => isSameId(mid, m.userId || (m as any).id))
                );
                return (
                  <TouchableOpacity
                    key={b.id || idx}
                    style={styles.branchCardItem}
                    activeOpacity={0.85}
                    onPress={() => setSelectedBranchDetail(b)}
                  >
                    <View style={styles.branchCardHeader}>
                      <View style={styles.branchCardHeaderLeft}>
                        <View style={[styles.branchColorIndicator, { backgroundColor: b.color }]} />
                        <Text style={styles.branchCardTitle} numberOfLines={1}>
                          {b.name}
                        </Text>
                      </View>
                      <View style={styles.branchCardHeaderActions}>
                        {canEditBranchMetadata && b.id ? (
                          <TouchableOpacity
                            style={styles.branchMiniActionBtn}
                            onPress={() => openEditBranchMetaModal(b, false)}
                            activeOpacity={0.7}
                            accessibilityLabel="Sửa mô tả và màu nhánh"
                          >
                            <Feather name="edit-2" size={14} color={colors.primary} />
                          </TouchableOpacity>
                        ) : null}
                        <TouchableOpacity
                          style={styles.branchMiniActionBtn}
                          onPress={() => handleFocusBranch(b)}
                          activeOpacity={0.7}
                          accessibilityLabel="Xem nhánh trên bản đồ"
                        >
                          <Ionicons name="eye-outline" size={16} color={colors.primary} />
                        </TouchableOpacity>
                      </View>
                    </View>

                    <View style={styles.branchPurposeBox}>
                      <View style={styles.branchPurposeHeaderRow}>
                        <Ionicons name="flag-outline" size={13} color={b.color} style={{ marginRight: 4 }} />
                        <Text style={styles.branchPurposeLabel}>Mục đích:</Text>
                      </View>
                      <Text style={styles.branchPurposeText}>{b.purpose}</Text>
                      {((b.distanceM ?? 0) > 0 || (b.durationS ?? 0) > 0) && (
                        <Text style={[styles.branchPurposeLabel, { marginTop: 6, color: colors.primaryDark }]}>
                          Quãng đường nhánh: {((b.distanceM ?? 0) / 1000).toFixed(1)} km
                          {(b.durationS ?? 0) > 0 ? `, ${formatDurationVietnamese(b.durationS ?? 0)}` : ''}
                        </Text>
                      )}
                    </View>

                    <View style={styles.branchFooterRow}>
                      <View style={styles.branchColorBadgePill}>
                        <View style={[styles.branchColorDot, { backgroundColor: b.color }]} />
                        <Text style={styles.branchColorBadgeText}>
                          {BRANCH_COLOR_PALETTE.find((c) => c.color.toLowerCase() === b.color.toLowerCase())?.label || 'Màu tuỳ chỉnh'}
                        </Text>
                      </View>

                      <View style={styles.branchMemberSummaryWrap}>
                        <Feather name="users" size={13} color={colors.textSecondary} style={{ marginRight: 4 }} />
                        <Text style={styles.branchMemberSummaryText}>
                          {assignedMembers.length} thành viên
                        </Text>
                        <View style={styles.branchAvatarCluster}>
                          {assignedMembers.slice(0, 3).map((m, mIdx) => (
                            <TouchableOpacity
                              key={m.userId || mIdx}
                              activeOpacity={0.78}
                              onPress={() => openMemberProfileFromTrip(m)}
                              style={{ marginLeft: mIdx > 0 ? -8 : 0 }}
                            >
                              <Avatar
                                uri={m.avatar || null}
                                name={m.name || 'R'}
                                size="xs"
                                style={styles.branchMiniAvatar}
                              />
                            </TouchableOpacity>
                          ))}
                        </View>
                      </View>
                    </View>

                    {isTripPlanning && b.id && currentUserId && (() => {
                      const myMemberRecord = (trip.members || []).find((m) => isSameId(m.userId, currentUserId));
                      if (!myMemberRecord && !isLeader) return null;
                      const isMyBranch = isSameId(myMemberRecord?.assignedBranchId, b.id);
                      return (
                        <View style={styles.branchSelfAssignRow}>
                          {isMyBranch ? (
                            <View style={styles.branchCurrentPill}>
                              <Ionicons name="checkmark-circle" size={14} color={colors.success} style={{ marginRight: 4 }} />
                              <Text style={styles.branchCurrentPillText}>Nhánh bạn đang tham gia</Text>
                            </View>
                          ) : (
                            <TouchableOpacity
                              style={styles.branchSelfAssignBtn}
                              onPress={() => handleAssignSelfToBranch(b.id)}
                              disabled={assigningBranchId !== null}
                              activeOpacity={0.8}
                            >
                              {assigningBranchId === b.id ? (
                                <ActivityIndicator size="small" color={colors.primary} />
                              ) : (
                                <>
                                  <Ionicons name="swap-horizontal" size={14} color={colors.primary} style={{ marginRight: 5 }} />
                                  <Text style={styles.branchSelfAssignBtnText}>Chọn nhánh này</Text>
                                </>
                              )}
                            </TouchableOpacity>
                          )}
                        </View>
                      );
                    })()}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {/* Button Dài Thêm Đa Nhánh (Chỉ cho phép Trưởng đoàn khi chuyến đi đang ở trạng thái PLANNING) */}
          {isLeader && isTripPlanning ? (
            <TouchableOpacity
              style={styles.addBranchFullBtn}
              onPress={() => navigation.navigate('CreateBranch', { tripId: trip.id })}
              activeOpacity={0.85}
            >
              <MaterialCommunityIcons name="source-branch" size={20} color="#FFF" style={{ marginRight: 8 }} />
              <Text style={styles.addBranchFullBtnText}>Thiết lập đa nhánh hành trình</Text>
            </TouchableOpacity>
          ) : !isTripPlanning ? (
            <View style={styles.lockedNoticeBox}>
              <Ionicons name="lock-closed-outline" size={14} color={colors.textSecondary} style={{ marginRight: 7, marginTop: 1 }} />
              <Text style={styles.lockedNoticeText}>
                {isTripActive
                  ? canEditBranchMetadata
                    ? 'Chuyến đi đang diễn ra nên không thể thay đổi điểm dừng hoặc tạo, chỉnh sửa cấu trúc đa nhánh. Bạn vẫn có thể sửa mô tả và màu sắc từng nhánh.'
                    : 'Chuyến đi đang diễn ra nên lộ trình, điểm dừng và phân nhánh đã được cố định.'
                  : isTripLocked
                    ? 'Chuyến đi đang ở trạng thái khoá nên không thể thay đổi điểm dừng hoặc thiết lập lộ trình đa nhánh.'
                    : 'Chuyến đi đã hoàn thành nên lộ trình và đa nhánh chỉ ở chế độ xem.'}
              </Text>
            </View>
          ) : null}
        </View>

        {/* Thành viên: Hiện số lượng; chỉ active member mới mở TeamRoster & Phòng chat */}
        <View style={styles.sectionCard}>
          <View style={[styles.sectionHeader, { marginBottom: isActiveMember ? 10 : 0 }]}>
            <View style={styles.sectionHeaderLeft}>
              <Text style={styles.sectionTitleNoIcon}>
                Thành viên ({memberCountDisplay})
              </Text>
            </View>
            {isActiveMember && (
              <TouchableOpacity
                style={styles.rosterMiniBtn}
                onPress={() => navigation.navigate('TeamRoster', { tripId: trip.id })}
                activeOpacity={0.8}
              >
                <Text style={styles.rosterMiniBtnText}>Tất cả thành viên</Text>
                <Feather name="chevron-right" size={12} color={colors.primary} />
              </TouchableOpacity>
            )}
          </View>
          {isActiveMember ? (
            <TouchableOpacity
              style={[
                styles.rosterMiniBtn,
                {
                  width: '100%',
                  justifyContent: 'center',
                  paddingVertical: 10,
                  borderRadius: 12,
                  gap: 6,
                },
              ]}
              onPress={async () => {
                try {
                  const conv = await chatService.findConversationByTripId(trip.id);
                  if (!conv?.id) {
                    Alert.alert(
                      'Chưa có nhóm trò chuyện',
                      'Không tìm thấy phòng trò chuyện của chuyến đi này. Hãy kiểm tra lại trong tab Chat.'
                    );
                    return;
                  }
                  navigation.navigate('Conversation', {
                    chatId: conv.id,
                    chatName: conv.name || trip.name,
                    tripId: trip.id,
                    isDirect: false,
                    memberCount: trip.members?.length ?? trip.currentMembers ?? conv.activeMemberCount ?? 1,
                  });
                } catch (err: unknown) {
                  showTripErrorAlert('Không thể mở phòng trò chuyện', err, 'Vui lòng thử lại sau.');
                }
              }}
              activeOpacity={0.8}
            >
              <Ionicons name="chatbubbles-outline" size={16} color={colors.primary} />
              <Text style={styles.chatGroupBtnText}>
                Mở phòng trò chuyện của đoàn
              </Text>
            </TouchableOpacity>
          ) : (
            <Text style={[styles.noteContent, { marginTop: 6 }]}>
              Tham gia chuyến đi để xem danh sách thành viên chi tiết và trò chuyện cùng đoàn.
            </Text>
          )}
          {isActiveMember && !isTripPlanning ? (
            <View style={styles.lockedNoticeBox}>
              <Ionicons name="lock-closed-outline" size={14} color={colors.textSecondary} style={{ marginRight: 7, marginTop: 1 }} />
              <Text style={styles.lockedNoticeText}>
                {isTripActive
                  ? 'Chuyến đi đang diễn ra nên không thể thêm, mời, xoá thành viên, đổi biệt danh hay rời đoàn.'
                  : isTripLocked
                    ? 'Chuyến đi đang bị khoá nên danh sách thành viên hiện không thể thay đổi.'
                    : 'Chuyến đi đã hoàn thành nên danh sách thành viên được lưu cố định.'}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={{ height: 100 }} />
      </ScrollView>

      {/* Bottom Sticky Action Bar */}
      <View style={styles.bottomBar}>
        {!isActiveMember ? (
          trip.myMembershipStatus === 'pending' ? (
            <View style={[styles.primaryBtn, { backgroundColor: colors.textSecondary }]}>
              <Ionicons
                name="time-outline"
                size={19}
                color="#FFF"
                style={{ marginRight: 8 }}
              />
              <Text style={styles.primaryBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                Yêu cầu tham gia đang chờ duyệt
              </Text>
            </View>
          ) : trip.myMembershipStatus === 'invited' ? (
            <TouchableOpacity
              style={[styles.primaryBtn, isSubmittingJoin && { opacity: 0.7 }]}
              disabled={isSubmittingJoin}
              onPress={() => void handleAcceptTripInvitation()}
            >
              {isSubmittingJoin ? (
                <ActivityIndicator size="small" color="#FFF" />
              ) : (
                <>
                  <Ionicons
                    name="checkmark-circle-outline"
                    size={20}
                    color="#FFF"
                    style={{ marginRight: 8 }}
                  />
                  <Text style={styles.primaryBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                    Chấp nhận lời mời tham gia
                  </Text>
                </>
              )}
            </TouchableOpacity>
          ) : trip.canRequestJoin ? (
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => setShowJoinPublicModal(true)}
              activeOpacity={0.85}
            >
              <Ionicons
                name="person-add-outline"
                size={19}
                color="#FFF"
                style={{ marginRight: 8 }}
              />
              <Text style={styles.primaryBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                Xin tham gia chuyến đi
              </Text>
            </TouchableOpacity>
          ) : (
            <View style={[styles.primaryBtn, { backgroundColor: colors.textSecondary }]}>
              <Ionicons
                name="lock-closed-outline"
                size={18}
                color="#FFF"
                style={{ marginRight: 8 }}
              />
              <Text style={styles.primaryBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                Chuyến đi hiện không nhận thêm người
              </Text>
            </View>
          )
        ) : isTripCompleted ? (
          hasReturnTrip ? (
            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: colors.textSecondary }]}
              onPress={handleStartImmediately}
            >
              <MaterialCommunityIcons
                name="check-circle-outline"
                size={20}
                color="#FFF"
                style={{ marginRight: 8 }}
              />
              <Text style={styles.primaryBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                Hành trình đã kết thúc
              </Text>
            </TouchableOpacity>
          ) : (
            <View style={{ width: '100%', gap: 8 }}>
              <TouchableOpacity
                style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
                onPress={handleCreateReturnTrip}
                activeOpacity={0.85}
              >
                <Ionicons
                  name="swap-horizontal"
                  size={20}
                  color="#FFF"
                  style={{ marginRight: 8 }}
                />
                <Text style={styles.primaryBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                  Tạo chuyến đi về
                </Text>
              </TouchableOpacity>
            </View>
          )
        ) : isTripActive && isLeader ? (
          <View style={styles.bottomActionRow}>
            <TouchableOpacity
              style={[styles.primaryBtn, { flex: 1 }]}
              onPress={handleStartImmediately}
            >
              <MaterialCommunityIcons
                name="navigation-variant"
                size={20}
                color="#FFF"
                style={{ marginRight: 8 }}
              />
              <Text
                style={styles.primaryBtnText}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                allowFontScaling={false}
              >
                Theo dõi trực tiếp
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.completeTripBtn}
              onPress={triggerCompleteConfirm}
              activeOpacity={0.85}
            >
              <Ionicons name="checkmark-done" size={18} color={colors.heading} style={{ marginRight: 6 }} />
              <Text style={styles.completeTripBtnText} numberOfLines={1}>
                Hoàn thành
              </Text>
            </TouchableOpacity>
          </View>
        ) : isTripActive ? (
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={handleStartImmediately}
          >
            <MaterialCommunityIcons
              name="navigation-variant"
              size={20}
              color="#FFF"
              style={{ marginRight: 8 }}
            />
            <Text
              style={styles.primaryBtnText}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              allowFontScaling={false}
            >
              Vào theo dõi hành trình
            </Text>
          </TouchableOpacity>
        ) : isLeader ? (
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={handleStartImmediately}
          >
            <MaterialCommunityIcons
              name="navigation-variant"
              size={20}
              color="#FFF"
              style={{ marginRight: 8 }}
            />
            <Text
              style={styles.primaryBtnText}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              allowFontScaling={false}
            >
              Xuất phát ngay
            </Text>
          </TouchableOpacity>
        ) : (
          <View style={[styles.primaryBtn, { backgroundColor: colors.cardBg, borderWidth: 1, borderColor: colors.border }]}>
            <Ionicons
              name="time-outline"
              size={18}
              color={colors.textSecondary}
              style={{ marginRight: 8 }}
            />
            <Text
              style={[styles.primaryBtnText, { color: colors.textSecondary }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              allowFontScaling={false}
            >
              Chờ Trưởng đoàn xuất phát
            </Text>
          </View>
        )}
      </View>

      {/* ── Modal 3 Chấm: Tuỳ chọn Chỉnh sửa / Ảnh bìa / Nhân bản / Rời / Huỷ chuyến đi ── */}
      <Modal visible={showMenuModal} transparent animationType="fade" onRequestClose={() => setShowMenuModal(false)}>
        <TouchableOpacity
          style={styles.menuModalOverlay}
          activeOpacity={1}
          onPress={() => setShowMenuModal(false)}
        >
          <View style={styles.menuModalBox}>
            <View style={styles.menuModalIndicator} />
            <Text style={styles.menuModalTitle}>Tuỳ chọn hành trình</Text>

            {isLeader && !isTripCompleted && (
              <TouchableOpacity style={styles.menuModalItem} onPress={handleOpenEditTripModal}>
                <Feather name="edit-3" size={18} color={colors.heading} style={{ marginRight: 12 }} />
                <Text style={styles.menuModalItemText}>Chỉnh sửa thông tin chuyến đi</Text>
              </TouchableOpacity>
            )}

            {isLeader && !isTripCompleted && (
              <TouchableOpacity
                style={styles.menuModalItem}
                disabled={isUploadingCover}
                onPress={() => handleUploadTripCover(true)}
              >
                <Feather name="image" size={18} color={colors.heading} style={{ marginRight: 12 }} />
                <Text style={styles.menuModalItemText}>
                  {isUploadingCover ? 'Đang tải ảnh bìa...' : 'Đổi ảnh bìa chuyến đi'}
                </Text>
              </TouchableOpacity>
            )}

            {isLeader && !isTripCompleted && !!trip.coverImage && (
              <TouchableOpacity
                style={styles.menuModalItem}
                disabled={isDeletingCover}
                onPress={handleDeleteTripCover}
              >
                <Feather name="trash-2" size={18} color={colors.danger} style={{ marginRight: 12 }} />
                <Text style={[styles.menuModalItemText, { color: colors.danger }]}>
                  {isDeletingCover ? 'Đang xoá ảnh bìa...' : 'Xoá ảnh bìa chuyến đi'}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.menuModalItem}
              disabled={togglingHidden}
              onPress={() => void handleToggleTripHidden()}
            >
              <Feather
                name={trip.hidden ? 'eye' : 'eye-off'}
                size={18}
                color={colors.heading}
                style={{ marginRight: 12 }}
              />
              <Text style={styles.menuModalItemText}>
                {trip.hidden ? 'Hiện lại chuyến đi' : 'Ẩn chuyến đi khỏi danh sách'}
              </Text>
            </TouchableOpacity>

            {isTripPlanning && (
              <TouchableOpacity style={styles.menuModalItem} onPress={triggerLeaveConfirm}>
                <Feather name="log-out" size={18} color={colors.danger} style={{ marginRight: 12 }} />
                <Text style={[styles.menuModalItemText, { color: colors.danger }]}>Rời chuyến đi</Text>
              </TouchableOpacity>
            )}

            {isLeader && isTripPlanning && (
              <TouchableOpacity style={styles.menuModalItem} onPress={triggerDeleteConfirm}>
                <Feather name="trash-2" size={18} color={colors.danger} style={{ marginRight: 12 }} />
                <Text style={[styles.menuModalItemText, { color: colors.danger }]}>Huỷ chuyến đi (Trưởng đoàn)</Text>
              </TouchableOpacity>
            )}

            {!isTripPlanning && (
              <View style={[styles.lockedNoticeBox, { marginHorizontal: 16, marginTop: 8, marginBottom: 4 }]}>
                <Ionicons name="lock-closed-outline" size={14} color={colors.textSecondary} style={{ marginRight: 7, marginTop: 1 }} />
                <Text style={styles.lockedNoticeText}>
                  {isTripActive
                    ? 'Chuyến đi đang diễn ra nên không thể rời chuyến đi hoặc huỷ chuyến.'
                    : isTripLocked
                      ? 'Chuyến đi đang bị khoá nên không thể rời chuyến đi hoặc huỷ chuyến.'
                      : 'Chuyến đi đã hoàn thành nên không thể chỉnh sửa thông tin, rời hay huỷ chuyến.'}
                </Text>
              </View>
            )}

            <TouchableOpacity
              style={[styles.menuModalItem, { borderBottomWidth: 0, marginTop: 4 }]}
              onPress={() => setShowMenuModal(false)}
            >
              <Ionicons name="close" size={18} color={colors.textSecondary} style={{ marginRight: 12 }} />
              <Text style={[styles.menuModalItemText, { color: colors.textSecondary }]}>Đóng</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── Modal Chỉnh sửa Thông tin Chuyến đi (PATCH /v1/trips/:tripId) ──── */}
      <Modal
        visible={showEditTripModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowEditTripModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.customModalOverlay}
        >
          <View style={[styles.noticeModalBox, { maxHeight: '90%' }]}>
            <View style={styles.noticeModalHeader}>
              <Text style={styles.noticeModalTitle}>Chỉnh sửa chuyến đi</Text>
              <TouchableOpacity onPress={() => setShowEditTripModal(false)}>
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
              bounces={false}
              contentContainerStyle={{ paddingTop: 12 }}
            >
              <Text style={styles.modalFieldLabel}>
                Tên chuyến đi
              </Text>
              <TextInput
                style={styles.editTripInput}
                value={editTripName}
                onChangeText={setEditTripName}
                placeholder="Nhập tên chuyến đi"
                placeholderTextColor={colors.textMuted}
              />

              <Text style={styles.modalFieldLabel}>
                Ghi chú từ Trưởng đoàn
              </Text>
              <TextInput
                style={[
                  styles.editTripInput,
                  styles.editTripTextarea,
                  isKeyboardVisible && styles.editTripTextareaCompact,
                ]}
                multiline
                value={editTripNote}
                onChangeText={setEditTripNote}
                placeholder="Nhập ghi chú cho đoàn..."
                placeholderTextColor={colors.textMuted}
              />

              <TouchableOpacity
                style={styles.editTripToggleRow}
                onPress={() => setEditTripPublic((v) => !v)}
              >
                <Text style={styles.modalToggleLabel}>
                  Chế độ hiển thị: {editTripPublic ? 'Công khai' : 'Riêng tư'}
                </Text>
                <Ionicons
                  name={editTripPublic ? 'globe-outline' : 'lock-closed-outline'}
                  size={20}
                  color={colors.primary}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.customModalPrimaryBtn,
                  { backgroundColor: colors.primary },
                  isSavingTrip && { opacity: 0.7 },
                ]}
                disabled={isSavingTrip}
                onPress={handleSaveTripEdit}
              >
                {isSavingTrip ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.customModalPrimaryBtnText}>Lưu thay đổi</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── Modal Chuông Thông Báo: Duyệt thành viên & Yêu cầu tham gia ──── */}
      <Modal visible={showNoticeModal} transparent animationType="fade" onRequestClose={() => setShowNoticeModal(false)}>
        <View style={styles.customModalOverlay}>
          <View style={styles.noticeModalBox}>
            <View style={styles.noticeModalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Feather name="bell" size={20} color={colors.primary} style={{ marginRight: 8 }} />
                <Text style={styles.noticeModalTitle}>Yêu cầu & Thông báo</Text>
              </View>
              <TouchableOpacity onPress={() => setShowNoticeModal(false)}>
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {loadingRequests ? (
              <View style={{ paddingVertical: 30, alignItems: 'center' }}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={styles.loadingRequestsText}>Đang tải yêu cầu...</Text>
              </View>
            ) : joinRequests.length === 0 ? (
              <View style={{ paddingVertical: 32, alignItems: 'center' }}>
                <View style={styles.emptyNoticeIconWrap}>
                  <Ionicons name="notifications-outline" size={36} color={colors.primary} />
                </View>
                <Text style={styles.emptyNoticeTitle}>Không có yêu cầu mới</Text>
                <Text style={styles.emptyNoticeSub}>
                  Hiện tại không có thành viên nào đang chờ duyệt tham gia chuyến đi.
                </Text>
              </View>
            ) : (
              <ScrollView style={{ maxHeight: 320 }}>
                {joinRequests.map((req) => (
                  <View key={req.userId} style={styles.requestItemRow}>
                    <TouchableOpacity
                      style={styles.requestUserTap}
                      activeOpacity={0.75}
                      onPress={() => openMemberProfileFromTrip(req, 'notice')}
                    >
                      <Avatar
                        uri={req.avatarUrl || null}
                        name={req.nickname || req.username || 'R'}
                        size="sm"
                        style={styles.requestItemAvatar}
                      />
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <Text style={styles.requestItemName} numberOfLines={1}>
                          {req.nickname || req.username || 'Thành viên'}
                        </Text>
                        <Text style={styles.requestItemSub}>Yêu cầu tham gia đoàn</Text>
                        {req.message?.trim() ? (
                          <Text style={styles.requestIntroQuote}>
                            {`Lời nhắn: "${req.message.trim()}"`}
                          </Text>
                        ) : null}
                      </View>
                    </TouchableOpacity>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <TouchableOpacity
                        style={[styles.requestApproveBtn, isActionLoading && { opacity: 0.6 }]}
                        disabled={isActionLoading}
                        onPress={() => handleRespondRequest(req.userId, 'accept')}
                      >
                        {isActionLoading ? (
                          <ActivityIndicator size="small" color="#FFF" />
                        ) : (
                          <Text style={styles.requestApproveBtnText}>Duyệt</Text>
                        )}
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.requestRejectBtn, isActionLoading && { opacity: 0.6 }]}
                        disabled={isActionLoading}
                        onPress={() => handleRespondRequest(req.userId, 'reject')}
                      >
                        <Text style={styles.requestRejectBtnText}>Từ chối</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
        <AppToast inModal active={showNoticeModal} />
      </Modal>

      {/* ── Modal Xin tham gia chuyến đi công khai (POST /v1/trips/:id/join) ── */}
      <Modal
        visible={showJoinPublicModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isSubmittingJoin) setShowJoinPublicModal(false);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.customModalOverlay}
        >
          <View style={[styles.noticeModalBox, { maxHeight: '90%' }]}>
            <View style={styles.noticeModalHeader}>
              <Text style={styles.noticeModalTitle}>Xin tham gia chuyến đi</Text>
              <TouchableOpacity
                onPress={() => !isSubmittingJoin && setShowJoinPublicModal(false)}
                disabled={isSubmittingJoin}
              >
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
              bounces={false}
              contentContainerStyle={{ paddingTop: 10 }}
            >
              {!isKeyboardVisible && (
                <Text style={styles.noteContent}>
                  {`Gửi yêu cầu tham gia "${trip.name}" kèm lời giới thiệu ngắn để Trưởng đoàn dễ dàng duyệt hơn (không bắt buộc).`}
                </Text>
              )}

              <TextInput
                style={[
                  styles.stopEditInput,
                  {
                    marginTop: isKeyboardVisible ? 4 : 12,
                    minHeight: isKeyboardVisible ? 76 : 96,
                    textAlignVertical: 'top',
                  },
                ]}
                value={joinIntroInput}
                onChangeText={setJoinIntroInput}
                multiline
                maxLength={500}
                placeholder="Ví dụ: Mình đi Wave, có kinh nghiệm đi đèo, mong được tham gia cùng đoàn..."
                placeholderTextColor={colors.textMuted}
              />

              <TouchableOpacity
                style={[
                  styles.customModalPrimaryBtn,
                  { backgroundColor: colors.primary, marginTop: 10 },
                  isSubmittingJoin && { opacity: 0.7 },
                ]}
                disabled={isSubmittingJoin}
                onPress={() => void handleSubmitJoinPublicTrip()}
              >
                {isSubmittingJoin ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.customModalPrimaryBtnText}>Gửi yêu cầu tham gia</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── Modal Cảnh Báo Custom (ScanQR Style) ─────────────────────────── */}
      <Modal
        visible={confirmModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (confirmModal.type === 'success' && confirmModal.onConfirm) {
            const fn = confirmModal.onConfirm;
            setConfirmModal((prev) => ({ ...prev, visible: false }));
            fn();
          } else {
            setConfirmModal((prev) => ({ ...prev, visible: false }));
          }
        }}
      >
        <View style={styles.customModalOverlay}>
          <View style={styles.customModalBox}>
            <View
              style={[
                styles.customModalIconWrap,
                confirmModal.type === 'leave' || confirmModal.type === 'delete' || confirmModal.type === 'error'
                  ? styles.customModalIconDanger
                  : styles.customModalIconNotice,
              ]}
            >
              {confirmModal.type === 'start' ? (
                <Ionicons name="navigate-circle-outline" size={44} color={colors.primary} />
              ) : (
                <Ionicons
                  name={
                    confirmModal.type === 'success'
                      ? 'checkmark-circle'
                      : confirmModal.type === 'delete'
                        ? 'trash-outline'
                        : confirmModal.type === 'leave'
                          ? 'log-out-outline'
                          : 'information-circle'
                  }
                  size={44}
                  color={
                    confirmModal.type === 'leave' || confirmModal.type === 'delete' || confirmModal.type === 'error'
                      ? colors.danger
                      : confirmModal.type === 'success'
                        ? colors.success
                        : colors.primary
                  }
                />
              )}
            </View>

            <Text style={styles.customModalTitle}>{confirmModal.title}</Text>
            <Text selectable style={styles.customModalMessage}>{confirmModal.message}</Text>

            <View style={styles.customModalButtonColumn}>
              {confirmModal.type === 'error' && (
                <TouchableOpacity
                  style={styles.customModalSecondaryBtn}
                  onPress={() => {
                    void copyOrShareErrorReport(confirmModal.title, confirmModal.message);
                  }}
                >
                  <Text style={styles.customModalSecondaryBtnText}>Sao chép / Gửi lỗi</Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={[
                  styles.customModalPrimaryBtn,
                  confirmModal.type === 'leave' || confirmModal.type === 'delete' || confirmModal.type === 'error'
                    ? { backgroundColor: colors.danger }
                    : { backgroundColor: colors.primary },
                  isActionLoading && { opacity: 0.7 },
                ]}
                disabled={isActionLoading}
                onPress={() => {
                  if (confirmModal.onConfirm) {
                    confirmModal.onConfirm();
                  } else {
                    setConfirmModal((prev) => ({ ...prev, visible: false }));
                  }
                }}
              >
                {isActionLoading ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={styles.customModalPrimaryBtnText}>{confirmModal.confirmText}</Text>
                )}
              </TouchableOpacity>

              {confirmModal.type !== 'success' && confirmModal.type !== 'error' && (
                <TouchableOpacity
                  style={styles.customModalSecondaryBtn}
                  onPress={() => setConfirmModal((prev) => ({ ...prev, visible: false }))}
                >
                  <Text style={styles.customModalSecondaryBtnText}>Quay lại</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </View>
      </Modal>

      {/* ── Modal xem mã QR lớn ─────────────────────────────────────────── */}
      <Modal visible={showQrModal} transparent animationType="fade" onRequestClose={() => setShowQrModal(false)}>
        <View style={styles.customModalOverlay}>
          <View style={styles.modalContainer}>
            <TouchableOpacity style={styles.modalCloseBtn} onPress={() => setShowQrModal(false)}>
              <Ionicons name="close" size={24} color={colors.textSecondary} />
            </TouchableOpacity>

            <Text style={styles.modalTitle}>Mã QR chuyến đi</Text>
            <Text style={styles.modalSub} numberOfLines={2}>
              {trip.name}
            </Text>

            {qrPayload ? (
              <>
                <View style={styles.modalQrWrap}>
                  <QRCode value={qrPayload} size={220} color={colors.heading} backgroundColor="#FFF" />
                </View>

                <View style={styles.modalCodePill}>
                  <Text style={styles.modalCodeLabel}>Mã mời:</Text>
                  <Text selectable style={styles.modalCodeValue}>{trip.inviteCode}</Text>
                </View>

                <Text style={styles.modalNote}>Bạn bè mở camera quét mã QR này từ Road2D để tham gia ngay</Text>
              </>
            ) : (
              <Text style={styles.modalNote}>
                Chuyến đi chưa có mã mời hợp lệ. Trưởng đoàn có thể tạo liên kết mời trong phần chia sẻ.
              </Text>
            )}
          </View>
        </View>
      </Modal>

      {/* ── Modal Chỉnh sửa chi tiết điểm dừng ─────────────────────────────── */}
      <Modal
        visible={!!editingStop}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isSavingStop) setEditingStop(null);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.customModalOverlay}
        >
          <View style={[styles.noticeModalBox, { maxHeight: '90%' }]}>
            <View style={styles.noticeModalHeader}>
              <Text style={styles.noticeModalTitle}>Chỉnh sửa điểm dừng</Text>
              <TouchableOpacity
                onPress={() => !isSavingStop && setEditingStop(null)}
                disabled={isSavingStop}
              >
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
              bounces={false}
            >
              <Text style={[styles.modalFieldLabel, { marginTop: 14 }]}>
                Tên điểm dừng
              </Text>
              <TextInput
                style={styles.stopEditInput}
                value={editStopName}
                onChangeText={setEditStopName}
                placeholder="Nhập tên điểm dừng"
                placeholderTextColor={colors.textMuted}
              />

              <Text style={[styles.modalFieldLabel, { marginTop: 14 }]}>
                Thời gian nghỉ (phút)
              </Text>
              <TextInput
                style={styles.stopEditInput}
                value={editStopStayMinutes}
                onChangeText={(txt) => setEditStopStayMinutes(txt.replace(/[^0-9]/g, ''))}
                keyboardType="numeric"
                placeholder="0"
                placeholderTextColor={colors.textMuted}
              />
              <View style={styles.stopQuickStayRow}>
                {[0, 15, 30, 60].map((mins) => (
                  <TouchableOpacity
                    key={mins}
                    style={[
                      styles.stopQuickStayChip,
                      editStopStayMinutes === String(mins) && styles.stopQuickStayChipActive,
                    ]}
                    onPress={() => setEditStopStayMinutes(String(mins))}
                  >
                    <Text
                      style={[
                        styles.stopQuickStayText,
                        editStopStayMinutes === String(mins) && styles.stopQuickStayTextActive,
                      ]}
                    >
                      {mins} phút
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={{ flexDirection: 'row', gap: 10, marginTop: 20 }}>
                <TouchableOpacity
                  style={[styles.customModalSecondaryBtn, { flex: 1 }]}
                  onPress={() => setEditingStop(null)}
                  disabled={isSavingStop}
                >
                  <Text style={styles.customModalSecondaryBtnText}>Huỷ</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.customModalPrimaryBtn,
                    { flex: 1, backgroundColor: colors.primary },
                    isSavingStop && { opacity: 0.65 },
                  ]}
                  onPress={handleSaveStopEdit}
                  disabled={isSavingStop}
                >
                  {isSavingStop ? (
                    <ActivityIndicator size="small" color="#FFF" />
                  ) : (
                    <Text style={styles.customModalPrimaryBtnText}>Lưu thay đổi</Text>
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── Modal Chỉnh sửa mô tả & màu nhánh (PATCH độc lập, không đụng graph) ── */}
      <Modal
        visible={Boolean(editingBranchMeta)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!isSavingBranchMeta) setEditingBranchMeta(null);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.customModalOverlay}
        >
          <View style={[styles.noticeModalBox, { maxHeight: '90%' }]}>
            <View style={styles.noticeModalHeader}>
              <Text style={styles.noticeModalTitle}>Chỉnh sửa thông tin nhánh</Text>
              <TouchableOpacity
                onPress={() => !isSavingBranchMeta && setEditingBranchMeta(null)}
                disabled={isSavingBranchMeta}
              >
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              showsVerticalScrollIndicator={false}
              bounces={false}
            >
              <Text style={[styles.modalFieldLabel, { marginTop: 14 }]}>
                Mô tả / mục đích phân nhánh
              </Text>
              <TextInput
                style={[styles.stopEditInput, styles.branchMetaDescInput]}
                value={editBranchDescription}
                onChangeText={setEditBranchDescription}
                placeholder="Nhập mô tả hoặc mục đích của nhánh này..."
                placeholderTextColor={colors.textMuted}
                multiline
                maxLength={2000}
                textAlignVertical="top"
              />

              <Text style={[styles.modalFieldLabel, { marginTop: 14 }]}>
                Màu sắc hiển thị trên bản đồ
              </Text>
              <View style={styles.branchColorGrid}>
                {BRANCH_COLOR_PALETTE.map((pal) => {
                  const isSelected = editBranchColor.toLowerCase() === pal.color.toLowerCase();
                  return (
                    <TouchableOpacity
                      key={pal.color}
                      style={[
                        styles.branchColorGridItem,
                        isSelected && styles.branchColorGridItemActive,
                      ]}
                      onPress={() => setEditBranchColor(pal.color)}
                      activeOpacity={0.75}
                    >
                      <View style={[styles.branchColorGridDot, { backgroundColor: pal.color }]} />
                      <Text
                        style={[
                          styles.branchColorGridLabel,
                          isSelected && styles.branchColorGridLabelActive,
                        ]}
                        numberOfLines={1}
                      >
                        {pal.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={{ flexDirection: 'row', gap: 10, marginTop: 20 }}>
                <TouchableOpacity
                  style={[styles.customModalSecondaryBtn, { flex: 1 }]}
                  onPress={() => setEditingBranchMeta(null)}
                  disabled={isSavingBranchMeta}
                >
                  <Text style={styles.customModalSecondaryBtnText}>Huỷ</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.customModalPrimaryBtn,
                    { flex: 1, backgroundColor: colors.primary },
                    isSavingBranchMeta && { opacity: 0.65 },
                  ]}
                  onPress={handleSaveBranchMeta}
                  disabled={isSavingBranchMeta}
                >
                  {isSavingBranchMeta ? (
                    <ActivityIndicator size="small" color={colors.textLight} />
                  ) : (
                    <Text style={styles.customModalPrimaryBtnText}>Lưu thay đổi</Text>
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── Modal Xem Chi Tiết Nhánh (mọi thành viên đều xem được) ── */}
      <Modal
        visible={Boolean(selectedBranchDetail)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedBranchDetail(null)}
      >
        <View style={styles.customModalOverlay}>
          <View style={[styles.noticeModalBox, { maxHeight: '82%' }]}>
            <View style={styles.noticeModalHeader}>
              <View style={styles.branchDetailTitleRow}>
                <View
                  style={[
                    styles.branchColorIndicator,
                    { backgroundColor: selectedBranchDetail?.color || colors.primary },
                  ]}
                />
                <Text style={styles.noticeModalTitle} numberOfLines={1}>
                  {selectedBranchDetail?.name || 'Chi tiết nhánh'}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setSelectedBranchDetail(null)}>
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {selectedBranchDetail ? (
              <ScrollView showsVerticalScrollIndicator={false}>
                <Text style={styles.branchDetailPurpose}>{selectedBranchDetail.purpose}</Text>

                {!selectedBranchDetail.mergeToDestinationId ? (
                  <View style={styles.branchOpenTailInfoPill}>
                    <Ionicons
                      name="git-branch-outline"
                      size={13}
                      color={colors.primary}
                      style={{ marginRight: 5 }}
                    />
                    <Text style={styles.branchOpenTailInfoText}>
                      Nhánh kết thúc riêng (không nhập lại tuyến chính)
                    </Text>
                  </View>
                ) : null}

                {(selectedBranchDetail.distanceM ?? 0) > 0 || (selectedBranchDetail.durationS ?? 0) > 0 ? (
                  <Text style={styles.branchDetailMetric}>
                    Quãng đường: {((selectedBranchDetail.distanceM ?? 0) / 1000).toFixed(1)} km
                    {(selectedBranchDetail.durationS ?? 0) > 0
                      ? `, ${formatDurationVietnamese(selectedBranchDetail.durationS ?? 0)}`
                      : ''}
                  </Text>
                ) : null}

                <Text style={styles.branchDetailSectionTitle}>
                  Các điểm dừng ({selectedBranchDetail.stops?.length || 0})
                </Text>
                {(selectedBranchDetail.stops || []).map((st: any, idx: number) => (
                  <View key={st.destinationId || idx} style={styles.branchDetailStopRow}>
                    <View
                      style={[
                        styles.branchDetailStopBadge,
                        { backgroundColor: selectedBranchDetail.color || colors.primary },
                      ]}
                    >
                      <Text style={styles.branchDetailStopBadgeText}>{idx + 1}</Text>
                    </View>
                    <Text style={styles.branchDetailStopName} numberOfLines={1}>
                      {st.name || 'Điểm dừng'}
                    </Text>
                  </View>
                ))}

                <Text style={[styles.branchDetailSectionTitle, { marginTop: 14 }]}>
                  Thành viên nhánh ({selectedBranchDetail.memberIds.length})
                </Text>
                {(() => {
                  const assigned = (trip?.members || []).filter((m) =>
                    selectedBranchDetail.memberIds.some((mid) => isSameId(mid, m.userId))
                  );
                  if (assigned.length === 0) {
                    return (
                      <Text style={styles.branchDetailEmptyText}>
                        Chưa có thành viên nào được phân vào nhánh này.
                      </Text>
                    );
                  }
                  return assigned.map((m) => (
                    <TouchableOpacity
                      key={m.userId}
                      style={styles.branchDetailMemberRow}
                      activeOpacity={0.75}
                      onPress={() => openMemberProfileFromTrip(m, 'branch')}
                    >
                      <Avatar uri={m.avatar || null} name={m.name || 'R'} size="sm" />
                      <Text style={styles.branchDetailMemberName} numberOfLines={1}>
                        {m.nickname || m.name || m.username || 'Thành viên'}
                      </Text>
                      <Ionicons name="chevron-forward" size={15} color={colors.textMuted} />
                    </TouchableOpacity>
                  ));
                })()}

                {!isTripPlanning ? (
                  <View style={styles.lockedNoticeBox}>
                    <Ionicons name="lock-closed-outline" size={14} color={colors.textSecondary} style={{ marginRight: 7, marginTop: 1 }} />
                    <Text style={styles.lockedNoticeText}>
                      {isTripActive
                        ? 'Chuyến đi đang diễn ra nên không thể thay đổi cấu trúc nhánh.'
                        : isTripLocked
                          ? 'Chuyến đi đang ở trạng thái khoá nên không thể thay đổi cấu trúc nhánh.'
                          : 'Chuyến đi đã hoàn thành nên không thể chỉnh sửa nhánh.'}
                    </Text>
                  </View>
                ) : null}

                {canEditBranchMetadata && selectedBranchDetail.id ? (
                  <TouchableOpacity
                    style={[
                      isLeader && isTripPlanning
                        ? styles.branchMetaSecondaryBtn
                        : styles.addBranchFullBtn,
                      { marginTop: 16 },
                    ]}
                    onPress={() => openEditBranchMetaModal(selectedBranchDetail, true)}
                    activeOpacity={0.85}
                  >
                    <Feather
                      name="edit-2"
                      size={15}
                      color={isLeader && isTripPlanning ? colors.primary : colors.textLight}
                      style={{ marginRight: 6 }}
                    />
                    <Text
                      style={
                        isLeader && isTripPlanning
                          ? styles.branchMetaSecondaryBtnText
                          : styles.addBranchFullBtnText
                      }
                      numberOfLines={1}
                    >
                      Sửa mô tả & màu nhánh
                    </Text>
                  </TouchableOpacity>
                ) : null}

                {isLeader && isTripPlanning && trip ? (
                  <TouchableOpacity
                    style={[
                      styles.addBranchFullBtn,
                      { marginTop: canEditBranchMetadata && selectedBranchDetail.id ? 10 : 16 },
                    ]}
                    onPress={() => {
                      const id = trip.id;
                      setSelectedBranchDetail(null);
                      navigation.navigate('CreateBranch', { tripId: id });
                    }}
                  >
                    <MaterialCommunityIcons name="source-branch" size={18} color={colors.textLight} style={{ marginRight: 6 }} />
                    <Text style={styles.addBranchFullBtnText}>Chỉnh sửa đa nhánh</Text>
                  </TouchableOpacity>
                ) : null}
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>

      <UserProfileModal
        visible={profileModalState.visible}
        userId={profileModalState.userId}
        fallbackUsername={profileModalState.username}
        fallbackDisplayName={profileModalState.displayName}
        fallbackAvatarUrl={profileModalState.avatarUrl}
        onClose={closeMemberProfileModal}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  graphErrorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: colors.dangerBg,
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
    overflow: 'hidden',
  },
  graphErrorText: {
    flex: 1,
    fontSize: 12.5,
    color: colors.danger,
    lineHeight: 18,
  },
  graphRetryBtn: {
    backgroundColor: colors.card,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  graphRetryText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  requestUserTap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 8,
    minWidth: 0,
  },
  requestItemAvatar: {
    marginRight: 10,
    flexShrink: 0,
  },
  branchDetailTitleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 10,
    minWidth: 0,
  },
  branchDetailPurpose: {
    fontSize: 13.5,
    color: colors.textSecondary,
    lineHeight: 20,
    marginBottom: 8,
  },
  branchDetailMetric: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primaryDark,
    marginBottom: 12,
  },
  branchDetailSectionTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 8,
  },
  branchDetailStopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  branchDetailStopBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  branchDetailStopBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.textLight,
  },
  branchDetailStopName: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  branchDetailEmptyText: {
    fontSize: 12.5,
    color: colors.textMuted,
    paddingVertical: 6,
  },
  branchDetailMemberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  branchDetailMemberName: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.heading,
  },
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: colors.background,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  headerBtn: {
    width: 38,
    height: 38,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    flex: 1,
    fontSize: 18,
    fontWeight: '800',
    color: colors.heading,
    marginLeft: 6,
  },
  headerRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  headerActionBtn: {
    width: 36,
    height: 36,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  bellBadgeDot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.danger,
  },
  container: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 24,
  },
  centerBox: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  errorIconWrap: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#FAF0E6',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 8,
  },
  errorSub: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 20,
    lineHeight: 20,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 12,
  },
  retryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFF',
  },

  // Hero Card
  heroCard: {
    height: 220,
    borderRadius: 20,
    overflow: 'hidden',
    position: 'relative',
    marginBottom: 16,
    borderWidth: 1,
    borderColor: colors.border,
  },
  heroImage: {
    ...StyleSheet.absoluteFill,
  },
  heroBadgeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 16,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#FFF',
    marginRight: 6,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFF',
    letterSpacing: 0.5,
  },
  durationBadge: {
    backgroundColor: 'rgba(205, 133, 84, 0.9)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.5)',
  },
  durationBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFF',
    letterSpacing: 0.5,
  },
  chatGroupBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  modalFieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.heading,
    marginBottom: 6,
  },
  editTripInput: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.textPrimary,
    marginBottom: 12,
  },
  editTripTextarea: {
    height: 80,
    textAlignVertical: 'top',
  },
  editTripTextareaCompact: {
    height: 64,
  },
  editTripToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    marginBottom: 14,
  },
  modalToggleLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.heading,
  },
  loadingRequestsText: {
    marginTop: 8,
    fontSize: 13,
    color: colors.textSecondary,
  },
  heroCoverCameraBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  heroBottomInfo: {
    position: 'absolute',
    bottom: 16,
    left: 16,
    right: 16,
  },
  heroTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#FFF',
    marginBottom: 6,
    textShadowColor: 'rgba(0,0,0,0.4)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  heroMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  heroMetaItem: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  heroMetaText: {
    fontSize: 12,
    color: '#FFF',
    marginLeft: 4,
    fontWeight: '600',
  },

  // Metric Strip
  metricCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 18,
    paddingVertical: 16,
    paddingHorizontal: 8,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
    overflow: 'hidden',
  },
  metricItem: {
    flex: 1,
    alignItems: 'center',
  },
  metricVal: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.heading,
    marginTop: 6,
    marginBottom: 2,
    textAlign: 'center',
  },
  metricLbl: {
    fontSize: 11,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  metricDivider: {
    width: 1,
    height: 36,
    backgroundColor: colors.borderLight,
  },

  // Section Cards
  sectionCard: {
    backgroundColor: colors.card,
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 15,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.03,
    shadowRadius: 5,
    elevation: 1,
    overflow: 'hidden',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sectionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  sectionTitleNoIcon: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.heading,
    letterSpacing: 0.5,
  },
  qrMiniBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#FAF5EE',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderLight,
    flexShrink: 0,
  },
  qrMiniBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
    marginLeft: 4,
  },
  rosterMiniBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingVertical: 5,
    backgroundColor: '#FAF5EE',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.borderLight,
    flexShrink: 0,
  },
  rosterMiniBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
    marginRight: 3,
  },

  // Invite & QR
  inviteBoxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  inviteCodeWrap: {
    flex: 1,
    marginRight: 12,
    justifyContent: 'center',
  },
  inviteCodeLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  inviteCodeText: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.primary,
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  copyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: '#FAF5EE',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    flexShrink: 0,
  },
  copyPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  qrThumbWrap: {
    padding: 8,
    backgroundColor: '#FFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 2,
  },

  // Info Row
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  infoLabel: {
    fontSize: 13,
    color: colors.textSecondary,
    fontWeight: '600',
    flexShrink: 0,
    marginRight: 8,
  },
  infoValueWrap: {
    flex: 1,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  infoValue: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.heading,
    textAlign: 'right',
  },
  rolePill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: '#FAF5EE',
    borderWidth: 1,
    borderColor: colors.borderLight,
    alignSelf: 'flex-end',
  },
  rolePillText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  leaderRolePill: {
    backgroundColor: '#FDF0E6',
    borderColor: colors.primary,
  },
  leaderRolePillText: {
    color: colors.primary,
  },

  // Note Box
  noteBox: {
    marginTop: 14,
    backgroundColor: '#FAF5EE',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  noteTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.heading,
    marginBottom: 4,
  },
  noteContent: {
    fontSize: 13,
    color: colors.textPrimary,
    lineHeight: 18,
  },

  // Bottom Sticky Bar (CHỈ CÒN NÚT "XUẤT PHÁT NGAY")
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#FFF',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 24 : 14,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 8,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    paddingVertical: 14,
    borderRadius: 14,
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFF',
  },
  bottomActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  completeTripBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FAF5EE',
    borderWidth: 1.5,
    borderColor: colors.border,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 14,
  },
  completeTripBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.heading,
  },

  // ── Custom Styled Modal (ScanQR Style) ───────────────────────────────────
  customModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  customModalBox: {
    backgroundColor: colors.card,
    borderRadius: 24,
    paddingVertical: 26,
    paddingHorizontal: 22,
    alignItems: 'center',
    width: '100%',
    maxWidth: 340,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  customModalIconWrap: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  customModalIconNotice: {
    backgroundColor: '#FDF1E8',
  },
  customModalIconDanger: {
    backgroundColor: '#FFEBEE',
  },
  customModalTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: colors.heading,
    textAlign: 'center',
    marginBottom: 8,
  },
  customModalMessage: {
    fontSize: 14.5,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: 22,
  },
  customModalButtonColumn: {
    width: '100%',
    gap: 10,
  },
  customModalPrimaryBtn: {
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  customModalPrimaryBtnText: {
    color: '#FFF',
    fontSize: 15.5,
    fontWeight: '700',
  },
  customModalSecondaryBtn: {
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F5ECE3',
    width: '100%',
  },
  customModalSecondaryBtnText: {
    color: colors.heading,
    fontSize: 15,
    fontWeight: '600',
  },

  // ── 3-dots Menu Bottom Modal ─────────────────────────────────────────────
  menuModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'flex-end',
  },
  menuModalBox: {
    backgroundColor: '#FFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 34 : 20,
    paddingHorizontal: 20,
    overflow: 'hidden',
  },
  menuModalIndicator: {
    width: 36,
    height: 4,
    backgroundColor: '#E0D5CC',
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 16,
  },
  menuModalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 14,
  },
  menuModalItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  menuModalItemText: {
    fontSize: 15,
    fontWeight: '700',
  },

  // ── Notice / Join Requests Modal ─────────────────────────────────────────
  noticeModalBox: {
    backgroundColor: '#FFF',
    borderRadius: 24,
    padding: 20,
    width: '100%',
    maxWidth: 360,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  noticeModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  noticeModalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.heading,
  },
  emptyNoticeIconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#FAF5EE',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  emptyNoticeTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.heading,
    marginBottom: 4,
  },
  emptyNoticeSub: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
    paddingHorizontal: 12,
  },
  requestItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  requestItemName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.heading,
  },
  requestItemSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  requestApproveBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  requestApproveBtnText: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '700',
  },
  requestRejectBtn: {
    backgroundColor: '#F5ECE3',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  requestRejectBtnText: {
    color: colors.heading,
    fontSize: 12,
    fontWeight: '600',
  },

  // QR Modal
  modalContainer: {
    width: '100%',
    backgroundColor: '#FFF',
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
    position: 'relative',
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  modalCloseBtn: {
    position: 'absolute',
    top: 16,
    right: 16,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FAF5EE',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 4,
  },
  modalSub: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 20,
    paddingHorizontal: 20,
  },
  modalQrWrap: {
    padding: 16,
    backgroundColor: '#FFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: 16,
  },
  modalCodePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAF5EE',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 12,
  },
  modalCodeLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
    marginRight: 6,
  },
  modalCodeValue: {
    fontSize: 14,
    fontWeight: '900',
    color: colors.primary,
    letterSpacing: 1,
  },
  modalNote: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
  },

  // ── Đa Nhánh Hành Trình Styles ──
  branchMapWrap: {
    height: 200,
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
    marginBottom: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  branchMapPreview: {
    ...StyleSheet.absoluteFill,
  },
  branchMapOverlayTag: {
    position: 'absolute',
    top: 10,
    left: 10,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(93, 58, 41, 0.85)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  branchMapOverlayTagText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '700',
  },
  emptyBranchBox: {
    alignItems: 'center',
    paddingVertical: 20,
    paddingHorizontal: 16,
  },
  emptyBranchText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.heading,
    marginTop: 8,
    marginBottom: 4,
  },
  emptyBranchSubText: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 17,
  },
  branchListContainer: {
    gap: 10,
    marginBottom: 14,
  },
  branchCardItem: {
    backgroundColor: '#FAF7F2',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
    overflow: 'hidden',
  },
  branchCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  branchCardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  branchColorIndicator: {
    width: 12,
    height: 12,
    borderRadius: 6,
    marginRight: 8,
  },
  branchCardTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.heading,
    flex: 1,
  },
  branchCardHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  branchMiniActionBtn: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: '#FFF',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  branchPurposeBox: {
    backgroundColor: '#FFF',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  branchPurposeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 3,
  },
  branchPurposeLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  branchPurposeText: {
    fontSize: 12.5,
    color: colors.textPrimary,
    lineHeight: 18,
  },
  branchFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  branchColorBadgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  branchColorDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  branchColorBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.heading,
  },
  branchMemberSummaryWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  branchMemberSummaryText: {
    fontSize: 11,
    color: colors.textSecondary,
    fontWeight: '600',
    marginRight: 6,
  },
  branchAvatarCluster: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  branchMiniAvatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: '#FFF',
  },
  addBranchFullBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 14,
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3,
  },
  addBranchFullBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFF',
  },
  emptyRouteNoticeBox: {
    alignItems: 'center',
    backgroundColor: '#FAF5EE',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    marginBottom: 14,
  },
  emptyRouteNoticeTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.heading,
    marginTop: 8,
  },
  emptyRouteNoticeSub: {
    fontSize: 12.5,
    color: colors.textSecondary,
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 18,
  },
  emptyRouteActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 12,
  },
  emptyRouteSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  emptyRouteSecondaryBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primary,
  },
  emptyRoutePrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  emptyRoutePrimaryBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFF',
  },
  mainStopsBox: {
    backgroundColor: '#FAF7F2',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: 12,
    marginBottom: 14,
    overflow: 'hidden',
  },
  mainStopsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  mainStopsHeaderTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: colors.heading,
  },
  mainBranchAssignRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    marginBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  mainBranchAssignText: {
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '600',
    flex: 1,
    marginRight: 8,
  },
  mainStopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  mainStopOrderBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  mainStopOrderText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '800',
  },
  mainStopName: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.heading,
  },
  mainStopMeta: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 2,
  },
  mainStopActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  mainStopIconBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: colors.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  branchSelfAssignRow: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    alignItems: 'flex-start',
  },
  branchSelfAssignBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: colors.primary,
  },
  branchSelfAssignBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  branchCurrentPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E8F5E9',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  branchCurrentPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.success,
  },
  stopEditInput: {
    backgroundColor: '#FAF5EE',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.heading,
  },
  stopQuickStayRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  stopQuickStayChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FAF5EE',
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  stopQuickStayChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  stopQuickStayText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  stopQuickStayTextActive: {
    color: '#FFF',
    fontWeight: '700',
  },
  viewerEndpointsBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAF5EE',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
    overflow: 'hidden',
  },
  viewerEndpointsText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: colors.heading,
    lineHeight: 18,
  },
  requestIntroQuote: {
    fontSize: 12,
    color: colors.heading,
    fontStyle: 'italic',
    backgroundColor: '#FAF5EE',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    marginTop: 4,
    lineHeight: 17,
    overflow: 'hidden',
  },
  branchOpenTailInfoPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginBottom: 10,
  },
  branchOpenTailInfoText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
  },
  branchMetaSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.primary,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  branchMetaSecondaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primary,
  },
  branchMetaDescInput: {
    minHeight: 86,
    textAlignVertical: 'top',
  },
  branchColorGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  branchColorGridItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minWidth: '47%',
    flexGrow: 1,
  },
  branchColorGridItemActive: {
    backgroundColor: '#FFFFFF',
    borderColor: colors.primary,
    borderWidth: 1.5,
  },
  branchColorGridDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    marginRight: 8,
  },
  branchColorGridLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
    flex: 1,
  },
  branchColorGridLabelActive: {
    color: colors.heading,
    fontWeight: '700',
  },
  lockedNoticeBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginTop: 12,
  },
  lockedNoticeText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: colors.textSecondary,
    fontWeight: '500',
  },
});

export default TripDetailsScreen;
