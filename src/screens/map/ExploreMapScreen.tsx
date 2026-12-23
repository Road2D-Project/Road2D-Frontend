import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Platform,
  ActivityIndicator,
  Animated,
  PanResponder,
  Dimensions,
  Keyboard,
  Modal,
  Alert,
  RefreshControl,
  LayoutChangeEvent,
  LayoutAnimation,
  UIManager,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useFocusEffect, useRoute } from '@react-navigation/native';
import type { ExploreMapScreenNavigationProp, ExploreMapRouteProp } from '../../types/navigation';
import { colors } from '../../theme/colors';
import { SharedGoongMap, MapWaypoint } from '../../components/map/SharedGoongMap';
import { CardScrimGradient, TerracottaCoverGradient } from '../../components/common/SvgGradientOverlay';
import { ResilientImage } from '../../components/common/ResilientImage';
import { ListLoadingState } from '../../components/common/LoadingScreen';
import { EmptyState } from '../../components/common/EmptyState';
import { goongMapService } from '../../services/api/goongMapService';
import exploreService, {
  ExploreComboSource,
  ExploreComboTrip,
  isValidExploreCoord,
} from '../../services/api/exploreService';
import { getTripErrorMessage } from '../../utils/tripError';

type SheetLevel = 'hidden' | 'peek' | 'expanded';
type SourceFilter = 'all' | 'community' | 'system';
type DurationFilter = 'all' | '1day' | '2to3days' | '4plus';
type DistanceSortFilter = 'top_rated' | 'dist_asc' | 'dist_desc' | 'under_200' | 'over_200';
type DropdownKey = 'source' | 'duration' | 'sort' | null;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const { height: INITIAL_SCREEN_HEIGHT } = Dimensions.get('window');
const SHEET_HIDDEN_HEIGHT = 66;

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const SOURCE_OPTIONS: Array<{
  value: SourceFilter;
  label: string;
  shortLabel: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
    { value: 'all', label: 'Tất cả nguồn', shortLabel: 'Tất cả nguồn', icon: 'apps-outline' },
    { value: 'community', label: 'Cộng đồng', shortLabel: 'Cộng đồng', icon: 'people-outline' },
    { value: 'system', label: 'Đề xuất', shortLabel: 'Đề xuất', icon: 'ribbon-outline' },
  ];

const DURATION_OPTIONS: Array<{
  value: DurationFilter;
  label: string;
  shortLabel: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
    { value: 'all', label: 'Tất cả thời gian', shortLabel: 'Thời gian', icon: 'calendar-outline' },
    { value: '1day', label: 'Trong ngày (1 ngày)', shortLabel: 'Trong ngày', icon: 'sunny-outline' },
    { value: '2to3days', label: '2 - 3 ngày', shortLabel: '2 - 3 ngày', icon: 'time-outline' },
    { value: '4plus', label: 'Từ 4 ngày trở lên', shortLabel: 'Từ 4 ngày', icon: 'trail-sign-outline' },
  ];

const SORT_DISTANCE_OPTIONS: Array<{
  value: DistanceSortFilter;
  label: string;
  shortLabel: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
    { value: 'top_rated', label: 'Đánh giá cao nhất', shortLabel: 'Đánh giá cao', icon: 'star-outline' },
    { value: 'dist_asc', label: 'Quãng đường tăng dần', shortLabel: 'Km tăng dần', icon: 'arrow-up-outline' },
    { value: 'dist_desc', label: 'Quãng đường giảm dần', shortLabel: 'Km giảm dần', icon: 'arrow-down-outline' },
    { value: 'under_200', label: 'Dưới 200 km', shortLabel: 'Dưới 200 km', icon: 'navigate-outline' },
    { value: 'over_200', label: 'Từ 200 km trở lên', shortLabel: 'Từ 200 km', icon: 'compass-outline' },
  ];

function getSourceBadgeMeta(source: ExploreComboSource): {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  isSystem: boolean;
} {
  if (source === 'system') {
    return { label: 'Đề xuất', icon: 'ribbon-outline', isSystem: true };
  }
  return { label: 'Cộng đồng', icon: 'people-outline', isSystem: false };
}

function formatDurationBadge(days: number, nights: number): string {
  if (days <= 1 && nights <= 0) return '1 ngày';
  return `${days}N${nights}Đ`;
}

function normalizeSearchText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function getComboSearchHaystack(combo: ExploreComboTrip): string {
  return normalizeSearchText(
    [
      combo.title,
      combo.origin?.name,
      combo.destination?.name,
      ...combo.stops.map((s) => s.name),
      combo.authorName,
      combo.note,
    ]
      .filter(Boolean)
      .join(' ')
  );
}

interface ComboCardProps {
  item: ExploreComboTrip;
  isSelected: boolean;
  isSpotlight: boolean;
  isPreviewLoading: boolean;
  onPressDetail: (item: ExploreComboTrip) => void;
  onPressPreviewMap: (item: ExploreComboTrip) => void;
}

const ComboCard = React.memo(
  ({ item, isSelected, isSpotlight, isPreviewLoading, onPressDetail, onPressPreviewMap }: ComboCardProps) => {
    const durationLabel = formatDurationBadge(item.days, item.nights);
    const distanceLabel = item.distanceKm > 0 ? `${item.distanceKm} km` : 'Chưa tính km';
    const hasEndpoints = Boolean(item.origin && item.destination);
    const sourceMeta = getSourceBadgeMeta(item.source);

    return (
      <TouchableOpacity
        style={[styles.comboCard, isSelected && styles.comboCardSelected]}
        activeOpacity={0.9}
        onPress={() => onPressDetail(item)}
      >
        <View style={item.imageUrl ? styles.comboCoverWrap : styles.comboCoverWrapEmpty}>
          {item.imageUrl ? (
            <ResilientImage
              uri={item.imageUrl}
              style={styles.comboCoverImage}
              containerStyle={StyleSheet.absoluteFill}
              overlay={
                <CardScrimGradient
                  id={`exploreCardScrim_${item.id}`}
                  opacityTop={0.18}
                  opacityMid={0.28}
                  opacityBottom={0.72}
                />
              }
              fallback={
                <TerracottaCoverGradient
                  variant="route"
                  id={`exploreRouteGrad_${item.id}`}
                />
              }
            />
          ) : (
            <TerracottaCoverGradient variant="route" id={`exploreRouteGrad_${item.id}`} />
          )}

          <View style={styles.comboCoverTopRow}>
            <View
              style={[
                styles.floatingSourceBadge,
                !sourceMeta.isSystem && styles.floatingSourceBadgeCommunity,
              ]}
            >
              <Ionicons
                name={sourceMeta.icon}
                size={11}
                color={sourceMeta.isSystem ? colors.heading : colors.textLight}
              />
              <Text
                style={[
                  styles.floatingSourceBadgeText,
                  !sourceMeta.isSystem && styles.floatingSourceBadgeTextCommunity,
                ]}
                numberOfLines={1}
                allowFontScaling={false}
              >
                {sourceMeta.label}
              </Text>
            </View>

            <View style={styles.coverTopRightGroup}>
              {!item.imageUrl ? (
                <>
                  <View style={styles.routeBannerMetricPill}>
                    <Ionicons name="calendar-outline" size={11} color={colors.heading} />
                    <Text style={styles.routeBannerMetricText} numberOfLines={1} allowFontScaling={false}>
                      {durationLabel}
                    </Text>
                  </View>
                  <View style={styles.routeBannerMetricPill}>
                    <Ionicons name="speedometer-outline" size={11} color={colors.heading} />
                    <Text style={styles.routeBannerMetricText} numberOfLines={1} allowFontScaling={false}>
                      {distanceLabel}
                    </Text>
                  </View>
                </>
              ) : item.ratingAverage !== null ? (
                <View style={styles.floatingRatingBadge}>
                  <Ionicons name="star" size={11} color={colors.warning} />
                  <Text style={styles.floatingRatingText} numberOfLines={1} allowFontScaling={false}>
                    {item.ratingAverage.toFixed(1)} ({item.ratingCount})
                  </Text>
                </View>
              ) : null}
            </View>
          </View>

          {item.imageUrl ? (
            <View style={styles.comboCoverBottomRow}>
              <View style={styles.coverMetricPill}>
                <Ionicons name="calendar-outline" size={11} color={colors.textLight} />
                <Text style={styles.coverMetricPillText} numberOfLines={1} allowFontScaling={false}>
                  {durationLabel}
                </Text>
              </View>
              <View style={styles.coverMetricPill}>
                <Ionicons name="speedometer-outline" size={11} color={colors.textLight} />
                <Text style={styles.coverMetricPillText} numberOfLines={1} allowFontScaling={false}>
                  {distanceLabel}
                </Text>
              </View>
            </View>
          ) : null}
        </View>

        <View style={styles.comboCardBody}>
          {isSelected ? (
            <View style={styles.activeOnMapPill}>
              <Ionicons
                name={isSpotlight ? 'compass' : 'map'}
                size={11}
                color={colors.primaryDark}
              />
              <Text style={styles.activeOnMapPillText} numberOfLines={1} allowFontScaling={false}>
                {isSpotlight ? 'Gợi ý nổi bật trên bản đồ' : 'Đang hiển thị trên bản đồ'}
              </Text>
            </View>
          ) : null}

          <Text style={styles.comboTitle} numberOfLines={2}>
            {item.title}
          </Text>

          {hasEndpoints ? (
            <View style={styles.routeTimelineBox}>
              <View style={styles.routeTimelineRow}>
                <View style={styles.timelineDotCol}>
                  <View style={styles.endpointDotStart} />
                </View>
                <Text style={styles.routeTimelineText} numberOfLines={1}>
                  {item.origin?.name}
                </Text>
                {item.stops.length > 0 ? (
                  <View style={styles.stopsMiniBadge}>
                    <Text style={styles.stopsMiniBadgeText} numberOfLines={1} allowFontScaling={false}>
                      {item.stops.length} trạm
                    </Text>
                  </View>
                ) : null}
              </View>
              <View style={styles.routeTimelineConnectorWrap}>
                <View style={styles.routeTimelineConnector} />
              </View>
              <View style={styles.routeTimelineRow}>
                <View style={styles.timelineDotCol}>
                  <View style={styles.endpointDotEnd} />
                </View>
                <Text style={styles.routeTimelineText} numberOfLines={1}>
                  {item.destination?.name}
                </Text>
              </View>
            </View>
          ) : (
            <View style={styles.routeEndpointRow}>
              <Ionicons
                name={item.endpointsLoaded ? 'location-outline' : 'time-outline'}
                size={13}
                color={colors.textMuted}
              />
              <Text style={styles.routeEndpointMuted} numberOfLines={1}>
                {item.endpointsLoaded
                  ? 'Lộ trình chưa có điểm đi và điểm đến'
                  : 'Đang tải điểm đi và điểm đến...'}
              </Text>
            </View>
          )}

          {((!item.imageUrl && item.ratingAverage !== null) || item.authorName) ? (
            <View style={styles.comboMetaRow}>
              {!item.imageUrl && item.ratingAverage !== null ? (
                <View style={styles.ratingBadge}>
                  <Ionicons name="star" size={12} color={colors.warning} />
                  <Text style={styles.ratingText} numberOfLines={1}>
                    {item.ratingAverage.toFixed(1)} ({item.ratingCount})
                  </Text>
                </View>
              ) : (
                <View />
              )}

              {item.authorName ? (
                <Text style={styles.metaAuthorText} numberOfLines={1}>
                  @{item.authorName}
                </Text>
              ) : null}
            </View>
          ) : null}

          <View style={styles.cardActionRow}>
            <TouchableOpacity
              style={[styles.cardMapBtn, isSelected && styles.cardMapBtnActive]}
              activeOpacity={0.82}
              disabled={isPreviewLoading}
              onPress={() => onPressPreviewMap(item)}
            >
              {isPreviewLoading ? (
                <ActivityIndicator size="small" color={colors.textLight} />
              ) : (
                <>
                  <Ionicons name="map-outline" size={14} color={colors.textLight} />
                  <Text
                    style={styles.cardMapBtnText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    allowFontScaling={false}
                  >
                    Xem trên bản đồ
                  </Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.cardDetailBtn}
              activeOpacity={0.82}
              onPress={() => onPressDetail(item)}
            >
              <Ionicons name="information-circle-outline" size={14} color={colors.heading} />
              <Text
                style={styles.cardDetailBtnText}
                numberOfLines={1}
                adjustsFontSizeToFit
                allowFontScaling={false}
              >
                Chi tiết
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </TouchableOpacity>
    );
  }
);

const ExploreMapScreen = () => {
  const navigation = useNavigation<ExploreMapScreenNavigationProp>();
  const route = useRoute<ExploreMapRouteProp>();
  const mapRef = useRef<any>(null);
  const sheetScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const isMountedRef = useRef(true);
  const previewRequestSeqRef = useRef(0);

  const [containerHeight, setContainerHeight] = useState(
    Math.max(520, INITIAL_SCREEN_HEIGHT - 85)
  );
  const sheetExpandedHeight = Math.max(400, Math.round(containerHeight * 0.78));
  const sheetPeekHeight = Math.max(260, Math.round(containerHeight * 0.48));

  const expandedOffset = 0;
  const peekOffset = Math.max(0, sheetExpandedHeight - sheetPeekHeight);
  const hiddenOffset = Math.max(0, sheetExpandedHeight - SHEET_HIDDEN_HEIGHT);

  const [sheetLevel, setSheetLevel] = useState<SheetLevel>('peek');
  const currentSheetLevelRef = useRef<SheetLevel>('peek');
  const dragStartYRef = useRef(peekOffset);
  const offsetsRef = useRef({
    expanded: expandedOffset,
    peek: peekOffset,
    hidden: hiddenOffset,
  });
  offsetsRef.current = {
    expanded: expandedOffset,
    peek: peekOffset,
    hidden: hiddenOffset,
  };

  const sheetY = useRef(new Animated.Value(peekOffset)).current;

  const backdropOpacity = sheetY.interpolate({
    inputRange: [expandedOffset, Math.max(expandedOffset + 1, peekOffset)],
    outputRange: [0.22, 0],
    extrapolate: 'clamp',
  });

  const gpsBtnOpacity = sheetY.interpolate({
    inputRange: [expandedOffset, Math.max(expandedOffset + 1, peekOffset * 0.72), Math.max(expandedOffset + 2, peekOffset)],
    outputRange: [0, 0.4, 1],
    extrapolate: 'clamp',
  });

  const [locatingGps, setLocatingGps] = useState(false);

  const handleRecenterGps = useCallback(async () => {
    setLocatingGps(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Cần quyền vị trí',
          'Vui lòng cấp quyền truy cập vị trí để định vị bạn trên bản đồ.'
        );
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      if (pos?.coords) {
        mapRef.current?.postMessage(
          JSON.stringify({
            type: 'FLY_TO',
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            zoom: 14,
          })
        );
      }
    } catch {
      Alert.alert('Không thể định vị', 'Không thể lấy vị trí GPS hiện tại. Vui lòng thử lại.');
    } finally {
      if (isMountedRef.current) {
        setLocatingGps(false);
      }
    }
  }, []);

  const toggleDropdownSmooth = useCallback((key: Exclude<DropdownKey, null>) => {
    Keyboard.dismiss();
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setOpenDropdown((prev) => (prev === key ? null : key));
  }, []);

  const snapSheetTo = useCallback(
    (level: SheetLevel) => {
      currentSheetLevelRef.current = level;
      setSheetLevel(level);
      const target =
        level === 'expanded'
          ? offsetsRef.current.expanded
          : level === 'hidden'
            ? offsetsRef.current.hidden
            : offsetsRef.current.peek;
      Animated.spring(sheetY, {
        toValue: target,
        tension: 68,
        friction: 12,
        useNativeDriver: true,
      }).start();
    },
    [sheetY]
  );

  // Đồng bộ lại vị trí translateY khi kích thước vùng chứa thay đổi lúc vừa render
  useEffect(() => {
    const target =
      currentSheetLevelRef.current === 'expanded'
        ? expandedOffset
        : currentSheetLevelRef.current === 'hidden'
          ? hiddenOffset
          : peekOffset;
    sheetY.setValue(target);
  }, [expandedOffset, peekOffset, hiddenOffset, sheetY]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) =>
        Math.abs(g.dy) > 4 && Math.abs(g.dy) >= Math.abs(g.dx),
      onPanResponderGrant: () => {
        const { expanded, peek, hidden } = offsetsRef.current;
        if (currentSheetLevelRef.current === 'expanded') dragStartYRef.current = expanded;
        else if (currentSheetLevelRef.current === 'hidden') dragStartYRef.current = hidden;
        else dragStartYRef.current = peek;
      },
      onPanResponderMove: (_, g) => {
        const { expanded, hidden } = offsetsRef.current;
        const clamped = Math.max(expanded, Math.min(hidden, dragStartYRef.current + g.dy));
        sheetY.setValue(clamped);
      },
      onPanResponderRelease: (_, g) => {
        const { expanded, peek, hidden } = offsetsRef.current;
        const finalY = Math.max(expanded, Math.min(hidden, dragStartYRef.current + g.dy));
        const projectedY = finalY + g.vy * 80;
        const candidates: Array<{ level: SheetLevel; y: number }> = [
          { level: 'expanded', y: expanded },
          { level: 'peek', y: peek },
          { level: 'hidden', y: hidden },
        ];
        let nearest = candidates[0];
        let minDist = Math.abs(candidates[0].y - projectedY);
        for (let i = 1; i < candidates.length; i++) {
          const dist = Math.abs(candidates[i].y - projectedY);
          if (dist < minDist) {
            minDist = dist;
            nearest = candidates[i];
          }
        }
        snapSheetTo(nearest.level);
      },
    })
  ).current;

  // Data state
  const [combos, setCombos] = useState<ExploreComboTrip[]>([]);
  const [loadingCombos, setLoadingCombos] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadErrorMsg, setLoadErrorMsg] = useState('');

  // Filters & Dropdowns
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [durationFilter, setDurationFilter] = useState<DurationFilter>('all');
  const [distanceSortFilter, setDistanceSortFilter] = useState<DistanceSortFilter>('top_rated');
  const [openDropdown, setOpenDropdown] = useState<DropdownKey>(null);

  // Search routes
  const [searchQuery, setSearchQuery] = useState('');

  // Selected Combo, Route Preview & Detail Modal
  const [selectedCombo, setSelectedCombo] = useState<ExploreComboTrip | null>(null);
  const [spotlightComboId, setSpotlightComboId] = useState<string | null>(null);
  const [previewRouteCoords, setPreviewRouteCoords] = useState<[number, number][]>([]);
  const [previewRouteComboId, setPreviewRouteComboId] = useState<string | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const [detailModalVisible, setDetailModalVisible] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const didAutoSpotlightThisFocusRef = useRef(false);
  const userDismissedSpotlightRef = useRef(false);
  const lastSpotlightIdRef = useRef<string | null>(null);
  const handledPreviewNonceRef = useRef<number | null>(null);
  const pinnedIncomingComboRef = useRef<ExploreComboTrip | null>(null);
  const combosCountRef = useRef(0);
  combosCountRef.current = combos.length;

  const mergePinnedIncomingCombo = useCallback(
    (items: ExploreComboTrip[], pinned: ExploreComboTrip | null): ExploreComboTrip[] => {
      if (!pinned) return items;
      const pinnedPostId = pinned.postId?.toLowerCase();
      const pinnedTripId = pinned.tripId?.toLowerCase();
      const filtered = items.filter((item) => {
        if (item.id === pinned.id) return false;
        if (pinnedPostId && item.postId && item.postId.toLowerCase() === pinnedPostId) {
          return false;
        }
        if (pinnedTripId && item.tripId && item.tripId.toLowerCase() === pinnedTripId) {
          return false;
        }
        return true;
      });
      return [pinned, ...filtered];
    },
    []
  );

  // Keyboard tracking
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates?.height || 0);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const loadExploreData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else if (combosCountRef.current === 0) setLoadingCombos(true);
    setLoadErrorMsg('');

    try {
      const result = await exploreService.fetchExploreCombos();
      if (!isMountedRef.current) return;
      const pinned = pinnedIncomingComboRef.current;
      setCombos(mergePinnedIncomingCombo(result.items, pinned));
      setLoadingCombos(false);
      setRefreshing(false);

      // Tải bổ sung điểm đầu/cuối & trạm dừng cho TOÀN BỘ lộ trình còn thiếu theo từng batch 6 item
      if (result.items.length > 0) {
        void exploreService
          .enrichAllMissingCombos(result.items, (batchMap) => {
            if (!isMountedRef.current) return;
            const currentPinnedId = pinnedIncomingComboRef.current?.id;
            setCombos((prev) =>
              prev.map((item) => {
                if (currentPinnedId && item.id === currentPinnedId) return item;
                return batchMap.get(item.id) ?? item;
              })
            );
          })
          .catch(() => {
            // Giữ nguyên danh sách đã hiển thị
          });
      }
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      if (combosCountRef.current === 0) {
        setCombos(pinnedIncomingComboRef.current ? [pinnedIncomingComboRef.current] : []);
        setLoadErrorMsg(
          getTripErrorMessage(err, 'Không thể tải danh sách lộ trình lúc này.')
        );
      }
      setLoadingCombos(false);
      setRefreshing(false);
    }
  }, [mergePinnedIncomingCombo]);

  useFocusEffect(
    useCallback(() => {
      isMountedRef.current = true;
      const incoming = route.params?.previewCombo;
      const incomingNonce = route.params?.previewNonce ?? null;
      const hasUnhandledIncoming =
        Boolean(incoming) && incomingNonce !== handledPreviewNonceRef.current;
      if (!hasUnhandledIncoming) {
        pinnedIncomingComboRef.current = null;
        didAutoSpotlightThisFocusRef.current = false;
        userDismissedSpotlightRef.current = false;
      }
      loadExploreData(false);
      return () => {
        isMountedRef.current = false;
      };
    }, [loadExploreData, route.params?.previewCombo, route.params?.previewNonce])
  );

  const handleSearchChange = (text: string) => {
    setSearchQuery(text);
    setOpenDropdown(null);
    if (text.trim().length > 0) {
      if (currentSheetLevelRef.current === 'hidden') {
        snapSheetTo('peek');
      }
      sheetScrollRef.current?.scrollTo({ y: 0, animated: false });
    }
  };

  const handleClearSearch = () => {
    setSearchQuery('');
  };

  const handlePreviewOnMap = useCallback(
    async (
      combo: ExploreComboTrip,
      collapseToMiddle = true,
      silentIfNoCoords = false,
      skipPrivateEnrich = false
    ) => {
      const reqSeq = ++previewRequestSeqRef.current;
      Keyboard.dismiss();
      setOpenDropdown(null);
      if (previewRouteComboId && previewRouteComboId !== combo.id) {
        setPreviewRouteCoords([]);
        setPreviewRouteComboId(null);
      }
      setPreviewLoadingId(combo.id);

      let workingCombo = combo;
      if (!skipPrivateEnrich && combo.tripId && UUID_REGEX.test(combo.tripId)) {
        try {
          const detailed = await exploreService.enrichComboDetail(combo);
          if (!isMountedRef.current || reqSeq !== previewRequestSeqRef.current) return;
          workingCombo = detailed;
          setCombos((prev) => prev.map((item) => (item.id === detailed.id ? detailed : item)));
        } catch {
          // Giữ nguyên dữ liệu hiện có
        }
      }

      if (!isMountedRef.current || reqSeq !== previewRequestSeqRef.current) return;
      setSelectedCombo(workingCombo);

      const orderedPts: Array<{ lat: number; lng: number }> = [];
      if (
        workingCombo.origin &&
        isValidExploreCoord(workingCombo.origin.lat, workingCombo.origin.lng)
      ) {
        orderedPts.push({ lat: workingCombo.origin.lat, lng: workingCombo.origin.lng });
      }
      workingCombo.stops.forEach((s) => {
        if (
          typeof s.lat === 'number' &&
          typeof s.lng === 'number' &&
          isValidExploreCoord(s.lat, s.lng)
        ) {
          orderedPts.push({ lat: s.lat, lng: s.lng });
        }
      });
      if (
        workingCombo.destination &&
        isValidExploreCoord(workingCombo.destination.lat, workingCombo.destination.lng)
      ) {
        orderedPts.push({
          lat: workingCombo.destination.lat,
          lng: workingCombo.destination.lng,
        });
      }

      if (orderedPts.length < 2) {
        setPreviewRouteCoords([]);
        setPreviewRouteComboId(null);
        setPreviewLoadingId(null);
        if (!silentIfNoCoords) {
          Alert.alert(
            'Chưa có toạ độ lộ trình',
            'Lộ trình này chưa có đủ điểm xuất phát và điểm đến để hiển thị trên bản đồ.'
          );
        }
        return;
      }

      let coords: [number, number][] = [];
      if (Array.isArray(workingCombo.routeCoords) && workingCombo.routeCoords.length >= 2) {
        coords = workingCombo.routeCoords;
      } else {
        for (let i = 0; i < orderedPts.length - 1; i++) {
          const leg = await goongMapService.getDirections(
            orderedPts[i],
            orderedPts[i + 1],
            'bike'
          );
          if (!isMountedRef.current || reqSeq !== previewRequestSeqRef.current) return;
          if (leg?.coords && leg.coords.length >= 2) {
            if (coords.length > 0) coords.push(...leg.coords.slice(1));
            else coords.push(...leg.coords);
          } else {
            if (coords.length === 0) coords.push([orderedPts[i].lng, orderedPts[i].lat]);
            coords.push([orderedPts[i + 1].lng, orderedPts[i + 1].lat]);
          }
        }
      }

      if (!isMountedRef.current || reqSeq !== previewRequestSeqRef.current) return;
      setPreviewRouteCoords(coords);
      setPreviewRouteComboId(combo.id);
      setPreviewLoadingId(null);

      if (
        collapseToMiddle &&
        (currentSheetLevelRef.current === 'expanded' ||
          currentSheetLevelRef.current === 'hidden')
      ) {
        snapSheetTo('peek');
      }

      const routeFitPadding = {
        top: 164,
        bottom: Math.round(sheetPeekHeight + 28),
        left: 48,
        right: 48,
      };

      if (coords.length >= 2) {
        setTimeout(() => {
          if (!isMountedRef.current || reqSeq !== previewRequestSeqRef.current) return;
          mapRef.current?.postMessage(
            JSON.stringify({
              type: 'FOCUS_BRANCH',
              coords,
              padding: routeFitPadding,
              maxZoom: 11.5,
            })
          );
        }, 250);
      }
    },
    [snapSheetTo, sheetPeekHeight]
  );

  const handleSelectCombo = useCallback(
    async (combo: ExploreComboTrip) => {
      Keyboard.dismiss();
      setOpenDropdown(null);
      if (selectedCombo?.id !== combo.id) {
        setPreviewRouteCoords([]);
        setPreviewRouteComboId(null);
      }
      setSelectedCombo(combo);
      setDetailModalVisible(true);

      const isSharedPost = combo.id.startsWith('shared_post_');
      setLoadingDetail(Boolean(!isSharedPost && combo.tripId && UUID_REGEX.test(combo.tripId)));
      try {
        await handlePreviewOnMap(combo, false, true, isSharedPost);
      } finally {
        if (isMountedRef.current) {
          setLoadingDetail(false);
        }
      }
    },
    [handlePreviewOnMap, selectedCombo?.id]
  );

  const handleApplyComboToCreateTrip = useCallback(
    (combo: ExploreComboTrip) => {
      const hasValidOrigin = Boolean(
        combo.origin && isValidExploreCoord(combo.origin.lat, combo.origin.lng)
      );
      const hasValidDest = Boolean(
        combo.destination && isValidExploreCoord(combo.destination.lat, combo.destination.lng)
      );

      if (!hasValidOrigin || !hasValidDest || !combo.origin || !combo.destination) {
        Alert.alert(
          'Chưa có đủ toạ độ tuyến đường',
          'Chuyến đi này chưa có đủ toạ độ điểm đầu và điểm cuối, bạn hãy chọn điểm trên bản đồ.',
          [
            { text: 'Đóng', style: 'cancel' },
            {
              text: 'Mở tạo chuyến trống',
              onPress: () => {
                setDetailModalVisible(false);
                navigation.navigate('CreateTrip', { initialTripName: combo.title });
              },
            },
            {
              text: 'Chọn trên bản đồ',
              onPress: () => {
                setDetailModalVisible(false);
                navigation.navigate('CreateRoute', { initialTripName: combo.title });
              },
            },
          ]
        );
        return;
      }

      const originPoint = {
        place_id: combo.origin.locationId
          ? `loc_${combo.origin.locationId}`
          : `origin_${combo.id}`,
        locationId: combo.origin.locationId,
        name: combo.origin.name,
        address: combo.origin.name,
        lat: combo.origin.lat,
        lng: combo.origin.lng,
      };
      const destinationPoint = {
        place_id: combo.destination.locationId
          ? `loc_${combo.destination.locationId}`
          : `dest_${combo.id}`,
        locationId: combo.destination.locationId,
        name: combo.destination.name,
        address: combo.destination.name,
        lat: combo.destination.lat,
        lng: combo.destination.lng,
      };
      const stopPoints = combo.stops
        .filter((s) => isValidExploreCoord(s.lat, s.lng))
        .map((s, idx) => ({
          place_id: `stop_${combo.id}_${idx}`,
          locationId: (s as { locationId?: string }).locationId,
          name: s.name,
          address: s.name,
          lat: s.lat as number,
          lng: s.lng as number,
          stayMinutes: s.stayMinutes ?? 15,
        }));

      const matchingPreviewCoords =
        previewRouteComboId === combo.id && previewRouteCoords.length >= 2
          ? previewRouteCoords
          : undefined;

      const customRoute = {
        id: `combo_${combo.id}`,
        name: combo.title,
        distanceKm: combo.distanceKm,
        distance: combo.distanceKm > 0 ? `${combo.distanceKm} km` : 'Chưa tính',
        duration: '',
        stopsCount: stopPoints.length,
        origin: originPoint,
        destination: destinationPoint,
        stops: stopPoints,
        waypoints: [originPoint, ...stopPoints, destinationPoint],
        polylineCoords: matchingPreviewCoords,
        stayDays: combo.days,
        stayNights: combo.nights,
        isCustomRoute: true,
      };

      setDetailModalVisible(false);
      navigation.navigate('CreateTrip', {
        customRoute,
        initialTripName: combo.title,
      });
    },
    [navigation, previewRouteCoords, previewRouteComboId]
  );

  const eligibleCombosForMap = useMemo(() => {
    return combos.filter(
      (c) =>
        c.origin &&
        c.destination &&
        isValidExploreCoord(c.origin.lat, c.origin.lng) &&
        isValidExploreCoord(c.destination.lat, c.destination.lng)
    );
  }, [combos]);

  // Nhận lộ trình chia sẻ chuyển từ Cộng đồng sang để preview trực tiếp trên bản đồ & focus ngay dưới "Khám phá lộ trình"
  useEffect(() => {
    const incoming = route.params?.previewCombo;
    if (!incoming) return;
    const nonce = route.params?.previewNonce ?? -1;
    if (handledPreviewNonceRef.current === nonce) return;

    handledPreviewNonceRef.current = nonce;
    pinnedIncomingComboRef.current = incoming;
    didAutoSpotlightThisFocusRef.current = true;
    userDismissedSpotlightRef.current = false;
    setSpotlightComboId(null);
    setSearchQuery('');
    setSourceFilter('all');
    setDurationFilter('all');
    setDistanceSortFilter('top_rated');
    setOpenDropdown(null);
    setSelectedCombo(incoming);
    setCombos((prev) => mergePinnedIncomingCombo(prev, incoming));
    snapSheetTo('peek');
    sheetScrollRef.current?.scrollTo({ y: 0, animated: true });
    const scrollTimer = setTimeout(() => {
      if (isMountedRef.current) {
        sheetScrollRef.current?.scrollTo({ y: 0, animated: true });
      }
    }, 120);
    void handlePreviewOnMap(incoming, true, false, true);

    return () => {
      clearTimeout(scrollTimer);
    };
  }, [
    route.params?.previewCombo,
    route.params?.previewNonce,
    handlePreviewOnMap,
    snapSheetTo,
    mergePinnedIncomingCombo,
  ]);

  // Mỗi lần vào Khám phá sẽ chọn ngẫu nhiên 1 cung đường nổi bật trong nhóm hàng đầu
  useEffect(() => {
    if (didAutoSpotlightThisFocusRef.current || userDismissedSpotlightRef.current) return;
    if (searchQuery.trim().length > 0) return;
    if (eligibleCombosForMap.length === 0) return;

    const topPool = eligibleCombosForMap.slice(0, Math.min(eligibleCombosForMap.length, 6));
    const nonRepeatingPool =
      topPool.length >= 2 && lastSpotlightIdRef.current
        ? topPool.filter((c) => c.id !== lastSpotlightIdRef.current)
        : topPool;
    const pool = nonRepeatingPool.length > 0 ? nonRepeatingPool : topPool;
    const picked = pool[Math.floor(Math.random() * pool.length)];
    if (!picked) return;

    didAutoSpotlightThisFocusRef.current = true;
    lastSpotlightIdRef.current = picked.id;
    setSpotlightComboId(picked.id);
    void handlePreviewOnMap(picked, false, true);
  }, [eligibleCombosForMap, searchQuery, handlePreviewOnMap]);

  const handleShuffleSpotlight = useCallback(() => {
    if (eligibleCombosForMap.length === 0) return;
    const poolSource = eligibleCombosForMap.slice(0, Math.min(eligibleCombosForMap.length, 8));
    const candidates =
      poolSource.length >= 2 && selectedCombo
        ? poolSource.filter((c) => c.id !== selectedCombo.id)
        : poolSource;
    const pool = candidates.length > 0 ? candidates : poolSource;
    const next = pool[Math.floor(Math.random() * pool.length)];
    if (!next) return;
    userDismissedSpotlightRef.current = false;
    lastSpotlightIdRef.current = next.id;
    setSpotlightComboId(next.id);
    void handlePreviewOnMap(next, false, true);
  }, [eligibleCombosForMap, selectedCombo, handlePreviewOnMap]);

  const handleMapRouteTap = useCallback(
    (rawId: string) => {
      const normalizedId = rawId
        .replace(/_(origin|dest)$/, '')
        .replace(/_stop_\d+$/, '');
      const match = combos.find((c) => c.id === normalizedId);
      if (!match) return;
      userDismissedSpotlightRef.current = false;
      setSpotlightComboId(null);
      void handlePreviewOnMap(match, false, true);
    },
    [combos, handlePreviewOnMap]
  );

  const filteredCombos = useMemo(() => {
    if (sourceFilter === 'system') {
      return exploreService.getSystemCombos();
    }

    const searchTokens = normalizeSearchText(searchQuery).split(/\s+/).filter(Boolean);
    const list = combos.filter((item) => {
      if (sourceFilter === 'community' && item.source === 'system') return false;

      if (durationFilter === '1day' && item.days !== 1) return false;
      if (durationFilter === '2to3days' && (item.days < 2 || item.days > 3)) return false;
      if (durationFilter === '4plus' && item.days < 4) return false;

      if (distanceSortFilter === 'under_200' && !(item.distanceKm > 0 && item.distanceKm < 200)) {
        return false;
      }
      if (distanceSortFilter === 'over_200' && item.distanceKm < 200) {
        return false;
      }

      if (searchTokens.length > 0) {
        const haystack = getComboSearchHaystack(item);
        if (!searchTokens.every((token) => haystack.includes(token))) {
          return false;
        }
      }
      return true;
    });

    const sorted = [...list];
    if (distanceSortFilter === 'dist_asc') {
      sorted.sort((a, b) => a.distanceKm - b.distanceKm);
    } else if (distanceSortFilter === 'dist_desc') {
      sorted.sort((a, b) => b.distanceKm - a.distanceKm);
    } else {
      sorted.sort((a, b) => {
        const rA = a.ratingAverage ?? -1;
        const rB = b.ratingAverage ?? -1;
        if (rB !== rA) return rB - rA;
        if (b.ratingCount !== a.ratingCount) return b.ratingCount - a.ratingCount;
        return b.distanceKm - a.distanceKm;
      });
    }

    // Đưa cung đường đang hiển thị trên bản đồ lên đầu danh sách khi không tìm kiếm
    if (searchTokens.length === 0 && selectedCombo) {
      const idx = sorted.findIndex((c) => c.id === selectedCombo.id);
      if (idx > 0) {
        const [picked] = sorted.splice(idx, 1);
        sorted.unshift(picked);
      } else if (
        idx === -1 &&
        pinnedIncomingComboRef.current?.id === selectedCombo.id
      ) {
        sorted.unshift(selectedCombo);
      }
    }
    return sorted;
  }, [combos, sourceFilter, durationFilter, distanceSortFilter, searchQuery, selectedCombo]);

  // Markers hiển thị trên bản đồ phía sau
  const mapWaypoints: MapWaypoint[] = useMemo(() => {
    if (selectedCombo) {
      const pts: MapWaypoint[] = [];
      if (selectedCombo.origin && isValidExploreCoord(selectedCombo.origin.lat, selectedCombo.origin.lng)) {
        pts.push({
          id: `${selectedCombo.id}_origin`,
          name: selectedCombo.origin.name,
          label: `Xuất phát: ${selectedCombo.origin.name}`,
          lat: selectedCombo.origin.lat,
          lng: selectedCombo.origin.lng,
          type: 'start',
        });
      }
      selectedCombo.stops.forEach((s, idx) => {
        const sLat = s.lat;
        const sLng = s.lng;
        if (typeof sLat === 'number' && typeof sLng === 'number' && isValidExploreCoord(sLat, sLng)) {
          pts.push({
            id: `${selectedCombo.id}_stop_${idx}`,
            name: s.name,
            label: `${s.name} (${s.stayMinutes}p)`,
            lat: sLat,
            lng: sLng,
            type: 'stop',
          });
        }
      });
      if (
        selectedCombo.destination &&
        isValidExploreCoord(selectedCombo.destination.lat, selectedCombo.destination.lng)
      ) {
        pts.push({
          id: `${selectedCombo.id}_dest`,
          name: selectedCombo.destination.name,
          label: `Đích: ${selectedCombo.destination.name}`,
          lat: selectedCombo.destination.lat,
          lng: selectedCombo.destination.lng,
          type: 'end',
        });
      }
      return pts;
    }

    return eligibleCombosForMap
      .slice(0, 8)
      .map((c) => ({
        id: c.id,
        name: c.title,
        label: c.distanceKm > 0 ? `${c.title} (${c.distanceKm} km)` : c.title,
        lat: c.origin!.lat,
        lng: c.origin!.lng,
        type: 'stop' as const,
      }));
  }, [selectedCombo, eligibleCombosForMap]);

  const activeSourceLabel =
    SOURCE_OPTIONS.find((o) => o.value === sourceFilter)?.shortLabel || 'Nguồn';
  const activeDurationLabel =
    DURATION_OPTIONS.find((o) => o.value === durationFilter)?.shortLabel || 'Thời gian';
  const activeSortLabel =
    SORT_DISTANCE_OPTIONS.find((o) => o.value === distanceSortFilter)?.shortLabel || 'Sắp xếp';

  const handleContainerLayout = (e: LayoutChangeEvent) => {
    const h = Math.round(e.nativeEvent.layout.height);
    if (h > 300 && Math.abs(h - containerHeight) > 8) {
      setContainerHeight(h);
    }
  };

  return (
    <View style={styles.container} onLayout={handleContainerLayout}>
      {/* Bản đồ Goong nền toàn màn hình */}
      <SharedGoongMap
        ref={mapRef}
        style={styles.map}
        initialCenter={[106.2, 14.5]}
        initialZoom={5.2}
        waypoints={mapWaypoints}
        routeCoords={previewRouteCoords}
        routeColor={colors.primaryDark}
        autoFitOnChange={false}
        onWaypointPress={handleMapRouteTap}
        fitPadding={
          selectedCombo
            ? {
              top: 164,
              bottom: Math.round(sheetPeekHeight + 28),
              left: 48,
              right: 48,
            }
            : undefined
        }
        variant="default"
        interactive={true}
      />

      {/* Floating Search Pill & Controls trực tiếp trên bản đồ */}
      <SafeAreaView style={styles.topOverlay} edges={['top']} pointerEvents="box-none">
        <View style={styles.floatingSearchRow}>
          <Ionicons name="search-outline" size={18} color={colors.primary} />
          <TextInput
            style={styles.searchInput}
            placeholder="Tìm cung đường, điểm đi, điểm đến, trạm dừng..."
            placeholderTextColor={colors.textMuted}
            value={searchQuery}
            onChangeText={handleSearchChange}
            onSubmitEditing={() => {
              Keyboard.dismiss();
              if (searchQuery.trim().length > 0 && currentSheetLevelRef.current === 'hidden') {
                snapSheetTo('peek');
              }
            }}
            onFocus={() => setOpenDropdown(null)}
            returnKeyType="search"
          />
          {searchQuery.length > 0 ? (
            <TouchableOpacity
              onPress={handleClearSearch}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="close-circle" size={18} color={colors.textMuted} />
            </TouchableOpacity>
          ) : null}
        </View>

        {selectedCombo && !detailModalVisible ? (
          <Animated.View
            pointerEvents={sheetLevel === 'expanded' ? 'none' : 'auto'}
            style={[styles.spotlightCard, { opacity: gpsBtnOpacity }]}
          >
            <View style={styles.spotlightTopRow}>
              <View style={styles.spotlightBadge}>
                <Ionicons
                  name={spotlightComboId === selectedCombo.id ? 'compass' : 'map'}
                  size={12}
                  color={colors.primaryDark}
                />
                <Text style={styles.spotlightBadgeText} numberOfLines={1} allowFontScaling={false}>
                  {spotlightComboId === selectedCombo.id ? 'Gợi ý nổi bật' : 'Đang xem trên bản đồ'}
                </Text>
              </View>

              <Text style={styles.spotlightMetaText} numberOfLines={1}>
                {selectedCombo.distanceKm > 0
                  ? `${selectedCombo.distanceKm} km, ${formatDurationBadge(selectedCombo.days, selectedCombo.nights)}`
                  : formatDurationBadge(selectedCombo.days, selectedCombo.nights)}
              </Text>

              <View style={styles.spotlightUtilRow}>
                {eligibleCombosForMap.length >= 2 ? (
                  <TouchableOpacity
                    style={styles.mapUtilMiniBtn}
                    onPress={handleShuffleSpotlight}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    accessibilityLabel="Đổi gợi ý cung đường"
                  >
                    <Ionicons name="shuffle-outline" size={15} color={colors.heading} />
                  </TouchableOpacity>
                ) : null}
                {previewRouteCoords.length >= 2 || mapWaypoints.length >= 1 ? (
                  <TouchableOpacity
                    style={styles.mapUtilMiniBtn}
                    onPress={() => {
                      mapRef.current?.postMessage(
                        JSON.stringify({
                          type: 'FIT_ALL_ROUTES',
                          routeCoords: previewRouteCoords,
                          waypoints: mapWaypoints,
                          padding: {
                            top: 164,
                            bottom: Math.round(sheetPeekHeight + 28),
                            left: 48,
                            right: 48,
                          },
                          maxZoom: 11.5,
                        })
                      );
                    }}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    accessibilityLabel="Căn giữa toàn bộ lộ trình"
                  >
                    <Ionicons name="scan-outline" size={15} color={colors.heading} />
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity
                  style={styles.spotlightCloseBtn}
                  onPress={() => {
                    pinnedIncomingComboRef.current = null;
                    userDismissedSpotlightRef.current = true;
                    setSpotlightComboId(null);
                    setSelectedCombo(null);
                    setPreviewRouteCoords([]);
                    setPreviewRouteComboId(null);
                  }}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  accessibilityLabel="Đóng gợi ý"
                >
                  <Ionicons name="close" size={16} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>
            </View>

            <Text style={styles.spotlightTitle} numberOfLines={1}>
              {selectedCombo.title}
            </Text>

            {selectedCombo.origin && selectedCombo.destination ? (
              <View style={styles.spotlightRouteRow}>
                <Text style={styles.spotlightEndpointText} numberOfLines={1}>
                  {selectedCombo.origin.name}
                </Text>
                <Ionicons
                  name="arrow-forward"
                  size={12}
                  color={colors.primary}
                  style={styles.routeArrowIcon}
                />
                <Text style={styles.spotlightEndpointText} numberOfLines={1}>
                  {selectedCombo.destination.name}
                </Text>
              </View>
            ) : null}

            <View style={styles.spotlightActionRow}>
              <TouchableOpacity
                style={styles.spotlightPrimaryBtn}
                activeOpacity={0.85}
                onPress={() => handleApplyComboToCreateTrip(selectedCombo)}
              >
                <Ionicons name="add-circle-outline" size={16} color={colors.textLight} />
                <Text
                  style={styles.spotlightPrimaryBtnText}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  allowFontScaling={false}
                >
                  Sử dụng cung đường này
                </Text>
              </TouchableOpacity>
            </View>
          </Animated.View>
        ) : null}
      </SafeAreaView>

      {/* Scrim backdrop mờ dần mượt theo độ kéo của Bottom Sheet */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.sheetScrimBackdrop,
          { opacity: backdropOpacity },
        ]}
      />

      {/* Nút định vị GPS nổi bên phải bản đồ (tự mờ khi sheet kéo lên) */}
      <Animated.View
        style={[
          styles.floatingGpsWrap,
          {
            bottom: sheetPeekHeight + 14,
            opacity: gpsBtnOpacity,
          },
        ]}
      >
        <TouchableOpacity
          style={styles.floatingGpsBtn}
          activeOpacity={0.82}
          disabled={locatingGps}
          onPress={() => void handleRecenterGps()}
          accessibilityLabel="Định vị GPS hiện tại"
        >
          {locatingGps ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Ionicons name="locate-outline" size={20} color={colors.heading} />
          )}
        </TouchableOpacity>
      </Animated.View>

      {/* Bottom Sheet kéo 3 mức bằng tay: HIDDEN (~66px) / PEEK (~48% giữa màn hình) / EXPANDED (~84%) */}
      <Animated.View
        style={[
          styles.bottomSheet,
          {
            height: sheetExpandedHeight,
            transform: [{ translateY: sheetY }],
          },
        ]}
      >
        {/* Vùng tay nắm + Tiêu đề căn giữa (kéo tay lên/xuống, chạm nhẹ để mở khi đang ẩn) */}
        <View style={styles.sheetDragHeader} {...panResponder.panHandlers}>
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => {
              if (sheetLevel === 'hidden') snapSheetTo('peek');
            }}
          >
            <View style={styles.dragHandleTouch}>
              <View style={styles.dragHandle} />
            </View>
            <View style={styles.sheetTitleRow}>
              <Ionicons
                name="compass-outline"
                size={22}
                color={colors.primaryDark}
                style={styles.sheetTitleIcon}
              />
              <Text style={styles.sheetTitle} numberOfLines={1}>
                Khám phá lộ trình
              </Text>
            </View>
            {sheetLevel !== 'hidden' ? (
              searchQuery.trim().length > 0 ? (
                <Text style={styles.sheetSubtitle} numberOfLines={1}>
                  {filteredCombos.length > 0
                    ? `Tìm thấy ${filteredCombos.length} cung đường`
                    : 'Không có cung đường khớp từ khoá'}
                </Text>
              ) : filteredCombos.length > 0 ? (
                <Text style={styles.sheetSubtitle} numberOfLines={1}>
                  {filteredCombos.length} cung đường đang mở
                </Text>
              ) : null
            ) : null}
          </TouchableOpacity>
        </View>

        {/* Nội dung chính khi sheet ở mức PEEK hoặc EXPANDED */}
        <View style={styles.sheetBody}>

          {/* Hàng 3 Dropdown lọc gọn gàng */}
          <View style={styles.dropdownTriggerRow}>
            <TouchableOpacity
              style={[
                styles.dropdownTrigger,
                (sourceFilter !== 'all' || openDropdown === 'source') &&
                styles.dropdownTriggerActive,
              ]}
              activeOpacity={0.8}
              onPress={() => toggleDropdownSmooth('source')}
            >
              <Text
                style={[
                  styles.dropdownTriggerText,
                  (sourceFilter !== 'all' || openDropdown === 'source') &&
                  styles.dropdownTriggerTextActive,
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                allowFontScaling={false}
              >
                {activeSourceLabel}
              </Text>
              <Ionicons
                name={openDropdown === 'source' ? 'chevron-up' : 'chevron-down'}
                size={13}
                color={
                  sourceFilter !== 'all' || openDropdown === 'source'
                    ? colors.primaryDark
                    : colors.textSecondary
                }
              />
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.dropdownTrigger,
                (durationFilter !== 'all' || openDropdown === 'duration') &&
                styles.dropdownTriggerActive,
              ]}
              activeOpacity={0.8}
              onPress={() => toggleDropdownSmooth('duration')}
            >
              <Text
                style={[
                  styles.dropdownTriggerText,
                  (durationFilter !== 'all' || openDropdown === 'duration') &&
                  styles.dropdownTriggerTextActive,
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                allowFontScaling={false}
              >
                {activeDurationLabel}
              </Text>
              <Ionicons
                name={openDropdown === 'duration' ? 'chevron-up' : 'chevron-down'}
                size={13}
                color={
                  durationFilter !== 'all' || openDropdown === 'duration'
                    ? colors.primaryDark
                    : colors.textSecondary
                }
              />
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.dropdownTrigger,
                (distanceSortFilter !== 'top_rated' || openDropdown === 'sort') &&
                styles.dropdownTriggerActive,
              ]}
              activeOpacity={0.8}
              onPress={() => toggleDropdownSmooth('sort')}
            >
              <Text
                style={[
                  styles.dropdownTriggerText,
                  (distanceSortFilter !== 'top_rated' || openDropdown === 'sort') &&
                  styles.dropdownTriggerTextActive,
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                allowFontScaling={false}
              >
                {activeSortLabel}
              </Text>
              <Ionicons
                name={openDropdown === 'sort' ? 'chevron-up' : 'chevron-down'}
                size={13}
                color={
                  distanceSortFilter !== 'top_rated' || openDropdown === 'sort'
                    ? colors.primaryDark
                    : colors.textSecondary
                }
              />
            </TouchableOpacity>
          </View>

          {/* Menu Dropdown mở xuống gọn gàng */}
          {openDropdown !== null ? (
            <View style={styles.dropdownMenuPanel}>
              {openDropdown === 'source' &&
                SOURCE_OPTIONS.map((opt) => {
                  const active = sourceFilter === opt.value;
                  return (
                    <TouchableOpacity
                      key={opt.value}
                      style={[styles.dropdownOption, active && styles.dropdownOptionActive]}
                      onPress={() => {
                        setSourceFilter(opt.value);
                        setOpenDropdown(null);
                      }}
                    >
                      <View style={styles.dropdownOptionLeft}>
                        <Ionicons
                          name={opt.icon}
                          size={15}
                          color={active ? colors.primaryDark : colors.textSecondary}
                        />
                        <Text
                          style={[
                            styles.dropdownOptionText,
                            active && styles.dropdownOptionTextActive,
                          ]}
                          numberOfLines={1}
                        >
                          {opt.label}
                        </Text>
                      </View>
                      {active ? (
                        <Ionicons name="checkmark" size={16} color={colors.primary} />
                      ) : null}
                    </TouchableOpacity>
                  );
                })}

              {openDropdown === 'duration' &&
                DURATION_OPTIONS.map((opt) => {
                  const active = durationFilter === opt.value;
                  return (
                    <TouchableOpacity
                      key={opt.value}
                      style={[styles.dropdownOption, active && styles.dropdownOptionActive]}
                      onPress={() => {
                        setDurationFilter(opt.value);
                        setOpenDropdown(null);
                      }}
                    >
                      <View style={styles.dropdownOptionLeft}>
                        <Ionicons
                          name={opt.icon}
                          size={15}
                          color={active ? colors.primaryDark : colors.textSecondary}
                        />
                        <Text
                          style={[
                            styles.dropdownOptionText,
                            active && styles.dropdownOptionTextActive,
                          ]}
                          numberOfLines={1}
                        >
                          {opt.label}
                        </Text>
                      </View>
                      {active ? (
                        <Ionicons name="checkmark" size={16} color={colors.primary} />
                      ) : null}
                    </TouchableOpacity>
                  );
                })}

              {openDropdown === 'sort' &&
                SORT_DISTANCE_OPTIONS.map((opt) => {
                  const active = distanceSortFilter === opt.value;
                  return (
                    <TouchableOpacity
                      key={opt.value}
                      style={[styles.dropdownOption, active && styles.dropdownOptionActive]}
                      onPress={() => {
                        setDistanceSortFilter(opt.value);
                        setOpenDropdown(null);
                      }}
                    >
                      <View style={styles.dropdownOptionLeft}>
                        <Ionicons
                          name={opt.icon}
                          size={15}
                          color={active ? colors.primaryDark : colors.textSecondary}
                        />
                        <Text
                          style={[
                            styles.dropdownOptionText,
                            active && styles.dropdownOptionTextActive,
                          ]}
                          numberOfLines={1}
                        >
                          {opt.label}
                        </Text>
                      </View>
                      {active ? (
                        <Ionicons name="checkmark" size={16} color={colors.primary} />
                      ) : null}
                    </TouchableOpacity>
                  );
                })}
            </View>
          ) : null}

          {/* Danh sách Combo Trip */}
          <ScrollView
            ref={sheetScrollRef}
            style={styles.comboListScroll}
            contentContainerStyle={[
              styles.comboListContent,
              keyboardHeight > 0 && {
                paddingBottom: Math.max(24, keyboardHeight - 50),
              },
            ]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            nestedScrollEnabled
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => loadExploreData(true)}
                tintColor={colors.primary}
                colors={[colors.primary]}
              />
            }
          >
            {loadingCombos ? (
              <ListLoadingState message="Đang tải lộ trình gợi ý..." count={3} />
            ) : sourceFilter === 'system' ? (
              <EmptyState
                icon="ribbon-outline"
                title="Chưa có lộ trình đề xuất"
                subtitle="Chưa có lộ trình đề xuất nào."
              />
            ) : loadErrorMsg && combos.length === 0 ? (
              <EmptyState
                icon="cloud-offline-outline"
                title="Không thể tải danh sách lộ trình"
                subtitle={loadErrorMsg}
                actionLabel="Thử lại"
                onAction={() => loadExploreData(false)}
              />
            ) : filteredCombos.length === 0 ? (
              <EmptyState
                icon="map-outline"
                title="Không tìm thấy cung đường phù hợp"
                subtitle="Hãy thử đổi từ khoá (tên lộ trình, điểm đi, điểm đến, trạm dừng) hoặc điều chỉnh bộ lọc."
                actionLabel={
                  searchQuery.trim().length > 0 ||
                    sourceFilter !== 'all' ||
                    durationFilter !== 'all' ||
                    distanceSortFilter !== 'top_rated'
                    ? 'Xoá bộ lọc'
                    : undefined
                }
                onAction={
                  searchQuery.trim().length > 0 ||
                    sourceFilter !== 'all' ||
                    durationFilter !== 'all' ||
                    distanceSortFilter !== 'top_rated'
                    ? () => {
                      setSearchQuery('');
                      setSourceFilter('all');
                      setDurationFilter('all');
                      setDistanceSortFilter('top_rated');
                      setOpenDropdown(null);
                    }
                    : undefined
                }
              />
            ) : (
              filteredCombos.map((item) => (
                <ComboCard
                  key={item.id}
                  item={item}
                  isSelected={selectedCombo?.id === item.id}
                  isSpotlight={spotlightComboId === item.id}
                  isPreviewLoading={previewLoadingId === item.id}
                  onPressDetail={handleSelectCombo}
                  onPressPreviewMap={(c) => {
                    userDismissedSpotlightRef.current = false;
                    setSpotlightComboId(null);
                    void handlePreviewOnMap(c, true);
                  }}
                />
              ))
            )}
          </ScrollView>
        </View>
      </Animated.View>

      {/* Modal Chi tiết Combo & Áp dụng tạo chuyến đi mới */}
      <Modal
        visible={detailModalVisible && selectedCombo !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setDetailModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.detailModalSheet}>
            {selectedCombo ? (
              <>
                <View style={styles.detailModalHeader}>
                  <View style={styles.detailModalTitleCol}>
                    <View style={styles.detailSourceRow}>
                      {(() => {
                        const meta = getSourceBadgeMeta(selectedCombo.source);
                        return (
                          <View
                            style={[
                              styles.sourceBadge,
                              !meta.isSystem && styles.sourceBadgeCommunity,
                            ]}
                          >
                            <Ionicons
                              name={meta.icon}
                              size={11}
                              color={meta.isSystem ? colors.textSecondary : colors.primaryDark}
                            />
                            <Text
                              style={[
                                styles.sourceBadgeText,
                                !meta.isSystem && styles.sourceBadgeTextCommunity,
                              ]}
                              numberOfLines={1}
                              allowFontScaling={false}
                            >
                              {meta.label}
                            </Text>
                          </View>
                        );
                      })()}
                      {selectedCombo.authorName ? (
                        <Text style={styles.detailAuthorText} numberOfLines={1}>
                          @{selectedCombo.authorName}
                        </Text>
                      ) : null}
                    </View>
                    <Text style={styles.detailModalTitle} numberOfLines={2}>
                      {selectedCombo.title}
                    </Text>
                  </View>

                  <TouchableOpacity
                    style={styles.detailCloseBtn}
                    onPress={() => setDetailModalVisible(false)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="close" size={22} color={colors.textSecondary} />
                  </TouchableOpacity>
                </View>

                <ScrollView
                  style={styles.detailScroll}
                  contentContainerStyle={styles.detailScrollContent}
                  showsVerticalScrollIndicator={false}
                  bounces={false}
                  overScrollMode="never"
                  nestedScrollEnabled
                >
                  <View style={styles.detailCoverBanner}>
                    {selectedCombo.imageUrl ? (
                      <ResilientImage
                        uri={selectedCombo.imageUrl}
                        style={StyleSheet.absoluteFill}
                        containerStyle={StyleSheet.absoluteFill}
                        overlay={
                          <CardScrimGradient
                            id="exploreDetailScrim"
                            opacityTop={0.14}
                            opacityMid={0.28}
                            opacityBottom={0.72}
                          />
                        }
                        fallback={
                          <TerracottaCoverGradient
                            variant="route"
                            id="exploreDetailGrad"
                          />
                        }
                      />
                    ) : (
                      <TerracottaCoverGradient variant="route" id="exploreDetailGrad" />
                    )}
                  </View>

                  {/* Thông số tổng quan */}
                  <View style={styles.detailMetricsStrip}>
                    <View style={styles.detailMetricItem}>
                      <Ionicons name="calendar-outline" size={17} color={colors.primary} />
                      <Text style={styles.detailMetricVal} numberOfLines={1}>
                        {formatDurationBadge(selectedCombo.days, selectedCombo.nights)}
                      </Text>
                      <Text style={styles.detailMetricLbl} numberOfLines={1}>
                        Thời gian
                      </Text>
                    </View>
                    <View style={styles.detailMetricDivider} />
                    <View style={styles.detailMetricItem}>
                      <Ionicons name="speedometer-outline" size={17} color={colors.primary} />
                      <Text style={styles.detailMetricVal} numberOfLines={1}>
                        {selectedCombo.distanceKm > 0
                          ? `${selectedCombo.distanceKm} km`
                          : 'Chưa rõ'}
                      </Text>
                      <Text style={styles.detailMetricLbl} numberOfLines={1}>
                        Quãng đường
                      </Text>
                    </View>
                    <View style={styles.detailMetricDivider} />
                    <View style={styles.detailMetricItem}>
                      <Ionicons name="star" size={17} color={colors.warning} />
                      <Text style={styles.detailMetricVal} numberOfLines={1}>
                        {selectedCombo.ratingAverage !== null
                          ? `${selectedCombo.ratingAverage.toFixed(1)} (${selectedCombo.ratingCount})`
                          : 'Chưa có'}
                      </Text>
                      <Text style={styles.detailMetricLbl} numberOfLines={1}>
                        Đánh giá
                      </Text>
                    </View>
                  </View>

                  {/* Timeline điểm đầu - trạm dừng - điểm cuối */}
                  <Text style={styles.detailSectionTitle}>Lộ trình và trạm dừng</Text>
                  <View style={styles.timelineCard}>
                    {/* Điểm đầu */}
                    <View style={styles.timelineRow}>
                      <View style={styles.timelineLeft}>
                        <View style={[styles.timelineDot, { backgroundColor: colors.success }]} />
                        <View style={styles.timelineLine} />
                      </View>
                      <View style={styles.timelineContent}>
                        <Text style={[styles.timelineRole, { color: colors.success }]}>
                          Điểm xuất phát
                        </Text>
                        <Text style={styles.timelineName}>
                          {selectedCombo.origin?.name || 'Chưa có dữ liệu điểm xuất phát'}
                        </Text>
                      </View>
                    </View>

                    {/* Trạm dừng trung gian */}
                    {loadingDetail ? (
                      <View style={styles.detailStopsLoadingRow}>
                        <ActivityIndicator size="small" color={colors.primary} />
                        <Text style={styles.detailStopsLoadingText}>
                          Đang tải chi tiết trạm dừng...
                        </Text>
                      </View>
                    ) : selectedCombo.stops.length > 0 ? (
                      selectedCombo.stops.map((stop, idx) => (
                        <View key={`${stop.name}_${idx}`} style={styles.timelineRow}>
                          <View style={styles.timelineLeft}>
                            <View
                              style={[styles.timelineDot, { backgroundColor: colors.primary }]}
                            />
                            <View style={styles.timelineLine} />
                          </View>
                          <View style={styles.timelineContent}>
                            <View style={styles.stopHeaderRow}>
                              <Text style={[styles.timelineRole, { color: colors.primary }]}>
                                Trạm {idx + 1}
                              </Text>
                              <View style={styles.restBadge}>
                                <Ionicons
                                  name="time-outline"
                                  size={11}
                                  color={colors.primaryDark}
                                />
                                <Text style={styles.restBadgeText}>
                                  Nghỉ {stop.stayMinutes} phút
                                </Text>
                              </View>
                            </View>
                            <Text style={styles.timelineName}>{stop.name}</Text>
                          </View>
                        </View>
                      ))
                    ) : selectedCombo.stopsRestricted ? (
                      <View style={styles.restrictedStopsBox}>
                        <Ionicons
                          name="information-circle-outline"
                          size={16}
                          color={colors.primaryDark}
                        />
                        <Text style={styles.restrictedStopsText}>
                          Chỉ hiển thị điểm đầu và điểm cuối được chia sẻ.
                        </Text>
                      </View>
                    ) : null}

                    {/* Điểm cuối */}
                    <View style={styles.timelineRow}>
                      <View style={styles.timelineLeft}>
                        <View style={[styles.timelineDot, { backgroundColor: colors.danger }]} />
                      </View>
                      <View style={[styles.timelineContent, { paddingBottom: 0 }]}>
                        <Text style={[styles.timelineRole, { color: colors.danger }]}>
                          Điểm đến
                        </Text>
                        <Text style={styles.timelineName}>
                          {selectedCombo.destination?.name || 'Chưa có dữ liệu điểm đến'}
                        </Text>
                      </View>
                    </View>
                  </View>

                  {selectedCombo.note ? (
                    <>
                      <Text style={styles.detailSectionTitle}>Ghi chú hành trình</Text>
                      <View style={styles.detailNoteBox}>
                        <Text selectable style={styles.detailNoteText}>
                          {selectedCombo.note}
                        </Text>
                      </View>
                    </>
                  ) : null}
                </ScrollView>

                {/* Nút hành động (chế độ xem lộ trình chia sẻ — KHÔNG mở màn hình chi tiết chuyến đi cá nhân) */}
                <View style={styles.detailFooterActions}>
                  <TouchableOpacity
                    style={styles.detailSecondaryBtn}
                    activeOpacity={0.82}
                    onPress={() => {
                      const target = selectedCombo;
                      setDetailModalVisible(false);
                      void handlePreviewOnMap(target, true);
                    }}
                  >
                    <Ionicons name="map-outline" size={16} color={colors.primaryDark} />
                    <Text
                      style={styles.detailSecondaryBtnText}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      allowFontScaling={false}
                    >
                      Xem trên bản đồ
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.detailPrimaryBtn}
                    activeOpacity={0.85}
                    onPress={() => handleApplyComboToCreateTrip(selectedCombo)}
                  >
                    <Text
                      style={styles.detailPrimaryBtnText}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      allowFontScaling={false}
                    >
                      Sử dụng cung đường này
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : null}
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  map: {
    ...StyleSheet.absoluteFill,
  },
  topOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  spotlightCard: {
    backgroundColor: 'rgba(255, 253, 250, 0.97)',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: 13,
    paddingVertical: 11,
    overflow: 'hidden',
    elevation: 10,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.16,
    shadowRadius: 12,
  },
  spotlightTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 5,
  },
  spotlightBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.cardBg,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    flexShrink: 0,
    overflow: 'hidden',
  },
  spotlightBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  spotlightMetaText: {
    flex: 1,
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  spotlightUtilRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  spotlightCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  spotlightTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 2,
  },
  spotlightRouteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 9,
  },
  spotlightEndpointText: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  spotlightActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  spotlightPrimaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.primary,
    borderRadius: 11,
    paddingVertical: 10,
    paddingHorizontal: 12,
    overflow: 'hidden',
  },
  spotlightPrimaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textLight,
  },
  activeOnMapPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.cardBg,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginBottom: 6,
    overflow: 'hidden',
  },
  activeOnMapPillText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },

  // Bottom Sheet
  sheetScrimBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#1C110A',
  },
  floatingGpsWrap: {
    position: 'absolute',
    right: 16,
    zIndex: 4,
  },
  floatingGpsBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    elevation: 6,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.16,
    shadowRadius: 8,
  },
  bottomSheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    elevation: 18,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.14,
    shadowRadius: 10,
  },
  sheetDragHeader: {
    backgroundColor: colors.card,
    paddingHorizontal: 16,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  dragHandleTouch: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 6,
  },
  dragHandle: {
    width: 44,
    height: 4.5,
    borderRadius: 2.5,
    backgroundColor: colors.border,
  },
  sheetTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetTitleIcon: {
    marginRight: 7,
    lineHeight: 24,
    marginTop: Platform.OS === 'ios' ? 1 : 0,
  },
  sheetTitle: {
    fontSize: 18.5,
    lineHeight: 24,
    fontWeight: '800',
    color: colors.heading,
    letterSpacing: -0.3,
    textAlign: 'center',
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  sheetSubtitle: {
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: '600',
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: 1,
  },
  coverTopRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
  },
  routeBannerMetricPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.88)',
    borderRadius: 9,
    paddingHorizontal: 7,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  routeBannerMetricText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.heading,
  },
  routeTimelineBox: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: 11,
    paddingVertical: 9,
    marginBottom: 10,
    overflow: 'hidden',
  },
  routeTimelineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  timelineDotCol: {
    width: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  routeTimelineConnectorWrap: {
    width: 10,
    height: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routeTimelineConnector: {
    width: 1.5,
    height: 10,
    backgroundColor: colors.border,
  },
  routeTimelineText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  stopsMiniBadge: {
    backgroundColor: colors.cardBg,
    borderRadius: 7,
    paddingHorizontal: 6,
    paddingVertical: 2,
    flexShrink: 0,
    overflow: 'hidden',
  },
  stopsMiniBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  dropdownOptionLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginRight: 8,
  },

  floatingSearchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: 16,
    height: 48,
    marginBottom: 8,
    overflow: 'hidden',
    elevation: 8,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 10,
  },
  focusedDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.primary,
    marginRight: 8,
    flexShrink: 0,
  },
  mapUtilMiniBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    overflow: 'hidden',
  },
  sheetBody: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    color: colors.textPrimary,
    marginLeft: 8,
    marginRight: 6,
    paddingVertical: 0,
  },
  // 3 Dropdown Filters
  dropdownTriggerRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  dropdownTrigger: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 9,
    height: 36,
    overflow: 'hidden',
  },
  dropdownTriggerActive: {
    backgroundColor: colors.surface,
    borderColor: colors.primary,
  },
  dropdownTriggerText: {
    flex: 1,
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textSecondary,
    marginRight: 4,
  },
  dropdownTriggerTextActive: {
    color: colors.primaryDark,
    fontWeight: '700',
  },
  dropdownMenuPanel: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 8,
    overflow: 'hidden',
    elevation: 4,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
  },
  dropdownOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  dropdownOptionActive: {
    backgroundColor: colors.surface,
  },
  dropdownOptionText: {
    flex: 1,
    fontSize: 13,
    color: colors.textPrimary,
    marginRight: 8,
  },
  dropdownOptionTextActive: {
    fontWeight: '700',
    color: colors.primaryDark,
  },

  // Combo List & Card
  comboListScroll: {
    flex: 1,
  },
  comboListContent: {
    paddingTop: 2,
    paddingBottom: 28,
  },
  comboCard: {
    backgroundColor: colors.card,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: 13,
    overflow: 'hidden',
    elevation: 3,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
  },
  comboCardSelected: {
    borderColor: colors.primary,
    borderWidth: 1.5,
  },
  comboCoverWrap: {
    width: '100%',
    height: 136,
    position: 'relative',
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  comboCoverWrapEmpty: {
    width: '100%',
    height: 62,
    position: 'relative',
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  comboCoverImage: {
    width: '100%',
    height: '100%',
    backgroundColor: colors.surface,
  },
  comboCoverTopRow: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  comboCoverBottomRow: {
    position: 'absolute',
    bottom: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  floatingSourceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  floatingSourceBadgeCommunity: {
    backgroundColor: colors.primary,
  },
  floatingSourceBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.heading,
  },
  floatingSourceBadgeTextCommunity: {
    color: colors.textLight,
  },
  floatingRatingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(28, 17, 10, 0.7)',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  floatingRatingText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textLight,
  },
  coverMetricPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(28, 17, 10, 0.58)',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    overflow: 'hidden',
  },
  coverMetricPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textLight,
  },
  detailCoverBanner: {
    width: '100%',
    height: 156,
    borderRadius: 16,
    backgroundColor: colors.surface,
    marginBottom: 14,
    overflow: 'hidden',
    position: 'relative',
  },
  comboCardBody: {
    padding: 13,
  },
  comboBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  sourceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  sourceBadgeCommunity: {
    backgroundColor: colors.cardBg,
    borderColor: colors.primary,
  },
  sourceBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  sourceBadgeTextCommunity: {
    color: colors.primaryDark,
  },
  metricPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  metricPillText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: colors.heading,
  },
  comboTitle: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
    color: colors.heading,
    marginBottom: 6,
  },
  routeEndpointRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 9,
    gap: 5,
    overflow: 'hidden',
  },
  endpointDotStart: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: colors.success,
    flexShrink: 0,
  },
  endpointDotEnd: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: colors.primaryDark,
    flexShrink: 0,
  },
  routeEndpointText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  routeArrowIcon: {
    flexShrink: 0,
  },
  routeEndpointMuted: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: colors.textMuted,
  },
  comboMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  cardActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardMapBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: colors.primary,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 10,
    overflow: 'hidden',
  },
  cardMapBtnActive: {
    backgroundColor: colors.primaryDark,
    borderColor: colors.primaryDark,
  },
  cardMapBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textLight,
  },
  cardDetailBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 14,
    overflow: 'hidden',
  },
  cardDetailBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.heading,
  },
  ratingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  ratingText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.heading,
  },
  metaMutedText: {
    fontSize: 11.5,
    color: colors.textMuted,
  },
  metaAuthorText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textSecondary,
    flexShrink: 1,
  },
  comboMetaRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flexShrink: 0,
  },
  stopsHintText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },

  // Detail Modal
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  detailModalSheet: {
    height: '88%',
    maxHeight: '92%',
    backgroundColor: colors.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: 'hidden',
  },
  detailModalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    backgroundColor: colors.card,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  detailModalTitleCol: {
    flex: 1,
    marginRight: 10,
  },
  detailSourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  detailAuthorText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  detailModalTitle: {
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '800',
    color: colors.heading,
  },
  detailCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    overflow: 'hidden',
  },
  detailScroll: {
    flex: 1,
  },
  detailScrollContent: {
    padding: 20,
    paddingBottom: 28,
  },
  detailCoverImage: {
    width: '100%',
    height: 156,
    borderRadius: 14,
    backgroundColor: colors.surface,
    marginBottom: 14,
    overflow: 'hidden',
  },
  detailMetricsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 12,
    paddingHorizontal: 8,
    marginBottom: 16,
    overflow: 'hidden',
  },
  detailMetricItem: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
  },
  detailMetricVal: {
    fontSize: 13.5,
    fontWeight: '800',
    color: colors.heading,
  },
  detailMetricLbl: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  detailMetricDivider: {
    width: 1,
    height: 28,
    backgroundColor: colors.borderLight,
  },
  detailSectionTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 8,
  },
  timelineCard: {
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    marginBottom: 16,
    overflow: 'hidden',
  },
  timelineRow: {
    flexDirection: 'row',
  },
  timelineLeft: {
    width: 18,
    alignItems: 'center',
    marginRight: 10,
    paddingTop: 4,
  },
  timelineDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  timelineLine: {
    flex: 1,
    width: 2,
    minHeight: 22,
    backgroundColor: colors.borderLight,
    marginVertical: 3,
  },
  timelineContent: {
    flex: 1,
    paddingBottom: 12,
  },
  timelineRole: {
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 2,
  },
  timelineName: {
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: '700',
    color: colors.heading,
  },
  stopHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  restBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: 7,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  restBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.primaryDark,
  },
  detailStopsLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingLeft: 28,
  },
  detailStopsLoadingText: {
    fontSize: 12.5,
    color: colors.textSecondary,
  },
  restrictedStopsBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: 10,
    marginBottom: 12,
    overflow: 'hidden',
  },
  restrictedStopsText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: colors.textSecondary,
  },
  detailNoteBox: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: 12,
    overflow: 'hidden',
  },
  detailNoteText: {
    fontSize: 13.5,
    lineHeight: 20,
    color: colors.textPrimary,
  },
  detailFooterActions: {
    flexDirection: 'column',
    gap: 8,
    backgroundColor: colors.card,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 30 : 18,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  detailSecondaryBtn: {
    flexDirection: 'row',
    gap: 6,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.primary,
    paddingVertical: 11,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  detailSecondaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  detailPrimaryBtn: {
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  detailPrimaryBtnText: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.textLight,
  },
});

export default ExploreMapScreen;
