/**
 * CreateRouteScreen.tsx
 *
 * Phase 0 — Chọn Điểm Đầu & Điểm Cuối (search Goong Autocomplete qua Backend)
 * Phase 1 — Thêm Điểm Dừng giữa (tuỳ chọn)
 * Phase 2 — Xem lộ trình thật (gọi GET /v1/goong/directions qua Backend)
 *
 * Bản đồ:
 *   - Sử dụng SharedGoongMap chuẩn tông màu nâu đậm sang trọng, đồng bộ thương hiệu Road2D.
 *   - Gọi API qua backend proxy với X-Playground-Key để bảo vệ an toàn GOONG_REST_KEY.
 */

import React, { useState, useRef, useCallback, useMemo, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  ActivityIndicator,
  Platform,
  StatusBar,
  Keyboard,
  Alert,
  BackHandler,
  KeyboardAvoidingView,
  Animated,
  Dimensions,
  Easing,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { WebView } from 'react-native-webview';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { CreateRouteScreenNavigationProp } from '../../types/navigation';
import { SharedGoongMap, MapWaypoint } from '../../components/map/SharedGoongMap';
import {
  goongMapService,
  PlacePrediction,
  PlaceDetail,
  RouteLegResult,
  decodePolyline,
  isSyntheticPlaceId,
} from '../../services/api/goongMapService';
import planningService, { RoutePreviewSummary } from '../../services/api/planningService';
import tripService, { assignUnassignedMembersToBranch } from '../../services/api/tripService';
import { getDistance } from '../../utils/geoUtils';
import { useTripStore } from '../../store/useTripStore';
import { showTripErrorAlert } from '../../utils/tripError';
import { colors } from '../../theme/colors';
import { showToast } from '../../store/useToastStore';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');
// Chiều cao map khi bàn phím đóng: mở rộng bản đồ chiếm trọn không gian, ôm sát cụm ô nhập bên dưới
const NORMAL_MAP_HEIGHT = Math.max(Math.round(SCREEN_HEIGHT * 0.62), SCREEN_HEIGHT - 280);
// Chiều cao map khi bàn phím mở: co lại 120px để panel trồi lên trên bàn phím
const KEYBOARD_MAP_HEIGHT = 120;

const MAP_BG = '#241810';
const MAP_DARK = '#1A110B';

type Waypoint = PlaceDetail;
export interface StopWaypoint extends PlaceDetail {
  stayMinutes: number;
}

function isValidRouteCoord(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(lat === 0 && lng === 0)
  );
}

function normalizeIncomingEndpoint(raw: any, fallbackPrefix: string): Waypoint | null {
  if (!raw || !isValidRouteCoord(raw.lat, raw.lng)) return null;
  return {
    place_id: String(raw.place_id || raw.id || raw.destinationId || `${fallbackPrefix}_${raw.lat.toFixed(4)}_${raw.lng.toFixed(4)}`),
    ...(raw.locationId ? { locationId: String(raw.locationId) } : {}),
    name: String(raw.name || 'Địa điểm đã chọn'),
    address: String(raw.address || raw.name || ''),
    lat: raw.lat,
    lng: raw.lng,
  } as Waypoint;
}

function normalizeIncomingStops(rawStops: any): StopWaypoint[] {
  if (!Array.isArray(rawStops)) return [];
  return rawStops
    .map((raw, idx) => {
      const ep = normalizeIncomingEndpoint(raw, `stop_${idx}`);
      if (!ep) return null;
      const stay =
        typeof raw?.stayMinutes === 'number' && Number.isFinite(raw.stayMinutes)
          ? raw.stayMinutes
          : typeof raw?.stayOverTime === 'number' && Number.isFinite(raw.stayOverTime)
            ? raw.stayOverTime
            : 15;
      return {
        ...ep,
        stayMinutes: Math.max(0, stay),
      };
    })
    .filter((item): item is StopWaypoint => item !== null);
}
type RouteLeg = RouteLegResult;
type Phase = 0 | 1;

// ─── Search Box Component ─────────────────────────────────────────────────────
interface SearchBoxProps {
  placeholder: string;
  dotColor: string;
  value: Waypoint | null;
  onSelect: (wp: Waypoint) => void;
  onClear: () => void;
  biasLocation?: string;
  onFocus?: () => void;
}

const SearchBox: React.FC<SearchBoxProps> = ({
  placeholder,
  dotColor,
  value,
  onSelect,
  onClear,
  biasLocation,
  onFocus,
}) => {
  const [query, setQuery] = useState('');
  const [predictions, setPredictions] = useState<PlacePrediction[]>([]);
  const [loading, setLoading] = useState(false);
  const [focused, setFocused] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const handleChange = (text: string) => {
    setQuery(text);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const seq = ++reqSeqRef.current;
    if (!text.trim() || text.trim().length < 2) {
      setPredictions([]);
      setLoading(false);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      setLoading(true);
      const results = await goongMapService.searchPlaces(text, biasLocation);
      if (seq !== reqSeqRef.current) return;
      setPredictions(results);
      setLoading(false);
    }, 400);
  };

  const handleSelect = async (pred: PlacePrediction) => {
    setLoading(true);
    Keyboard.dismiss();
    setFocused(false);
    const detail = await goongMapService.getPlaceDetail(pred.place_id);
    setLoading(false);
    if (!detail) {
      Alert.alert(
        'Không tìm thấy toạ độ',
        'Không thể lấy thông tin chi tiết cho địa điểm này. Vui lòng chọn kết quả khác.'
      );
      return;
    }
    setPredictions([]);
    setQuery('');
    onSelect(detail);
  };

  const handleClear = () => {
    setQuery('');
    setPredictions([]);
    setFocused(false);
    onClear();
  };

  if (value) {
    return (
      <View style={sb.selectedRow}>
        <View style={[sb.dot, { backgroundColor: dotColor }]} />
        <View style={sb.selectedText}>
          <Text style={sb.selectedName} numberOfLines={1} ellipsizeMode="tail">
            {value.name}
          </Text>
          <Text style={sb.selectedAddr} numberOfLines={1} ellipsizeMode="tail">
            {value.address}
          </Text>
        </View>
        <TouchableOpacity
          style={sb.clearBtn}
          onPress={handleClear}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          activeOpacity={0.7}
        >
          <Ionicons name="close" size={16} color={colors.heading} />
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={{ width: '100%' }}>
      <View style={[sb.inputRow, focused && sb.inputRowFocused]}>
        <View style={[sb.dot, { backgroundColor: dotColor }]} />
        <TextInput
          style={sb.input}
          value={query}
          onChangeText={handleChange}
          placeholder={placeholder}
          placeholderTextColor={colors.textMuted}
          multiline={false}
          numberOfLines={1}
          onFocus={() => {
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => {
            if (!predictions.length) setFocused(false);
          }}
          returnKeyType="search"
        />
        {loading ? (
          <ActivityIndicator size="small" color={colors.primary} style={{ marginLeft: 6 }} />
        ) : query.length > 0 ? (
          <TouchableOpacity
            style={sb.inputClearBtn}
            onPress={() => {
              setQuery('');
              setPredictions([]);
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="close" size={16} color={colors.textSecondary} />
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Dropdown gợi ý render bên dưới input */}
      {predictions.length > 0 && (
        <View style={sb.dropdown}>
          <ScrollView
            style={{ maxHeight: 200 }}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {predictions.map((p) => (
              <TouchableOpacity
                key={p.place_id}
                style={sb.predItem}
                onPress={() => handleSelect(p)}
              >
                <Ionicons
                  name="location-outline"
                  size={15}
                  color={colors.primary}
                  style={{ flexShrink: 0, marginRight: 8 }}
                />
                <View style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
                  <Text style={sb.predName} numberOfLines={1} ellipsizeMode="tail">
                    {p.structured_formatting?.main_text ?? p.description.split(',')[0]}
                  </Text>
                  <Text style={sb.predAddr} numberOfLines={1} ellipsizeMode="tail">
                    {p.structured_formatting?.secondary_text ??
                      p.description.split(',').slice(1).join(',').trim()}
                  </Text>
                </View>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}
    </View>
  );
};

const sb = StyleSheet.create({
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F7F3EE',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 10,
    minHeight: 40,
    marginBottom: 4,
    overflow: 'hidden',
  },
  inputRowFocused: {
    borderColor: colors.primary,
    backgroundColor: '#FFFFFF',
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 8,
    flexShrink: 0,
  },
  input: {
    flex: 1,
    fontSize: 13,
    color: colors.textPrimary,
    paddingVertical: 0,
    paddingHorizontal: 0,
    height: 38,
    textAlignVertical: 'center',
    minWidth: 0,
  },
  inputClearBtn: {
    padding: 5,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 4,
    flexShrink: 0,
  },
  selectedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F7F3EE',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.primary,
    paddingHorizontal: 10,
    paddingVertical: 5,
    minHeight: 44,
    marginBottom: 4,
    overflow: 'hidden',
  },
  selectedText: {
    flex: 1,
    flexShrink: 1,
    marginRight: 6,
    minWidth: 0,
    overflow: 'hidden',
  },
  clearBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#EAE1D7',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  selectedName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.heading,
    flexShrink: 1,
  },
  selectedAddr: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 1,
    flexShrink: 1,
  },
  dropdown: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    marginBottom: 8,
    elevation: 3,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
  },
  predItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F5EFE9',
    overflow: 'hidden',
  },
  predName: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.heading,
    flexShrink: 1,
  },
  predAddr: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 1,
    flexShrink: 1,
  },
});

// ─── Main Screen ──────────────────────────────────────────────────────────────
export const CreateRouteScreen: React.FC = () => {
  const navigation = useNavigation<CreateRouteScreenNavigationProp>();
  const route = useRoute<any>();
  const webviewRef = useRef<WebView>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const [phase, setPhase] = useState<Phase>(0);
  const [origin, setOrigin] = useState<Waypoint | null>(() =>
    normalizeIncomingEndpoint(route.params?.initialOrigin, 'origin')
  );
  const [destination, setDestination] = useState<Waypoint | null>(() =>
    normalizeIncomingEndpoint(route.params?.initialDestination, 'dest')
  );
  const [stops, setStops] = useState<StopWaypoint[]>(() =>
    normalizeIncomingStops(route.params?.initialStops)
  );
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
  const mapHeightAnim = useRef(new Animated.Value(NORMAL_MAP_HEIGHT)).current;

  // Lắng nghe dữ liệu ban đầu khi được điều hướng từ chuyến đi cũ hoặc combo
  useEffect(() => {
    const nextOrigin = normalizeIncomingEndpoint(route.params?.initialOrigin, 'origin');
    const nextDest = normalizeIncomingEndpoint(route.params?.initialDestination, 'dest');
    const nextStops = normalizeIncomingStops(route.params?.initialStops);
    if (nextOrigin) {
      setOrigin(nextOrigin);
    }
    if (nextDest) {
      setDestination(nextDest);
    }
    if (nextStops.length > 0) {
      setStops(nextStops);
    }
  }, [route.params?.initialOrigin, route.params?.initialDestination, route.params?.initialStops]);

  // Đảo chiều điểm đầu - điểm cuối và tự động đảo ngược thứ tự các trạm dừng
  const handleSwapOriginDestination = () => {
    if (!origin && !destination) return;
    const tempOrigin = origin;
    setOrigin(destination);
    setDestination(tempOrigin);
    if (stops.length > 0) {
      setStops((prev) => [...prev].reverse());
    }
  };

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, () => {
      setIsKeyboardVisible(true);
      Animated.timing(mapHeightAnim, {
        toValue: KEYBOARD_MAP_HEIGHT,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start();
    });

    const hideSub = Keyboard.addListener(hideEvent, () => {
      setIsKeyboardVisible(false);
      Animated.timing(mapHeightAnim, {
        toValue: NORMAL_MAP_HEIGHT,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }).start();
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // Stop search state
  const [stopQuery, setStopQuery] = useState('');
  const [stopPreds, setStopPreds] = useState<PlacePrediction[]>([]);
  const [stopLoading, setStopLoading] = useState(false);
  const stopDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopReqSeqRef = useRef(0);
  const isFinishingRef = useRef(false);

  useEffect(() => {
    return () => {
      if (stopDebounceRef.current) clearTimeout(stopDebounceRef.current);
    };
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (phase > 0) {
        setPhase(0);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [phase]);

  // Routing
  const [legs, setLegs] = useState<RouteLeg[]>([]);
  const [routeLoading, setRouteLoading] = useState(false);

  // Preview route via planning API (v1/planning/review / preview)
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [previewSummary, setPreviewSummary] = useState<RoutePreviewSummary | null>(null);

  const allWaypoints: Waypoint[] = useMemo(() => [
    ...(origin ? [origin] : []),
    ...stops,
    ...(destination ? [destination] : []),
  ], [origin, stops, destination]);

  const canProceed = !!origin && !!destination;

  // Chuyển waypoints sang format của SharedGoongMap
  const mapWaypoints: MapWaypoint[] = useMemo(() => {
    return allWaypoints.map((wp, i) => {
      const isFirst = i === 0;
      const isLast = i === allWaypoints.length - 1 && allWaypoints.length > 1;
      return {
        id: wp.place_id,
        name: wp.name,
        lat: wp.lat,
        lng: wp.lng,
        label: isFirst ? 'Điểm xuất phát' : isLast ? 'Điểm đến' : `Trạm ${i}`,
        type: isFirst ? 'start' : isLast ? 'end' : 'stop',
      };
    });
  }, [allWaypoints]);

  // Danh sách toạ độ tuyến đường
  const routeCoords = useMemo(() => {
    return legs.flatMap((l) => l.coords);
  }, [legs]);

  // Tự động focus camera vào điểm vừa chọn (khi chỉ có 1 điểm)
  useEffect(() => {
    if (allWaypoints.length === 1 && webviewRef.current) {
      const wp = allWaypoints[0];
      webviewRef.current.postMessage(
        JSON.stringify({
          type: 'FLY_TO',
          lat: wp.lat,
          lng: wp.lng,
          zoom: 15,
        })
      );
    }
  }, [allWaypoints]);

  // ── Stop search ──
  const handleStopQuery = useCallback(
    (text: string) => {
      setStopQuery(text);
      if (stopDebounceRef.current) clearTimeout(stopDebounceRef.current);
      const seq = ++stopReqSeqRef.current;
      if (!text.trim() || text.trim().length < 2) {
        setStopPreds([]);
        setStopLoading(false);
        return;
      }
      stopDebounceRef.current = setTimeout(async () => {
        setStopLoading(true);
        const bias = origin ? `${origin.lat},${origin.lng}` : undefined;
        const results = await goongMapService.searchPlaces(text, bias);
        if (seq !== stopReqSeqRef.current) return;
        setStopPreds(results);
        setStopLoading(false);
      }, 400);
    },
    [origin]
  );

  const addStop = useCallback(async (pred: PlacePrediction) => {
    setStopLoading(true);
    Keyboard.dismiss();
    const detail = await goongMapService.getPlaceDetail(pred.place_id);
    setStopLoading(false);
    if (!detail) {
      Alert.alert(
        'Không tìm thấy toạ độ',
        'Không thể lấy thông tin chi tiết cho điểm dừng này. Vui lòng chọn kết quả khác.'
      );
      return;
    }
    setStops((prev) => [...prev, { ...detail, stayMinutes: 15 }]);
    setStopQuery('');
    setStopPreds([]);
  }, []);

  const moveStop = useCallback((index: number, direction: -1 | 1) => {
    setStops((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const temp = next[index];
      next[index] = next[target];
      next[target] = temp;
      return next;
    });
  }, []);

  const updateStopStay = useCallback((index: number, minutes: number) => {
    setStops((prev) =>
      prev.map((s, i) => (i === index ? { ...s, stayMinutes: Math.max(0, minutes) } : s))
    );
  }, []);

  const fmtDistance = (m: number) =>
    m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;

  const fmtDuration = (s: number) => {
    const mins = Math.round(s / 60);
    if (mins < 60) return `${mins} phút`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h} giờ ${m > 0 ? `${m}p` : ''}`;
  };

  // Giữ tay trên map 2s để chọn điểm trực tiếp
  const handleMapLongPress = useCallback(async (coord: { lat: number; lng: number }) => {
    try {
      const place = await goongMapService.reverseGeocode(coord.lat, coord.lng);
      if (!place) return;

      if (isSyntheticPlaceId(place.place_id)) {
        Alert.alert(
          'Chưa xác định được địa chỉ hợp lệ',
          'Hệ thống chưa lấy được mã địa điểm tại vị trí này để lưu lên máy chủ. Vui lòng giữ gần đường lớn/địa danh hoặc tìm kiếm theo tên địa điểm.'
        );
        return;
      }

      if (phase === 0) {
        if (!origin) {
          setOrigin(place);
          showToast(`Đã chọn điểm đi: ${place.name}`);
        } else if (!destination) {
          setDestination(place);
          showToast(`Đã chọn điểm đến: ${place.name}`);
        } else {
          Alert.alert(
            'Đã có đủ điểm đầu và cuối',
            `Bạn muốn thay đổi điểm đến thành "${place.name}" hay giữ nguyên?`,
            [
              { text: 'Giữ nguyên', style: 'cancel' },
              {
                text: 'Đổi điểm đến',
                onPress: () => setDestination(place),
              },
            ]
          );
        }
      } else if (phase === 1) {
        setStops((prev) => [...prev, { ...place, stayMinutes: 15 }]);
        showToast(`Đã thêm điểm dừng: ${place.name}`);
      }
    } catch {
      Alert.alert(
        'Không thể chọn vị trí',
        'Chưa thể xác định địa chỉ tại toạ độ này. Vui lòng thử lại hoặc tìm bằng thanh tìm kiếm.'
      );
    }
  }, [phase, origin, destination]);

  // ── Tự động tính tuyến đường khi đã chọn đủ điểm xuất phát và điểm đến (hiển thị trực tiếp trên map như Google Maps) ──
  useEffect(() => {
    let isCancelled = false;

    if (!origin || !destination) {
      setLegs([]);
      setPreviewSummary(null);
      setIsPreviewLoading(false);
      return;
    }

    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const fetchDirectRoute = async () => {
      setIsPreviewLoading(true);
      const pts: Waypoint[] = [origin, ...stops, destination];
      const hasLocationIds = pts.every((p) =>
        Boolean((p as { locationId?: string }).locationId && UUID_RE.test(String((p as { locationId?: string }).locationId)))
      );
      const hasSyntheticId =
        !hasLocationIds &&
        pts.some((p) => {
          const pid = String(p.place_id || '').trim();
          return (
            !pid ||
            UUID_RE.test(pid) ||
            pid.startsWith('origin_') ||
            pid.startsWith('dest_') ||
            pid.startsWith('stop_') ||
            pid.startsWith('loc_') ||
            pid.startsWith('pin_') ||
            pid.startsWith('rev_') ||
            pid.startsWith('ep_')
          );
        });
      try {
        if (hasSyntheticId) {
          throw new Error('use_goong_directions_fallback');
        }
        const summary = hasLocationIds
          ? await (async () => {
            const locIds = pts.map((p) => String((p as { locationId?: string }).locationId));
            const raw = await planningService.previewLocations(locIds);
            const totalDistM = (raw.legs || []).reduce((s, l) => s + (l.distanceM || 0), 0);
            const totalDurS = (raw.legs || []).reduce((s, l) => s + (l.durationS || 0), 0);
            const allC: [number, number][] = [];
            (raw.legs || []).forEach((l) => {
              const decoded = l.polyline ? decodePolyline(l.polyline) : [];
              if (decoded.length >= 2) {
                if (allC.length > 0) allC.push(...decoded.slice(1));
                else allC.push(...decoded);
              }
            });
            return {
              locations: raw.locations,
              legs: raw.legs,
              totalDistanceM: totalDistM,
              totalDurationS: totalDurS,
              distanceFormatted: fmtDistance(totalDistM),
              durationFormatted: fmtDuration(totalDurS),
              polylineCoords: allC,
              raw,
            } as RoutePreviewSummary;
          })()
          : await planningService.previewRouteFromWaypoints(pts);
        if (isCancelled) return;

        if (summary.legs && summary.legs.length > 0) {
          setLegs(
            summary.legs.map((l) => ({
              coords: l.polyline ? decodePolyline(l.polyline) : [],
              distanceM: l.distanceM,
              durationS: l.durationS,
            }))
          );
        }
        setPreviewSummary(summary);
      } catch {
        if (isCancelled) return;
        // Fallback gọi Goong directions từng chặng gồm cả trạm dừng
        try {
          const builtLegs: Array<{ coords: [number, number][]; distanceM: number; durationS: number }> = [];
          let totalDistM = 0;
          let totalDurS = 0;
          const allCoords: [number, number][] = [];
          for (let i = 0; i < pts.length - 1; i++) {
            const leg = await goongMapService.getDirections(
              { lat: pts[i].lat, lng: pts[i].lng },
              { lat: pts[i + 1].lat, lng: pts[i + 1].lng },
              'bike'
            );
            if (isCancelled) return;
            if (leg) {
              builtLegs.push(leg);
              totalDistM += leg.distanceM || 0;
              totalDurS += leg.durationS || 0;
              if (leg.coords.length >= 2) {
                if (allCoords.length > 0) allCoords.push(...leg.coords.slice(1));
                else allCoords.push(...leg.coords);
              }
            }
          }
          if (builtLegs.length > 0) {
            setLegs(builtLegs);
            setPreviewSummary({
              locations: pts.map((p, idx) => ({
                locationId: p.place_id || `pt_${idx}`,
                name: p.name,
                lat: p.lat,
                lng: p.lng,
              })),
              legs: builtLegs.map((l, idx) => ({
                from: { name: pts[idx].name, stayOverTime: 0 },
                to: { name: pts[idx + 1].name, stayOverTime: 0 },
                vehicle: 'bike',
                polyline: '',
                distanceM: l.distanceM,
                durationS: l.durationS,
              })),
              totalDistanceM: totalDistM,
              totalDurationS: totalDurS,
              distanceFormatted: fmtDistance(totalDistM),
              durationFormatted: fmtDuration(totalDurS),
              polylineCoords: allCoords,
              raw: {} as any,
            });
          }
        } catch {
          // Bỏ qua lỗi fallback để trải nghiệm người dùng không bị gián đoạn
        }
      } finally {
        if (!isCancelled) {
          setIsPreviewLoading(false);
        }
      }
    };

    fetchDirectRoute();

    return () => {
      isCancelled = true;
    };
  }, [origin, destination, stops]);

  // ── Tối ưu thứ tự điểm dừng cho đường ngắn nhất (GET /v1/goong/trips) ──
  const handleOptimizeStopsOrder = useCallback(async () => {
    if (!origin || !destination || stops.length < 2) return;

    if (allWaypoints.length < 10) {
      Alert.alert(
        'Cần tối thiểu 10 điểm để tối ưu',
        `Thuật toán tối ưu thứ tự trạm dừng (GET /v1/goong/trips) yêu cầu tổng cộng ít nhất 10 điểm trên tuyến (hiện có ${allWaypoints.length}/10 điểm gồm điểm đầu, các trạm dừng và điểm cuối).`
      );
      return;
    }

    setIsOptimizing(true);
    try {
      const result = await goongMapService.optimizeTrip({
        origin: { lat: origin.lat, lng: origin.lng },
        destination: { lat: destination.lat, lng: destination.lng },
        waypoints: stops.map((s) => ({ lat: s.lat, lng: s.lng })),
        roundtrip: false,
        vehicle: 'bike',
      });

      if (!result || !Array.isArray(result.visit_order) || result.visit_order.length === 0) {
        Alert.alert('Không thể tối ưu lộ trình', 'Chưa thể tối ưu thứ tự điểm dừng lúc này. Vui lòng thử lại.');
        return;
      }

      const sortedStops = [...result.visit_order].sort(
        (a, b) => a.trips_index - b.trips_index || a.waypoint_index - b.waypoint_index
      );
      const pickedIndices = new Set<number>();
      const reordered: StopWaypoint[] = [];

      for (const item of sortedStops) {
        const stopIdx = item.input_index - 1;
        if (stopIdx >= 0 && stopIdx < stops.length && !pickedIndices.has(stopIdx)) {
          pickedIndices.add(stopIdx);
          reordered.push(stops[stopIdx]);
        }
      }
      stops.forEach((st, idx) => {
        if (!pickedIndices.has(idx)) {
          reordered.push(st);
        }
      });

      setStops(reordered);

      const primaryTrip = result.trips?.[0];
      if (primaryTrip?.geometry) {
        const decodedCoords = decodePolyline(primaryTrip.geometry);
        if (decodedCoords.length >= 2) {
          setLegs([
            {
              coords: decodedCoords,
              distanceM: Math.round(primaryTrip.distance || 0),
              durationS: Math.round(primaryTrip.duration || 0),
            },
          ]);
        }
      }

      const distLabel = primaryTrip?.distance ? fmtDistance(primaryTrip.distance) : '';
      showToast(
        distLabel
          ? `Đã tối ưu lộ trình (~${distLabel})`
          : 'Đã tối ưu thứ tự điểm dừng'
      );
    } catch (err: unknown) {
      showTripErrorAlert('Lỗi tối ưu lộ trình', err, 'Không thể tối ưu thứ tự trạm dừng.');
    } finally {
      setIsOptimizing(false);
    }
  }, [origin, destination, stops, allWaypoints]);

  // ── Tính toán lộ trình (ưu tiên POST /v1/planning/preview) và quay trở lại CreateTripScreen ──
  const fetchRouteAndFinish = useCallback(async () => {
    if (isFinishingRef.current) return;

    const pts = allWaypoints;
    if (origin && destination) {
      const sameRealPlaceId =
        !isSyntheticPlaceId(origin.place_id) &&
        !isSyntheticPlaceId(destination.place_id) &&
        origin.place_id === destination.place_id;
      const distM = getDistance(
        { latitude: origin.lat, longitude: origin.lng },
        { latitude: destination.lat, longitude: destination.lng }
      );
      if (sameRealPlaceId || distM < 30) {
        Alert.alert(
          'Điểm đi và điểm đến trùng nhau',
          'Vui lòng chọn điểm đến cách điểm xuất phát tối thiểu 30m để tạo lộ trình hợp lệ.'
        );
        return;
      }
    }

    const pinOnlyWp = pts.find((wp) => String(wp.place_id || '').startsWith('pin_'));
    if (pinOnlyWp) {
      Alert.alert(
        'Địa điểm chưa có mã bản đồ',
        `"${pinOnlyWp.name || 'Vị trí ghim tay'}" chưa có mã địa điểm hợp lệ để lưu lên máy chủ. Vui lòng chọn lại địa điểm này từ ô tìm kiếm.`
      );
      return;
    }

    isFinishingRef.current = true;
    const attachToTripId = route.params?.attachToTripId;

    if (attachToTripId) {
      setRouteLoading(true);
      try {
        const destIds: string[] = [];
        for (let idx = 0; idx < allWaypoints.length; idx++) {
          const wp = allWaypoints[idx];
          const isEndpoint = idx === 0 || idx === allWaypoints.length - 1;
          const resolved = await planningService.resolveWaypointLocationId({
            locationId: (wp as { locationId?: string }).locationId,
            place_id: wp.place_id,
            name: wp.name,
            lat: wp.lat,
            lng: wp.lng,
          });
          if (!resolved?.locationId) {
            throw new Error(`Không thể xác định địa điểm "${wp.name || 'Điểm dừng'}".`);
          }
          const forked = await planningService.forkLocation(resolved.locationId, {
            name: wp.name || (idx === 0 ? 'Điểm xuất phát' : idx === allWaypoints.length - 1 ? 'Điểm đến' : 'Điểm dừng'),
            stayOverTime: isEndpoint ? 0 : ((wp as { stayMinutes?: number }).stayMinutes ?? 15),
          });
          destIds.push(forked.destinationId);
        }
        const savedGraph = await tripService.setTripGraph(attachToTripId, [destIds], [false]);
        await tripService.computeStoredTravels(attachToTripId);
        const mainBranchId = savedGraph?.branches?.[0]?.id;
        if (mainBranchId) {
          try {
            const members = await tripService.getTripMembers(attachToTripId);
            await assignUnassignedMembersToBranch(
              attachToTripId,
              mainBranchId,
              members,
              new Set([mainBranchId])
            );
          } catch {
            // Pre-flight at StartTrip will retry assignment if needed
          }
        }
        await useTripStore.getState().getTripById(attachToTripId);
        showToast('Đã lưu lộ trình chuyến đi');
        navigation.goBack();
      } catch (err: unknown) {
        showTripErrorAlert(
          'Không thể gắn lộ trình',
          err,
          'Chưa thể lưu lộ trình mới vào chuyến đi này. Vui lòng thử lại.'
        );
      } finally {
        isFinishingRef.current = false;
        setRouteLoading(false);
      }
      return;
    }

    setRouteLoading(true);
    setLegs([]);
    let results: RouteLeg[] = [];
    let mainBranchPreview: any = undefined;
    let usedBackendPreview = false;

    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const allHaveLocationIds = pts.every((wp) => {
      const lid = String((wp as { locationId?: string }).locationId || '').trim();
      return UUID_RE.test(lid);
    });
    const hasRealPlaceIds = pts.every((wp) => {
      const pid = String(wp.place_id || '').trim();
      return (
        pid.length > 0 &&
        !UUID_RE.test(pid) &&
        !pid.startsWith('origin_') &&
        !pid.startsWith('dest_') &&
        !pid.startsWith('stop_') &&
        !pid.startsWith('loc_') &&
        !pid.startsWith('pin_') &&
        !pid.startsWith('rev_') &&
        !pid.startsWith('ep_')
      );
    });

    if (allHaveLocationIds && pts.length >= 2) {
      try {
        const locIds = pts.map((p) => String((p as { locationId?: string }).locationId));
        const rawPreview = await planningService.previewLocations(locIds);
        if (rawPreview && Array.isArray(rawPreview.legs) && rawPreview.legs.length === pts.length - 1) {
          mainBranchPreview = rawPreview;
          results = rawPreview.legs.map((leg, i) => ({
            coords:
              leg.polyline
                ? decodePolyline(leg.polyline)
                : [
                  [pts[i].lng, pts[i].lat],
                  [pts[i + 1].lng, pts[i + 1].lat],
                ],
            distanceM: leg.distanceM || 0,
            durationS: leg.durationS || 0,
          }));
          usedBackendPreview = true;
        }
      } catch {
        usedBackendPreview = false;
      }
    }

    if (!usedBackendPreview && hasRealPlaceIds && pts.length >= 2) {
      try {
        const preview = await planningService.previewRouteFromWaypoints(
          pts.map((p) => ({
            locationId: (p as { locationId?: string }).locationId,
            place_id: p.place_id,
            name: p.name,
            lat: p.lat,
            lng: p.lng,
          }))
        );
        if (preview && Array.isArray(preview.legs) && preview.legs.length === pts.length - 1) {
          mainBranchPreview = preview.raw;
          results = preview.legs.map((leg, i) => ({
            coords:
              leg.polyline
                ? decodePolyline(leg.polyline)
                : [
                  [pts[i].lng, pts[i].lat],
                  [pts[i + 1].lng, pts[i + 1].lat],
                ],
            distanceM: leg.distanceM || 0,
            durationS: leg.durationS || 0,
          }));
          usedBackendPreview = true;
        }
      } catch {
        usedBackendPreview = false;
      }
    }

    let hasError = false;
    if (!usedBackendPreview) {
      for (let i = 0; i < pts.length - 1; i++) {
        const leg = await goongMapService.getDirections(
          { lat: pts[i].lat, lng: pts[i].lng },
          { lat: pts[i + 1].lat, lng: pts[i + 1].lng },
          'bike'
        );
        if (!leg) {
          hasError = true;
        }
        results.push(
          leg ?? {
            coords: [
              [pts[i].lng, pts[i].lat],
              [pts[i + 1].lng, pts[i + 1].lat],
            ],
            distanceM: 0,
            durationS: 0,
          }
        );
      }
    }

    setLegs(results);
    setRouteLoading(false);
    isFinishingRef.current = false;

    if (hasError) {
      Alert.alert(
        'Lưu ý lộ trình',
        'Có chặng đường chưa tải được điều hướng chi tiết. Hệ thống sẽ kết nối đường thẳng trên bản đồ.'
      );
    }

    const totalDist = results.reduce((s, l) => s + l.distanceM, 0);
    const travelDurationS = results.reduce((s, l) => s + l.durationS, 0);
    const restDurationMinutes = stops.reduce((s, st) => s + (st.stayMinutes ?? 15), 0);
    const totalDurationS = travelDurationS + restDurationMinutes * 60;

    const customRoute = {
      id: 'route_' + Date.now(),
      name: route.params?.initialTripName || `${origin?.name} → ${destination?.name}`,
      distance: fmtDistance(totalDist),
      distanceM: totalDist,
      travelDurationS,
      travelDurationFormatted: fmtDuration(travelDurationS),
      restDurationMinutes,
      totalDurationS,
      duration: fmtDuration(totalDurationS),
      stopsCount: stops.length,
      origin,
      destination,
      stops: stops.map((s, idx) => ({
        ...s,
        order: idx + 1,
        stayMinutes: s.stayMinutes ?? 15,
      })),
      waypoints: allWaypoints,
      legs: results,
      polylineCoords: results.flatMap((l) => l.coords),
      mainBranchPreview,
    };

    (navigation as any).navigate('CreateTrip', {
      customRoute,
      initialTripName: route.params?.initialTripName,
      initialMembers: route.params?.initialMembers,
    });
  }, [allWaypoints, origin, destination, stops, navigation, route.params]);

  // ── CTA Helpers ──
  const getCtaLabel = () => {
    if (phase === 0) return canProceed ? 'Thêm điểm dừng' : 'Tiếp tục';
    return routeLoading ? 'Đang tính lộ trình...' : 'Hoàn tất';
  };

  const ctaDisabled = (phase === 0 && !canProceed) || routeLoading;

  const handleCta = () => {
    if (phase === 0 && canProceed) {
      setPhase(1);
    } else if (phase === 1 && !routeLoading) {
      fetchRouteAndFinish();
    }
  };

  // ── Phase panels ──
  const renderPhase0 = () => (
    <View style={styles.panel}>
      <Text style={styles.panelLabel}>Điểm xuất phát</Text>
      <SearchBox
        placeholder="Tìm điểm xuất phát..."
        dotColor={colors.success}
        value={origin}
        onSelect={setOrigin}
        onClear={() => setOrigin(null)}
        onFocus={() => {
          setTimeout(() => {
            scrollRef.current?.scrollTo({ y: 0, animated: true });
          }, 100);
        }}
      />
      {/* Nút Đảo Chiều Lộ Trình (Đổi điểm đầu, điểm cuối và tự đảo các trạm dừng) */}
      <View style={styles.swapDividerRow}>
        <View style={styles.swapDividerLine} />
        <TouchableOpacity
          style={styles.swapCircleBtn}
          onPress={handleSwapOriginDestination}
          activeOpacity={0.75}
        >
          <Ionicons name="swap-vertical" size={17} color={colors.primary} style={{ marginRight: 4 }} />
          <Text style={styles.swapBtnText} numberOfLines={1} allowFontScaling={false}>
            Đảo chiều điểm đầu - cuối
          </Text>
        </TouchableOpacity>
        <View style={styles.swapDividerLine} />
      </View>
      <Text style={styles.panelLabel}>Điểm đến</Text>
      <SearchBox
        placeholder="Tìm điểm đến..."
        dotColor={colors.danger}
        value={destination}
        onSelect={setDestination}
        onClear={() => setDestination(null)}
        biasLocation={origin ? `${origin.lat},${origin.lng}` : undefined}
        onFocus={() => {
          setTimeout(() => {
            scrollRef.current?.scrollTo({ y: 75, animated: true });
          }, 100);
        }}
      />
    </View>
  );

  const renderPhase1 = () => (
    <View style={styles.panel}>
      {/* Summary */}
      <View style={styles.routeSummary}>
        <View style={[styles.chip, { backgroundColor: '#E8F5E9' }]}>
          <View style={[styles.chipDot, { backgroundColor: colors.success }]} />
          <Text
            style={[styles.chipText, { color: '#2E7D32' }]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {origin?.name}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={14} color={colors.textSecondary} style={{ flexShrink: 0 }} />
        <View style={[styles.chip, { backgroundColor: '#FFEBEE' }]}>
          <View style={[styles.chipDot, { backgroundColor: colors.danger }]} />
          <Text
            style={[styles.chipText, { color: '#C62828' }]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {destination?.name}
          </Text>
        </View>
      </View>

      <View style={styles.phase1HeaderRow}>
        <Text style={[styles.panelLabel, { flex: 1, marginBottom: 0 }]}>
          Điểm dừng dọc đường (tuỳ chọn)
        </Text>
        {allWaypoints.length >= 10 && (
          <TouchableOpacity
            style={[
              styles.optimizeStopsBtn,
              isOptimizing && { opacity: 0.7 },
            ]}
            onPress={handleOptimizeStopsOrder}
            disabled={isOptimizing}
            activeOpacity={0.8}
          >
            {isOptimizing ? (
              <ActivityIndicator size="small" color={colors.primary} style={{ marginRight: 5 }} />
            ) : (
              <Ionicons
                name="swap-vertical-outline"
                size={14}
                color={colors.primary}
                style={{ marginRight: 4 }}
              />
            )}
            <Text
              style={styles.optimizeStopsBtnText}
              numberOfLines={1}
            >
              {isOptimizing ? 'Đang tối ưu...' : 'Tối ưu thứ tự'}
            </Text>
          </TouchableOpacity>
        )}
      </View>
      <Text style={styles.panelHint}>
        Thêm các trạm dừng chân hoặc quán ăn yêu thích dọc tuyến đường của bạn.
      </Text>

      {stops.map((s, i) => (
        <View key={s.place_id + i} style={styles.stopCard}>
          <View style={styles.stopCardHeader}>
            <View style={styles.stopBadge}>
              <Text style={styles.stopBadgeText}>{i + 1}</Text>
            </View>
            <View style={styles.stopInfo}>
              <Text style={styles.stopName} numberOfLines={1}>
                {s.name}
              </Text>
              <Text style={styles.stopAddr} numberOfLines={1}>
                {s.address}
              </Text>
            </View>
            {stops.length > 1 && (
              <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: 4 }}>
                <TouchableOpacity
                  onPress={() => moveStop(i, -1)}
                  disabled={i === 0}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 4 }}
                  style={[styles.stopDeleteBtn, { opacity: i === 0 ? 0.3 : 1, paddingHorizontal: 4 }]}
                >
                  <Ionicons name="chevron-up" size={17} color={colors.heading} />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => moveStop(i, 1)}
                  disabled={i === stops.length - 1}
                  hitSlop={{ top: 6, bottom: 6, left: 4, right: 6 }}
                  style={[styles.stopDeleteBtn, { opacity: i === stops.length - 1 ? 0.3 : 1, paddingHorizontal: 4 }]}
                >
                  <Ionicons name="chevron-down" size={17} color={colors.heading} />
                </TouchableOpacity>
              </View>
            )}
            <TouchableOpacity
              onPress={() => setStops((prev) => prev.filter((_, j) => j !== i))}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={styles.stopDeleteBtn}
            >
              <Ionicons name="trash-outline" size={17} color={colors.primary} />
            </TouchableOpacity>
          </View>

          {/* Ô nhập thời gian dừng nghỉ */}
          <View style={styles.stayTimeBox}>
            <View style={styles.stayTimeHeader}>
              <Ionicons name="time-outline" size={15} color={colors.primary} />
              <Text style={styles.stayTimeLabel}>Thời gian dừng nghỉ:</Text>
              <View style={styles.stayInputWrapper}>
                <TextInput
                  style={styles.stayInput}
                  value={String(s.stayMinutes ?? 15)}
                  onChangeText={(val) => {
                    const num = parseInt(val.replace(/[^0-9]/g, '')) || 0;
                    updateStopStay(i, num);
                  }}
                  keyboardType="number-pad"
                  maxLength={3}
                />
                <Text style={styles.stayInputUnit}>phút</Text>
              </View>
            </View>

            {/* Quick chips */}
            <View style={styles.quickStayRow}>
              {[15, 30, 45, 60].map((mins) => (
                <TouchableOpacity
                  key={mins}
                  style={[
                    styles.quickStayChip,
                    (s.stayMinutes ?? 15) === mins && styles.quickStayChipActive,
                  ]}
                  onPress={() => updateStopStay(i, mins)}
                >
                  <Text
                    style={[
                      styles.quickStayChipText,
                      (s.stayMinutes ?? 15) === mins && styles.quickStayChipTextActive,
                    ]}
                  >
                    +{mins}p
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        </View>
      ))}

      {/* Add stop search */}
      <View style={[sb.inputRow, { borderStyle: 'dashed', marginTop: 4 }]}>
        <Ionicons name="add-circle-outline" size={18} color={colors.primary} />
        <TextInput
          style={[sb.input, { marginLeft: 6 }]}
          value={stopQuery}
          onChangeText={handleStopQuery}
          onFocus={() => {
            setTimeout(() => {
              scrollRef.current?.scrollToEnd({ animated: true });
            }, 180);
          }}
          placeholder="Thêm điểm dừng..."
          placeholderTextColor={colors.textMuted}
          returnKeyType="search"
        />
        {stopLoading && <ActivityIndicator size="small" color={colors.primary} />}
      </View>

      {stopPreds.length > 0 && (
        <View style={sb.dropdown}>
          {stopPreds.map((p) => (
            <TouchableOpacity
              key={p.place_id}
              style={sb.predItem}
              onPress={() => addStop(p)}
            >
              <Ionicons
                name="location-outline"
                size={15}
                color={colors.primary}
                style={{ marginRight: 8 }}
              />
              <View style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
                <Text style={sb.predName} numberOfLines={1}>
                  {p.structured_formatting?.main_text ?? p.description.split(',')[0]}
                </Text>
                <Text style={sb.predAddr} numberOfLines={1}>
                  {p.structured_formatting?.secondary_text ??
                    p.description.split(',').slice(1).join(',').trim()}
                </Text>
              </View>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );

  const PHASE_TITLES: Record<Phase, string> = {
    0: '1/2 - Chọn lộ trình',
    1: '2/2 - Thêm điểm dừng',
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => {
            if (phase > 0) setPhase(0);
            else navigation.goBack();
          }}
        >
          <Ionicons name="arrow-back" size={22} color={colors.heading} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{PHASE_TITLES[phase]}</Text>
        <View style={{ width: 40 }} />
      </View>

      {/* Phase progress bar */}
      <View style={styles.phaseBar}>
        {([0, 1] as Phase[]).map((p) => (
          <View
            key={p}
            style={[styles.phaseSegment, p <= phase && styles.phaseSegmentActive]}
          />
        ))}
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Bản đồ: Ở Phase 0 & Phase 1 khi mở bàn phím đều co lại để chừa chỗ cho ô nhập và gợi ý */}
        <Animated.View
          style={[
            styles.mapWrap,
            phase === 0
              ? isKeyboardVisible
                ? { height: KEYBOARD_MAP_HEIGHT }
                : { flex: 1 }
              : isKeyboardVisible
                ? { height: KEYBOARD_MAP_HEIGHT }
                : { height: 240 },
          ]}
        >
          <SharedGoongMap
            ref={webviewRef}
            style={styles.webview}
            waypoints={mapWaypoints}
            routeCoords={routeCoords}
            variant="default"
            showFocusRouteButton={!isKeyboardVisible}
            focusButtonStyle={{ top: 12, right: 12 }}
            onMapLongPress={handleMapLongPress}
          />
          {/* Floating Metric Card (Khoảng cách & Thời gian) ở giữa trên bản đồ */}
          {canProceed && (previewSummary || legs.length > 0) ? (
            <View style={styles.floatingMetricCard} pointerEvents="none">
              {isPreviewLoading ? (
                <View style={styles.floatingMetricLoading}>
                  <ActivityIndicator size="small" color={colors.primary} style={{ marginRight: 6 }} />
                  <Text style={styles.floatingMetricLoadingText}>Đang tính toán tuyến...</Text>
                </View>
              ) : (
                <View style={styles.floatingMetricContent}>
                  <View style={styles.floatingMetricItem}>
                    <Ionicons name="navigate" size={14} color={colors.primary} style={{ marginRight: 4 }} />
                    <Text style={styles.floatingMetricVal}>
                      {previewSummary?.distanceFormatted ||
                        (legs.length > 0
                          ? fmtDistance(legs.reduce((sum, l) => sum + (l.distanceM || 0), 0))
                          : '--')}
                    </Text>
                  </View>
                  <View style={styles.floatingMetricDivider} />
                  <View style={styles.floatingMetricItem}>
                    <Ionicons name="time" size={14} color={colors.primary} style={{ marginRight: 4 }} />
                    <Text style={styles.floatingMetricVal}>
                      {previewSummary?.durationFormatted ||
                        (legs.length > 0
                          ? fmtDuration(legs.reduce((sum, l) => sum + (l.durationS || 0), 0))
                          : '--')}
                    </Text>
                  </View>
                </View>
              )}
            </View>
          ) : !isKeyboardVisible ? (
            <View style={styles.mapBadge} pointerEvents="none">
              <Text style={styles.mapBadgeText}>
                {phase === 0
                  ? 'Tìm kiếm hoặc giữ khoảng 2 giây trên bản đồ để chọn điểm'
                  : routeLoading
                    ? 'Đang tính toán lộ trình...'
                    : 'Thêm điểm dừng, nhấn "Hoàn tất" để xác nhận'}
              </Text>
            </View>
          ) : null}
          {routeLoading && (
            <View style={styles.routeLoader}>
              <ActivityIndicator color={colors.primary} size="large" />
              <Text style={styles.routeLoaderText}>Đang tính toán lộ trình...</Text>
            </View>
          )}
        </Animated.View>

        {/* Bottom panel: Luôn hiển thị đầy đủ, mượt mà bám sát dưới bản đồ, không có khoảng trống thừa */}
        {phase === 0 ? (
          <View style={[styles.phase0Container, isKeyboardVisible && { flex: 1 }]}>
            <ScrollView
              ref={scrollRef}
              style={styles.scrollPhase0}
              contentContainerStyle={styles.scrollContentPhase0}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              bounces={false}
            >
              {renderPhase0()}
            </ScrollView>
          </View>
        ) : (
          <ScrollView
            ref={scrollRef}
            style={styles.scroll}
            contentContainerStyle={[styles.scrollContent, { paddingBottom: 100 }]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            {renderPhase1()}
          </ScrollView>
        )}
      </KeyboardAvoidingView>

      {/* CTA bar (ở Phase 0 chỉ hiện khi không nhập phím để nhường toàn bộ chỗ cho ô nhập và gợi ý) */}
      {(!isKeyboardVisible || phase !== 0) && (
        <View style={styles.ctaBar}>
          <TouchableOpacity
            style={[styles.ctaBtn, ctaDisabled && styles.ctaBtnOff]}
            onPress={handleCta}
            disabled={ctaDisabled}
            activeOpacity={ctaDisabled ? 1 : 0.85}
          >
            {routeLoading ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <>
                <Text
                  style={styles.ctaText}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  allowFontScaling={false}
                >
                  {getCtaLabel()}
                </Text>
                {!ctaDisabled && (
                  <Ionicons
                    name={phase === 1 ? 'checkmark' : 'arrow-forward'}
                    size={18}
                    color="#FFF"
                    style={{ marginLeft: 8 }}
                  />
                )}
              </>
            )}
          </TouchableOpacity>
        </View>
      )}

    </SafeAreaView>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
    paddingTop: 0,
    paddingBottom: 4,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 13,
    backgroundColor: colors.background,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#F0E8E0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.heading,
  },
  phaseBar: {
    flexDirection: 'row',
    height: 3,
    backgroundColor: colors.border,
  },
  phaseSegment: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  phaseSegmentActive: {
    backgroundColor: colors.primary,
  },
  mapWrap: {
    backgroundColor: MAP_DARK,
    position: 'relative',
    overflow: 'hidden',
  },
  phase0Container: {
    backgroundColor: colors.background,
  },
  scrollPhase0: {
    backgroundColor: colors.background,
  },
  scrollContentPhase0: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 4,
  },
  webview: {
    flex: 1,
    backgroundColor: MAP_BG,
  },
  mapBadge: {
    position: 'absolute',
    top: 10,
    alignSelf: 'center',
    backgroundColor: 'rgba(36,24,16,0.85)',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: 'rgba(205,133,84,0.4)',
  },
  mapBadgeText: {
    color: '#FDFBF7',
    fontSize: 11,
    fontWeight: '600',
  },
  floatingMetricCard: {
    position: 'absolute',
    top: 12,
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 7,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 5,
    elevation: 4,
    borderWidth: 1,
    borderColor: '#EFEBE6',
    zIndex: 10,
    overflow: 'hidden',
  },
  floatingMetricContent: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  floatingMetricItem: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  floatingMetricVal: {
    fontSize: 13,
    fontWeight: '800',
    color: '#2A1810',
  },
  floatingMetricDivider: {
    width: 1,
    height: 12,
    backgroundColor: '#E0D5CC',
    marginHorizontal: 10,
  },
  floatingMetricLoading: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  floatingMetricLoadingText: {
    fontSize: 12,
    color: colors.heading,
    fontWeight: '600',
  },
  routeLoader: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(36,24,16,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  routeLoaderText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '600',
  },
  scroll: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 24,
  },
  panel: {
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  panelLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.textSecondary,
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  panelHint: {
    fontSize: 12,
    color: colors.textSecondary,
    marginBottom: 8,
    lineHeight: 16,
  },
  swapDividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 2,
    justifyContent: 'center',
  },
  swapDividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: colors.border,
  },
  swapCircleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAF5EE',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    marginHorizontal: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 2,
    elevation: 1,
  },
  swapBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  routeSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
    width: '100%',
  },
  chip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 12,
    minWidth: 0,
    overflow: 'hidden',
  },
  chipDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  chipText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
  },
  stopCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#EFE6DE',
    padding: 12,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 2,
    overflow: 'hidden',
  },
  stopCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stopDeleteBtn: {
    padding: 4,
  },
  stayTimeBox: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F5EFE9',
  },
  stayTimeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stayTimeLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.heading,
    flex: 1,
  },
  stayInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAF5EE',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 8,
    paddingVertical: 3,
    gap: 4,
  },
  stayInput: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryDark,
    textAlign: 'center',
    minWidth: 28,
    padding: 0,
  },
  stayInputUnit: {
    fontSize: 11,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  quickStayRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 8,
    justifyContent: 'flex-end',
  },
  quickStayChip: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: '#FAF5EE',
    borderWidth: 1,
    borderColor: '#EFE6DE',
  },
  quickStayChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  quickStayChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  quickStayChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  stopBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  phase1HeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 4,
  },
  optimizeStopsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: '#FAF5EE',
    borderWidth: 1,
    borderColor: colors.primary,
    flexShrink: 0,
  },
  optimizeStopsBtnMuted: {
    backgroundColor: '#F5EFE9',
    borderColor: colors.border,
  },
  optimizeStopsBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.primary,
  },
  optimizeStopsBtnTextMuted: {
    color: colors.textSecondary,
  },
  stopBadgeText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '700',
  },
  stopInfo: {
    flex: 1,
  },
  stopName: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.heading,
  },
  stopAddr: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 1,
  },
  ctaBar: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 16,
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  ctaBtn: {
    backgroundColor: colors.primary,
    borderRadius: 14,
    minHeight: 52,
    paddingVertical: 12,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  ctaBtnOff: {
    backgroundColor: colors.border,
    shadowOpacity: 0,
    elevation: 0,
  },
  ctaText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
    includeFontPadding: false,
  },
});

export default CreateRouteScreen;
