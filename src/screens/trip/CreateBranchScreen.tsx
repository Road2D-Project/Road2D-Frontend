import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Alert,
  StatusBar,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons, Feather } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { CreateBranchRouteProp, CreateBranchScreenNavigationProp } from '../../types/navigation';
import tripService, {
  TripDetailResponse,
  BackendStopResponse,
  assignUnassignedMembersToBranch,
  partitionTripGraphBranches,
} from '../../services/api/tripService';
import planningService from '../../services/api/planningService';
import { isInvalidGoongPlaceId, isLeaderRole, isSameId } from '../../utils/idUtils';
import { goongMapService, PlacePrediction, decodePolyline } from '../../services/api/goongMapService';
import {
  runtimeTripBranchesCache,
  getCachedPolylineCoords,
  setCachedPolylineCoords,
} from '../../services/storage/runtimeCache';
import { SharedGoongMap, MapWaypoint, MapBranchRoute } from '../../components/map/SharedGoongMap';
import { LoadingScreen } from '../../components/common/LoadingScreen';
import { EmptyState } from '../../components/common/EmptyState';
import { Avatar } from '../../components/ui/Avatar';
import type { Trip } from '../../types';
import { getTripErrorMessage, showTripErrorAlert } from '../../utils/tripError';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';
import { colors } from '../../theme/colors';
import { showToast } from '../../store/useToastStore';

const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;

// Bảng màu đại diện nhánh chuẩn theo UI_GUIDELINES
export const BRANCH_PALETTES = [
  { id: 'teal', label: 'Xanh ngọc', hex: '#00BCD4' },
  { id: 'purple', label: 'Tím pastel', hex: '#9C27B0' },
  { id: 'amber', label: 'Vàng cam', hex: '#FF9800' },
  { id: 'rose', label: 'Hồng sen', hex: '#E91E63' },
  { id: 'blue', label: 'Xanh biển', hex: '#2196F3' },
  { id: 'green', label: 'Xanh lá', hex: '#4CAF50' },
  { id: 'brown', label: 'Nâu đồng', hex: '#8D6E63' },
  { id: 'gold', label: 'Vàng hoàng yến', hex: '#FBC02D' },
];

export interface BranchStopPoint {
  place_id: string;
  destinationId?: string;
  name: string;
  address?: string;
  lat: number;
  lng: number;
}

export interface ConfiguredBranch {
  id: string;
  name: string;
  purpose: string;
  color: string;
  splitStopId: string;
  destination: BranchStopPoint;
  branchStops: BranchStopPoint[];
  mergeStopId: string;
  openTail: boolean;
  memberIds: string[];
  routeCoords?: [number, number][];
}

export default function CreateBranchScreen() {
  const navigation = useNavigation<CreateBranchScreenNavigationProp>();
  const route = useRoute<CreateBranchRouteProp>();
  const { tripId } = route.params;

  // Dữ liệu từ Backend
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [trip, setTrip] = useState<Trip | null>(null);
  const [tripGraph, setTripGraph] = useState<TripDetailResponse | null>(null);
  const [tripMembers, setTripMembers] = useState<any[]>([]);
  const initialBranchCountRef = useRef(0);

  // Danh sách các nhánh đã cấu hình trong phiên làm việc
  const [savedBranches, setSavedBranches] = useState<ConfiguredBranch[]>([]);

  // Form State cho nhánh đang chỉnh sửa
  const [editingBranchId, setEditingBranchId] = useState<string | null>(null);
  const [splitStopId, setSplitStopId] = useState<string>('');
  const [isOpenTail, setIsOpenTail] = useState<boolean>(false);
  const [mergeStopId, setMergeStopId] = useState<string>('');

  // Tìm kiếm địa điểm Goong cho các điểm dừng của nhánh
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [placeSearchError, setPlaceSearchError] = useState<string | null>(null);
  const [predictions, setPredictions] = useState<PlacePrediction[]>([]);
  const [draftBranchStops, setDraftBranchStops] = useState<BranchStopPoint[]>([]);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchReqSeqRef = useRef(0);

  // Thông tin nhánh & Màu sắc
  const [branchName, setBranchName] = useState('');
  const [branchPurpose, setBranchPurpose] = useState('');
  const [selectedColor, setSelectedColor] = useState<string>(BRANCH_PALETTES[0].hex);
  const [colorDropdownOpen, setColorDropdownOpen] = useState(false);

  // Phân công thành viên
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [memberDropdownOpen, setMemberDropdownOpen] = useState(false);

  // Toạ độ route xem trước của nhánh đang thiết lập
  const [activeBranchRouteCoords, setActiveBranchRouteCoords] = useState<[number, number][]>([]);
  const previewSeqRef = useRef(0);

  // Trạng thái submit
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSavingRef = useRef(false);
  const { isKeyboardVisible } = useKeyboardHeight();

  // Fetch dữ liệu Trip Graph & Members từ Backend (không fail-fast nếu /members bị lỗi R2 503)
  const fetchData = useCallback(async (isActiveRef?: { active: boolean }) => {
    try {
      setLoading(true);
      setLoadError(null);
      const [tripRes, graphRes] = await Promise.allSettled([
        tripService.getTripById(tripId),
        tripService.getTripGraph(tripId),
      ]);
      if (isActiveRef && !isActiveRef.active) return;

      const tripData = tripRes.status === 'fulfilled' ? tripRes.value : null;
      if (graphRes.status === 'rejected') {
        setLoadError(
          getTripErrorMessage(graphRes.reason, 'Không thể tải lộ trình. Vui lòng thử lại.')
        );
        setTrip(tripData || null);
        return;
      }

      const graph = graphRes.value;
      let resolvedMembers = Array.isArray(tripData?.members) ? tripData.members : [];
      if (resolvedMembers.length === 0) {
        resolvedMembers = await tripService.getTripMembers(tripId).catch(() => []);
        if (isActiveRef && !isActiveRef.active) return;
      }

      setTrip(tripData || null);
      setTripMembers(resolvedMembers);

      let currentGraph = graph;
      let partitioned = partitionTripGraphBranches(currentGraph?.branches);
      let mainBranch = partitioned.mainBranch;
      let stops = mainBranch?.stops || [];

      // Chỉ auto-init khi trip THẬT SỰ chưa có route chính VÀ chưa có nhánh phụ nào
      if (stops.length < 2 && partitioned.subBranches.length === 0) {
        let seedPoints: Array<{ name?: string; lat?: number; lng?: number; place_id?: string; id?: string }> = [];
        if (tripData?.waypoints && tripData.waypoints.length >= 2) {
          seedPoints = tripData.waypoints;
        } else if (tripData?.name && /\s\u2192\s|\s-\s/.test(tripData.name)) {
          const parts = tripData.name.split(/\s\u2192\s|\s-\s/).map((p: string) => p.trim());
          if (parts.length >= 2) {
            seedPoints = parts.map((name: string) => ({ name }));
          }
        }

        if (seedPoints.length >= 2) {
          try {
            const destIds: string[] = [];
            for (const pt of seedPoints) {
              const resolved = await planningService.resolveWaypointLocationId(pt);
              if (resolved?.locationId) {
                const forked = await planningService.forkLocation(resolved.locationId, { name: pt.name || 'Điểm dừng' });
                destIds.push(forked.destinationId);
              } else if (
                Number.isFinite(Number(pt.lat)) &&
                Number.isFinite(Number(pt.lng)) &&
                !(Number(pt.lat) === 0 && Number(pt.lng) === 0)
              ) {
                const created = await planningService.createCustomDestination({
                  tripId,
                  name: pt.name || 'Điểm dừng',
                  lat: Number(pt.lat),
                  lng: Number(pt.lng),
                  stayOverTime: 0,
                });
                destIds.push(created.destinationId);
              }
            }
            if (destIds.length >= 2) {
              await tripService.setTripGraph(tripId, [destIds], [false]);
              await tripService.computeStoredTravels(tripId).catch(() => null);
              const updatedGraph = await tripService.getTripGraph(tripId);
              if (updatedGraph) {
                currentGraph = updatedGraph;
                partitioned = partitionTripGraphBranches(currentGraph?.branches);
                mainBranch = partitioned.mainBranch;
                stops = mainBranch?.stops || [];
              }
            }
          } catch {
            // Sẽ hiển thị thẻ hướng dẫn tạo lộ trình chính ở Bước 1
          }
        }
      }

      if (isActiveRef && !isActiveRef.active) return;
      setTripGraph(currentGraph);

      if (stops.length >= 1) {
        const sortedMain = [...stops].sort(
          (a, c) => (a.orderInBranch ?? 0) - (c.orderInBranch ?? 0)
        );
        setSplitStopId(sortedMain[0].destinationId);
      } else {
        setSplitStopId('');
      }

      // Tải các nhánh phụ thật từ Backend (bảo toàn đầy đủ điểm trung gian & trạng thái openTail)
      if (partitioned.subBranches.length > 0) {
        const loadedBranches: ConfiguredBranch[] = [];
        partitioned.subBranches.forEach(({ branch: b }, idx) => {
          if (!b.stops || b.stops.length < 2) return;
          const sortedSubStops = [...b.stops].sort(
            (a, c) => (a.orderInBranch ?? 0) - (c.orderInBranch ?? 0)
          );
          const branchOpenTail = !b.mergeToDestinationId;
          const middleRawStops = branchOpenTail
            ? sortedSubStops.slice(1)
            : sortedSubStops.slice(1, -1);
          const mappedBranchStops: BranchStopPoint[] = middleRawStops.map((s) => ({
            place_id: '',
            destinationId: s.destinationId,
            name: s.name,
            lat: s.lat,
            lng: s.lng,
          }));
          const fallbackStop = sortedSubStops[1] || sortedSubStops[0];
          const primaryDest: BranchStopPoint = mappedBranchStops[0] || {
            place_id: '',
            destinationId: fallbackStop.destinationId,
            name: fallbackStop.name,
            lat: fallbackStop.lat,
            lng: fallbackStop.lng,
          };

          let coords: [number, number][] = [];
          if (b.travels && b.travels.length > 0) {
            b.travels.forEach((t) => {
              if (t?.polyline) {
                coords = coords.concat(decodePolyline(t.polyline));
              }
            });
          }
          if (coords.length < 2 && sortedSubStops.length >= 2) {
            coords = sortedSubStops.map((s) => [s.lng, s.lat]);
          }
          loadedBranches.push({
            id: b.id || `branch-${idx + 1}`,
            name: b.description || b.label || `Nhánh ${idx + 1}`,
            purpose: b.description || '',
            color: b.color || BRANCH_PALETTES[idx % BRANCH_PALETTES.length].hex,
            splitStopId: b.splitFromDestinationId || sortedSubStops[0]?.destinationId || '',
            destination: primaryDest,
            branchStops: mappedBranchStops,
            mergeStopId: branchOpenTail
              ? ''
              : b.mergeToDestinationId || sortedSubStops[sortedSubStops.length - 1]?.destinationId || '',
            openTail: branchOpenTail,
            memberIds: resolvedMembers
              .filter((m) => isSameId(m.assignedBranchId, b.id))
              .map((m) => m.userId || (m as any).id),
            routeCoords: coords,
          });
        });
        initialBranchCountRef.current = loadedBranches.length;
        setSavedBranches(loadedBranches);
        const nextIdx = loadedBranches.length + 1;
        setBranchName(`Nhánh ${nextIdx} - Khám phá mới`);
        setSelectedColor(BRANCH_PALETTES[(nextIdx - 1) % BRANCH_PALETTES.length].hex);
      } else {
        initialBranchCountRef.current = 0;
        setSavedBranches([]);
        setBranchName('Nhánh 1 - Khám phá mới');
        setSelectedColor(BRANCH_PALETTES[0].hex);
      }
    } catch (err: unknown) {
      if (isActiveRef && !isActiveRef.active) return;
      setLoadError(
        getTripErrorMessage(err, 'Không thể tải lộ trình. Vui lòng thử lại.')
      );
    } finally {
      if (!isActiveRef || isActiveRef.active) setLoading(false);
    }
  }, [tripId]);

  useEffect(() => {
    const tracker = { active: true };
    void fetchData(tracker);
    return () => {
      tracker.active = false;
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, [fetchData]);

  // Danh sách các điểm dừng trên nhánh chính (xác định bằng cấu trúc split/merge, không dựa index 0)
  const mainBranchFromGraph = useMemo(
    () => partitionTripGraphBranches(tripGraph?.branches).mainBranch,
    [tripGraph]
  );

  const mainStops = useMemo<BackendStopResponse[]>(() => {
    const raw = mainBranchFromGraph?.stops || [];
    return [...raw].sort((a, b) => (a.orderInBranch ?? 0) - (b.orderInBranch ?? 0));
  }, [mainBranchFromGraph]);

  // Điểm tách hợp lệ: nếu đuôi mở (openTail) thì có thể tách từ bất kỳ trạm nào trên tuyến chính
  const eligibleSplitStops = useMemo<BackendStopResponse[]>(() => {
    if (isOpenTail) return mainStops;
    return mainStops.length > 1 ? mainStops.slice(0, -1) : mainStops;
  }, [mainStops, isOpenTail]);

  // Điểm nhập hợp lệ: các trạm sau điểm tách trên tuyến chính (hoặc bất kỳ trạm khác điểm tách)
  const eligibleMergeStops = useMemo<BackendStopResponse[]>(() => {
    if (!splitStopId || mainStops.length < 2) return [];
    const splitIdx = mainStops.findIndex((s) => isSameId(s.destinationId, splitStopId));
    if (splitIdx >= 0 && splitIdx + 1 < mainStops.length) {
      return mainStops.slice(splitIdx + 1);
    }
    return mainStops.filter((s) => !isSameId(s.destinationId, splitStopId));
  }, [mainStops, splitStopId]);

  // Tự động giữ mergeStopId hợp lệ khi đổi điểm tách hoặc tắt chế độ đuôi mở
  useEffect(() => {
    if (isOpenTail) return;
    if (eligibleMergeStops.length === 0) {
      if (mergeStopId) setMergeStopId('');
      return;
    }
    const stillValid = eligibleMergeStops.some((s) => isSameId(s.destinationId, mergeStopId));
    if (!stillValid) {
      setMergeStopId(eligibleMergeStops[0].destinationId);
    }
  }, [isOpenTail, eligibleMergeStops, mergeStopId]);

  // Bảng tra cứu thành viên đã được phân công vào các nhánh đã lưu (loại trừ nhánh đang mở sửa)
  // Quy tắc: Mỗi thành viên chỉ được tham gia duy nhất 1 nhánh
  const assignedMembersMap = useMemo<{ [userId: string]: { branchId: string; branchName: string } }>(() => {
    const map: { [userId: string]: { branchId: string; branchName: string } } = {};
    savedBranches.forEach((b) => {
      if (editingBranchId && isSameId(b.id, editingBranchId)) return;
      b.memberIds.forEach((uId) => {
        map[uId.toLowerCase()] = { branchId: b.id, branchName: b.name };
      });
    });
    return map;
  }, [savedBranches, editingBranchId]);

  // Danh sách thành viên khả dụng (chưa thuộc nhánh nào khác)
  const availableMembers = useMemo(() => {
    return tripMembers.filter((m) => {
      const uId = m.userId || m.id;
      return !assignedMembersMap[String(uId).toLowerCase()];
    });
  }, [tripMembers, assignedMembersMap]);

  // Điểm nhập lại đang chọn (null khi bật chế độ đuôi mở)
  const selectedMergeStop = useMemo<BackendStopResponse | null>(() => {
    if (isOpenTail || !splitStopId || mainStops.length === 0) return null;
    if (mergeStopId) {
      const matched = mainStops.find(
        (s) => isSameId(s.destinationId, mergeStopId) && !isSameId(s.destinationId, splitStopId)
      );
      if (matched) return matched;
    }
    return eligibleMergeStops[0] || null;
  }, [isOpenTail, splitStopId, mergeStopId, mainStops, eligibleMergeStops]);

  const splitStopName =
    mainStops.find((s) => isSameId(s.destinationId, splitStopId))?.name || 'Chưa chọn';
  const mergeStopName = isOpenTail
    ? 'Không nhập lại'
    : selectedMergeStop?.name || 'Chưa chọn';

  const handleToggleOpenTail = () => {
    setIsOpenTail((prev) => {
      const next = !prev;
      if (!next && mainStops.length >= 2) {
        const lastIdx = mainStops.length - 1;
        if (isSameId(splitStopId, mainStops[lastIdx].destinationId)) {
          setSplitStopId(mainStops[lastIdx - 1].destinationId);
          setMergeStopId(mainStops[lastIdx].destinationId);
        }
      }
      return next;
    });
  };

  // Tự động tính ngầm đường đi của nhánh đang thiết lập (đủ mọi điểm trung gian & openTail)
  const loadDraftBranchRouteCoords = useCallback(async () => {
    const splitStop = mainStops.find((s) => isSameId(s.destinationId, splitStopId));
    if (!splitStop) {
      setActiveBranchRouteCoords([]);
      return;
    }

    const orderedPoints: Array<{
      lat: number;
      lng: number;
      destinationId?: string;
      place_id?: string;
    }> = [
      { lat: splitStop.lat, lng: splitStop.lng, destinationId: splitStop.destinationId },
      ...draftBranchStops.map((st) => ({
        lat: st.lat,
        lng: st.lng,
        destinationId: st.destinationId,
        place_id: st.place_id,
      })),
    ];

    if (!isOpenTail && selectedMergeStop && !isSameId(selectedMergeStop.destinationId, splitStop.destinationId)) {
      orderedPoints.push({
        lat: selectedMergeStop.lat,
        lng: selectedMergeStop.lng,
        destinationId: selectedMergeStop.destinationId,
      });
    }

    if (orderedPoints.length < 2 || (draftBranchStops.length === 0 && isOpenTail)) {
      setActiveBranchRouteCoords([]);
      return;
    }

    const reqId = ++previewSeqRef.current;

    try {
      if (tripId) {
        try {
          const apiPoints: Array<{ destinationId?: string; locationId?: string }> = [];
          let canUseCompute = true;
          for (const pt of orderedPoints) {
            if (pt.destinationId) {
              apiPoints.push({ destinationId: pt.destinationId });
            } else {
              const placeId = String(pt.place_id || '').trim();
              if (isInvalidGoongPlaceId(placeId)) {
                canUseCompute = false;
                break;
              }
              const ensured = await planningService.ensureLocation(placeId);
              if (!ensured?.locationId) {
                canUseCompute = false;
                break;
              }
              apiPoints.push({ locationId: ensured.locationId });
            }
          }

          if (canUseCompute && apiPoints.length >= 2) {
            const computed = await tripService.computeAdhocBranch(tripId, apiPoints);
            if (reqId !== previewSeqRef.current) return;

            const legs = Array.isArray(computed?.legs) ? computed.legs : [];
            const decoded: [number, number][] = [];
            for (const leg of legs) {
              if (leg.polyline) {
                decoded.push(...decodePolyline(leg.polyline));
              }
            }
            if (decoded.length >= 2) {
              setActiveBranchRouteCoords(decoded);
              return;
            }
          }
        } catch {
          // Fallback sang goongMapService bên dưới nếu endpoint /compute tạm thời lỗi
        }
      }

      const legPromises = [];
      for (let i = 0; i < orderedPoints.length - 1; i++) {
        const a = orderedPoints[i];
        const b = orderedPoints[i + 1];
        legPromises.push(
          goongMapService.getDirections({ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng }, 'bike')
        );
      }
      const legsRes = await Promise.all(legPromises);
      if (reqId !== previewSeqRef.current) return;

      let combined: [number, number][] = [];
      legsRes.forEach((leg, i) => {
        if (leg?.coords && leg.coords.length > 0) {
          combined = combined.concat(leg.coords);
        } else {
          combined.push(
            [orderedPoints[i].lng, orderedPoints[i].lat],
            [orderedPoints[i + 1].lng, orderedPoints[i + 1].lat]
          );
        }
      });

      if (combined.length < 2) {
        combined = orderedPoints.map((pt) => [pt.lng, pt.lat]);
      }
      setActiveBranchRouteCoords(combined);
    } catch {
      if (reqId !== previewSeqRef.current) return;
      setActiveBranchRouteCoords(orderedPoints.map((pt) => [pt.lng, pt.lat]));
    }
  }, [tripId, splitStopId, draftBranchStops, isOpenTail, selectedMergeStop, mainStops]);

  useEffect(() => {
    void loadDraftBranchRouteCoords();
    return () => {
      previewSeqRef.current += 1;
    };
  }, [loadDraftBranchRouteCoords]);

  // Xử lý tìm kiếm Goong Place
  const handleSearchTextChange = (text: string) => {
    setSearchQuery(text);
    setPlaceSearchError(null);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    const seq = ++searchReqSeqRef.current;

    if (!text.trim() || text.trim().length < 2) {
      setPredictions([]);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    searchDebounceRef.current = setTimeout(async () => {
      try {
        const results = await goongMapService.searchPlaces(text.trim());
        if (seq !== searchReqSeqRef.current) return;
        setPredictions(results || []);
        if (!results || results.length === 0) {
          setPlaceSearchError('Không tìm thấy gợi ý phù hợp. Bạn có thể giữ tay trên bản đồ để chọn điểm.');
        }
      } catch (err: unknown) {
        if (seq !== searchReqSeqRef.current) return;
        setPredictions([]);
        setPlaceSearchError(
          getTripErrorMessage(err, 'Không thể tìm địa điểm lúc này. Bạn có thể giữ tay trên bản đồ để chọn điểm.')
        );
      } finally {
        if (seq === searchReqSeqRef.current) {
          setIsSearching(false);
        }
      }
    }, 350);
  };

  const appendDraftStop = useCallback(
    (point: BranchStopPoint) => {
      const isDuplicateWithEnds =
        (point.destinationId && isSameId(point.destinationId, splitStopId)) ||
        (!isOpenTail && point.destinationId && isSameId(point.destinationId, mergeStopId));
      if (isDuplicateWithEnds) {
        showToast('Điểm này trùng với điểm tách hoặc điểm nhập');
        return false;
      }

      let added = false;
      setDraftBranchStops((prev) => {
        const exists = prev.some((item) => {
          if (point.destinationId && item.destinationId) {
            return isSameId(point.destinationId, item.destinationId);
          }
          if (point.place_id && item.place_id && point.place_id === item.place_id) {
            return true;
          }
          return (
            Math.abs(item.lat - point.lat) < 0.00005 &&
            Math.abs(item.lng - point.lng) < 0.00005 &&
            item.name.trim().toLowerCase() === point.name.trim().toLowerCase()
          );
        });
        if (exists) {
          return prev;
        }
        added = true;
        return [...prev, point];
      });

      if (!added) {
        showToast('Điểm này đã có trong nhánh');
        return false;
      }
      if (!branchPurpose) {
        const autoLabel = `Khám phá & tham quan ${point.name}`;
        setBranchPurpose(autoLabel);
        setBranchName(autoLabel);
      }
      return true;
    },
    [splitStopId, isOpenTail, mergeStopId, branchPurpose]
  );

  const handleRemoveDraftStop = (index: number) => {
    setDraftBranchStops((prev) => prev.filter((_, idx) => idx !== index));
  };

  // Chọn địa điểm từ kết quả tìm kiếm Goong
  const handleSelectPrediction = async (p: PlacePrediction) => {
    setIsSearching(true);
    let succeeded = false;
    try {
      const detail = await goongMapService.getPlaceDetail(p.place_id);
      if (detail && Number.isFinite(detail.lat) && Number.isFinite(detail.lng)) {
        succeeded = true;
        const point: BranchStopPoint = {
          place_id: p.place_id,
          name: detail.name || p.structured_formatting?.main_text || p.description,
          address: detail.address || p.structured_formatting?.secondary_text || '',
          lat: detail.lat,
          lng: detail.lng,
        };
        if (appendDraftStop(point)) {
          showToast(`Đã thêm điểm: ${point.name}`);
        }
      } else {
        Alert.alert(
          'Không tìm thấy tọa độ',
          'Không thể lấy tọa độ chi tiết cho địa điểm này. Vui lòng chọn kết quả khác hoặc giữ trực tiếp trên bản đồ.'
        );
        return;
      }
    } catch (err: unknown) {
      showTripErrorAlert(
        'Lỗi lấy tọa độ',
        err,
        'Không thể tải chi tiết địa điểm. Vui lòng thử lại hoặc giữ trực tiếp trên bản đồ.'
      );
      return;
    } finally {
      setIsSearching(false);
      setPredictions([]);
      if (succeeded) {
        setSearchQuery('');
      }
    }
  };

  // Chọn địa điểm bằng cách giữ tay trên Map (Long-press)
  const handleMapLongPress = useCallback(
    async (coord: { lat: number; lng: number }) => {
      try {
        const place = await goongMapService.reverseGeocode(coord.lat, coord.lng);
        if (place) {
          const point: BranchStopPoint = {
            place_id: place.place_id,
            name: place.name,
            address: place.address,
            lat: place.lat,
            lng: place.lng,
          };
          setPlaceSearchError(null);
          if (appendDraftStop(point)) {
            showToast(`Đã thêm điểm: ${place.name}`);
          }
        }
      } catch {
        // Bỏ qua lỗi khi giữ bản đồ
      }
    },
    [appendDraftStop]
  );

  // Toggle chọn thành viên cho nhánh hiện tại (Chặn nếu đã thuộc nhánh khác)
  const handleToggleMember = (userId: string, memberName?: string) => {
    const assignedInfo = assignedMembersMap[userId.toLowerCase()];
    if (assignedInfo) {
      Alert.alert(
        'Thành viên đã có nhánh',
        `${memberName || 'Thành viên'} đã được phân công tham gia "${assignedInfo.branchName}". Mỗi thành viên chỉ được thuộc 1 nhánh duy nhất.`
      );
      return;
    }

    setSelectedMemberIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  // Chọn tất cả / Bỏ chọn thành viên khả dụng
  const handleToggleAllMembers = () => {
    const availableIds = availableMembers.map((m) => m.userId || m.id);
    const allAvailableSelected =
      availableIds.length > 0 && availableIds.every((id) => selectedMemberIds.includes(id));

    if (allAvailableSelected) {
      setSelectedMemberIds((prev) => prev.filter((id) => !availableIds.includes(id)));
    } else {
      setSelectedMemberIds((prev) => Array.from(new Set([...prev, ...availableIds])));
    }
  };

  const resetBranchForm = (nextIdxOverride?: number) => {
    const nextIdx = nextIdxOverride ?? savedBranches.length + 1;
    setEditingBranchId(null);
    setBranchName(`Nhánh ${nextIdx}`);
    setBranchPurpose('');
    setDraftBranchStops([]);
    setSearchQuery('');
    setPredictions([]);
    setPlaceSearchError(null);
    setSelectedMemberIds([]);
    setIsOpenTail(false);
    setSelectedColor(BRANCH_PALETTES[(nextIdx - 1) % BRANCH_PALETTES.length].hex);
    setActiveBranchRouteCoords([]);
    if (mainStops.length >= 2) {
      const defaultSplit = mainStops[0].destinationId;
      const defaultMerge = mainStops[1].destinationId;
      setSplitStopId(defaultSplit);
      setMergeStopId(defaultMerge);
    }
  };

  const handleEditSavedBranch = (branch: ConfiguredBranch) => {
    setEditingBranchId(branch.id);
    setSplitStopId(branch.splitStopId);
    setIsOpenTail(Boolean(branch.openTail));
    setMergeStopId(branch.openTail ? '' : branch.mergeStopId || '');
    setDraftBranchStops(
      Array.isArray(branch.branchStops)
        ? branch.branchStops
        : branch.destination
          ? [branch.destination]
          : []
    );
    setBranchName(branch.name || '');
    setBranchPurpose(branch.purpose || '');
    setSelectedColor(branch.color || BRANCH_PALETTES[0].hex);
    setSelectedMemberIds(Array.isArray(branch.memberIds) ? branch.memberIds : []);
    setActiveBranchRouteCoords(Array.isArray(branch.routeCoords) ? branch.routeCoords : []);
    setSearchQuery('');
    setPredictions([]);
    setPlaceSearchError(null);
    showToast(`Đang sửa: ${branch.name}`);
  };

  const buildBranchFromForm = (id: string, fallbackIndex: number): ConfiguredBranch => {
    const firstStop = draftBranchStops[0] || {
      place_id: '',
      destinationId: selectedMergeStop?.destinationId,
      name: selectedMergeStop?.name || 'Điểm nhập lại',
      lat: selectedMergeStop?.lat || 0,
      lng: selectedMergeStop?.lng || 0,
    };
    const displayLabel =
      branchPurpose.trim() ||
      `Nhánh ${fallbackIndex} - ${firstStop.name}`;
    return {
      id,
      name: displayLabel,
      purpose: branchPurpose.trim() || `Khám phá ${firstStop.name}`,
      color: selectedColor,
      splitStopId,
      destination: firstStop,
      branchStops: draftBranchStops,
      mergeStopId: isOpenTail ? '' : selectedMergeStop?.destinationId || mergeStopId,
      openTail: isOpenTail,
      memberIds: selectedMemberIds,
      routeCoords: activeBranchRouteCoords,
    };
  };

  // Nút "+ THÊM NHÁNH KHÁC" / "Cập nhật nhánh này"
  const handleAddNewBranchDraft = () => {
    if (!splitStopId) {
      Alert.alert('Chưa chọn điểm tách', 'Vui lòng chọn trạm tách nhánh từ lộ trình chính.');
      return;
    }
    if (!isOpenTail && (!selectedMergeStop || isSameId(selectedMergeStop.destinationId, splitStopId))) {
      Alert.alert('Chưa chọn điểm nhập lại', 'Vui lòng chọn trạm nhập lại tuyến chính hoặc bật "Nhánh kết thúc riêng".');
      return;
    }
    if (draftBranchStops.length === 0 && !(!isOpenTail && editingBranchId && selectedMergeStop)) {
      Alert.alert('Chưa chọn điểm đến', 'Vui lòng thêm ít nhất 1 địa điểm dừng cho nhánh hiện tại.');
      return;
    }

    if (editingBranchId) {
      const idx = savedBranches.findIndex((b) => isSameId(b.id, editingBranchId));
      const updatedBranch = buildBranchFromForm(editingBranchId, idx >= 0 ? idx + 1 : savedBranches.length + 1);
      const updated = savedBranches.map((b) => (isSameId(b.id, editingBranchId) ? updatedBranch : b));
      setSavedBranches(updated);
      resetBranchForm(updated.length + 1);
      showToast('Đã cập nhật nhánh');
      return;
    }

    const currentDraft = buildBranchFromForm(`draft-${Date.now()}`, savedBranches.length + 1);
    const updated = [...savedBranches, currentDraft];
    setSavedBranches(updated);
    resetBranchForm(updated.length + 1);
    showToast('Đã thêm nhánh');
  };

  // Xoá nhánh khỏi danh sách cấu hình; khi nhấn Lưu sẽ cập nhật PUT /graph sạch (không để lại nhánh ma [split, merge])
  const handleRemoveSavedBranch = (branchId: string) => {
    const target = savedBranches.find((b) => b.id === branchId);
    Alert.alert(
      'Xoá nhánh hành trình',
      `Xoá "${target?.name || 'nhánh này'}"? Nhấn "Lưu lộ trình đa nhánh" để áp dụng thay đổi.`,
      [
        { text: 'Huỷ', style: 'cancel' },
        {
          text: 'Xoá nhánh',
          style: 'destructive',
          onPress: () => {
            setSavedBranches((prev) => prev.filter((b) => b.id !== branchId));
            if (editingBranchId && isSameId(editingBranchId, branchId)) {
              resetBranchForm();
            }
            showToast('Đã xoá nhánh');
          },
        },
      ]
    );
  };

  // Xử lý LƯU LỘ TRÌNH ĐA NHÁNH vào Backend
  const handleSaveAllBranches = async () => {
    if (isSavingRef.current) return;

    const mainDestIds = mainStops.map((s) => s.destinationId);
    if (mainDestIds.length < 2) {
      Alert.alert(
        'Chưa đủ điểm dừng tuyến chính',
        'Tuyến chính cần tối thiểu 2 điểm dừng (điểm xuất phát và điểm đến) để cấu hình đa nhánh.'
      );
      return;
    }

    // Thu thập tất cả các nhánh (cập nhật đúng chỗ nếu đang sửa nhánh có sẵn, không nhân đôi)
    const allBranches = [...savedBranches];
    if (editingBranchId) {
      const editIdx = allBranches.findIndex((b) => isSameId(b.id, editingBranchId));
      if (
        editIdx >= 0 &&
        splitStopId &&
        (draftBranchStops.length > 0 || (!isOpenTail && selectedMergeStop))
      ) {
        allBranches[editIdx] = buildBranchFromForm(editingBranchId, editIdx + 1);
      }
    } else if (draftBranchStops.length > 0 && splitStopId) {
      allBranches.push(buildBranchFromForm(`draft-${Date.now()}`, allBranches.length + 1));
    }

    if (allBranches.length === 0 && initialBranchCountRef.current === 0) {
      Alert.alert(
        'Chưa chọn điểm nhánh',
        'Vui lòng chọn ít nhất một địa điểm đến cho nhánh rẽ trước khi lưu.'
      );
      return;
    }

    isSavingRef.current = true;
    try {
      setIsSubmitting(true);

      // 1. Resolve & Fork toàn bộ các điểm dừng của từng nhánh (giữ nguyên thứ tự nhiều điểm & openTail)
      const resolveSinglePoint = async (pt: BranchStopPoint): Promise<string> => {
        if (pt.destinationId) return pt.destinationId;
        const resolved = await planningService.resolveWaypointLocationId(pt);
        if (resolved?.locationId) {
          const forkRes = await planningService.forkLocation(resolved.locationId, {
            name: pt.name,
            stayOverTime: 0,
          });
          return forkRes.destinationId;
        }
        if (
          Number.isFinite(Number(pt.lat)) &&
          Number.isFinite(Number(pt.lng)) &&
          !(Number(pt.lat) === 0 && Number(pt.lng) === 0)
        ) {
          const created = await planningService.createCustomDestination({
            tripId,
            name: pt.name || 'Điểm nhánh',
            lat: Number(pt.lat),
            lng: Number(pt.lng),
            stayOverTime: 0,
          });
          return created.destinationId;
        }
        throw new Error(
          `Không tìm thấy vị trí hợp lệ cho "${pt.name}". Vui lòng chọn lại địa điểm từ gợi ý tìm kiếm.`
        );
      };

      const resolvedBranches: Array<{
        name: string;
        purpose: string;
        color: string;
        splitStopId: string;
        stopDestinationIds: string[];
        mergeStopId: string;
        openTail: boolean;
        memberIds: string[];
      }> = [];

      for (const b of allBranches) {
        const rawStops = Array.isArray(b.branchStops) ? b.branchStops : b.destination ? [b.destination] : [];
        const stopDestIds: string[] = [];
        for (const pt of rawStops) {
          const destId = await resolveSinglePoint(pt);
          if (destId && !stopDestIds.some((id) => isSameId(id, destId))) {
            stopDestIds.push(destId);
          }
        }

        resolvedBranches.push({
          name: b.name,
          purpose: b.purpose,
          color: b.color,
          splitStopId: b.splitStopId,
          stopDestinationIds: stopDestIds,
          mergeStopId: b.openTail ? '' : b.mergeStopId,
          openTail: Boolean(b.openTail),
          memberIds: b.memberIds,
        });
      }

      // 2. Xây dựng đồ thị nhánh (Branch Graph) chuẩn Backend — bảo toàn toàn bộ điểm trung gian, mergeStopId và openTail
      const branchArrays: string[][] = [mainDestIds];
      const openTailArray: boolean[] = [false];

      for (const rb of resolvedBranches) {
        if (rb.openTail) {
          const uniqueStopIds = [rb.splitStopId, ...rb.stopDestinationIds].filter(
            (id, idx, arr) => Boolean(id) && arr.findIndex((x) => isSameId(x, id)) === idx
          );
          if (uniqueStopIds.length < 2) {
            throw new Error(`Nhánh "${rb.name}" (kết thúc riêng) cần tối thiểu 1 điểm dừng ngoài điểm tách.`);
          }
          branchArrays.push(uniqueStopIds);
          openTailArray.push(true);
        } else {
          let mergeId = rb.mergeStopId;
          const validMerge =
            Boolean(mergeId) &&
            !isSameId(mergeId, rb.splitStopId) &&
            mainDestIds.some((id) => isSameId(id, mergeId));
          if (!validMerge) {
            const splitIdx = mainDestIds.findIndex((id) => isSameId(id, rb.splitStopId));
            mergeId =
              splitIdx >= 0 && splitIdx + 1 < mainDestIds.length
                ? mainDestIds[splitIdx + 1]
                : isSameId(mainDestIds[0], rb.splitStopId)
                  ? mainDestIds[mainDestIds.length - 1]
                  : mainDestIds[0];
          }
          const uniqueStopIds = [rb.splitStopId, ...rb.stopDestinationIds, mergeId].filter(
            (id, idx, arr) => Boolean(id) && arr.findIndex((x) => isSameId(x, id)) === idx
          );
          if (uniqueStopIds.length < 2) {
            throw new Error(`Nhánh "${rb.name}" không đủ điểm dừng hợp lệ.`);
          }
          branchArrays.push(uniqueStopIds);
          openTailArray.push(false);
        }
      }

      // 3. PUT /v1/trips/:tripId/graph để lưu cấu trúc đồ thị (PUT sẽ xoá sạch UUID nhánh cũ & reset assignedBranchId!)
      const savedGraph = await tripService.setTripGraph(tripId, branchArrays, openTailArray);

      // 4. POST /v1/trips/:tripId/travels (tách try/catch để lỗi/timeout tính đường không làm mất metadata & phân công thành viên)
      const warnings: string[] = [];
      try {
        await tripService.computeStoredTravels(tripId);
      } catch (computeErr: unknown) {
        warnings.push(
          `Chưa tính xong đường đi chi tiết: ${getTripErrorMessage(computeErr, 'Vui lòng mở lại chi tiết chuyến đi để cập nhật.')}`
        );
      }

      // 5. Ghép nhánh thật theo cấu trúc split/openTail/stops (tránh lệch index khi BE tạo nhánh ma 0 trạm!)
      const subAssignedIds = new Set<string>();
      const validBranchIds = new Set<string>();
      const savedPartition = partitionTripGraphBranches(savedGraph?.branches);
      const mainBranchId = savedPartition.mainBranch?.id;
      if (mainBranchId) validBranchIds.add(mainBranchId);

      const usedRealBranchIds = new Set<string>();
      const realSubBranches = savedPartition.subBranches.map((item) => item.branch);

      for (let i = 0; i < resolvedBranches.length; i++) {
        const frontendBranch = resolvedBranches[i];
        const firstDestId = frontendBranch.stopDestinationIds[0];
        let matchedBackend = realSubBranches.find(
          (b) =>
            !usedRealBranchIds.has(b.id) &&
            Boolean(!b.mergeToDestinationId) === frontendBranch.openTail &&
            isSameId(b.splitFromDestinationId, frontendBranch.splitStopId) &&
            (!firstDestId ||
              (Array.isArray(b.stops) &&
                b.stops.some((s) => isSameId(s.destinationId, firstDestId))))
        );
        if (!matchedBackend && firstDestId) {
          matchedBackend = realSubBranches.find(
            (b) =>
              !usedRealBranchIds.has(b.id) &&
              Array.isArray(b.stops) &&
              b.stops.some((s) => isSameId(s.destinationId, firstDestId))
          );
        }
        if (!matchedBackend) {
          matchedBackend = realSubBranches.find((b) => !usedRealBranchIds.has(b.id));
        }

        if (matchedBackend) {
          usedRealBranchIds.add(matchedBackend.id);
          validBranchIds.add(matchedBackend.id);
          const validColor = HEX_COLOR_REGEX.test(frontendBranch.color)
            ? frontendBranch.color
            : BRANCH_PALETTES[i % BRANCH_PALETTES.length].hex;
          try {
            await tripService.updateBranchMetadata(tripId, matchedBackend.id, {
              description: frontendBranch.purpose,
              color: validColor,
            });
          } catch (metaErr: unknown) {
            warnings.push(
              `Chưa cập nhật được mô tả/màu cho nhánh ${i + 1}: ${getTripErrorMessage(metaErr, 'Vui lòng thử lại sau.')}`
            );
          }

          if (frontendBranch.memberIds.length > 0) {
            const assignRes = await Promise.allSettled(
              frontendBranch.memberIds.map((userId) =>
                tripService.assignMemberToBranch(tripId, userId, matchedBackend!.id)
              )
            );
            assignRes.forEach((r, idx) => {
              if (r.status === 'fulfilled') {
                subAssignedIds.add(frontendBranch.memberIds[idx].toLowerCase());
              } else {
                warnings.push(
                  `Chưa phân công được thành viên vào nhánh ${i + 1}: ${getTripErrorMessage(r.reason, 'Vui lòng thử lại.')}`
                );
              }
            });
          }
        }
      }

      // 6. Tải lại graph & members mới nhất, sau đó gán toàn bộ thành viên chưa có nhánh vào nhánh chính!
      const [latestGraph, latestMembersRaw] = await Promise.all([
        tripService.getTripGraph(tripId).catch(() => savedGraph),
        tripService.getTripMembers(tripId).catch(() => []),
      ]);

      if (mainBranchId) {
        const unassignedMembers = (latestMembersRaw || []).filter(
          (m) => !subAssignedIds.has(String(m.userId || (m as any).id || '').toLowerCase())
        );
        const mainAssignRes = await assignUnassignedMembersToBranch(
          tripId,
          mainBranchId,
          unassignedMembers,
          validBranchIds
        );
        if (mainAssignRes.failedIds.length > 0) {
          warnings.push(`Chưa gán lại được ${mainAssignRes.failedIds.length} thành viên về nhánh chính.`);
        }
      }

      const latestMembers = await tripService.getTripMembers(tripId).catch(() => latestMembersRaw);
      const latestPartition = partitionTripGraphBranches(latestGraph?.branches);
      if (latestPartition.subBranches.length > 0) {
        const formattedBranches = latestPartition.subBranches.map(({ branch: b }, idx) => {
          const coords: [number, number][] = [];
          if (b.travels && b.travels.length > 0) {
            b.travels.forEach((t) => {
              if (t?.polyline) {
                coords.push(...decodePolyline(t.polyline));
              }
            });
          }
          if (coords.length < 2 && b.stops && b.stops.length > 0) {
            b.stops.forEach((s) => {
              if (Number.isFinite(s.lng) && Number.isFinite(s.lat)) {
                coords.push([s.lng, s.lat]);
              }
            });
          }
          return {
            id: b.id,
            name: b.description || b.label || `Nhánh ${idx + 1}`,
            color: b.color || BRANCH_PALETTES[idx % BRANCH_PALETTES.length].hex,
            purpose: b.description || `Khám phá cung đường nhánh ${idx + 1}`,
            memberIds: (latestMembers || [])
              .filter((m) => isSameId(m.assignedBranchId, b.id))
              .map((m) => m.userId || (m as any).id),
            coords,
            splitFromDestinationId: b.splitFromDestinationId,
            mergeToDestinationId: b.mergeToDestinationId,
            stops: b.stops,
            travels: b.travels,
          };
        });
        runtimeTripBranchesCache.set(tripId, formattedBranches);
      } else {
        runtimeTripBranchesCache.set(tripId, []);
      }

      const successMsg =
        resolvedBranches.length === 0
          ? 'Đã xoá các nhánh phụ và giữ lại tuyến chính.'
          : `Đã lưu thành công ${resolvedBranches.length} nhánh hành trình.`;
      const fullMsg = warnings.length > 0 ? `${successMsg}\n\nLưu ý:\n${warnings.join('\n')}` : successMsg;

      if (warnings.length > 0) {
        Alert.alert('Đã lưu kèm lưu ý', fullMsg, [
          { text: 'Đồng ý', onPress: () => navigation.goBack() },
        ]);
      } else {
        showToast(
          resolvedBranches.length === 0
            ? 'Đã xoá các nhánh phụ'
            : 'Đã lưu lộ trình đa nhánh'
        );
        navigation.goBack();
      }
    } catch (err: unknown) {
      showTripErrorAlert(
        'Không thể lưu nhánh',
        err,
        'Có lỗi xảy ra khi lưu lộ trình đa nhánh.'
      );
    } finally {
      isSavingRef.current = false;
      setIsSubmitting(false);
    }
  };

  // Tổng hợp tất cả các nhánh để vẽ trên bản đồ xem trước
  const allPreviewBranches = useMemo<MapBranchRoute[]>(() => {
    const list: MapBranchRoute[] = [];

    // Các nhánh đã thêm vào danh sách (loại trừ nhánh đang mở sửa để bản xem trước không vẽ chồng)
    savedBranches.forEach((b) => {
      if (editingBranchId && isSameId(b.id, editingBranchId)) return;
      if (b.routeCoords && b.routeCoords.length >= 2) {
        list.push({
          id: b.id,
          name: b.name,
          color: b.color,
          coords: b.routeCoords,
        });
      }
    });

    // Nhánh hiện tại đang chỉnh sửa
    if (activeBranchRouteCoords.length >= 2) {
      list.push({
        id: editingBranchId || 'active-branch',
        name: branchName || 'Nhánh đang tạo',
        color: selectedColor,
        coords: activeBranchRouteCoords,
      });
    }

    return list;
  }, [savedBranches, editingBranchId, activeBranchRouteCoords, branchName, selectedColor]);

  // Tuyến đường thực tế tính toán từ Goong Directions nếu chuyến đi chưa lưu polyline
  const [mainRouteRoadCoords, setMainRouteRoadCoords] = useState<[number, number][]>([]);

  // Tự động tính toán đường đi xe máy chuẩn xác qua Goong API cho toàn bộ các chặng trên tuyến chính của trip
  useEffect(() => {
    let isCurrent = true;

    // 1. Nếu backend đã có polyline từ travels của nhánh chính
    if (mainBranchFromGraph?.travels && mainBranchFromGraph.travels.length > 0) {
      let coords: [number, number][] = [];
      mainBranchFromGraph.travels.forEach((t) => {
        if (t?.polyline) {
          coords = coords.concat(decodePolyline(t.polyline));
        }
      });
      if (coords.length >= 2) {
        setMainRouteRoadCoords(coords);
        return;
      }
    }

    // 2. Nếu đã có trong in-memory cache
    const cached = getCachedPolylineCoords(tripId);
    if (cached.length >= 2) {
      setMainRouteRoadCoords(cached);
      return;
    }

    // 3. Nếu có stops trên tuyến chính (từ 2 điểm trở lên), tự động fetch directions để vẽ đúng đường lộ thực tế
    const stopsToRoute = trip?.waypoints && trip.waypoints.length >= 2
      ? trip.waypoints
      : mainStops.length >= 2
        ? mainStops
        : [];

    if (stopsToRoute.length >= 2) {
      (async () => {
        try {
          let fullCoords: [number, number][] = [];
          for (let i = 0; i < stopsToRoute.length - 1; i++) {
            const p1 = stopsToRoute[i];
            const p2 = stopsToRoute[i + 1];
            const leg = await goongMapService.getDirections(
              { lat: p1.lat, lng: p1.lng },
              { lat: p2.lat, lng: p2.lng },
              'bike'
            );
            if (!isCurrent) return;
            if (leg && leg.coords && leg.coords.length > 0) {
              fullCoords = fullCoords.concat(leg.coords);
            } else {
              fullCoords.push([p1.lng, p1.lat], [p2.lng, p2.lat]);
            }
          }
          if (isCurrent && fullCoords.length >= 2) {
            setMainRouteRoadCoords(fullCoords);
            setCachedPolylineCoords(tripId, fullCoords);
          }
        } catch {
          // Bỏ qua lỗi tính toán đường chính
        }
      })();
    }

    return () => {
      isCurrent = false;
    };
  }, [mainBranchFromGraph, trip?.waypoints, mainStops, tripId]);

  // Lấy đường đi chính của chuyến đi (ưu tiên travels polyline đã lưu từ backend)
  const mainTripRouteCoords = useMemo<[number, number][]>(() => {
    // 1. ƯU TIÊN CAO NHẤT: travels polyline từ backend graph đã lưu trong DB
    if (mainBranchFromGraph?.travels && mainBranchFromGraph.travels.length > 0) {
      let coords: [number, number][] = [];
      mainBranchFromGraph.travels.forEach((t) => {
        if (t?.polyline) {
          coords = coords.concat(decodePolyline(t.polyline));
        }
      });
      if (coords.length >= 2) return coords;
    }

    // 2. Tuyến đường thực tế tính từ Goong Directions API
    if (mainRouteRoadCoords.length >= 2) {
      return mainRouteRoadCoords;
    }

    // 3. In-memory cache
    const cached = getCachedPolylineCoords(tripId);
    if (cached.length >= 2) return cached;

    // 4. Polyline từ trip.route
    if (trip?.route) {
      if (Array.isArray(trip.route.polyline) && trip.route.polyline.length >= 2) {
        return trip.route.polyline;
      }
      if (typeof trip.route.polyline === 'string' && trip.route.polyline.length > 5) {
        const decoded = decodePolyline(trip.route.polyline);
        if (decoded.length >= 2) return decoded;
      }
    }

    // 5. Toạ độ các điểm dừng chính trên backend
    if (mainStops && mainStops.length >= 2) {
      return mainStops.map((s) => [s.lng, s.lat]);
    }

    // 6. Toạ độ các waypoints
    if (trip?.waypoints && trip.waypoints.length >= 2) {
      return trip.waypoints.map((w) => [w.lng, w.lat]);
    }

    return [];
  }, [mainBranchFromGraph, mainRouteRoadCoords, tripId, trip, mainStops]);

  // Các điểm dừng để hiển thị marker trên map xem trước (Ưu tiên các trạm dừng trên backend)
  const previewWaypoints = useMemo<MapWaypoint[]>(() => {
    let wps: MapWaypoint[] = [];
    if (mainStops.length > 0) {
      wps = mainStops.map((stop, idx) => ({
        id: stop.destinationId,
        lat: stop.lat,
        lng: stop.lng,
        name: stop.name,
        label: idx === 0 ? `Xuất phát: ${stop.name}` : idx === mainStops.length - 1 ? `Đích đến: ${stop.name}` : `Trạm ${idx}: ${stop.name}`,
        type: idx === 0 ? 'start' : idx === mainStops.length - 1 ? 'end' : 'stop',
      }));
    } else if (trip?.waypoints && trip.waypoints.length > 0) {
      wps = trip.waypoints.map((w, idx) => ({
        id: w.id || `wp-${idx}`,
        lat: w.lat,
        lng: w.lng,
        name: w.name,
        label: idx === 0 ? `Xuất phát: ${w.name}` : idx === (trip.waypoints?.length || 1) - 1 ? `Đích đến: ${w.name}` : `Trạm ${idx}: ${w.name}`,
        type: idx === 0 ? 'start' : idx === (trip.waypoints?.length || 1) - 1 ? 'end' : 'stop',
      }));
    }

    // Các điểm dừng của nhánh hiện tại (nếu đã chọn)
    draftBranchStops.forEach((st, idx) => {
      wps.push({
        id: `dest-current-${st.destinationId || idx}`,
        lat: st.lat,
        lng: st.lng,
        name: st.name,
        label: branchName ? `${branchName} (${idx + 1}): ${st.name}` : `Điểm nhánh ${idx + 1}: ${st.name}`,
        type: 'stop',
      });
    });

    // Điểm đến của các nhánh đã cấu hình trong phiên (trừ nhánh đang mở sửa)
    savedBranches.forEach((b, bIdx) => {
      if (editingBranchId && isSameId(b.id, editingBranchId)) return;
      const pts = Array.isArray(b.branchStops) && b.branchStops.length > 0
        ? b.branchStops
        : b.destination
          ? [b.destination]
          : [];
      pts.forEach((pt, pIdx) => {
        if (Number.isFinite(pt.lat) && Number.isFinite(pt.lng)) {
          wps.push({
            id: `dest-saved-${b.id || bIdx}-${pIdx}`,
            lat: pt.lat,
            lng: pt.lng,
            name: pt.name,
            label: `${b.name}: ${pt.name}`,
            type: 'stop',
          });
        }
      });
    });

    return wps;
  }, [mainStops, trip?.waypoints, draftBranchStops, branchName, savedBranches, editingBranchId]);

  // Tâm toạ độ bản đồ (Ưu tiên điểm xuất phát hoặc toạ độ chặng đầu tiên trên tuyến chính)
  const mapCenter = useMemo<[number, number]>(() => {
    if (mainStops.length > 0 && Number.isFinite(mainStops[0].lng) && Number.isFinite(mainStops[0].lat)) {
      return [mainStops[0].lng, mainStops[0].lat];
    }
    if (mainTripRouteCoords.length > 0) {
      return mainTripRouteCoords[0];
    }
    if (trip?.waypoints && trip.waypoints.length > 0) {
      return [trip.waypoints[0].lng, trip.waypoints[0].lat];
    }
    return [106.66, 16.05];
  }, [mainStops, mainTripRouteCoords, trip?.waypoints]);

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <LoadingScreen message="Đang tải lộ trình chuyến đi..." />
      </SafeAreaView>
    );
  }

  if (loadError) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => navigation.goBack()}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          >
            <Ionicons name="arrow-back" size={22} color={colors.heading} />
          </TouchableOpacity>
          <View style={styles.headerTitleWrap}>
            <Text style={styles.headerTitle}>Thiết lập đa nhánh</Text>
          </View>
          <View style={{ width: 40 }} />
        </View>
        <EmptyState
          icon="alert-circle-outline"
          title="Không thể tải lộ trình"
          subtitle={loadError}
          actionLabel="Thử lại"
          onAction={() => void fetchData()}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <StatusBar barStyle="dark-content" />

      {/* ── HEADER ── */}
      <View style={[styles.header, isKeyboardVisible && { paddingVertical: 8 }]}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          <Ionicons name="arrow-back" size={22} color={colors.heading} />
        </TouchableOpacity>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle}>Thiết lập đa nhánh</Text>
          {!isKeyboardVisible && (
            <Text style={styles.headerSubtitle}>Tách đường đi & Phân công</Text>
          )}
        </View>
        <View style={{ width: 40 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          nestedScrollEnabled={true}
        >
          {/* ── THÔNG TIN CHUYẾN ĐI (TÊN, QUÃNG ĐƯỜNG, THÀNH VIÊN) ── */}
          <View style={styles.tripInfoCard}>
            <View style={styles.tripInfoHeader}>
              <View style={styles.tripInfoTitleWrap}>
                <Text style={styles.tripInfoName} numberOfLines={1}>
                  {trip?.name || tripGraph?.name || 'Chuyến đi Road2D'}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3, gap: 4 }}>
                  <Text style={[styles.tripInfoSub, { marginTop: 0, flexShrink: 1 }]} numberOfLines={1}>
                    Tuyến chính: {trip?.waypoints?.[0]?.name || mainStops[0]?.name || 'Xuất phát'}
                  </Text>
                  <Ionicons name="arrow-forward" size={12} color={colors.textSecondary} />
                  <Text style={[styles.tripInfoSub, { marginTop: 0, flexShrink: 1 }]} numberOfLines={1}>
                    {trip?.waypoints?.[(trip?.waypoints?.length || 1) - 1]?.name || mainStops[mainStops.length - 1]?.name || 'Đích đến'}
                  </Text>
                </View>
              </View>
            </View>

            <View style={styles.tripStatsRow}>
              <View style={styles.tripStatItem}>
                <Ionicons name="navigate-outline" size={13} color={colors.primary} style={{ marginRight: 4 }} />
                <Text style={styles.tripStatVal}>
                  {trip?.distanceKm ? `${trip.distanceKm} km` : `${mainStops.length} trạm dừng`}
                </Text>
              </View>
              <View style={styles.tripStatDivider} />
              <View style={styles.tripStatItem}>
                <Feather name="users" size={13} color={colors.primary} style={{ marginRight: 4 }} />
                <Text style={styles.tripStatVal}>
                  {trip?.members?.length ?? tripMembers.length} thành viên
                </Text>
              </View>
              <View style={styles.tripStatDivider} />
              <View style={styles.tripStatItem}>
                <MaterialCommunityIcons name="routes" size={13} color={colors.primary} style={{ marginRight: 4 }} />
                <Text style={styles.tripStatVal}>
                  {allPreviewBranches.length} nhánh rẽ
                </Text>
              </View>
            </View>
          </View>

          {/* ── BẢN ĐỒ XEM TRƯỚC TỔNG THỂ CÁC NHÁNH (GOONG MAP) ── */}
          <View style={styles.mapPreviewCard}>
            <SharedGoongMap
              style={styles.mapPreviewView}
              initialCenter={mapCenter}
              waypoints={previewWaypoints}
              routeCoords={mainTripRouteCoords}
              branchRoutes={allPreviewBranches}
              variant="default"
              interactive={true}
              showFocusRouteButton
              onMapLongPress={handleMapLongPress}
            />
          </View>

          {/* ── SƠ ĐỒ TRỰC QUAN (KHÔNG TRÀN BOX, MŨI TÊN MÀU NÂU) ── */}
          <View style={styles.flowSummaryCard}>
            <View style={styles.flowHeaderRow}>
              <MaterialCommunityIcons name="transit-connection-variant" size={16} color={colors.primary} />
              <Text style={styles.flowHeaderTitle}>Sơ đồ phân nhánh trực quan</Text>
            </View>

            <View style={styles.flowNodesRow}>
              {/* Điểm tách */}
              <View style={styles.flowNodeItem}>
                <View style={[styles.flowNodeDot, { backgroundColor: colors.primary }]}>
                  <Ionicons name="git-pull-request-outline" size={13} color="#FFF" />
                </View>
                <Text style={styles.flowNodeLabel}>Điểm tách</Text>
                <Text style={styles.flowNodeVal} numberOfLines={1}>
                  {splitStopName}
                </Text>
              </View>

              {/* Mũi tên màu nâu */}
              <View style={styles.flowLineWrap}>
                <View style={styles.flowLineDash} />
                <Ionicons name="chevron-forward" size={15} color={colors.primary} />
              </View>

              {/* Điểm nhánh */}
              <View style={styles.flowNodeItem}>
                <View style={[styles.flowNodeDot, { backgroundColor: selectedColor }]}>
                  <Ionicons name="location" size={13} color="#FFF" />
                </View>
                <Text style={styles.flowNodeLabel}>
                  {draftBranchStops.length > 1 ? `Điểm nhánh (${draftBranchStops.length})` : 'Điểm nhánh'}
                </Text>
                <Text style={styles.flowNodeVal} numberOfLines={1}>
                  {draftBranchStops.length > 0
                    ? draftBranchStops.length > 1
                      ? `${draftBranchStops[0].name} (+${draftBranchStops.length - 1})`
                      : draftBranchStops[0].name
                    : 'Chưa chọn'}
                </Text>
              </View>

              {/* Mũi tên màu nâu */}
              <View style={styles.flowLineWrap}>
                <View style={styles.flowLineDash} />
                <Ionicons name="chevron-forward" size={15} color={colors.primary} />
              </View>

              {/* Điểm nhập */}
              <View style={styles.flowNodeItem}>
                <View style={[styles.flowNodeDot, { backgroundColor: colors.primary }]}>
                  <Ionicons name={isOpenTail ? 'flag-outline' : 'git-merge-outline'} size={13} color="#FFF" />
                </View>
                <Text style={styles.flowNodeLabel}>{isOpenTail ? 'Kết thúc riêng' : 'Điểm nhập'}</Text>
                <Text style={styles.flowNodeVal} numberOfLines={1}>
                  {mergeStopName}
                </Text>
              </View>
            </View>
          </View>

          {/* ── DANH SÁCH CÁC NHÁNH ĐÃ LƯU TRONG PHIÊN ── */}
          {savedBranches.length > 0 && (
            <View style={styles.savedBranchesBox}>
              <Text style={styles.savedBranchesTitle}>Các nhánh đã cấu hình ({savedBranches.length})</Text>
              {savedBranches.map((b, idx) => {
                const isEditingItem = Boolean(editingBranchId && isSameId(b.id, editingBranchId));
                const stopList = Array.isArray(b.branchStops) ? b.branchStops : b.destination ? [b.destination] : [];
                const stopSummary =
                  stopList.length === 0
                    ? 'Đi thẳng tới điểm nhập'
                    : stopList.length > 1
                      ? `${stopList[0].name} (+${stopList.length - 1} điểm)`
                      : stopList[0].name;
                const mergeLabel = b.openTail
                  ? 'Kết thúc riêng'
                  : mainStops.find((s) => isSameId(s.destinationId, b.mergeStopId))?.name
                    ? `Nhập tại: ${mainStops.find((s) => isSameId(s.destinationId, b.mergeStopId))?.name}`
                    : 'Nhập lại tuyến chính';
                return (
                  <View
                    key={b.id}
                    style={[styles.savedBranchItem, isEditingItem && styles.savedBranchItemEditing]}
                  >
                    <View style={[styles.savedBranchColorBar, { backgroundColor: b.color }]} />
                    <View style={{ flex: 1, paddingVertical: 4 }}>
                      <Text style={styles.savedBranchName} numberOfLines={1}>
                        {idx + 1}. {b.name}
                      </Text>
                      <Text style={styles.savedBranchSub} numberOfLines={1}>
                        {stopSummary}, {mergeLabel}, {b.memberIds.length} thành viên
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={styles.savedBranchActionBtn}
                      onPress={() => handleEditSavedBranch(b)}
                      hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                      accessibilityLabel="Sửa nhánh"
                    >
                      <Feather name="edit-2" size={16} color={colors.primary} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.savedBranchDeleteBtn}
                      onPress={() => handleRemoveSavedBranch(b.id)}
                      hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
                      accessibilityLabel="Xoá nhánh"
                    >
                      <Ionicons name="trash-outline" size={18} color="#D32F2F" />
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
          )}

          {editingBranchId ? (
            <View style={styles.editingBanner}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                <Feather name="edit-2" size={14} color={colors.primary} style={{ marginRight: 6 }} />
                <Text style={styles.editingBannerText} numberOfLines={1}>
                  Đang chỉnh sửa: {branchName || 'Nhánh đã chọn'}
                </Text>
              </View>
              <TouchableOpacity onPress={() => resetBranchForm()} activeOpacity={0.75}>
                <Text style={styles.editingBannerCancel}>Huỷ sửa</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {/* ── BƯỚC 1: CHỌN TRẠM TÁCH NHÁNH ── */}
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeaderRow}>
              <View style={styles.stepBadge}>
                <Text style={styles.stepBadgeText}>1</Text>
              </View>
              <Text style={styles.sectionTitle}>Chọn trạm tách nhánh từ lộ trình chính</Text>
            </View>
            <Text style={styles.sectionHint}>
              Địa điểm trên tuyến đường chính nơi một nhóm thành viên sẽ bắt đầu rẽ đi riêng.
            </Text>

            <View style={styles.chipsRow}>
              {eligibleSplitStops.length >= 1 && mainStops.length >= 2 ? (
                eligibleSplitStops.map((stop, idx) => {
                  const isSelected = stop.destinationId === splitStopId;
                  const originalIdx = mainStops.findIndex((s) => s.destinationId === stop.destinationId);
                  return (
                    <TouchableOpacity
                      key={stop.destinationId}
                      style={[styles.stopChip, isSelected && styles.stopChipActive]}
                      onPress={() => setSplitStopId(stop.destinationId)}
                      activeOpacity={0.8}
                    >
                      <View style={[styles.stopChipOrder, isSelected && styles.stopChipOrderActive]}>
                        <Text style={[styles.stopChipOrderText, isSelected && styles.stopChipOrderTextActive]}>
                          {originalIdx >= 0 ? originalIdx + 1 : idx + 1}
                        </Text>
                      </View>
                      <Text style={[styles.stopChipText, isSelected && styles.stopChipTextActive]} numberOfLines={1}>
                        {stop.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })
              ) : (
                <View style={styles.missingMainRouteBox}>
                  <Text style={styles.missingMainRouteText}>
                    Chuyến đi chưa có đủ 2 điểm dừng trên tuyến chính để tách nhánh.
                  </Text>
                  <TouchableOpacity
                    style={styles.missingMainRouteBtn}
                    onPress={() =>
                      navigation.navigate('CreateRoute', {
                        attachToTripId: tripId,
                        initialTripName: trip?.name,
                      })
                    }
                  >
                    <Text style={styles.missingMainRouteBtnText} numberOfLines={1}>
                      Thiết lập lộ trình chính
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            {mainStops.length >= 2 && (
              <>
                <TouchableOpacity
                  style={styles.openTailToggleRow}
                  onPress={handleToggleOpenTail}
                  activeOpacity={0.8}
                >
                  <Ionicons
                    name={isOpenTail ? 'checkbox' : 'square-outline'}
                    size={20}
                    color={isOpenTail ? colors.primary : colors.textMuted}
                    style={{ marginRight: 8 }}
                  />
                  <Text style={styles.openTailToggleText}>
                    Nhánh kết thúc riêng (không nhập lại tuyến chính)
                  </Text>
                </TouchableOpacity>

                {!isOpenTail && eligibleMergeStops.length > 0 && (
                  <View style={styles.mergeStopsBlock}>
                    <Text style={styles.inputLabel}>Chọn trạm nhập lại tuyến chính</Text>
                    <View style={styles.chipsRow}>
                      {eligibleMergeStops.map((stop) => {
                        const isSelected = isSameId(stop.destinationId, selectedMergeStop?.destinationId);
                        const originalIdx = mainStops.findIndex((s) => isSameId(s.destinationId, stop.destinationId));
                        return (
                          <TouchableOpacity
                            key={stop.destinationId}
                            style={[styles.stopChip, isSelected && styles.stopChipActive]}
                            onPress={() => setMergeStopId(stop.destinationId)}
                            activeOpacity={0.8}
                          >
                            <View style={[styles.stopChipOrder, isSelected && styles.stopChipOrderActive]}>
                              <Text style={[styles.stopChipOrderText, isSelected && styles.stopChipOrderTextActive]}>
                                {originalIdx >= 0 ? originalIdx + 1 : 1}
                              </Text>
                            </View>
                            <Text style={[styles.stopChipText, isSelected && styles.stopChipTextActive]} numberOfLines={1}>
                              {stop.name}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                )}
              </>
            )}
          </View>

          {/* ── BƯỚC 2: TÌM KIẾM ĐỊA ĐIỂM ĐẾN CỦA NHÁNH ── */}
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeaderRow}>
              <View style={styles.stepBadge}>
                <Text style={styles.stepBadgeText}>2</Text>
              </View>
              <Text style={styles.sectionTitle}>Địa điểm dừng của nhánh rẽ</Text>
            </View>
            <Text style={styles.sectionHint}>
              Tìm và thêm một hoặc nhiều điểm dừng theo thứ tự, hoặc giữ tay trên bản đồ để chọn điểm.
            </Text>

            {/* Ô tìm kiếm Goong */}
            <View style={styles.searchBox}>
              <Ionicons name="search" size={18} color={colors.primary} style={{ marginRight: 8 }} />
              <TextInput
                style={styles.searchInput}
                placeholder="Nhập tên địa điểm để thêm vào nhánh"
                placeholderTextColor={colors.textMuted}
                value={searchQuery}
                onChangeText={handleSearchTextChange}
              />
              {isSearching ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : searchQuery.length > 0 ? (
                <TouchableOpacity
                  onPress={() => {
                    setSearchQuery('');
                    setPredictions([]);
                  }}
                >
                  <Ionicons name="close-circle" size={18} color={colors.textMuted} />
                </TouchableOpacity>
              ) : null}
            </View>

            {/* Danh sách kết quả gợi ý */}
            {placeSearchError ? (
              <Text style={styles.placeSearchErrorText}>{placeSearchError}</Text>
            ) : null}
            {predictions.length > 0 && (
              <View style={styles.predictionsList}>
                {predictions.map((p) => (
                  <TouchableOpacity
                    key={p.place_id}
                    style={styles.predictionItem}
                    onPress={() => handleSelectPrediction(p)}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="location-outline" size={16} color={colors.primary} style={{ marginRight: 8, marginTop: 2 }} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.predictionMainText}>
                        {p.structured_formatting?.main_text || p.description}
                      </Text>
                      {!!p.structured_formatting?.secondary_text && (
                        <Text style={styles.predictionSubText} numberOfLines={1}>
                          {p.structured_formatting.secondary_text}
                        </Text>
                      )}
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {/* Danh sách các điểm dừng đã thêm cho nhánh */}
            {draftBranchStops.length > 0 && (
              <View style={styles.draftStopsList}>
                {draftBranchStops.map((stop, sIdx) => (
                  <View key={`${stop.destinationId || stop.place_id || stop.name}-${sIdx}`} style={styles.selectedPlaceCard}>
                    <View style={styles.draftStopIndexBadge}>
                      <Text style={styles.draftStopIndexText}>{sIdx + 1}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.selectedPlaceName} numberOfLines={1}>
                        {stop.name}
                      </Text>
                      {!!stop.address && (
                        <Text style={styles.selectedPlaceAddr} numberOfLines={1}>
                          {stop.address}
                        </Text>
                      )}
                    </View>
                    <TouchableOpacity
                      style={styles.draftStopRemoveBtn}
                      onPress={() => handleRemoveDraftStop(sIdx)}
                      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      accessibilityLabel="Xoá điểm dừng khỏi nhánh"
                    >
                      <Ionicons name="close-circle-outline" size={20} color={colors.danger} />
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}
          </View>

          {/* ── BƯỚC 3: THÔNG TIN NHÁNH, MÀU SẮC & PHÂN CÔNG THÀNH VIÊN ── */}
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeaderRow}>
              <View style={styles.stepBadge}>
                <Text style={styles.stepBadgeText}>3</Text>
              </View>
              <Text style={styles.sectionTitle}>Thông tin nhánh, Màu sắc & Thành viên</Text>
            </View>
            <Text style={styles.sectionHint}>
              Cấu hình mô tả nhánh, màu sắc nhận diện trên bản đồ và phân công các thành viên tham gia nhánh này.
            </Text>

            {/* Mô tả / mục đích nhánh (đồng bộ trực tiếp với trường description ở Backend) */}
            <Text style={styles.inputLabel}>Mô tả / mục đích phân nhánh</Text>
            <TextInput
              style={[styles.textInput, { minHeight: 68, textAlignVertical: 'top' }]}
              placeholder="Ví dụ: Săn mây Đỉnh Gió - đi sớm chuẩn bị đồ cắm trại..."
              placeholderTextColor={colors.textMuted}
              value={branchPurpose}
              onChangeText={(txt) => {
                setBranchPurpose(txt);
                setBranchName(txt);
              }}
              maxLength={2000}
              multiline
              numberOfLines={2}
            />

            {/* Bảng màu nhận diện dạng Dropdown */}
            <Text style={styles.inputLabel}>Màu sắc hiển thị trên bản đồ</Text>
            <TouchableOpacity
              style={styles.colorDropdownTrigger}
              onPress={() => setColorDropdownOpen((prev) => !prev)}
              activeOpacity={0.8}
            >
              <View style={styles.colorDropdownLeft}>
                <View style={[styles.colorDropdownPill, { backgroundColor: selectedColor }]} />
                <Text style={styles.colorDropdownSelectedLabel}>
                  {BRANCH_PALETTES.find((p) => p.hex.toLowerCase() === selectedColor.toLowerCase())?.label || 'Màu tuỳ chỉnh'}
                </Text>
              </View>
              <Ionicons name={colorDropdownOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.primary} />
            </TouchableOpacity>

            {colorDropdownOpen && (
              <View style={styles.colorDropdownMenu}>
                {BRANCH_PALETTES.map((pal) => {
                  const isSelected = selectedColor.toLowerCase() === pal.hex.toLowerCase();
                  return (
                    <TouchableOpacity
                      key={pal.id}
                      style={[styles.colorDropdownItem, isSelected && styles.colorDropdownItemActive]}
                      onPress={() => {
                        setSelectedColor(pal.hex);
                        setColorDropdownOpen(false);
                      }}
                      activeOpacity={0.7}
                    >
                      <View style={styles.colorDropdownItemLeft}>
                        <View style={[styles.colorPaletteCircle, { backgroundColor: pal.hex }]} />
                        <Text style={[styles.colorPaletteLabel, isSelected && styles.colorPaletteLabelActive]}>
                          {pal.label}
                        </Text>
                      </View>
                      {isSelected && <Ionicons name="checkmark-circle" size={18} color={colors.primary} />}
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {/* Phân công thành viên tham gia nhánh này (Tích hợp trong Bước 3) */}
            <Text style={[styles.inputLabel, { marginTop: 14 }]}>
              Phân công thành viên ({selectedMemberIds.length}/{tripMembers.length})
            </Text>

            {/* Nút bấm mở Dropdown danh sách thành viên */}
            <TouchableOpacity
              style={styles.memberDropdownTrigger}
              onPress={() => setMemberDropdownOpen((prev) => !prev)}
              activeOpacity={0.8}
            >
              <View style={styles.memberDropdownLeft}>
                <Feather name="users" size={17} color={colors.primary} style={{ marginRight: 8 }} />
                <Text style={styles.memberDropdownLabel}>
                  {selectedMemberIds.length > 0
                    ? `Đã chọn ${selectedMemberIds.length} thành viên cho nhánh này`
                    : 'Chọn thành viên tham gia nhánh này'}
                </Text>
              </View>
              <Ionicons name={memberDropdownOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.primary} />
            </TouchableOpacity>

            {/* Khung Dropdown mở rộng */}
            {memberDropdownOpen && (
              <View style={styles.memberDropdownContainer}>
                {/* Toolbar trong dropdown: Đếm số lượng & nút Chọn tất cả khả dụng */}
                <View style={styles.memberDropdownToolbar}>
                  <Text style={styles.memberDropdownCountText}>
                    Khả dụng: {availableMembers.length}/{tripMembers.length} thành viên
                  </Text>
                  <TouchableOpacity
                    style={styles.toggleAllBtnInside}
                    onPress={handleToggleAllMembers}
                    activeOpacity={0.7}
                  >
                    <Ionicons
                      name={
                        availableMembers.length > 0 &&
                          availableMembers.every((m) => selectedMemberIds.includes(m.userId || m.id))
                          ? 'close-circle-outline'
                          : 'checkbox-outline'
                      }
                      size={16}
                      color={colors.primary}
                      style={{ marginRight: 4 }}
                    />
                    <Text style={styles.toggleAllBtnInsideText}>
                      {availableMembers.length > 0 &&
                        availableMembers.every((m) => selectedMemberIds.includes(m.userId || m.id))
                        ? 'Bỏ chọn'
                        : 'Chọn tất cả khả dụng'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Danh sách thành viên */}
                <ScrollView
                  style={styles.memberDropdownScrollView}
                  nestedScrollEnabled={true}
                  showsVerticalScrollIndicator={true}
                >
                  {tripMembers.map((m) => {
                    const uId = m.userId || m.id;
                    const isSelected = selectedMemberIds.includes(uId);
                    const assignedInfo = assignedMembersMap[String(uId).toLowerCase()];
                    const isAssignedToOther = !!assignedInfo;

                    return (
                      <TouchableOpacity
                        key={uId}
                        style={[
                          styles.memberRowItem,
                          isSelected && styles.memberRowItemActive,
                          isAssignedToOther && styles.memberRowItemDisabled,
                        ]}
                        onPress={() => handleToggleMember(uId, m.nickname || m.username)}
                        activeOpacity={isAssignedToOther ? 0.9 : 0.75}
                      >
                        <Avatar
                          uri={m.avatar || null}
                          name={m.nickname || m.username || 'User'}
                          size="sm"
                          style={[styles.memberItemAvatar, isAssignedToOther && { opacity: 0.5 }]}
                        />
                        <View style={{ flex: 1, marginHorizontal: 8 }}>
                          <Text
                            style={[styles.memberItemName, isAssignedToOther && styles.memberItemNameDisabled]}
                            numberOfLines={1}
                          >
                            {m.nickname || m.username || 'Thành viên'}
                          </Text>
                          {isAssignedToOther ? (
                            <View style={styles.memberAssignedBadge}>
                              <Ionicons name="lock-closed" size={11} color={colors.danger} style={{ marginRight: 3 }} />
                              <Text style={styles.memberAssignedBadgeText} numberOfLines={1}>
                                Đã ở: {assignedInfo.branchName}
                              </Text>
                            </View>
                          ) : (
                            <Text style={styles.memberItemRole}>
                              {isLeaderRole(m.role) ? 'Trưởng đoàn' : 'Thành viên'}
                            </Text>
                          )}
                        </View>
                        <Ionicons
                          name={
                            isAssignedToOther
                              ? 'lock-closed-outline'
                              : isSelected
                                ? 'checkbox'
                                : 'square-outline'
                          }
                          size={22}
                          color={
                            isAssignedToOther
                              ? colors.danger
                              : isSelected
                                ? selectedColor
                                : colors.textMuted
                          }
                        />
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            )}
          </View>

          {/* ── NÚT THÊM / CẬP NHẬT NHÁNH ── */}
          <TouchableOpacity
            style={styles.addAnotherBranchBtn}
            onPress={handleAddNewBranchDraft}
            activeOpacity={0.8}
          >
            <Ionicons
              name={editingBranchId ? 'checkmark-circle-outline' : 'add-circle-outline'}
              size={19}
              color={colors.primary}
              style={{ marginRight: 6 }}
            />
            <Text
              style={styles.addAnotherBranchBtnText}
              numberOfLines={1}
              adjustsFontSizeToFit
              allowFontScaling={false}
            >
              {editingBranchId ? 'Cập nhật nhánh này' : 'Thêm nhánh khác'}
            </Text>
          </TouchableOpacity>

          {/* ── NÚT LƯU LỘ TRÌNH ĐA NHÁNH ── */}
          <TouchableOpacity
            style={[styles.submitButton, isSubmitting && styles.submitButtonDisabled]}
            onPress={handleSaveAllBranches}
            disabled={isSubmitting}
            activeOpacity={0.85}
          >
            {isSubmitting ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <MaterialCommunityIcons name="source-branch" size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
                <Text
                  style={styles.submitButtonText}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  allowFontScaling={false}
                >
                  Lưu lộ trình đa nhánh
                </Text>
              </>
            )}
          </TouchableOpacity>

          <View style={{ height: isKeyboardVisible ? 20 : 40 }} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  loadingContainer: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 14,
    fontSize: 15,
    color: colors.primary,
    fontWeight: '500',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#EFEBE6',
    backgroundColor: colors.background,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#F0ECE6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleWrap: {
    flex: 1,
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  headerSubtitle: {
    fontSize: 12,
    color: '#7A6E65',
    marginTop: 2,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
  },

  // Trip info card
  tripInfoCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#EFEBE6',
    elevation: 2,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    overflow: 'hidden',
  },
  tripInfoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  tripInfoTitleWrap: {
    flex: 1,
    marginRight: 10,
  },
  tripInfoName: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.textPrimary,
    letterSpacing: 0.3,
  },
  tripInfoSub: {
    fontSize: 12,
    color: '#7A6E65',
    marginTop: 3,
  },
  tripStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAF5EE',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#EFEBE6',
    overflow: 'hidden',
  },
  tripStatItem: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  tripStatVal: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  tripStatDivider: {
    width: 1,
    height: 14,
    backgroundColor: '#E5DED5',
    marginHorizontal: 4,
  },

  // Map preview card (Bản đồ to, trực quan, sắc nét)
  mapPreviewCard: {
    height: 360,
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#EFEBE6',
    backgroundColor: '#FFFFFF',
    elevation: 2,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
  },
  mapPreviewView: {
    ...StyleSheet.absoluteFill,
  },

  // Flow summary card
  flowSummaryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#EFEBE6',
    width: '100%',
    elevation: 2,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    overflow: 'hidden',
  },
  flowHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  flowHeaderTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.primary,
    letterSpacing: 0.8,
    marginLeft: 6,
  },
  flowNodesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
  },
  flowNodeItem: {
    flex: 1,
    alignItems: 'center',
    minWidth: 0,
    paddingHorizontal: 2,
  },
  flowNodeDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  flowNodeLabel: {
    fontSize: 10,
    color: '#7A6E65',
    fontWeight: '600',
  },
  flowNodeVal: {
    fontSize: 11,
    color: colors.textPrimary,
    fontWeight: '700',
    marginTop: 2,
    textAlign: 'center',
  },
  flowLineWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    width: 18,
    flexShrink: 0,
  },
  flowLineDash: {
    borderBottomWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.primary,
    width: 6,
  },

  // Saved branches list
  savedBranchesBox: {
    backgroundColor: '#FAF5EE',
    borderRadius: 14,
    padding: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#EFEBE6',
    overflow: 'hidden',
  },
  savedBranchesTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.primary,
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  savedBranchItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: '#EFEBE6',
    overflow: 'hidden',
  },
  savedBranchColorBar: {
    width: 4,
    height: 28,
    borderRadius: 2,
    marginRight: 10,
  },
  savedBranchName: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  savedBranchSub: {
    fontSize: 11,
    color: '#7A6E65',
    marginTop: 2,
  },
  savedBranchActionBtn: {
    padding: 6,
    marginRight: 2,
  },
  savedBranchDeleteBtn: {
    padding: 6,
  },
  savedBranchItemEditing: {
    borderColor: colors.primary,
    borderWidth: 1.5,
  },
  editingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  editingBannerText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.heading,
    flex: 1,
    marginRight: 8,
  },
  editingBannerCancel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  openTailToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 14,
    paddingVertical: 8,
    paddingHorizontal: 10,
    backgroundColor: colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  openTailToggleText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: colors.heading,
  },
  mergeStopsBlock: {
    marginTop: 12,
  },
  draftStopsList: {
    marginTop: 4,
    gap: 8,
  },
  draftStopIndexBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  draftStopIndexText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textLight,
  },
  draftStopRemoveBtn: {
    padding: 4,
    marginLeft: 6,
  },

  // Section card
  sectionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#EFEBE6',
    elevation: 2,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    overflow: 'hidden',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  stepBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  stepBadgeText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
    flex: 1,
  },
  sectionHint: {
    fontSize: 12,
    color: '#7A6E65',
    lineHeight: 18,
    marginBottom: 14,
  },

  // Stop search in Step 1
  stopSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F7F4F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: '#EFEBE6',
    marginBottom: 12,
  },
  stopSearchInput: {
    flex: 1,
    fontSize: 13,
    color: colors.textPrimary,
    paddingVertical: 0,
  },
  emptyStopsSearchText: {
    fontSize: 12,
    color: '#7A6E65',
    fontStyle: 'italic',
    paddingVertical: 8,
    paddingHorizontal: 4,
  },

  // Chips
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  stopChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F7F4F0',
    borderRadius: 20,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#EFEBE6',
    maxWidth: '100%',
  },
  stopChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  stopChipOrder: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#E5DED5',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
  },
  stopChipOrderActive: {
    backgroundColor: '#FFFFFF',
  },
  stopChipOrderText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.primary,
  },
  stopChipOrderTextActive: {
    color: colors.primary,
  },
  stopChipText: {
    fontSize: 13,
    color: colors.textPrimary,
    fontWeight: '600',
  },
  stopChipTextActive: {
    color: '#FFFFFF',
  },

  // Search box
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F7F4F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#EFEBE6',
    overflow: 'hidden',
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    color: colors.textPrimary,
  },
  predictionsList: {
    marginTop: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#EFEBE6',
    overflow: 'hidden',
  },
  predictionItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F0ECE6',
  },
  predictionMainText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  predictionSubText: {
    fontSize: 11,
    color: '#7A6E65',
    marginTop: 2,
  },
  selectedPlaceCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F0F9F1',
    borderRadius: 12,
    padding: 12,
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#C8E6C9',
    overflow: 'hidden',
  },
  selectedPlaceIconWrap: {
    marginRight: 10,
  },
  selectedPlaceName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1B5E20',
  },
  selectedPlaceAddr: {
    fontSize: 11,
    color: '#388E3C',
    marginTop: 2,
  },
  selectedPlaceBadge: {
    backgroundColor: '#2E7D32',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    marginLeft: 6,
  },
  selectedPlaceBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },

  // Form Inputs
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 6,
    marginTop: 4,
  },
  textInput: {
    backgroundColor: '#F7F4F0',
    borderWidth: 1,
    borderColor: '#EFEBE6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: colors.textPrimary,
    marginBottom: 12,
  },

  // Color Dropdown
  colorDropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F7F4F0',
    borderWidth: 1,
    borderColor: '#EFEBE6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  colorDropdownLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  colorDropdownPill: {
    width: 20,
    height: 20,
    borderRadius: 10,
    marginRight: 10,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  colorDropdownSelectedLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
    marginRight: 8,
  },
  colorDropdownMenu: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#EFEBE6',
    marginTop: 6,
    overflow: 'hidden',
  },
  colorDropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: colors.background,
  },
  colorDropdownItemActive: {
    backgroundColor: '#FAF5EE',
  },
  colorDropdownItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  colorPaletteCircle: {
    width: 16,
    height: 16,
    borderRadius: 8,
    marginRight: 10,
  },
  colorPaletteLabel: {
    fontSize: 13,
    color: colors.textPrimary,
    fontWeight: '600',
    marginRight: 8,
  },
  colorPaletteLabelActive: {
    fontWeight: '800',
    color: colors.primary,
  },

  // Member Dropdown
  memberDropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F7F4F0',
    borderWidth: 1,
    borderColor: '#EFEBE6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  memberDropdownLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  memberDropdownLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  memberDropdownContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#EFEBE6',
    marginTop: 8,
    overflow: 'hidden',
  },
  memberDropdownToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FAF5EE',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#EFEBE6',
  },
  memberDropdownCountText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  toggleAllBtnInside: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#EFEBE6',
    overflow: 'hidden',
  },
  toggleAllBtnInsideText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  memberDropdownScrollView: {
    maxHeight: 250,
  },
  memberRowItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#F7F4F0',
  },
  memberRowItemActive: {
    backgroundColor: '#FAF7F2',
  },
  memberItemAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#E5DED5',
  },
  memberItemName: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  memberItemRole: {
    fontSize: 11,
    color: '#7A6E65',
    marginTop: 1,
  },
  memberRowItemDisabled: {
    backgroundColor: '#FAF5F5',
    opacity: 0.85,
  },
  memberItemNameDisabled: {
    color: '#7A6E65',
  },
  memberAssignedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: colors.dangerBg,
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginTop: 2,
  },
  memberAssignedBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.danger,
  },

  // Add another branch button
  addAnotherBranchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderWidth: 1.5,
    borderColor: colors.primary,
    borderStyle: 'dashed',
    marginBottom: 16,
  },
  addAnotherBranchBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primary,
    includeFontPadding: false,
  },

  // Submit button
  submitButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 4,
  },
  submitButtonDisabled: {
    opacity: 0.6,
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    includeFontPadding: false,
  },
  missingMainRouteBox: {
    width: '100%',
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: 12,
    gap: 10,
  },
  missingMainRouteText: {
    fontSize: 13,
    color: colors.textSecondary,
    lineHeight: 19,
  },
  missingMainRouteBtn: {
    alignSelf: 'flex-start',
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    overflow: 'hidden',
  },
  missingMainRouteBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textLight,
  },
  placeSearchErrorText: {
    fontSize: 12,
    color: colors.danger,
    marginTop: 6,
    lineHeight: 17,
  },
});
