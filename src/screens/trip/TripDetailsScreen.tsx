import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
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

import type { TripDetailsScreenNavigationProp, TripDetailsRouteProp } from '../../types/navigation';
import type { Trip } from '../../types';
import tripService from '../../services/api/tripService';
import { decodePolyline } from '../../services/api/goongMapService';
import { useTripStore } from '../../store/useTripStore';
import { useAuthStore } from '../../store/useAuthStore';
import { runtimeTripBranchesCache, runtimeCreatedReturnTripIds } from '../../services/storage/runtimeCache';
import { SharedGoongMap, MapWaypoint } from '../../components/map/SharedGoongMap';
import { BRANCH_PALETTES } from './CreateBranchScreen';

// ─── Theme Tokens (Tuân thủ UI_GUIDELINES.md) ─────────────────────────────────
const C = {
  primary: '#CD8554',
  primaryDark: '#A85A32',
  heading: '#5D3A29',
  text: '#3E2723',
  sub: '#6D4C41',
  bg: '#FDFBF7',
  card: '#FFFFFF',
  border: '#E8D0BC',
  borderLight: '#F0E6DE',
  success: '#4CAF50',
  warning: '#FF9800',
  danger: '#D32F2F',
  dangerBg: '#FFEBEE',
};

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

  // Edit Trip & Draft Destinations & Cover Upload state
  const [showEditTripModal, setShowEditTripModal] = useState(false);
  const [editTripName, setEditTripName] = useState('');
  const [editTripNote, setEditTripNote] = useState('');
  const [editTripPublic, setEditTripPublic] = useState(true);
  const [isSavingTrip, setIsSavingTrip] = useState(false);
  const [isUploadingCover, setIsUploadingCover] = useState(false);
  const [showDraftModal, setShowDraftModal] = useState(false);
  const [draftDestinations, setDraftDestinations] = useState<any[]>([]);
  const [loadingDrafts, setLoadingDrafts] = useState(false);

  // Custom Styled Popup Modal (ScanQR Style)
  const [confirmModal, setConfirmModal] = useState<{
    visible: boolean;
    type: 'leave' | 'delete' | 'success' | 'error' | 'start' | 'notice';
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
  const mapRef = useRef<any>(null);

  // Tự động fetch đồ thị nhánh thực tế từ backend mỗi khi màn hình được focus
  useFocusEffect(
    useCallback(() => {
      let isMounted = true;
      const fetchBranches = async () => {
        if (!trip?.id) return;
        try {
          const graph = await tripService.getTripGraph(trip.id);
          if (!isMounted) return;

          if (graph && Array.isArray(graph.branches) && graph.branches.length > 0) {
            // Nhánh index 0 là tuyến chính
            const mainBranch = graph.branches[0];
            if (mainBranch) {
              let coords: [number, number][] = [];
              if (mainBranch.travels && mainBranch.travels.length > 0) {
                mainBranch.travels.forEach((t) => {
                  if (t?.polyline) {
                    coords.push(...decodePolyline(t.polyline));
                  }
                });
              } else if (mainBranch.stops && mainBranch.stops.length > 0) {
                mainBranch.stops.forEach((s) => {
                  if (Number.isFinite(s.lng) && Number.isFinite(s.lat)) {
                    coords.push([s.lng, s.lat]);
                  }
                });
              }
              if (coords.length > 0) {
                setMainRouteCoords(coords);
              }

              if (mainBranch.stops && mainBranch.stops.length > 0) {
                const wps: MapWaypoint[] = mainBranch.stops.map((s, idx) => ({
                  id: s.destinationId || String(idx),
                  name: s.name || (idx === 0 ? 'Điểm xuất phát' : idx === mainBranch.stops.length - 1 ? 'Điểm đến' : `Trạm ${idx + 1}`),
                  lat: s.lat,
                  lng: s.lng,
                  type: (idx === 0 ? 'start' : idx === mainBranch.stops.length - 1 ? 'end' : 'stop') as 'start' | 'stop' | 'end',
                }));
                setMainWaypoints(wps);
              }
            }

            // Các nhánh từ index 1 trở đi là nhánh phụ (lọc bỏ các nhánh rác không có điểm dừng)
            const subBranches = graph.branches.slice(1).filter((b) => {
              return (b.stops && b.stops.length >= 2) || (b.travels && b.travels.length > 0);
            });

            const formatted: TripBranch[] = subBranches
              .map((b, idx) => {
                const coords: [number, number][] = [];
                if (b.travels && b.travels.length > 0) {
                  b.travels.forEach((t) => {
                    if (t?.polyline) {
                      coords.push(...decodePolyline(t.polyline));
                    }
                  });
                } else if (b.stops && b.stops.length > 0) {
                  b.stops.forEach((s) => {
                    if (Number.isFinite(s.lng) && Number.isFinite(s.lat)) {
                      coords.push([s.lng, s.lat]);
                    }
                  });
                }

                const palColor = b.color || BRANCH_PALETTES[idx % BRANCH_PALETTES.length].hex;
                const assignedMembers = (trip.members || []).filter(
                  (m: any) => m.assignedBranchId === b.id
                );

                return {
                  id: b.id,
                  name: b.label || `Nhánh ${idx + 1}`,
                  purpose: b.description || (b as any).purpose || `Khám phá cung đường nhánh ${idx + 1}`,
                  color: palColor,
                  memberIds: assignedMembers.map((m: any) => m.userId || m.id),
                  coords,
                  splitFromDestinationId: b.splitFromDestinationId,
                  mergeToDestinationId: b.mergeToDestinationId,
                  stops: b.stops,
                };
              })
              .filter((b) => b.coords && b.coords.length >= 2);

            setBranches(formatted);
            runtimeTripBranchesCache.set(trip.id, formatted);
          } else {
            setBranches([]);
            runtimeTripBranchesCache.set(trip.id, []);
          }
        } catch {
          // Không gián đoạn màn hình khi graph chưa sẵn sàng
        }
      };

      fetchBranches();
      return () => {
        isMounted = false;
      };
    }, [trip?.id, trip?.members])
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
      setError('Thiếu mã định danh chuyến đi.');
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
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || 'Không thể tải thông tin chuyến đi.';
      setError(msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [tripId]);

  useEffect(() => {
    fetchTripDetail();
  }, [fetchTripDetail]);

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

  const isLeader = trip?.leaderId === currentUserId || trip?.myRole === 'leader';
  const isAdmin = trip?.myRole === 'admin';
  const isLeaderOrAdmin = isLeader || isAdmin;
  const isTripActive =
    trip?.status === 'ACTIVE' ||
    (trip?.status as string) === 'active' ||
    trip?.status === 'STAY' ||
    (trip?.status as string) === 'stay';
  const isTripCompleted = trip?.status === 'COMPLETED' || (trip?.status as string) === 'completed';

  // Tự động tải danh sách yêu cầu chờ duyệt để hiển thị chấm đỏ thông báo trên chuông
  useEffect(() => {
    if (isLeaderOrAdmin && tripId) {
      fetchJoinRequests();
    }
  }, [isLeaderOrAdmin, tripId, fetchJoinRequests]);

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
          tripType: trip.tripType,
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
    } catch (err: any) {
      Alert.alert('Lỗi', err?.response?.data?.message || 'Không thể cập nhật thông tin chuyến đi.');
    } finally {
      setIsSavingTrip(false);
    }
  };

  const handleUploadTripCover = async () => {
    if (!trip) return;
    setShowMenuModal(false);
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
        asset.mimeType || 'image/jpeg'
      );
      setTrip((prev) => (prev ? { ...prev, coverImage: url } : null));
      useTripStore.getState().fetchTrips();
      Alert.alert('Thành công', 'Đã cập nhật ảnh bìa chuyến đi!');
    } catch (err: any) {
      Alert.alert('Thông báo', err?.response?.data?.message || 'Không thể tải ảnh bìa lên lúc này.');
    } finally {
      setIsUploadingCover(false);
    }
  };

  const handleForkCurrentTrip = async () => {
    if (!trip) return;
    setShowMenuModal(false);
    try {
      setIsActionLoading(true);
      const forked = await tripService.forkTrip(trip.id, {
        name: `${trip.name} (Bản sao)`,
        note: trip.note,
        visibility: trip.isPublic,
      });
      await useTripStore.getState().fetchTrips();
      if (forked?.id) {
        navigation.replace('TripDetails', { tripId: forked.id });
      }
    } catch (err: any) {
      Alert.alert('Lỗi', err?.response?.data?.message || 'Không thể nhân bản chuyến đi này.');
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleRotateInviteCode = async () => {
    if (!trip) return;
    try {
      const newToken = await tripService.createOrRotateInviteLink(trip.id, true);
      if (newToken) {
        setTrip((prev) => (prev ? { ...prev, inviteCode: newToken } : null));
        Alert.alert('Đã làm mới mã mời', `Mã mời mới của chuyến đi: ${newToken}`);
      }
    } catch (err: any) {
      Alert.alert('Lỗi', err?.response?.data?.message || 'Không thể làm mới mã mời.');
    }
  };

  const handleOpenDraftInbox = async () => {
    if (!trip) return;
    setShowMenuModal(false);
    setShowDraftModal(true);
    setLoadingDrafts(true);
    try {
      const res = await tripService.getDraftDestinations(trip.id);
      setDraftDestinations(res.destinations || []);
    } catch {
      setDraftDestinations([]);
    } finally {
      setLoadingDrafts(false);
    }
  };

  const handleOpenNoticeModal = () => {
    setShowNoticeModal(true);
    fetchJoinRequests();
  };

  const handleRespondRequest = async (userId: string, action: 'accept' | 'reject') => {
    if (!tripId) return;
    try {
      await tripService.respondJoinRequest(tripId, userId, action);
      setJoinRequests((prev) => prev.filter((r) => r.userId !== userId));
      fetchTripDetail();
    } catch (err: any) {
      Alert.alert(
        'Lỗi xử lý yêu cầu',
        err?.response?.data?.message || 'Không thể phản hồi yêu cầu tham gia chuyến đi.'
      );
    }
  };

  const handleShare = async () => {
    if (!trip) return;
    try {
      const inviteMsg = trip.inviteCode
        ? `\nMã mời tham gia: ${trip.inviteCode}\nLink: road2d://join/${trip.inviteCode}`
        : '';
      await Share.share({
        message: `Tham gia chuyến đi "${trip.name}" trên Road2D cùng mình!${inviteMsg}`,
      });
    } catch { }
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

  // Tạo chuyến đi về: đảo ngược điểm đầu, điểm cuối, các trạm dừng thực tế từ mainWaypoints và clone thành viên
  const handleCreateReturnTrip = async () => {
    if (!trip) return;

    const rawWaypoints =
      mainWaypoints.length >= 2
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
        name: oldEnd.name || 'Điểm xuất phát mới',
        address: oldEnd.address || oldEnd.name || '',
        lat: oldEnd.lat,
        lng: oldEnd.lng,
      };

      // Điểm đến mới = điểm xuất phát cũ
      destDetail = {
        place_id: oldStart.place_id || oldStart.id || `dest_${trip.id}`,
        name: oldStart.name || 'Điểm đến mới',
        address: oldStart.address || oldStart.name || '',
        lat: oldStart.lat,
        lng: oldStart.lng,
      };

      // Đảo ngược thứ tự các trạm dừng ở giữa
      if (rawWaypoints.length > 2) {
        const intermediateStops = rawWaypoints.slice(1, -1);
        stopWaypoints = [...intermediateStops].reverse().map((w: any, idx: number) => ({
          place_id: w.place_id || w.id || `stop_${idx}`,
          name: w.name || `Trạm dừng ${idx + 1}`,
          address: w.address || w.name || '',
          lat: w.lat,
          lng: w.lng,
          stayMinutes: w.stayMinutes || 15,
        }));
      }
    } else {
      let origName = 'Điểm xuất phát';
      let destName = 'Điểm đến';
      if (trip.name && (trip.name.includes('→') || trip.name.includes('->') || trip.name.includes(' - '))) {
        const parts = trip.name.split(/→|->| - /);
        origName = parts[1]?.trim() || 'Điểm xuất phát';
        destName = parts[0]?.trim() || 'Điểm đến';
      }
      originDetail = {
        place_id: `origin_ret_${trip.id}`,
        name: origName,
        address: origName,
        lat: 10.8700,
        lng: 106.8031,
      };
      destDetail = {
        place_id: `dest_ret_${trip.id}`,
        name: destName,
        address: destName,
        lat: 10.7725,
        lng: 106.6980,
      };
    }

    const returnTripName = trip.name
      ? (trip.name.includes('→')
        ? trip.name.split('→').map((p) => p.trim()).reverse().join(' → ')
        : `${trip.name} (Chiều về)`)
      : 'Chuyến đi về';

    // Đánh dấu đã tạo chuyến đi về trong phiên chạy (RAM) để nút này ẩn đi
    if (trip?.id) {
      runtimeCreatedReturnTripIds.add(trip.id);
    }
    setHasReturnTrip(true);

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
    const existingActiveTrip = allTrips.find(
      (t) => (t.status === 'ACTIVE' || (t.status as string) === 'active' || (t.status as string) === 'STAY' || (t.status as string) === 'stay') && t.id !== trip.id
    );
    if (existingActiveTrip) {
      setConfirmModal({
        visible: true,
        type: 'error',
        title: 'Đang có chuyến đi hoạt động',
        message: `Bạn đang có chuyến đi "${existingActiveTrip.name}" đang diễn ra. Mỗi thời điểm chỉ được phép có 1 chuyến đi trực tiếp. Vui lòng hoàn thành chuyến đi hiện tại trước khi bắt đầu chuyến mới!`,
        confirmText: 'Đã hiểu',
      });
      return;
    }

    if (!isLeader) {
      setConfirmModal({
        visible: true,
        type: 'error',
        title: 'Quyền hạn hạn chế',
        message: 'Chỉ Trưởng đoàn mới có quyền xuất phát chuyến đi trước thời gian khởi hành!',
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
          await updateTripStatus(trip.id, 'ACTIVE');
          setTrip((prev) => (prev ? { ...prev, status: 'ACTIVE' } : null));
          setConfirmModal((prev) => ({ ...prev, visible: false }));
          navigation.navigate('LiveTracking', { tripId: trip.id });
        } catch (err: any) {
          setConfirmModal({
            visible: true,
            type: 'error',
            title: 'Lỗi',
            message: err?.response?.data?.message || 'Không thể cập nhật trạng thái xuất phát.',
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
            onConfirm: () => navigation.navigate('Home'),
          });
        } catch (err: any) {
          setConfirmModal({
            visible: true,
            type: 'error',
            title: 'Lỗi',
            message: err?.response?.data?.message || 'Không thể rời chuyến đi.',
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
      message: 'Hành động này sẽ xoá hoàn toàn chuyến đi khỏi hệ thống và không thể khôi phục. Bạn có chắc chắn muốn huỷ chuyến?',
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
            onConfirm: () => navigation.navigate('Home'),
          });
        } catch (err: any) {
          setConfirmModal({
            visible: true,
            type: 'error',
            title: 'Lỗi',
            message: err?.response?.data?.message || 'Không thể huỷ chuyến đi.',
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
      <SafeAreaView style={[styles.safeArea, { justifyContent: 'center', alignItems: 'center' }]}>
        <StatusBar barStyle="dark-content" backgroundColor={C.bg} />
        <ActivityIndicator size="large" color={C.primary} />
      </SafeAreaView>
    );
  }

  // ── Render Error State ────────────────────────────────────────────────────
  if (error && !trip) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <TouchableOpacity style={styles.headerBtn} onPress={() => navigation.goBack()}>
            <Feather name="arrow-left" size={24} color={C.heading} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Chi tiết chuyến đi</Text>
          <View style={{ width: 40 }} />
        </View>
        <View style={styles.centerBox}>
          <View style={styles.errorIconWrap}>
            <Ionicons name="alert-circle-outline" size={48} color={C.primary} />
          </View>
          <Text style={styles.errorTitle}>Không thể tải chuyến đi</Text>
          <Text style={styles.errorSub}>{error}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={fetchTripDetail}>
            <Ionicons name="refresh" size={16} color="#FFF" style={{ marginRight: 6 }} />
            <Text style={styles.retryBtnText}>Thử lại</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (!trip) return null;

  const qrPayload = `road2d://join/${trip.inviteCode || trip.id}`;
  const leaderMember = trip.members?.find((m) => m.role === 'LEADER' || (m.role as string) === 'leader');

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor={C.bg} />

      {/* Header Bar */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.headerBtn} onPress={() => navigation.goBack()}>
          <Feather name="arrow-left" size={24} color={C.heading} />
        </TouchableOpacity>

        {/* Tiêu đề căn trái nhẹ */}
        <Text style={styles.headerTitle} numberOfLines={1}>
          Chi tiết chuyến đi
        </Text>

        {/* Nhóm action bên phải: Chuông thông báo -> Share -> 3 chấm */}
        <View style={styles.headerRightActions}>
          {isLeaderOrAdmin && (
            <TouchableOpacity style={styles.headerActionBtn} onPress={handleOpenNoticeModal}>
              <Feather name="bell" size={20} color={C.heading} />
              {joinRequests.length > 0 && <View style={styles.bellBadgeDot} />}
            </TouchableOpacity>
          )}

          <TouchableOpacity style={styles.headerActionBtn} onPress={handleShare}>
            <Feather name="share-2" size={20} color={C.heading} />
          </TouchableOpacity>

          <TouchableOpacity style={styles.headerActionBtn} onPress={() => setShowMenuModal(true)}>
            <Feather name="more-vertical" size={20} color={C.heading} />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.container}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[C.primary]} />}
      >
        {/* Cover / Hero Card */}
        <View style={styles.heroCard}>
          <Image
            source={{
              uri:
                trip.coverImage ||
                'https://images.unsplash.com/photo-1506197603052-3cc9c3a201bd?q=80&w=800',
            }}
            style={styles.heroImage}
          />
          <View style={styles.heroOverlay} />

          {/* Badges on top */}
          <View style={styles.heroBadgeRow}>
            <View>
              {isTripActive ? (
                <View style={[styles.statusBadge, { backgroundColor: C.success }]}>
                  <View style={styles.statusDot} />
                  <Text style={styles.statusBadgeText}>ĐANG DIỄN RA</Text>
                </View>
              ) : trip.status === 'COMPLETED' ? (
                <View style={[styles.statusBadge, { backgroundColor: '#5D3A29' }]}>
                  <Text style={styles.statusBadgeText}>ĐÃ HOÀN THÀNH</Text>
                </View>
              ) : trip.status === 'LOCKED' || (trip.status as string) === 'locked' ? (
                <View style={[styles.statusBadge, { backgroundColor: '#795548' }]}>
                  <View style={styles.statusDot} />
                  <Text style={styles.statusBadgeText}>ĐÃ CHỐT ĐOÀN</Text>
                </View>
              ) : null}
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              {/* Số ngày ở lại (nằm bên trái Hạng Bronze) */}
              {trip.durationDays && trip.durationDays > 0 ? (
                <View style={styles.durationBadge}>
                  <Text style={styles.durationBadgeText}>
                    {trip.durationDays === 1 ? '1 NGÀY' : `${trip.durationDays}N${trip.durationDays - 1}Đ`}
                  </Text>
                </View>
              ) : null}

              {trip.tripType && (
                <View style={styles.tierBadge}>
                  <Text style={styles.tierBadgeText}>HẠNG {trip.tripType.toUpperCase()}</Text>
                </View>
              )}
            </View>
          </View>

          {/* Hero Bottom Info */}
          <View style={styles.heroBottomInfo}>
            <Text style={styles.heroTitle}>{trip.name}</Text>
            <View style={styles.heroMetaRow}>
              <View style={styles.heroMetaItem}>
                <Feather name={trip.isPublic ? 'globe' : 'lock'} size={12} color="#FFF" />
                <Text style={styles.heroMetaText}>{trip.isPublic ? 'Công khai' : 'Riêng tư'}</Text>
              </View>
              <Text style={styles.heroMetaDot}>•</Text>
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
            <MaterialCommunityIcons name="map-marker-distance" size={20} color={C.primary} />
            <Text style={styles.metricVal}>{trip.distanceKm > 0 ? trip.distanceKm : 15} km</Text>
            <Text style={styles.metricLbl}>Quãng đường</Text>
          </View>

          <View style={styles.metricDivider} />

          {/* Thời gian */}
          <View style={styles.metricItem}>
            <Feather name="calendar" size={18} color={C.primary} />
            <Text style={styles.metricVal} numberOfLines={1} adjustsFontSizeToFit>
              {formatTripDate(trip.startAt).includes(',')
                ? formatTripDate(trip.startAt).split(',')[1]?.trim()
                : formatTripDate(trip.startAt)}
            </Text>
            <Text style={styles.metricLbl}>Khởi hành</Text>
          </View>

          <View style={styles.metricDivider} />

          {/* Thành viên */}
          <View style={styles.metricItem}>
            <Feather name="users" size={18} color={C.primary} />
            <Text style={styles.metricVal}>
              {trip.members?.length ?? trip.currentMembers ?? 1}/{trip.maxMembers}
            </Text>
            <Text style={styles.metricLbl}>Thành viên</Text>
          </View>

          <View style={styles.metricDivider} />

          {/* Phương tiện */}
          <View style={styles.metricItem}>
            <MaterialCommunityIcons name="motorbike" size={20} color={C.primary} />
            <Text style={styles.metricVal}>{trip.vehicle || 'Xe máy'}</Text>
            <Text style={styles.metricLbl}>Phương tiện</Text>
          </View>
        </View>

        {/* Mã mời & Mã QR tham gia */}
        {trip.inviteCode ? (
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <View style={styles.sectionHeaderLeft}>
                {/* ĐÃ XOÁ HOÀN TOÀN ICON QR BÊN CẠNH "MÃ THAM GIA CHUYẾN ĐI" */}
                <Text style={styles.sectionTitleNoIcon} numberOfLines={1}>
                  MÃ THAM GIA CHUYẾN ĐI
                </Text>
              </View>
              {/* Nút Xem QR nhỏ gọn, không bị co ép chữ */}
              <TouchableOpacity
                style={styles.qrMiniBtn}
                onPress={() => setShowQrModal(true)}
                activeOpacity={0.8}
              >
                <MaterialCommunityIcons name="qrcode" size={14} color={C.primary} />
                <Text style={styles.qrMiniBtnText}>Xem QR</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.inviteBoxRow}>
              <View style={styles.inviteCodeWrap}>
                <Text style={styles.inviteCodeLabel}>MÃ MỜI</Text>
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
                    <Feather name="copy" size={13} color={C.primary} style={{ marginRight: 6 }} />
                    <Text style={styles.copyPillText}>Sao chép</Text>
                  </TouchableOpacity>
                  {isLeaderOrAdmin && (
                    <TouchableOpacity
                      style={styles.copyPill}
                      activeOpacity={0.7}
                      onPress={handleRotateInviteCode}
                    >
                      <Feather name="refresh-cw" size={12} color={C.primary} style={{ marginRight: 4 }} />
                      <Text style={styles.copyPillText}>Đổi mã</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>

              <TouchableOpacity style={styles.qrThumbWrap} onPress={() => setShowQrModal(true)}>
                <QRCode value={qrPayload} size={86} color={C.heading} backgroundColor="#FFF" />
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {/* Thông tin chuyến đi */}
        <View style={styles.sectionCard}>
          <View style={[styles.sectionHeaderLeft, { marginBottom: 4 }]}>
            <Text style={styles.sectionTitleNoIcon}>THÔNG TIN HÀNH TRÌNH</Text>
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
                  {isLeader ? 'Trưởng đoàn' : trip.myRole === 'admin' ? 'Quản trị viên' : 'Thành viên'}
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
                ĐA NHÁNH HÀNH TRÌNH {branches.length > 0 ? `(${branches.length})` : ''}
              </Text>
            </View>
          </View>

          {/* Bản đồ đa nhánh: chỉ hiển thị khi đã có ít nhất 1 nhánh rẽ */}
          {branches.length > 0 && (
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
                        : [106.8016, 10.8775]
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
                variant="brown"
              />
              <View style={styles.branchMapOverlayTag}>
                <MaterialCommunityIcons name="routes" size={13} color="#FFF" style={{ marginRight: 4 }} />
                <Text style={styles.branchMapOverlayTagText}>Bản đồ đa nhánh</Text>
              </View>
            </View>
          )}

          {/* Danh sách các nhánh rẽ */}
          {branches.length === 0 ? (
            <View style={styles.emptyBranchBox}>
              <MaterialCommunityIcons name="source-branch" size={32} color={C.border} />
              <Text style={styles.emptyBranchText}>Chưa có nhánh rẽ nào được thiết lập.</Text>
              <Text style={styles.emptyBranchSubText}>
                Thêm đa nhánh để phân công các nhóm thành viên thực hiện mục đích khác nhau trên cung đường.
              </Text>
            </View>
          ) : (
            <View style={styles.branchListContainer}>
              {branches.map((b, idx) => {
                const assignedMembers = (trip.members || []).filter((m) =>
                  b.memberIds.includes(m.userId || (m as any).id)
                );
                return (
                  <View key={b.id || idx} style={styles.branchCardItem}>
                    <View style={styles.branchCardHeader}>
                      <View style={styles.branchCardHeaderLeft}>
                        <View style={[styles.branchColorIndicator, { backgroundColor: b.color }]} />
                        <Text style={styles.branchCardTitle} numberOfLines={1}>
                          {b.name}
                        </Text>
                      </View>
                      <View style={styles.branchCardHeaderActions}>
                        <TouchableOpacity
                          style={styles.branchMiniActionBtn}
                          onPress={() => handleFocusBranch(b)}
                          activeOpacity={0.7}
                        >
                          <Ionicons name="eye-outline" size={16} color={C.primary} />
                        </TouchableOpacity>
                      </View>
                    </View>

                    <View style={styles.branchPurposeBox}>
                      <View style={styles.branchPurposeHeaderRow}>
                        <Ionicons name="flag-outline" size={13} color={b.color} style={{ marginRight: 4 }} />
                        <Text style={styles.branchPurposeLabel}>Mục đích:</Text>
                      </View>
                      <Text style={styles.branchPurposeText}>{b.purpose}</Text>
                    </View>

                    <View style={styles.branchFooterRow}>
                      <View style={styles.branchColorBadgePill}>
                        <View style={[styles.branchColorDot, { backgroundColor: b.color }]} />
                        <Text style={styles.branchColorBadgeText}>
                          {BRANCH_COLOR_PALETTE.find((c) => c.color.toLowerCase() === b.color.toLowerCase())?.label || b.color}
                        </Text>
                      </View>

                      <View style={styles.branchMemberSummaryWrap}>
                        <Feather name="users" size={13} color={C.sub} style={{ marginRight: 4 }} />
                        <Text style={styles.branchMemberSummaryText}>
                          {assignedMembers.length} thành viên
                        </Text>
                        <View style={styles.branchAvatarCluster}>
                          {assignedMembers.slice(0, 3).map((m, mIdx) => (
                            <Image
                              key={m.userId || mIdx}
                              source={{
                                uri:
                                  m.avatar ||
                                  `https://ui-avatars.com/api/?name=${encodeURIComponent(m.name)}&background=CD853F&color=fff`,
                              }}
                              style={[
                                styles.branchMiniAvatar,
                                { marginLeft: mIdx > 0 ? -8 : 0 },
                              ]}
                            />
                          ))}
                        </View>
                      </View>
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {/* Button Dài Thêm Đa Nhánh (Chỉ cho phép Trưởng đoàn khi chuyến đi đang ở trạng thái PLANNING) */}
          {isLeader && !isTripActive && !isTripCompleted && (
            <TouchableOpacity
              style={styles.addBranchFullBtn}
              onPress={() => navigation.navigate('CreateBranch', { tripId: trip.id })}
              activeOpacity={0.85}
            >
              <MaterialCommunityIcons name="source-branch" size={20} color="#FFF" style={{ marginRight: 8 }} />
              <Text style={styles.addBranchFullBtnText}>Thiết lập đa nhánh hành trình</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Thành viên: Hiện số lượng, nút Tất cả thành viên & nút Nhắn tin đoàn nhanh */}
        <View style={styles.sectionCard}>
          <View style={[styles.sectionHeader, { marginBottom: 10 }]}>
            <View style={styles.sectionHeaderLeft}>
              <Text style={styles.sectionTitleNoIcon}>
                THÀNH VIÊN ({trip.members?.length ?? trip.currentMembers ?? 1}/{trip.maxMembers})
              </Text>
            </View>
            <TouchableOpacity
              style={styles.rosterMiniBtn}
              onPress={() => navigation.navigate('TeamRoster', { tripId: trip.id })}
              activeOpacity={0.8}
            >
              <Text style={styles.rosterMiniBtnText}>Tất cả thành viên</Text>
              <Feather name="chevron-right" size={12} color={C.primary} />
            </TouchableOpacity>
          </View>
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
            onPress={() =>
              navigation.navigate('Conversation', {
                chatId: trip.id,
                chatName: trip.name,
                isDirect: false,
                memberCount: trip.members?.length || 3,
              })
            }
            activeOpacity={0.8}
          >
            <Ionicons name="chatbubbles-outline" size={16} color={C.primary} />
            <Text style={[styles.rosterMiniBtnText, { fontSize: 13 }]}>
              Mở phòng trò chuyện của đoàn
            </Text>
          </TouchableOpacity>
        </View>

        <View style={{ height: 100 }} />
      </ScrollView>

      {/* Bottom Sticky Action Bar */}
      <View style={styles.bottomBar}>
        {isTripCompleted ? (
          hasReturnTrip ? (
            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: C.sub }]}
              onPress={handleStartImmediately}
            >
              <MaterialCommunityIcons
                name="check-circle-outline"
                size={20}
                color="#FFF"
                style={{ marginRight: 8 }}
              />
              <Text style={styles.primaryBtnText}>Hành trình đã kết thúc</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ width: '100%', gap: 8 }}>
              <TouchableOpacity
                style={[styles.primaryBtn, { backgroundColor: C.primary }]}
                onPress={handleCreateReturnTrip}
                activeOpacity={0.85}
              >
                <Ionicons
                  name="swap-horizontal"
                  size={20}
                  color="#FFF"
                  style={{ marginRight: 8 }}
                />
                <Text style={styles.primaryBtnText}>Tạo chuyến đi về</Text>
              </TouchableOpacity>
            </View>
          )
        ) : (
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
            <Text style={styles.primaryBtnText}>
              {isTripActive ? 'Vào theo dõi hành trình' : 'Xuất phát ngay'}
            </Text>
          </TouchableOpacity>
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

            {isLeaderOrAdmin && !isTripCompleted && (
              <TouchableOpacity style={styles.menuModalItem} onPress={handleOpenEditTripModal}>
                <Feather name="edit-3" size={18} color={C.heading} style={{ marginRight: 12 }} />
                <Text style={styles.menuModalItemText}>Chỉnh sửa thông tin chuyến đi</Text>
              </TouchableOpacity>
            )}

            {isLeaderOrAdmin && (
              <TouchableOpacity style={styles.menuModalItem} onPress={handleUploadTripCover}>
                <Feather name="image" size={18} color={C.heading} style={{ marginRight: 12 }} />
                <Text style={styles.menuModalItemText}>
                  {isUploadingCover ? 'Đang tải ảnh bìa...' : 'Đổi ảnh bìa chuyến đi'}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity style={styles.menuModalItem} onPress={handleOpenDraftInbox}>
              <Feather name="bookmark" size={18} color={C.heading} style={{ marginRight: 12 }} />
              <Text style={styles.menuModalItemText}>Danh sách điểm đến nháp (Draft)</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.menuModalItem} onPress={handleForkCurrentTrip}>
              <Feather name="copy" size={18} color={C.heading} style={{ marginRight: 12 }} />
              <Text style={styles.menuModalItemText}>Nhân bản chuyến đi này (Fork)</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.menuModalItem} onPress={triggerLeaveConfirm}>
              <Feather name="log-out" size={18} color={C.danger} style={{ marginRight: 12 }} />
              <Text style={[styles.menuModalItemText, { color: C.danger }]}>Rời chuyến đi</Text>
            </TouchableOpacity>

            {isLeader && (
              <TouchableOpacity style={styles.menuModalItem} onPress={triggerDeleteConfirm}>
                <Feather name="trash-2" size={18} color={C.danger} style={{ marginRight: 12 }} />
                <Text style={[styles.menuModalItemText, { color: C.danger }]}>Huỷ chuyến đi (Trưởng đoàn)</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[styles.menuModalItem, { borderBottomWidth: 0, marginTop: 4 }]}
              onPress={() => setShowMenuModal(false)}
            >
              <Ionicons name="close" size={18} color={C.sub} style={{ marginRight: 12 }} />
              <Text style={[styles.menuModalItemText, { color: C.sub }]}>Đóng</Text>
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
          <View style={styles.noticeModalBox}>
            <View style={styles.noticeModalHeader}>
              <Text style={styles.noticeModalTitle}>Chỉnh sửa chuyến đi</Text>
              <TouchableOpacity onPress={() => setShowEditTripModal(false)}>
                <Ionicons name="close" size={22} color={C.sub} />
              </TouchableOpacity>
            </View>

            <Text style={{ fontSize: 13, fontWeight: '700', color: C.heading, marginBottom: 6 }}>
              Tên chuyến đi
            </Text>
            <TextInput
              style={{
                backgroundColor: '#FAF5EE',
                borderRadius: 12,
                borderWidth: 1,
                borderColor: C.border,
                paddingHorizontal: 14,
                paddingVertical: 10,
                fontSize: 14,
                color: C.text,
                marginBottom: 12,
              }}
              value={editTripName}
              onChangeText={setEditTripName}
              placeholder="Nhập tên chuyến đi"
              placeholderTextColor="#A0938C"
            />

            <Text style={{ fontSize: 13, fontWeight: '700', color: C.heading, marginBottom: 6 }}>
              Ghi chú từ Trưởng đoàn
            </Text>
            <TextInput
              style={{
                backgroundColor: '#FAF5EE',
                borderRadius: 12,
                borderWidth: 1,
                borderColor: C.border,
                paddingHorizontal: 14,
                paddingVertical: 10,
                fontSize: 14,
                color: C.text,
                height: 80,
                textAlignVertical: 'top',
                marginBottom: 12,
              }}
              multiline
              value={editTripNote}
              onChangeText={setEditTripNote}
              placeholder="Nhập ghi chú cho đoàn..."
              placeholderTextColor="#A0938C"
            />

            <TouchableOpacity
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingVertical: 10,
                marginBottom: 14,
              }}
              onPress={() => setEditTripPublic((v) => !v)}
            >
              <Text style={{ fontSize: 14, fontWeight: '600', color: C.heading }}>
                Chế độ hiển thị: {editTripPublic ? 'Công khai' : 'Riêng tư'}
              </Text>
              <Ionicons
                name={editTripPublic ? 'globe-outline' : 'lock-closed-outline'}
                size={20}
                color={C.primary}
              />
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.customModalPrimaryBtn,
                { backgroundColor: C.primary },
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
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── Modal Kho Điểm đến Nháp (GET /v1/trips/:tripId/draft) ──────────── */}
      <Modal
        visible={showDraftModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDraftModal(false)}
      >
        <View style={styles.customModalOverlay}>
          <View style={styles.noticeModalBox}>
            <View style={styles.noticeModalHeader}>
              <Text style={styles.noticeModalTitle}>Điểm đến nháp ({draftDestinations.length})</Text>
              <TouchableOpacity onPress={() => setShowDraftModal(false)}>
                <Ionicons name="close" size={22} color={C.sub} />
              </TouchableOpacity>
            </View>
            {loadingDrafts ? (
              <View style={{ paddingVertical: 24, alignItems: 'center' }}>
                <ActivityIndicator size="small" color={C.primary} />
              </View>
            ) : draftDestinations.length === 0 ? (
              <View style={{ paddingVertical: 24, alignItems: 'center' }}>
                <Text style={styles.emptyNoticeTitle}>Chưa có địa điểm nháp</Text>
                <Text style={styles.emptyNoticeSub}>
                  Các địa điểm bạn tìm kiếm và lưu tạm trong quá trình lên kế hoạch sẽ xuất hiện tại đây.
                </Text>
              </View>
            ) : (
              <ScrollView style={{ maxHeight: 300 }}>
                {draftDestinations.map((d, idx) => (
                  <View key={d.id || d.destinationId || idx} style={styles.requestItemRow}>
                    <Ionicons name="location-outline" size={18} color={C.primary} style={{ marginRight: 8 }} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.requestItemName}>{d.name || `Điểm nháp ${idx + 1}`}</Text>
                      {d.lat && d.lng ? (
                        <Text style={styles.requestItemSub}>
                          Toạ độ: {Number(d.lat).toFixed(4)}, {Number(d.lng).toFixed(4)}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      {/* ── Modal Chuông Thông Báo: Duyệt thành viên & Yêu cầu tham gia ──── */}
      <Modal visible={showNoticeModal} transparent animationType="fade" onRequestClose={() => setShowNoticeModal(false)}>
        <View style={styles.customModalOverlay}>
          <View style={styles.noticeModalBox}>
            <View style={styles.noticeModalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Feather name="bell" size={20} color={C.primary} style={{ marginRight: 8 }} />
                <Text style={styles.noticeModalTitle}>Yêu cầu & Thông báo</Text>
              </View>
              <TouchableOpacity onPress={() => setShowNoticeModal(false)}>
                <Ionicons name="close" size={22} color={C.sub} />
              </TouchableOpacity>
            </View>

            {loadingRequests ? (
              <View style={{ paddingVertical: 30, alignItems: 'center' }}>
                <ActivityIndicator size="small" color={C.primary} />
                <Text style={{ marginTop: 8, fontSize: 13, color: C.sub }}>Đang tải yêu cầu...</Text>
              </View>
            ) : joinRequests.length === 0 ? (
              <View style={{ paddingVertical: 32, alignItems: 'center' }}>
                <View style={styles.emptyNoticeIconWrap}>
                  <Ionicons name="notifications-outline" size={36} color={C.primary} />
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
                    <View style={{ flex: 1, marginRight: 10 }}>
                      <Text style={styles.requestItemName}>{req.nickname || req.username || 'Thành viên'}</Text>
                      <Text style={styles.requestItemSub}>Yêu cầu tham gia đoàn</Text>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <TouchableOpacity
                        style={styles.requestApproveBtn}
                        onPress={() => handleRespondRequest(req.userId, 'accept')}
                      >
                        <Text style={styles.requestApproveBtnText}>Duyệt</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.requestRejectBtn}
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
      </Modal>

      {/* ── Modal Cảnh Báo Custom (ScanQR Style) ─────────────────────────── */}
      <Modal
        visible={confirmModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmModal((prev) => ({ ...prev, visible: false }))}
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
                <Ionicons name="navigate-circle-outline" size={44} color={C.primary} />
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
                      ? C.danger
                      : confirmModal.type === 'success'
                        ? C.success
                        : C.primary
                  }
                />
              )}
            </View>

            <Text style={styles.customModalTitle}>{confirmModal.title}</Text>
            <Text style={styles.customModalMessage}>{confirmModal.message}</Text>

            <View style={styles.customModalButtonColumn}>
              <TouchableOpacity
                style={[
                  styles.customModalPrimaryBtn,
                  confirmModal.type === 'leave' || confirmModal.type === 'delete' || confirmModal.type === 'error'
                    ? { backgroundColor: C.danger }
                    : { backgroundColor: C.primary },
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
              <Ionicons name="close" size={24} color={C.sub} />
            </TouchableOpacity>

            <Text style={styles.modalTitle}>Mã QR Chuyến Đi</Text>
            <Text style={styles.modalSub} numberOfLines={2}>
              {trip.name}
            </Text>

            <View style={styles.modalQrWrap}>
              <QRCode value={qrPayload} size={220} color={C.heading} backgroundColor="#FFF" />
            </View>

            <View style={styles.modalCodePill}>
              <Text style={styles.modalCodeLabel}>MÃ MỜI:</Text>
              <Text style={styles.modalCodeValue}>{trip.inviteCode || trip.id}</Text>
            </View>

            <Text style={styles.modalNote}>Bạn bè mở camera quét mã QR này từ Road2D để tham gia ngay</Text>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: C.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: C.bg,
    borderBottomWidth: 1,
    borderBottomColor: C.borderLight,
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
    color: C.heading,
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
    backgroundColor: C.danger,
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
    color: C.heading,
    marginBottom: 8,
  },
  errorSub: {
    fontSize: 14,
    color: C.sub,
    textAlign: 'center',
    marginBottom: 20,
    lineHeight: 20,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.primary,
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
    borderColor: C.border,
  },
  heroImage: {
    ...StyleSheet.absoluteFill,
  },
  heroOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.42)',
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
    marginRight: 6,
  },
  durationBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFF',
    letterSpacing: 0.5,
  },
  tierBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.4)',
  },
  tierBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFF',
    letterSpacing: 0.5,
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
  heroMetaDot: {
    color: '#FFF',
    marginHorizontal: 8,
    fontSize: 12,
  },

  // Metric Strip
  metricCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.card,
    borderRadius: 18,
    paddingVertical: 16,
    paddingHorizontal: 8,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: C.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  metricItem: {
    flex: 1,
    alignItems: 'center',
  },
  metricVal: {
    fontSize: 12,
    fontWeight: '800',
    color: C.heading,
    marginTop: 6,
    marginBottom: 2,
    textAlign: 'center',
  },
  metricLbl: {
    fontSize: 11,
    color: C.sub,
    fontWeight: '500',
  },
  metricDivider: {
    width: 1,
    height: 36,
    backgroundColor: C.borderLight,
  },

  // Section Cards
  sectionCard: {
    backgroundColor: C.card,
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 15,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: C.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.03,
    shadowRadius: 5,
    elevation: 1,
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
  sectionTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: C.heading,
    marginLeft: 8,
    letterSpacing: 0.5,
  },
  sectionTitleNoIcon: {
    fontSize: 13,
    fontWeight: '800',
    color: C.heading,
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
    borderColor: C.borderLight,
    flexShrink: 0,
  },
  qrMiniBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: C.primary,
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
    borderColor: C.borderLight,
    flexShrink: 0,
  },
  rosterMiniBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: C.primary,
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
    color: C.sub,
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  inviteCodeText: {
    fontSize: 16,
    fontWeight: '800',
    color: C.primary,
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
    borderColor: C.border,
    flexShrink: 0,
  },
  copyPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: C.primary,
  },
  qrThumbWrap: {
    padding: 8,
    backgroundColor: '#FFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.borderLight,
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
    borderBottomColor: C.borderLight,
  },
  infoLabel: {
    fontSize: 13,
    color: C.sub,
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
    color: C.heading,
    textAlign: 'right',
  },
  rolePill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: '#FAF5EE',
    borderWidth: 1,
    borderColor: C.borderLight,
    alignSelf: 'flex-end',
  },
  rolePillText: {
    fontSize: 12,
    fontWeight: '700',
    color: C.sub,
  },
  leaderRolePill: {
    backgroundColor: '#FDF0E6',
    borderColor: C.primary,
  },
  leaderRolePillText: {
    color: C.primary,
  },

  // Note Box
  noteBox: {
    marginTop: 14,
    backgroundColor: '#FAF5EE',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.borderLight,
  },
  noteTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: C.heading,
    marginBottom: 4,
  },
  noteContent: {
    fontSize: 13,
    color: C.text,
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
    borderTopColor: C.borderLight,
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
    backgroundColor: C.primary,
    paddingVertical: 14,
    borderRadius: 14,
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFF',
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
    backgroundColor: C.card,
    borderRadius: 24,
    paddingVertical: 26,
    paddingHorizontal: 22,
    alignItems: 'center',
    width: '100%',
    maxWidth: 340,
    borderWidth: 1,
    borderColor: C.border,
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
    color: C.heading,
    textAlign: 'center',
    marginBottom: 8,
  },
  customModalMessage: {
    fontSize: 14.5,
    color: C.sub,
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
    color: C.heading,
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
    color: C.heading,
    marginBottom: 14,
  },
  menuModalItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.borderLight,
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
    borderColor: C.border,
  },
  noticeModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.borderLight,
  },
  noticeModalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: C.heading,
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
    color: C.heading,
    marginBottom: 4,
  },
  emptyNoticeSub: {
    fontSize: 13,
    color: C.sub,
    textAlign: 'center',
    lineHeight: 18,
    paddingHorizontal: 12,
  },
  requestItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.borderLight,
  },
  requestItemName: {
    fontSize: 14,
    fontWeight: '700',
    color: C.heading,
  },
  requestItemSub: {
    fontSize: 12,
    color: C.sub,
    marginTop: 2,
  },
  requestApproveBtn: {
    backgroundColor: C.primary,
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
    color: C.heading,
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
    borderColor: C.border,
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
    color: C.heading,
    marginBottom: 4,
  },
  modalSub: {
    fontSize: 13,
    color: C.sub,
    textAlign: 'center',
    marginBottom: 20,
    paddingHorizontal: 20,
  },
  modalQrWrap: {
    padding: 16,
    backgroundColor: '#FFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.borderLight,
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
    borderColor: C.border,
    marginBottom: 12,
  },
  modalCodeLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: C.sub,
    marginRight: 6,
  },
  modalCodeValue: {
    fontSize: 14,
    fontWeight: '900',
    color: C.primary,
    letterSpacing: 1,
  },
  modalNote: {
    fontSize: 12,
    color: C.sub,
    textAlign: 'center',
    lineHeight: 16,
  },

  // ── Đa Nhánh Hành Trình Styles ──
  branchMapWrap: {
    height: 200,
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
    marginBottom: 14,
    borderWidth: 1,
    borderColor: C.border,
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
    color: C.heading,
    marginTop: 8,
    marginBottom: 4,
  },
  emptyBranchSubText: {
    fontSize: 12,
    color: C.sub,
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
    borderColor: C.borderLight,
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
    color: C.heading,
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
    borderColor: C.borderLight,
  },
  branchPurposeBox: {
    backgroundColor: '#FFF',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: C.borderLight,
  },
  branchPurposeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 3,
  },
  branchPurposeLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: C.sub,
  },
  branchPurposeText: {
    fontSize: 12.5,
    color: C.text,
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
    borderColor: C.borderLight,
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
    color: C.heading,
  },
  branchMemberSummaryWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  branchMemberSummaryText: {
    fontSize: 11,
    color: C.sub,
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
    backgroundColor: C.primary,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 14,
    shadowColor: C.primary,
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
});

export default TripDetailsScreen;
