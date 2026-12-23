import React, { useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  TouchableOpacity,
  Pressable,
  TextInput,
  Modal,
  Alert,
  StatusBar,
  RefreshControl,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { colors } from '../../theme/colors';
import { ListLoadingState } from '../../components/common/LoadingScreen';
import { AppToast } from '../../components/common/AppToast';
import { EmptyState } from '../../components/common/EmptyState';
import { showToast } from '../../store/useToastStore';
import { ResilientImage } from '../../components/common/ResilientImage';
import { MediaLightboxModal, LightboxMediaAsset } from '../../components/common/MediaLightboxModal';
import { saveMediaToGallery } from '../../utils/saveMedia';
import { CardScrimGradient, TerracottaCoverGradient } from '../../components/common/SvgGradientOverlay';
import { Avatar } from '../../components/ui/Avatar';
import { useAuthStore } from '../../store/useAuthStore';
import socialService, {
  PostItem,
  CommentItem,
  PostAudience,
  PostType,
  SocialAsset,
} from '../../services/api/socialService';
import assetService, {
  inferMimeTypeFromFileName,
  MAX_IMAGE_BYTES,
  MAX_POST_TOTAL_BYTES,
  MAX_VIDEO_BYTES,
} from '../../services/api/assetService';
import authService from '../../services/api/authService';
import planningService from '../../services/api/planningService';
import { goongMapService, PlacePrediction } from '../../services/api/goongMapService';
import { cleanNote } from '../../services/api/tripService';
import { ExploreComboTrip, isValidExploreCoord } from '../../services/api/exploreService';
import { decodeHtmlEntities } from '../../utils/htmlEntities';
import { getApiErrorMessage, showErrorAlert } from '../../utils/apiError';
import { isSameId } from '../../utils/idUtils';
import type { CommunityScreenNavigationProp } from '../../types/navigation';

type FeedTab = 'explore' | 'home' | 'bookmarks';

interface DraftMediaItem {
  key: string;
  uri: string;
  name: string;
  contentType: string;
  sizeBytes?: number;
  existingAssetId?: string;
}

const generateUuidV4 = (): string =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });

const getAudienceMeta = (
  audience: PostAudience
): { label: string; icon: keyof typeof Ionicons.glyphMap } => {
  if (audience === 'followers') return { label: 'Người theo dõi', icon: 'people-outline' };
  if (audience === 'private') return { label: 'Riêng tư', icon: 'lock-closed-outline' };
  return { label: 'Công khai', icon: 'globe-outline' };
};

const FEED_TABS: Array<{
  key: FeedTab;
  label: string;
  activeIcon: keyof typeof Ionicons.glyphMap;
  inactiveIcon: keyof typeof Ionicons.glyphMap;
}> = [
    {
      key: 'explore',
      label: 'Khám phá',
      activeIcon: 'compass',
      inactiveIcon: 'compass-outline',
    },
    {
      key: 'home',
      label: 'Đang theo dõi',
      activeIcon: 'people',
      inactiveIcon: 'people-outline',
    },
    {
      key: 'bookmarks',
      label: 'Đã lưu',
      activeIcon: 'bookmark',
      inactiveIcon: 'bookmark-outline',
    },
  ];

const POST_TYPE_FILTERS: Array<{ key?: PostType; label: string }> = [
  { key: undefined, label: 'Tất cả' },
  { key: 'normal', label: 'Thảo luận' },
  { key: 'trip', label: 'Khoảnh khắc' },
];

const REPORT_REASONS: string[] = [
  'Nội dung sai sự thật',
  'Ngôn từ công kích / Spam',
  'Thông tin lộ trình nguy hiểm',
  'Khác',
];

function getTripStatusLabel(status?: string): string {
  const s = (status || '').toUpperCase();
  if (s === 'ACTIVE' || s === 'STAY') return 'Đang diễn ra';
  if (s === 'COMPLETED') return 'Đã hoàn thành';
  if (s === 'LOCKED') return 'Đã chốt đoàn';
  if (s === 'CANCELLED') return 'Đã huỷ';
  return 'Lập kế hoạch';
}

function formatTripDaysNights(startIso?: string, endIso?: string): string | null {
  const startTs = startIso ? new Date(startIso).getTime() : NaN;
  const endTs = endIso ? new Date(endIso).getTime() : NaN;
  const startStr = Number.isFinite(startTs)
    ? new Date(startTs).toLocaleDateString('vi-VN')
    : null;
  const endStr = Number.isFinite(endTs)
    ? new Date(endTs).toLocaleDateString('vi-VN')
    : null;

  if (Number.isFinite(startTs) && Number.isFinite(endTs) && endTs > startTs) {
    const days = Math.max(1, Math.round((endTs - startTs) / (24 * 60 * 60 * 1000)));
    const nights = Math.max(0, days - 1);
    const durationText = days === 1 ? '1 ngày' : `${days} ngày ${nights} đêm`;
    return `${durationText} (${startStr} - ${endStr})`;
  }
  if (startStr && endStr) return `${startStr} - ${endStr}`;
  return startStr || endStr || null;
}

const formatRelativeTime = (iso?: string): string => {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Vừa xong';
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} giờ trước`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay} ngày trước`;
  return new Date(iso).toLocaleDateString('vi-VN');
};

function parseTripDaysNights(startIso?: string, endIso?: string): { days: number; nights: number; label: string | null } {
  const startTs = startIso ? new Date(startIso).getTime() : NaN;
  const endTs = endIso ? new Date(endIso).getTime() : NaN;
  const startStr = Number.isFinite(startTs)
    ? new Date(startTs).toLocaleDateString('vi-VN')
    : null;
  const endStr = Number.isFinite(endTs)
    ? new Date(endTs).toLocaleDateString('vi-VN')
    : null;

  if (Number.isFinite(startTs) && Number.isFinite(endTs) && endTs > startTs) {
    const days = Math.max(1, Math.round((endTs - startTs) / (24 * 60 * 60 * 1000)));
    const nights = Math.max(0, days - 1);
    const shortLabel = days === 1 ? '1 ngày' : `${days}N${nights}Đ`;
    return { days, nights, label: `${shortLabel} (${startStr} - ${endStr})` };
  }
  if (startStr && endStr) return { days: 1, nights: 0, label: `${startStr} - ${endStr}` };
  return { days: 1, nights: 0, label: startStr || endStr || null };
}

function getExposedTripMeta(post: PostItem) {
  const att = post.tripAttachment;
  const fields = Array.isArray(post.tripDisplayFields) ? post.tripDisplayFields : [];
  const hasExplicitFields = fields.length > 0;
  const allow = (f: string) => !hasExplicitFields || fields.includes(f as any);

  const showEndpoints =
    Boolean(att?.available) &&
    allow('routeEndpoints') &&
    Boolean(att?.origin?.name || att?.destination?.name);
  const showDistance =
    Boolean(att?.available) &&
    allow('totalDistance') &&
    typeof att?.totalDistance === 'number' &&
    att.totalDistance > 0;
  const showDuration =
    Boolean(att?.available) &&
    (allow('startTime') || allow('endTime')) &&
    Boolean(att?.startTime || att?.endTime);
  const durationInfo = showDuration
    ? parseTripDaysNights(att?.startTime, att?.endTime)
    : { days: 1, nights: 0, label: null };
  const showStatus =
    Boolean(att?.available) && allow('status') && Boolean(att?.status);
  const cleanSharedNote =
    Boolean(att?.available) && allow('note') && att?.note
      ? cleanNote(decodeHtmlEntities(att.note))
      : '';
  const distanceKm =
    showDistance && typeof att?.totalDistance === 'number'
      ? Math.round((att.totalDistance / 1000) * 10) / 10
      : 0;

  return {
    showEndpoints,
    showDistance,
    distanceKm,
    showDuration,
    durationInfo,
    showStatus,
    cleanSharedNote,
  };
}

function buildSharedExploreComboFromPost(post: PostItem): ExploreComboTrip | null {
  const att = post.tripAttachment;
  if (!att || !att.available) return null;
  const meta = getExposedTripMeta(post);
  const firstImage = (post.assets || []).find(
    (a) => !a.contentType?.startsWith('video/') && Boolean(a.url)
  );
  const origin =
    meta.showEndpoints &&
    att.origin &&
    isValidExploreCoord(att.origin.lat, att.origin.lng)
      ? {
          locationId: att.origin.locationId,
          name: decodeHtmlEntities(att.origin.name || 'Điểm xuất phát'),
          lat: att.origin.lat,
          lng: att.origin.lng,
        }
      : null;
  const destination =
    meta.showEndpoints &&
    att.destination &&
    isValidExploreCoord(att.destination.lat, att.destination.lng)
      ? {
          locationId: att.destination.locationId,
          name: decodeHtmlEntities(att.destination.name || 'Điểm đến'),
          lat: att.destination.lat,
          lng: att.destination.lng,
        }
      : null;

  return {
    id: `shared_post_${post.id}`,
    source: 'community_top',
    postId: post.id,
    tripId: att.id,
    title: decodeHtmlEntities(att.name || 'Lộ trình chia sẻ'),
    origin,
    destination,
    stops: [],
    days: meta.durationInfo.days,
    nights: meta.durationInfo.nights,
    distanceKm: meta.distanceKm,
    ratingAverage: typeof post.ratingAverage === 'number' ? post.ratingAverage : null,
    ratingCount: post.ratingCount || 0,
    authorName: post.author?.username,
    imageUrl: firstImage?.url,
    note: meta.cleanSharedNote || '',
    endpointsLoaded: true,
    stopsRestricted: true,
  };
}

const CommunityScreen = () => {
  const navigation = useNavigation<CommunityScreenNavigationProp>();
  const currentUser = useAuthStore((s) => s.user);

  const [activeTab, setActiveTab] = useState<FeedTab>('explore');
  const [filterType, setFilterType] = useState<PostType | undefined>(undefined);
  const [filterLocation, setFilterLocation] = useState<{ id: string; name: string } | null>(null);
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);

  const [followedAuthors, setFollowedAuthors] = useState<Record<string, boolean>>({});
  const [busyFollowId, setBusyFollowId] = useState<string | null>(null);
  const [busyRatingPostId, setBusyRatingPostId] = useState<string | null>(null);
  const [ratingPopoverPostId, setRatingPopoverPostId] = useState<string | null>(null);
  const [sharedTripModalPost, setSharedTripModalPost] = useState<PostItem | null>(null);

  // Menu ... modal cho bài viết
  const [menuPost, setMenuPost] = useState<PostItem | null>(null);

  // Modal Báo cáo bài viết (chờ BE mở API)
  const [reportPost, setReportPost] = useState<PostItem | null>(null);
  const [reportReason, setReportReason] = useState<string>(REPORT_REASONS[0]);
  const [reportDetail, setReportDetail] = useState<string>('');

  // Modal lọc theo địa điểm xác thực
  const [locationFilterModalVisible, setLocationFilterModalVisible] = useState(false);
  const [locationFilterQuery, setLocationFilterQuery] = useState('');
  const [locationPredictions, setLocationPredictions] = useState<PlacePrediction[]>([]);
  const [searchingLocation, setSearchingLocation] = useState(false);
  const [resolvingLocationId, setResolvingLocationId] = useState<string | null>(null);
  const locationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Modal xem hồ sơ công khai của tác giả
  const [authorModal, setAuthorModal] = useState<{
    visible: boolean;
    loading: boolean;
    userId?: string;
    username?: string;
    displayName?: string;
    bio?: string;
    vehicleName?: string;
    avatarUrl?: string;
    coverUrl?: string;
    followerCount?: number;
    followingCount?: number;
    viewerIsFollowing?: boolean;
    error?: string;
  }>({ visible: false, loading: false });

  // Modal xem ảnh / video theo gallery (hỗ trợ xem cả ảnh #5+ sau badge +N)
  const [previewGallery, setPreviewGallery] = useState<{
    assets: SocialAsset[];
    index: number;
  } | null>(null);
  // Overlay xem ảnh / video trực tiếp bên trong Modal Bình luận (tránh lỗi lồng Modal trên iOS)
  const [commentPreviewGallery, setCommentPreviewGallery] = useState<{
    assets: LightboxMediaAsset[];
    index: number;
  } | null>(null);
  const [savingAssetId, setSavingAssetId] = useState<string | null>(null);
  const feedReqIdRef = useRef(0);
  const postsCountRef = useRef(0);

  // Modal Bình luận & Phản hồi
  const [commentPost, setCommentPost] = useState<PostItem | null>(null);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentCursor, setCommentCursor] = useState<string | undefined>(undefined);
  const [commentsHasMore, setCommentsHasMore] = useState(false);
  const [repliesByComment, setRepliesByComment] = useState<Record<string, CommentItem[]>>({});
  const [loadingRepliesId, setLoadingRepliesId] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<CommentItem | null>(null);
  const [editingComment, setEditingComment] = useState<CommentItem | null>(null);
  const [commentText, setCommentText] = useState('');
  const [commentMedia, setCommentMedia] = useState<DraftMediaItem | null>(null);
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);
  const commentOpIdRef = useRef<string>(generateUuidV4());

  const handleOpenRouteInExplore = useCallback(
    (post: PostItem) => {
      const previewCombo = buildSharedExploreComboFromPost(post);
      if (!previewCombo || !previewCombo.origin || !previewCombo.destination) {
        Alert.alert(
          'Chưa có toạ độ lộ trình',
          'Tác giả chưa chia sẻ đầy đủ điểm xuất phát và điểm đến có toạ độ cho bài viết này.'
        );
        return;
      }
      setSharedTripModalPost(null);
      setRatingPopoverPostId(null);
      navigation.navigate('TabMap', {
        previewCombo,
        previewNonce: Date.now(),
      });
    },
    [navigation]
  );

  const loadPosts = useCallback(
    async (
      tab: FeedTab,
      isRefresh = false,
      appendCursor?: string,
      overrideType?: PostType | null | undefined,
      overrideLocation?: { id: string; name: string } | null
    ) => {
      const reqId = ++feedReqIdRef.current;
      const effectiveType =
        overrideType === null ? undefined : overrideType === undefined ? filterType : overrideType;
      const effectiveLoc = overrideLocation === undefined ? filterLocation : overrideLocation;

      if (appendCursor) {
        setLoadingMore(true);
      } else if (isRefresh) {
        setRefreshing(true);
      } else if (postsCountRef.current === 0) {
        setLoading(true);
      }
      setFeedError(null);

      try {
        const usePostsFilterApi = tab !== 'bookmarks' && Boolean(effectiveLoc);

        const page =
          tab === 'bookmarks'
            ? await socialService.getMyBookmarks(appendCursor, 20, effectiveType)
            : usePostsFilterApi
              ? await socialService.listPosts({
                cursor: appendCursor,
                limit: 20,
                type: effectiveType,
                locationId: effectiveLoc?.id,
              })
              : await socialService.getFeed(tab, appendCursor, 20, effectiveType);

        if (reqId !== feedReqIdRef.current) return;
        setPosts((prev) => {
          const next = appendCursor ? [...prev, ...page.items] : page.items;
          postsCountRef.current = next.length;
          return next;
        });
        setHasMore(page.hasMore);
        setNextCursor(page.nextCursor);

        if (tab === 'home' && !usePostsFilterApi) {
          setFollowedAuthors((prev) => {
            const next = { ...prev };
            page.items.forEach((p) => {
              if (p.author?.id && !isSameId(p.author.id, currentUser?.id)) {
                next[p.author.id] = true;
              }
            });
            return next;
          });
        } else if (!appendCursor && currentUser?.id) {
          socialService
            .getFollowing(currentUser.id, undefined, 50)
            .then((followPage) => {
              setFollowedAuthors(() => {
                const next: Record<string, boolean> = {};
                (followPage.items || []).forEach((item) => {
                  if (item.user?.id) {
                    next[item.user.id] = true;
                  }
                });
                return next;
              });
            })
            .catch(() => {
              // Giữ trạng thái hiện tại nếu phụ trợ following tạm thời lỗi
            });
        }
      } catch (err: unknown) {
        if (reqId !== feedReqIdRef.current) return;
        if (isRefresh && postsCountRef.current > 0) {
          showErrorAlert('Không thể làm mới bảng tin', err, 'Không thể tải lại bảng tin cộng đồng.');
        } else {
          setFeedError(getApiErrorMessage(err, 'Không thể tải bảng tin cộng đồng.'));
          if (!appendCursor) {
            postsCountRef.current = 0;
            setPosts([]);
          }
        }
      } finally {
        if (reqId === feedReqIdRef.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [currentUser?.id, filterLocation, filterType]
  );

  useFocusEffect(
    useCallback(() => {
      void loadPosts(activeTab);
    }, [activeTab, loadPosts])
  );

  React.useEffect(() => {
    return () => {
      if (locationTimerRef.current) {
        clearTimeout(locationTimerRef.current);
      }
    };
  }, []);

  const handleTabChange = (nextTab: FeedTab) => {
    setRatingPopoverPostId(null);
    if (nextTab === activeTab) return;
    setActiveTab(nextTab);
    setPosts([]);
    setNextCursor(undefined);
    setHasMore(false);
    if (nextTab === 'bookmarks') {
      setFilterLocation(null);
    }
  };

  const handleSelectFilterType = (nextType?: PostType) => {
    setRatingPopoverPostId(null);
    if (nextType === filterType) return;
    setFilterType(nextType);
    setPosts([]);
    setNextCursor(undefined);
    setHasMore(false);
  };

  const handleLocationSearchChange = (text: string) => {
    setLocationFilterQuery(text);
    if (locationTimerRef.current) clearTimeout(locationTimerRef.current);
    const trimmed = text.trim();
    if (trimmed.length < 2) {
      setLocationPredictions([]);
      setSearchingLocation(false);
      return;
    }
    setSearchingLocation(true);
    locationTimerRef.current = setTimeout(async () => {
      try {
        const res = await goongMapService.searchPlaces(trimmed);
        setLocationPredictions(res || []);
      } catch {
        setLocationPredictions([]);
      } finally {
        setSearchingLocation(false);
      }
    }, 350);
  };

  const handleSelectLocationPrediction = async (pred: PlacePrediction) => {
    if (resolvingLocationId) return;
    setResolvingLocationId(pred.place_id);
    try {
      const ensured = await planningService.ensureLocation(pred.place_id);
      const picked = {
        id: ensured.locationId,
        name: ensured.name || pred.structured_formatting?.main_text || pred.description,
      };
      setFilterLocation(picked);
      setLocationFilterModalVisible(false);
      setLocationFilterQuery('');
      setLocationPredictions([]);
      if (activeTab === 'bookmarks') setActiveTab('explore');
      setPosts([]);
      setNextCursor(undefined);
      setHasMore(false);
    } catch (err: unknown) {
      showErrorAlert('Không thể lọc địa điểm', err, 'Vui lòng thử lại sau.');
    } finally {
      setResolvingLocationId(null);
    }
  };

  const handleRatePost = async (post: PostItem, score: number) => {
    if (busyRatingPostId) return;
    setRatingPopoverPostId(null);
    setBusyRatingPostId(post.id);
    try {
      await socialService.setPostRating(post.id, score);
      const refreshed = await socialService.getPostById(post.id);
      setPosts((prev) => prev.map((p) => (p.id === refreshed.id ? refreshed : p)));
      showToast(`Đã đánh giá ${score} sao`);
    } catch (err: unknown) {
      showErrorAlert('Không thể đánh giá bài viết', err, 'Vui lòng thử lại sau.');
    } finally {
      setBusyRatingPostId(null);
    }
  };

  const handleRemovePostRating = async (post: PostItem) => {
    if (busyRatingPostId) return;
    setRatingPopoverPostId(null);
    setBusyRatingPostId(post.id);
    try {
      await socialService.removePostRating(post.id);
      const refreshed = await socialService.getPostById(post.id);
      setPosts((prev) => prev.map((p) => (p.id === refreshed.id ? refreshed : p)));
      showToast('Đã gỡ đánh giá');
    } catch (err: unknown) {
      showErrorAlert('Không thể gỡ đánh giá', err, 'Vui lòng thử lại sau.');
    } finally {
      setBusyRatingPostId(null);
    }
  };

  const handleOpenReportModal = (post: PostItem) => {
    setMenuPost(null);
    setReportReason(REPORT_REASONS[0]);
    setReportDetail('');
    setReportPost(post);
  };

  const handleSubmitReport = () => {
    setReportPost(null);
    setReportDetail('');
    Alert.alert(
      'Tính năng đang được phát triển',
      'Hệ thống tiếp nhận báo cáo bài viết hiện chưa sẵn sàng. Vui lòng thử lại sau.'
    );
  };

  const handleOpenAuthorProfile = async (userId: string, fallbackUsername: string) => {
    setAuthorModal({
      visible: true,
      loading: true,
      userId,
      username: fallbackUsername,
    });
    try {
      const profile = await authService.getUserById(userId);
      setAuthorModal({
        visible: true,
        loading: false,
        userId,
        username: profile.username || fallbackUsername,
        displayName: profile.displayName || profile.username || fallbackUsername,
        bio: profile.bio || '',
        vehicleName: profile.vehicleName || '',
        avatarUrl: profile.avatarUrl,
        coverUrl: profile.coverUrl,
        followerCount: profile.followerCount,
        followingCount: profile.followingCount,
        viewerIsFollowing: profile.viewerIsFollowing,
      });
      setFollowedAuthors((prev) => ({
        ...prev,
        [userId]: profile.viewerIsFollowing,
      }));
    } catch (err: unknown) {
      setAuthorModal((prev) => ({
        ...prev,
        loading: false,
        error: getApiErrorMessage(err, 'Không thể tải hồ sơ người dùng.'),
      }));
    }
  };

  // ── Reaction & Bookmark ──
  const handleToggleLike = async (post: PostItem) => {
    const nextLiked = !post.viewerHasLiked;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id
          ? {
            ...p,
            viewerHasLiked: nextLiked,
            likeCount: Math.max(0, p.likeCount + (nextLiked ? 1 : -1)),
          }
          : p
      )
    );
    try {
      if (nextLiked) {
        await socialService.likePost(post.id);
      } else {
        await socialService.unlikePost(post.id);
      }
    } catch (err: unknown) {
      setPosts((prev) =>
        prev.map((p) => (p.id === post.id ? post : p))
      );
      showErrorAlert('Không thể thực hiện', err, 'Không thể cập nhật lượt thích.');
    }
  };

  const handleToggleBookmark = async (post: PostItem) => {
    const nextBookmarked = !post.viewerHasBookmarked;
    setPosts((prev) => {
      if (activeTab === 'bookmarks' && !nextBookmarked) {
        return prev.filter((p) => p.id !== post.id);
      }
      return prev.map((p) =>
        p.id === post.id ? { ...p, viewerHasBookmarked: nextBookmarked } : p
      );
    });
    try {
      if (nextBookmarked) {
        await socialService.bookmarkPost(post.id);
      } else {
        await socialService.unbookmarkPost(post.id);
      }
      showToast(nextBookmarked ? 'Đã lưu bài viết' : 'Đã bỏ lưu bài viết');
    } catch (err: unknown) {
      void loadPosts(activeTab, true);
      showErrorAlert('Không thể thực hiện', err, 'Không thể cập nhật mục đã lưu.');
    }
  };

  const handleToggleFollow = async (authorId: string): Promise<boolean> => {
    if (!authorId || isSameId(authorId, currentUser?.id) || busyFollowId) return false;
    const isFollowing = !!followedAuthors[authorId];
    setBusyFollowId(authorId);
    try {
      if (isFollowing) {
        await socialService.unfollowUser(authorId);
      } else {
        await socialService.followUser(authorId);
      }
      setFollowedAuthors((prev) => ({ ...prev, [authorId]: !isFollowing }));
      showToast(!isFollowing ? 'Đã theo dõi' : 'Đã bỏ theo dõi');
      if (activeTab === 'home') {
        void loadPosts('home', true);
      }
      return true;
    } catch (err: unknown) {
      showErrorAlert('Không thể thực hiện', err, 'Không thể cập nhật theo dõi.');
      return false;
    } finally {
      setBusyFollowId(null);
    }
  };

  // ── Create / Edit / Delete Post ──
  const openCreatePostScreen = () => {
    navigation.navigate('CreatePost');
  };

  const openEditPostScreen = (post: PostItem) => {
    setMenuPost(null);
    navigation.navigate('CreatePost', { editingPost: post });
  };

  const handleConfirmDeletePost = (post: PostItem) => {
    setMenuPost(null);
    Alert.alert('Xoá bài viết', 'Bạn có chắc chắn muốn xoá bài viết này không?', [
      { text: 'Huỷ', style: 'cancel' },
      {
        text: 'Xoá bài viết',
        style: 'destructive',
        onPress: async () => {
          try {
            await socialService.deletePost(post.id);
            setPosts((prev) => prev.filter((p) => p.id !== post.id));
            showToast('Đã xoá bài viết');
          } catch (err: unknown) {
            showErrorAlert('Không thể xoá bài viết', err, 'Vui lòng thử lại sau.');
          }
        },
      },
    ]);
  };

  // ── Comments & Replies ──
  const openCommentsModal = async (post: PostItem) => {
    setCommentPost(post);
    setComments([]);
    setRepliesByComment({});
    setReplyingTo(null);
    setEditingComment(null);
    setCommentText('');
    setCommentMedia(null);
    commentOpIdRef.current = generateUuidV4();
    setCommentsLoading(true);
    try {
      const page = await socialService.getPostComments(post.id, undefined, 20);
      setComments(page.items);
      setCommentsHasMore(page.hasMore);
      setCommentCursor(page.nextCursor);
    } catch (err: unknown) {
      showErrorAlert('Không thể tải bình luận', err, 'Vui lòng thử lại.');
    } finally {
      setCommentsLoading(false);
    }
  };

  const loadMoreComments = async () => {
    if (!commentPost || !commentsHasMore || !commentCursor || commentsLoading) return;
    setCommentsLoading(true);
    try {
      const page = await socialService.getPostComments(commentPost.id, commentCursor, 20);
      setComments((prev) => [...prev, ...page.items]);
      setCommentsHasMore(page.hasMore);
      setCommentCursor(page.nextCursor);
    } catch (err: unknown) {
      showErrorAlert('Không thể tải thêm bình luận', err, 'Vui lòng thử lại sau.');
    } finally {
      setCommentsLoading(false);
    }
  };

  const handleLoadReplies = async (parentCommentId: string) => {
    if (!commentPost || loadingRepliesId) return;
    setLoadingRepliesId(parentCommentId);
    try {
      const page = await socialService.getCommentReplies(commentPost.id, parentCommentId, undefined, 50);
      setRepliesByComment((prev) => ({ ...prev, [parentCommentId]: page.items }));
    } catch (err: unknown) {
      showErrorAlert('Không thể tải phản hồi', err, 'Vui lòng thử lại.');
    } finally {
      setLoadingRepliesId(null);
    }
  };

  const handlePickCommentMedia = async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        quality: 0.72,
      });
      if (res.canceled || !res.assets?.[0]) return;
      const a = res.assets[0];
      const fileName = a.fileName || `comment_${Date.now()}.${a.type === 'video' ? 'mp4' : 'jpg'}`;
      const rawMime =
        a.mimeType ||
        inferMimeTypeFromFileName(fileName, a.type === 'video' ? 'video/mp4' : 'image/jpeg');
      const normalizedMime = rawMime.toLowerCase() === 'image/jpg' ? 'image/jpeg' : rawMime.toLowerCase();

      if (a.fileSize && a.fileSize > 0) {
        const isVideo = normalizedMime.startsWith('video/');
        const limit = isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
        if (a.fileSize > limit) {
          const mb = (a.fileSize / 1_000_000).toFixed(2);
          const limitLabel = isVideo ? '25 MB' : '50 MB';
          Alert.alert(
            'Tệp vượt giới hạn dung lượng',
            `Tệp "${fileName}" (${mb} MB) vượt quá giới hạn tối đa ${limitLabel} của hệ thống.`
          );
          return;
        }
      }

      setCommentMedia({
        key: `${Date.now()}_${fileName}`,
        uri: a.uri,
        name: fileName,
        contentType: normalizedMime,
        sizeBytes: a.fileSize,
      });
    } catch (err: unknown) {
      showErrorAlert(
        'Không thể mở thư viện',
        err,
        'Vui lòng cấp quyền truy cập thư viện ảnh/video trên thiết bị.'
      );
    }
  };

  const handleSubmitComment = async () => {
    if (!commentPost) return;
    const trimmed = commentText.trim();
    if (!trimmed) {
      Alert.alert('Thiếu nội dung', 'Vui lòng nhập nội dung bình luận.');
      return;
    }

    setIsSubmittingComment(true);
    try {
      let uploadedIds: string[] | undefined;
      if (commentMedia && !commentMedia.existingAssetId) {
        const up = await assetService.uploadAsset(
          {
            uri: commentMedia.uri,
            name: commentMedia.name,
            contentType: commentMedia.contentType,
            sizeBytes: commentMedia.sizeBytes,
          },
          'COMMENT'
        );
        uploadedIds = [up.assetId];
        setCommentMedia((prev) => (prev ? { ...prev, existingAssetId: up.assetId } : prev));
      } else if (commentMedia?.existingAssetId) {
        uploadedIds = [commentMedia.existingAssetId];
      }

      if (editingComment) {
        const updated = await socialService.updateComment(commentPost.id, editingComment.id, {
          expectedRevision: editingComment.revision,
          body: trimmed,
          assetIds: uploadedIds ?? (editingComment.assets?.length ? [] : undefined),
        });
        if (updated.parentCommentId) {
          setRepliesByComment((prev) => ({
            ...prev,
            [updated.parentCommentId!]: (prev[updated.parentCommentId!] || []).map((r) =>
              r.id === updated.id ? updated : r
            ),
          }));
        } else {
          setComments((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
        }
        setEditingComment(null);
      } else {
        const created = await socialService.createComment(commentPost.id, {
          clientOperationId: commentOpIdRef.current,
          body: trimmed,
          parentCommentId: replyingTo?.id || null,
          assetIds: uploadedIds,
        });
        commentOpIdRef.current = generateUuidV4();

        if (replyingTo?.id) {
          setRepliesByComment((prev) => ({
            ...prev,
            [replyingTo.id]: [...(prev[replyingTo.id] || []), created],
          }));
          setComments((prev) =>
            prev.map((c) =>
              c.id === replyingTo.id ? { ...c, replyCount: (c.replyCount || 0) + 1 } : c
            )
          );
          setReplyingTo(null);
        } else {
          setComments((prev) => [...prev, created]);
        }

        setPosts((prev) =>
          prev.map((p) =>
            p.id === commentPost.id ? { ...p, commentCount: (p.commentCount || 0) + 1 } : p
          )
        );
        setCommentPost((prev) =>
          prev ? { ...prev, commentCount: (prev.commentCount || 0) + 1 } : prev
        );
      }
      setCommentText('');
      setCommentMedia(null);
    } catch (err: unknown) {
      showErrorAlert('Không thể gửi bình luận', err, 'Vui lòng thử lại sau.');
    } finally {
      setIsSubmittingComment(false);
    }
  };

  const handleDeleteComment = (comment: CommentItem) => {
    if (!commentPost) return;
    Alert.alert('Xoá bình luận', 'Bạn có chắc chắn muốn xoá bình luận này không?', [
      { text: 'Huỷ', style: 'cancel' },
      {
        text: 'Xoá',
        style: 'destructive',
        onPress: async () => {
          try {
            await socialService.deleteComment(commentPost.id, comment.id);
            if (comment.parentCommentId) {
              setRepliesByComment((prev) => ({
                ...prev,
                [comment.parentCommentId!]: (prev[comment.parentCommentId!] || []).filter(
                  (r) => r.id !== comment.id
                ),
              }));
              setComments((prev) =>
                prev.map((c) =>
                  c.id === comment.parentCommentId
                    ? { ...c, replyCount: Math.max(0, (c.replyCount || 1) - 1) }
                    : c
                )
              );
            } else {
              setComments((prev) => prev.filter((c) => c.id !== comment.id));
            }
            setPosts((prev) =>
              prev.map((p) =>
                p.id === commentPost.id
                  ? { ...p, commentCount: Math.max(0, (p.commentCount || 1) - 1) }
                  : p
              )
            );
            setCommentPost((prev) =>
              prev ? { ...prev, commentCount: Math.max(0, (prev.commentCount || 1) - 1) } : prev
            );
            showToast('Đã xoá bình luận');
          } catch (err: unknown) {
            showErrorAlert('Không thể xoá bình luận', err, 'Vui lòng thử lại.');
          }
        },
      },
    ]);
  };

  const handleQuickSaveAsset = useCallback(
    async (asset: SocialAsset) => {
      if (!asset.url || savingAssetId) return;
      setSavingAssetId(asset.assetId);
      try {
        const result = await saveMediaToGallery({
          url: asset.url,
          assetId: asset.assetId,
          contentType: asset.contentType,
        });
        if (result === 'saved') {
          const isVideo = Boolean(asset.contentType?.startsWith('video/'));
          showToast(isVideo ? 'Đã lưu video về máy' : 'Đã lưu ảnh về máy');
        }
      } catch (err: unknown) {
        showErrorAlert('Không thể lưu tệp', err, 'Vui lòng thử lại sau.');
      } finally {
        setSavingAssetId(null);
      }
    },
    [savingAssetId]
  );

  const renderAssetGrid = (
    assets: SocialAsset[],
    onOpenGallery?: (list: SocialAsset[], index: number) => void
  ) => {
    if (!assets || assets.length === 0) return null;
    const displayAssets = assets.slice(0, 4);
    const extraCount = assets.length - 4;
    const count = displayAssets.length;

    const renderTile = (asset: SocialAsset, idx: number, tileStyle: any) => {
      const isVideo = asset.contentType?.startsWith('video/');
      const showExtraBadge = idx === 3 && extraCount > 0;
      const isSavingThis = savingAssetId === asset.assetId;
      return (
        <TouchableOpacity
          key={asset.assetId}
          style={[styles.mediaTile, tileStyle]}
          activeOpacity={0.9}
          onPress={() =>
            onOpenGallery
              ? onOpenGallery(assets, idx)
              : setPreviewGallery({ assets, index: idx })
          }
        >
          {isVideo ? (
            <View style={styles.videoTilePlaceholder}>
              <Ionicons name="play-circle" size={38} color="#FFFFFF" />
              <Text style={styles.videoTileLabel} numberOfLines={1}>
                Video
              </Text>
            </View>
          ) : (
            <ResilientImage
              uri={asset.url}
              assetId={asset.assetId}
              style={styles.mediaTileImage}
              resizeMode="cover"
              showRetry
            />
          )}
          {!isVideo && !showExtraBadge ? (
            <TouchableOpacity
              style={styles.quickSaveBtn}
              activeOpacity={0.8}
              disabled={isSavingThis}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              accessibilityLabel="Lưu ảnh về máy"
              onPress={(e) => {
                e.stopPropagation();
                void handleQuickSaveAsset(asset);
              }}
            >
              {isSavingThis ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons name="download-outline" size={14} color="#FFFFFF" />
              )}
            </TouchableOpacity>
          ) : null}
          {showExtraBadge && (
            <View style={styles.extraMediaOverlay}>
              <Text style={styles.extraMediaText}>+{extraCount}</Text>
            </View>
          )}
        </TouchableOpacity>
      );
    };

    if (count === 3) {
      return (
        <View style={styles.mediaGrid}>
          {renderTile(displayAssets[0], 0, styles.mediaTileTripleHero)}
          <View style={styles.mediaTripleBottomRow}>
            {renderTile(displayAssets[1], 1, styles.mediaTileTripleSub)}
            {renderTile(displayAssets[2], 2, styles.mediaTileTripleSub)}
          </View>
        </View>
      );
    }

    return (
      <View style={styles.mediaGrid}>
        {displayAssets.map((asset, idx) =>
          renderTile(
            asset,
            idx,
            count === 1
              ? styles.mediaTileSingle
              : count === 2
                ? styles.mediaTilePair
                : styles.mediaTileHalf
          )
        )}
      </View>
    );
  };

  const renderPostCard = (post: PostItem) => {
    const isOwnPost = isSameId(post.author?.id, currentUser?.id);
    const isFollowing = !!followedAuthors[post.author?.id];
    const isEdited = !!post.editedAt;
    const audienceMeta = getAudienceMeta(post.audience);
    const att = post.tripAttachment;
    const exposed = getExposedTripMeta(post);
    const canPreviewMap = Boolean(
      att?.available &&
      exposed.showEndpoints &&
      att.origin &&
      att.destination &&
      isValidExploreCoord(att.origin.lat, att.origin.lng) &&
      isValidExploreCoord(att.destination.lat, att.destination.lng)
    );
    const isRatingPopoverOpen = ratingPopoverPostId === post.id;
    const hasRatingOrRated = post.viewerRating != null || post.ratingCount > 0;
    const ratingBtnLabel =
      post.ratingAverage != null && post.ratingCount > 0
        ? `${post.ratingAverage.toFixed(1)}`
        : 'Đánh giá';

    return (
      <Pressable
        key={post.id}
        style={styles.postCard}
        onPress={() => {
          if (ratingPopoverPostId) {
            setRatingPopoverPostId(null);
          }
        }}
      >
        {/* Header */}
        <View style={styles.postHeader}>
          <TouchableOpacity
            onPress={() => {
              setRatingPopoverPostId(null);
              if (post.author?.id) {
                void handleOpenAuthorProfile(post.author.id, post.author.username);
              }
            }}
            activeOpacity={0.8}
          >
            <Avatar
              uri={post.author?.avatarUrl || null}
              name={post.author?.username || 'R'}
              size="md"
              style={styles.postAuthorAvatar}
            />
          </TouchableOpacity>
          <View style={styles.postAuthorInfo}>
            <View style={styles.postAuthorNameRow}>
              <TouchableOpacity
                style={{ flexShrink: 1 }}
                onPress={() => {
                  setRatingPopoverPostId(null);
                  if (post.author?.id) {
                    void handleOpenAuthorProfile(post.author.id, post.author.username);
                  }
                }}
              >
                <Text style={styles.postAuthorName} numberOfLines={1} ellipsizeMode="tail">
                  {post.author?.username || 'Thành viên'}
                </Text>
              </TouchableOpacity>
              {!isOwnPost && post.author?.id && (
                <TouchableOpacity
                  style={[
                    isFollowing ? styles.followPillActive : styles.followTextBtn,
                    busyFollowId === post.author.id && { opacity: 0.6 },
                  ]}
                  disabled={busyFollowId === post.author.id}
                  hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
                  onPress={() => {
                    setRatingPopoverPostId(null);
                    void handleToggleFollow(post.author.id);
                  }}
                >
                  <Text
                    style={isFollowing ? styles.followPillTextActive : styles.followTextOnly}
                    numberOfLines={1}
                  >
                    {isFollowing ? 'Đang theo dõi' : 'Theo dõi'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
            <View style={styles.postMetaRow}>
              <Text style={styles.postMetaText} numberOfLines={1}>
                {formatRelativeTime(post.createdTime)}
                {isEdited ? ' (Đã chỉnh sửa)' : ''}
              </Text>
              <View style={styles.audienceTag}>
                <Ionicons
                  name={audienceMeta.icon}
                  size={11}
                  color={colors.textSecondary}
                  style={{ marginRight: 3 }}
                />
                <Text style={styles.audienceTagText}>{audienceMeta.label}</Text>
              </View>
              {post.type === 'trip' ? (
                <View style={styles.momentInlineBadge}>
                  <Ionicons name="map-outline" size={10} color={colors.primaryDark} style={{ marginRight: 3 }} />
                  <Text style={styles.momentInlineBadgeText}>Khoảnh khắc</Text>
                </View>
              ) : null}
            </View>
          </View>

          <TouchableOpacity
            style={styles.menuBtn}
            onPress={() => {
              setRatingPopoverPostId(null);
              setMenuPost(post);
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="ellipsis-horizontal" size={20} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>

        {/* Body */}
        {post.body ? <Text style={styles.postBody}>{post.body}</Text> : null}

        {/* Attached Location (tap to filter by this location) */}
        {post.location?.name ? (
          <TouchableOpacity
            style={styles.attachmentChip}
            activeOpacity={0.8}
            onPress={() => {
              setRatingPopoverPostId(null);
              if (post.location?.id) {
                setFilterLocation({ id: post.location.id, name: post.location.name });
                if (activeTab === 'bookmarks') setActiveTab('explore');
                setPosts([]);
                setNextCursor(undefined);
                setHasMore(false);
              }
            }}
          >
            <Ionicons name="location-outline" size={14} color={colors.primary} style={{ marginRight: 6 }} />
            <Text style={styles.attachmentChipText} numberOfLines={1}>
              {post.location.name}
            </Text>
          </TouchableOpacity>
        ) : null}

        {/* Flagship Layered Route Story Card (chỉ hiển thị thông tin tác giả chia sẻ, KHÔNG mở TripDetails cá nhân) */}
        {att ? (
          <TouchableOpacity
            style={[
              styles.routeStoryCard,
              !att.available && { opacity: 0.65 },
            ]}
            disabled={!att.available}
            onPress={() => {
              setRatingPopoverPostId(null);
              setSharedTripModalPost(post);
            }}
            activeOpacity={0.88}
          >
            <View style={styles.routeStoryHeader}>
              <TerracottaCoverGradient
                variant="route"
                id={`routeStoryGrad_${post.id}`}
              />
              <View style={styles.routeStoryHeaderTop}>
                <View style={styles.routeStoryBadgeRow}>
                  <View style={styles.routeStoryKindPill}>
                    <Ionicons name="compass-outline" size={11} color={colors.heading} />
                    <Text style={styles.routeStoryKindText} numberOfLines={1} allowFontScaling={false}>
                      Lộ trình chia sẻ
                    </Text>
                  </View>
                  {exposed.showStatus && att.status ? (
                    <View style={styles.routeStoryStatusPill}>
                      <Text style={styles.routeStoryStatusText} numberOfLines={1} allowFontScaling={false}>
                        {getTripStatusLabel(att.status)}
                      </Text>
                    </View>
                  ) : null}
                </View>

                {post.ratingAverage != null && post.ratingCount > 0 ? (
                  <View style={styles.routeStoryRatingPill}>
                    <Ionicons name="star" size={11} color={colors.warning} />
                    <Text style={styles.routeStoryRatingText} numberOfLines={1} allowFontScaling={false}>
                      {`${post.ratingAverage.toFixed(1)} (${post.ratingCount})`}
                    </Text>
                  </View>
                ) : null}
              </View>

              <Text style={styles.routeStoryTitle} numberOfLines={1}>
                {att.available
                  ? decodeHtmlEntities(att.name || 'Lộ trình chuyến đi')
                  : 'Chuyến đi không còn khả dụng'}
              </Text>
            </View>

            {att.available ? (
              <View style={styles.routeStoryBody}>
                {exposed.showEndpoints ? (
                  <View style={styles.routeThreadBox}>
                    <View style={styles.routeThreadRow}>
                      <View style={styles.routeThreadDotCol}>
                        <View style={styles.routeDotStart} />
                      </View>
                      <Text style={styles.routeThreadText} numberOfLines={1}>
                        {decodeHtmlEntities(att.origin?.name || 'Điểm xuất phát')}
                      </Text>
                    </View>
                    <View style={styles.routeThreadLineCol}>
                      <View style={styles.routeThreadLine} />
                    </View>
                    <View style={styles.routeThreadRow}>
                      <View style={styles.routeThreadDotCol}>
                        <View style={styles.routeDotEnd} />
                      </View>
                      <Text style={styles.routeThreadText} numberOfLines={1}>
                        {decodeHtmlEntities(att.destination?.name || 'Điểm đến')}
                      </Text>
                    </View>
                  </View>
                ) : null}

                {(exposed.showDistance || (exposed.showDuration && exposed.durationInfo.label)) ? (
                  <View style={styles.routeMetricStrip}>
                    {exposed.showDistance ? (
                      <View style={styles.routeMetricPill}>
                        <Ionicons name="speedometer-outline" size={13} color={colors.primaryDark} />
                        <Text style={styles.routeMetricText} numberOfLines={1} allowFontScaling={false}>
                          {`${exposed.distanceKm} km`}
                        </Text>
                      </View>
                    ) : null}
                    {exposed.showDuration && exposed.durationInfo.label ? (
                      <View style={styles.routeMetricPill}>
                        <Ionicons name="calendar-outline" size={13} color={colors.primaryDark} />
                        <Text style={styles.routeMetricText} numberOfLines={1}>
                          {exposed.durationInfo.label}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                ) : null}

                {exposed.cleanSharedNote ? (
                  <View style={styles.routeNoteStrip}>
                    <Ionicons
                      name="document-text-outline"
                      size={13}
                      color={colors.textSecondary}
                      style={{ marginTop: 2, marginRight: 6 }}
                    />
                    <Text style={styles.routeNoteText} numberOfLines={2}>
                      {exposed.cleanSharedNote}
                    </Text>
                  </View>
                ) : null}

                <View style={styles.routeStoryFooter}>
                  <View style={styles.routeStoryHintRow}>
                    <Ionicons name="information-circle-outline" size={14} color={colors.textSecondary} />
                    <Text style={styles.routeStoryHintText} numberOfLines={1}>
                      Xem chi tiết lộ trình
                    </Text>
                  </View>

                  {canPreviewMap ? (
                    <TouchableOpacity
                      style={styles.routeStoryMapBtn}
                      activeOpacity={0.82}
                      onPress={(e) => {
                        e.stopPropagation();
                        handleOpenRouteInExplore(post);
                      }}
                    >
                      <Ionicons name="map-outline" size={13} color={colors.textLight} />
                      <Text style={styles.routeStoryMapBtnText} numberOfLines={1} allowFontScaling={false}>
                        Xem bản đồ
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            ) : null}
          </TouchableOpacity>
        ) : null}

        {/* Assets (Images / Videos) */}
        {renderAssetGrid(post.assets)}

        {/* Inline 5-Star Rating Popover Bar */}
        {post.type === 'trip' && isRatingPopoverOpen ? (
          <View style={styles.ratingPopoverBar}>
            {post.canRate ? (
              <View style={styles.ratingPopoverInner}>
                {[1, 2, 3, 4, 5].map((star) => {
                  const filled = (post.viewerRating || 0) >= star;
                  return (
                    <TouchableOpacity
                      key={star}
                      style={styles.ratingPopoverStarBtn}
                      disabled={busyRatingPostId === post.id}
                      onPress={() => void handleRatePost(post, star)}
                      hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                    >
                      <Ionicons
                        name={filled ? 'star' : 'star-outline'}
                        size={22}
                        color={filled ? colors.warning : colors.textMuted}
                      />
                    </TouchableOpacity>
                  );
                })}
                {post.viewerRating != null ? (
                  <TouchableOpacity
                    style={styles.ratingPopoverRemoveBtn}
                    disabled={busyRatingPostId === post.id}
                    onPress={() => void handleRemovePostRating(post)}
                  >
                    <Text style={styles.removeRatingText}>Gỡ</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : (
              <View style={styles.ratingPopoverHintRow}>
                <Text style={styles.ratingPopoverHintText}>
                  Chỉ thành viên đã tham gia chuyến đi sau khi chuyến đi hoàn thành mới có thể đánh giá sao.
                </Text>
                {post.viewerRating != null ? (
                  <TouchableOpacity
                    style={styles.ratingPopoverRemoveBtn}
                    disabled={busyRatingPostId === post.id}
                    onPress={() => void handleRemovePostRating(post)}
                  >
                    <Text style={styles.removeRatingText}>Gỡ</Text>
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity
                  onPress={() => setRatingPopoverPostId(null)}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                >
                  <Ionicons name="close" size={16} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>
            )}
          </View>
        ) : null}

        {/* Footer Actions */}
        <View style={styles.postActionsRow}>
          {post.type === 'trip' ? (
            <TouchableOpacity
              style={styles.postActionBtn}
              onPress={() =>
                setRatingPopoverPostId((prev) => (prev === post.id ? null : post.id))
              }
              onLongPress={() => setRatingPopoverPostId(post.id)}
              activeOpacity={0.75}
            >
              <Ionicons
                name={hasRatingOrRated ? 'star' : 'star-outline'}
                size={19}
                color={hasRatingOrRated ? colors.warning : colors.textSecondary}
              />
              <Text
                style={[
                  styles.postActionText,
                  hasRatingOrRated && { color: colors.heading, fontWeight: '700' },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                allowFontScaling={false}
              >
                {ratingBtnLabel}
              </Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.postActionBtn}
              onPress={() => {
                setRatingPopoverPostId(null);
                void handleToggleLike(post);
              }}
              activeOpacity={0.75}
            >
              <Ionicons
                name={post.viewerHasLiked ? 'heart' : 'heart-outline'}
                size={19}
                color={post.viewerHasLiked ? colors.danger : colors.textSecondary}
              />
              <Text
                style={[
                  styles.postActionText,
                  post.viewerHasLiked && { color: colors.danger, fontWeight: '700' },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                allowFontScaling={false}
              >
                {post.likeCount > 0 ? `${post.likeCount} Thích` : 'Thích'}
              </Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={styles.postActionBtn}
            onPress={() => {
              setRatingPopoverPostId(null);
              void openCommentsModal(post);
            }}
            activeOpacity={0.75}
          >
            <Ionicons name="chatbubble-outline" size={18} color={colors.textSecondary} />
            <Text
              style={styles.postActionText}
              numberOfLines={1}
              adjustsFontSizeToFit
              allowFontScaling={false}
            >
              {post.commentCount > 0 ? `${post.commentCount} Bình luận` : 'Bình luận'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.postActionBtn}
            onPress={() => {
              setRatingPopoverPostId(null);
              void handleToggleBookmark(post);
            }}
            activeOpacity={0.75}
          >
            <Ionicons
              name={post.viewerHasBookmarked ? 'bookmark' : 'bookmark-outline'}
              size={18}
              color={post.viewerHasBookmarked ? colors.primary : colors.textSecondary}
            />
            <Text
              style={[
                styles.postActionText,
                post.viewerHasBookmarked && { color: colors.primary, fontWeight: '700' },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              allowFontScaling={false}
            >
              {post.viewerHasBookmarked ? 'Đã lưu' : 'Lưu'}
            </Text>
          </TouchableOpacity>
        </View>
      </Pressable>
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <StatusBar barStyle="dark-content" />

      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerTitleBlock}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            Cộng đồng
          </Text>
          <Text style={styles.headerSubtitle} numberOfLines={1}>
            Nhật ký cung đường và trải nghiệm
          </Text>
        </View>
        <TouchableOpacity
          style={styles.createBtn}
          onPress={() => {
            setRatingPopoverPostId(null);
            openCreatePostScreen();
          }}
          activeOpacity={0.85}
        >
          <Ionicons name="add" size={18} color="#FFFFFF" style={{ marginRight: 4 }} />
          <Text style={styles.createBtnText} numberOfLines={1} allowFontScaling={false}>
            Đăng bài
          </Text>
        </TouchableOpacity>
      </View>

      {/* Segmented Tabs có Icon nhận diện rõ ràng */}
      <View style={styles.tabBarWrap}>
        <View style={styles.tabBar}>
          {FEED_TABS.map((tab) => {
            const isActive = activeTab === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                style={[styles.tabPill, isActive && styles.tabPillActive]}
                onPress={() => handleTabChange(tab.key)}
                activeOpacity={0.8}
              >
                <Ionicons
                  name={isActive ? tab.activeIcon : tab.inactiveIcon}
                  size={15}
                  color={isActive ? '#FFFFFF' : colors.textSecondary}
                />
                <Text
                  style={[styles.tabPillText, isActive && styles.tabPillTextActive]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  allowFontScaling={false}
                >
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* Filter Chips: Post Type + Location */}
      <View style={styles.filterSection}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterScrollContent}
        >
          {POST_TYPE_FILTERS.map((f) => {
            const active = filterType === f.key;
            return (
              <TouchableOpacity
                key={f.label}
                style={[styles.filterChip, active && styles.filterChipActive]}
                onPress={() => handleSelectFilterType(f.key)}
                activeOpacity={0.8}
              >
                <Text
                  style={[styles.filterChipText, active && styles.filterChipTextActive]}
                  numberOfLines={1}
                >
                  {f.label}
                </Text>
              </TouchableOpacity>
            );
          })}

          {activeTab !== 'bookmarks' && (
            <TouchableOpacity
              style={[styles.filterChip, filterLocation && styles.filterChipActive]}
              onPress={() => {
                setRatingPopoverPostId(null);
                if (filterLocation) {
                  setFilterLocation(null);
                  setPosts([]);
                  setNextCursor(undefined);
                  setHasMore(false);
                } else {
                  setLocationFilterModalVisible(true);
                }
              }}
              activeOpacity={0.8}
            >
              <Ionicons
                name={filterLocation ? 'location' : 'location-outline'}
                size={13}
                color={filterLocation ? '#FFFFFF' : colors.primary}
                style={{ marginRight: 4 }}
              />
              <Text
                style={[styles.filterChipText, filterLocation && styles.filterChipTextActive]}
                numberOfLines={1}
              >
                {filterLocation ? filterLocation.name : 'Lọc địa điểm'}
              </Text>
              {filterLocation ? (
                <Ionicons
                  name="close-circle"
                  size={14}
                  color="#FFFFFF"
                  style={{ marginLeft: 4 }}
                />
              ) : null}
            </TouchableOpacity>
          )}
        </ScrollView>
      </View>

      {/* Feed Content */}
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        onScrollBeginDrag={() => {
          if (ratingPopoverPostId) {
            setRatingPopoverPostId(null);
          }
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadPosts(activeTab, true)}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
      >
        {loading ? (
          <ListLoadingState message="Đang tải bài viết cộng đồng..." count={3} />
        ) : feedError ? (
          <EmptyState
            icon="alert-circle-outline"
            title="Không thể tải bảng tin"
            subtitle={feedError}
            actionLabel="Thử lại"
            onAction={() => loadPosts(activeTab)}
          />
        ) : posts.length === 0 ? (
          <EmptyState
            icon={activeTab === 'bookmarks' ? 'bookmark-outline' : 'newspaper-outline'}
            title={
              activeTab === 'bookmarks'
                ? 'Chưa có bài viết đã lưu'
                : activeTab === 'home'
                  ? 'Chưa có bài viết từ người bạn theo dõi'
                  : 'Chưa có bài viết nào'
            }
            subtitle={
              activeTab === 'bookmarks'
                ? 'Những bài viết bạn đánh dấu lưu sẽ xuất hiện tại đây.'
                : activeTab === 'home'
                  ? 'Hãy chuyển sang mục Khám phá để theo dõi những thành viên khác.'
                  : 'Hãy là người đầu tiên chia sẻ hành trình của bạn tới cộng đồng.'
            }
            actionLabel={activeTab === 'explore' ? 'Đăng bài mới' : undefined}
            onAction={activeTab === 'explore' ? openCreatePostScreen : undefined}
          />
        ) : (
          <>
            {posts.map(renderPostCard)}
            {hasMore && nextCursor ? (
              <TouchableOpacity
                style={styles.loadMoreBtn}
                onPress={() => loadPosts(activeTab, false, nextCursor)}
                disabled={loadingMore}
              >
                {loadingMore ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Text style={styles.loadMoreText}>Xem thêm bài viết</Text>
                )}
              </TouchableOpacity>
            ) : null}
          </>
        )}
      </ScrollView>

      {/* Modal Menu 3 chấm bài viết */}
      <Modal
        visible={!!menuPost}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuPost(null)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setMenuPost(null)}
        >
          <View style={styles.menuSheet}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>Tuỳ chọn bài viết</Text>

            {menuPost ? (
              <>
                <TouchableOpacity
                  style={styles.menuRow}
                  onPress={() => {
                    const target = menuPost;
                    setMenuPost(null);
                    void handleToggleBookmark(target);
                  }}
                >
                  <Ionicons
                    name={menuPost.viewerHasBookmarked ? 'bookmark' : 'bookmark-outline'}
                    size={20}
                    color={colors.primary}
                    style={{ marginRight: 12 }}
                  />
                  <Text style={styles.menuRowText}>
                    {menuPost.viewerHasBookmarked ? 'Bỏ lưu bài viết' : 'Lưu bài viết'}
                  </Text>
                </TouchableOpacity>

                {menuPost.author?.id && !isSameId(menuPost.author.id, currentUser?.id) ? (
                  <>
                    <TouchableOpacity
                      style={styles.menuRow}
                      onPress={() => {
                        const aid = menuPost.author.id;
                        setMenuPost(null);
                        void handleToggleFollow(aid);
                      }}
                    >
                      <Ionicons
                        name={followedAuthors[menuPost.author.id] ? 'person-remove-outline' : 'person-add-outline'}
                        size={20}
                        color={colors.heading}
                        style={{ marginRight: 12 }}
                      />
                      <Text style={styles.menuRowText}>
                        {followedAuthors[menuPost.author.id] ? 'Bỏ theo dõi tác giả' : 'Theo dõi tác giả'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.menuRow}
                      onPress={() => handleOpenReportModal(menuPost)}
                    >
                      <Ionicons name="flag-outline" size={20} color={colors.danger} style={{ marginRight: 12 }} />
                      <Text style={[styles.menuRowText, { color: colors.danger }]}>Báo cáo bài viết</Text>
                    </TouchableOpacity>
                  </>
                ) : null}

                {menuPost.canEdit ? (
                  <TouchableOpacity
                    style={styles.menuRow}
                    onPress={() => openEditPostScreen(menuPost)}
                  >
                    <Ionicons name="create-outline" size={20} color={colors.heading} style={{ marginRight: 12 }} />
                    <Text style={styles.menuRowText}>Chỉnh sửa bài viết</Text>
                  </TouchableOpacity>
                ) : null}

                {menuPost.canDelete ? (
                  <TouchableOpacity
                    style={styles.menuRow}
                    onPress={() => handleConfirmDeletePost(menuPost)}
                  >
                    <Ionicons name="trash-outline" size={20} color={colors.danger} style={{ marginRight: 12 }} />
                    <Text style={[styles.menuRowText, { color: colors.danger }]}>Xoá bài viết</Text>
                  </TouchableOpacity>
                ) : null}
              </>
            ) : null}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Modal Bình luận & Phản hồi */}
      <Modal
        visible={!!commentPost}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (commentPreviewGallery) {
            setCommentPreviewGallery(null);
            return;
          }
          setCommentPost(null);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, { paddingTop: Platform.OS === 'ios' ? 40 : 28 }]}
        >
          <View style={styles.commentsSheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle} numberOfLines={1}>
                Bình luận ({commentPost?.commentCount || comments.length})
              </Text>
              <TouchableOpacity onPress={() => setCommentPost(null)}>
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.commentsScroll}
              contentContainerStyle={{ paddingBottom: 8 }}
              bounces={false}
              overScrollMode="never"
              nestedScrollEnabled
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
            >
              {commentsLoading && comments.length === 0 ? (
                <ListLoadingState message="Đang tải bình luận..." count={2} />
              ) : comments.length === 0 ? (
                <Text style={styles.emptyCommentsText}>
                  Chưa có bình luận nào. Hãy để lại bình luận đầu tiên.
                </Text>
              ) : (
                comments.map((c) => {
                  const isDeleted = !!c.deletedAt;
                  const replies = repliesByComment[c.id] || [];
                  return (
                    <View key={c.id} style={styles.commentCard}>
                      <View style={styles.commentTopRow}>
                        <Avatar
                          uri={c.author?.avatarUrl || null}
                          name={c.author?.username || 'R'}
                          size="sm"
                          style={styles.commentAvatar}
                        />
                        <View style={styles.commentBubble}>
                          <Text style={styles.commentAuthor} numberOfLines={1}>
                            {isDeleted ? 'Bình luận đã bị xoá' : c.author?.username || 'Thành viên'}
                          </Text>
                          {!isDeleted && c.body ? (
                            <Text style={styles.commentBody}>{c.body}</Text>
                          ) : null}
                          {!isDeleted &&
                            renderAssetGrid(c.assets || [], (list, idx) =>
                              setCommentPreviewGallery({
                                assets: list.map((a) => ({
                                  url: a.url,
                                  assetId: a.assetId,
                                  contentType: a.contentType,
                                })),
                                index: idx,
                              })
                            )}
                        </View>
                      </View>

                      {!isDeleted && (
                        <View style={styles.commentMetaActions}>
                          <Text style={styles.commentTime}>{formatRelativeTime(c.createdTime)}</Text>
                          <TouchableOpacity
                            onPress={() => {
                              setEditingComment(null);
                              setReplyingTo(c);
                            }}
                          >
                            <Text style={styles.commentActionLink}>Trả lời</Text>
                          </TouchableOpacity>
                          {c.canEdit ? (
                            <TouchableOpacity
                              onPress={() => {
                                setReplyingTo(null);
                                setEditingComment(c);
                                setCommentText(c.body || '');
                                const firstAsset = c.assets?.[0];
                                setCommentMedia(
                                  firstAsset
                                    ? {
                                      key: firstAsset.assetId,
                                      uri: firstAsset.url,
                                      name: firstAsset.assetName || 'media',
                                      contentType: firstAsset.contentType || 'image/jpeg',
                                      sizeBytes: firstAsset.sizeBytes || 0,
                                      existingAssetId: firstAsset.assetId,
                                    }
                                    : null
                                );
                              }}
                            >
                              <Text style={styles.commentActionLink}>Sửa</Text>
                            </TouchableOpacity>
                          ) : null}
                          {c.canDelete ? (
                            <TouchableOpacity onPress={() => handleDeleteComment(c)}>
                              <Text style={[styles.commentActionLink, { color: colors.danger }]}>Xoá</Text>
                            </TouchableOpacity>
                          ) : null}
                        </View>
                      )}

                      {c.replyCount > 0 && replies.length < c.replyCount && (
                        <TouchableOpacity
                          style={styles.viewRepliesBtn}
                          onPress={() => handleLoadReplies(c.id)}
                          disabled={loadingRepliesId === c.id}
                        >
                          {loadingRepliesId === c.id ? (
                            <ActivityIndicator size="small" color={colors.primary} />
                          ) : (
                            <Text style={styles.viewRepliesText}>
                              Xem {c.replyCount - replies.length} phản hồi
                            </Text>
                          )}
                        </TouchableOpacity>
                      )}

                      {replies.map((rep) => (
                        <View key={rep.id} style={styles.replyCard}>
                          <Avatar
                            uri={rep.author?.avatarUrl || null}
                            name={rep.author?.username || 'R'}
                            size="sm"
                            style={styles.replyAvatar}
                          />
                          <View style={{ flex: 1, marginLeft: 8 }}>
                            <Text style={styles.commentAuthor} numberOfLines={1}>
                              {rep.author?.username || 'Thành viên'}
                            </Text>
                            {rep.body ? <Text style={styles.commentBody}>{rep.body}</Text> : null}
                            {renderAssetGrid(rep.assets || [], (list, idx) =>
                              setCommentPreviewGallery({
                                assets: list.map((a) => ({
                                  url: a.url,
                                  assetId: a.assetId,
                                  contentType: a.contentType,
                                })),
                                index: idx,
                              })
                            )}
                            <View style={styles.commentMetaActions}>
                              <Text style={styles.commentTime}>{formatRelativeTime(rep.createdTime)}</Text>
                              {rep.canEdit ? (
                                <TouchableOpacity
                                  onPress={() => {
                                    setReplyingTo(null);
                                    setEditingComment(rep);
                                    setCommentText(rep.body || '');
                                    const firstAsset = rep.assets?.[0];
                                    setCommentMedia(
                                      firstAsset
                                        ? {
                                          key: firstAsset.assetId,
                                          uri: firstAsset.url,
                                          name: firstAsset.assetName || 'media',
                                          contentType: firstAsset.contentType || 'image/jpeg',
                                          sizeBytes: firstAsset.sizeBytes || 0,
                                          existingAssetId: firstAsset.assetId,
                                        }
                                        : null
                                    );
                                  }}
                                >
                                  <Text style={styles.commentActionLink}>Sửa</Text>
                                </TouchableOpacity>
                              ) : null}
                              {rep.canDelete ? (
                                <TouchableOpacity onPress={() => handleDeleteComment(rep)}>
                                  <Text style={[styles.commentActionLink, { color: colors.danger }]}>
                                    Xoá
                                  </Text>
                                </TouchableOpacity>
                              ) : null}
                            </View>
                          </View>
                        </View>
                      ))}
                    </View>
                  );
                })
              )}

              {commentsHasMore && (
                <TouchableOpacity style={styles.loadMoreBtn} onPress={loadMoreComments}>
                  <Text style={styles.loadMoreText}>Tải thêm bình luận</Text>
                </TouchableOpacity>
              )}
            </ScrollView>

            {(replyingTo || editingComment) && (
              <View style={styles.commentContextBar}>
                <Text style={styles.commentContextText} numberOfLines={1}>
                  {editingComment
                    ? 'Đang chỉnh sửa bình luận'
                    : `Đang trả lời ${replyingTo?.author?.username || 'thành viên'}`}
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    setReplyingTo(null);
                    setEditingComment(null);
                    if (editingComment) setCommentText('');
                  }}
                >
                  <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>
            )}

            {commentMedia ? (
              <View style={styles.commentMediaPreviewBar}>
                <TouchableOpacity
                  activeOpacity={0.85}
                  onPress={() =>
                    setCommentPreviewGallery({
                      assets: [
                        {
                          url: commentMedia.uri,
                          assetId: commentMedia.existingAssetId,
                          contentType: commentMedia.contentType,
                        },
                      ],
                      index: 0,
                    })
                  }
                >
                  {commentMedia.contentType.startsWith('video/') ? (
                    <View style={styles.commentMediaVideoThumb}>
                      <Ionicons name="play-circle" size={22} color="#FFFFFF" />
                    </View>
                  ) : (
                    <Image
                      source={{ uri: commentMedia.uri }}
                      style={styles.commentMediaImgThumb}
                      resizeMode="cover"
                    />
                  )}
                </TouchableOpacity>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={styles.commentMediaLabel} numberOfLines={1}>
                    {commentMedia.contentType.startsWith('video/') ? 'Video đính kèm' : 'Ảnh đính kèm'}
                  </Text>
                  <Text style={styles.commentMediaSub}>
                    {commentMedia.sizeBytes && commentMedia.sizeBytes > 0
                      ? `${(commentMedia.sizeBytes / 1_000_000).toFixed(1)} MB`
                      : 'Sẵn sàng gửi'}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setCommentMedia(null)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close-circle" size={20} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>
            ) : null}

            <View style={styles.commentInputRow}>
              <TouchableOpacity
                style={styles.commentAttachBtn}
                onPress={handlePickCommentMedia}
                disabled={isSubmittingComment}
              >
                <Ionicons name="image-outline" size={20} color={colors.primary} />
              </TouchableOpacity>
              <TextInput
                style={styles.commentTextInput}
                placeholder="Viết bình luận..."
                placeholderTextColor={colors.textMuted}
                value={commentText}
                onChangeText={setCommentText}
                maxLength={2000}
                multiline
              />
              <TouchableOpacity
                style={[styles.commentSendBtn, isSubmittingComment && { opacity: 0.6 }]}
                onPress={handleSubmitComment}
                disabled={isSubmittingComment}
              >
                {isSubmittingComment ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Ionicons name="send" size={16} color="#FFFFFF" />
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>

        <MediaLightboxModal
          inline
          assets={commentPreviewGallery?.assets}
          initialIndex={commentPreviewGallery?.index ?? 0}
          onClose={() => setCommentPreviewGallery(null)}
        />
        <AppToast inModal active={Boolean(commentPost)} />
      </Modal>

      {/* Modal Lọc theo Địa điểm */}
      <Modal
        visible={locationFilterModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setLocationFilterModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, { paddingTop: Platform.OS === 'ios' ? 40 : 28 }]}
        >
          <View style={styles.locationModalSheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Lọc bài viết theo địa điểm</Text>
              <TouchableOpacity onPress={() => setLocationFilterModalVisible(false)}>
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <View style={styles.locSearchRow}>
              <Ionicons name="search-outline" size={18} color={colors.textMuted} style={{ marginRight: 8 }} />
              <TextInput
                style={styles.locSearchInput}
                placeholder="Nhập tên tỉnh, thành phố hoặc địa điểm..."
                placeholderTextColor={colors.textMuted}
                value={locationFilterQuery}
                onChangeText={handleLocationSearchChange}
                autoFocus
              />
              {searchingLocation ? <ActivityIndicator size="small" color={colors.primary} /> : null}
            </View>
            <ScrollView
              style={styles.locationModalScroll}
              bounces={false}
              overScrollMode="never"
              nestedScrollEnabled
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
            >
              {locationPredictions.length === 0 ? (
                <Text style={styles.emptyCommentsText}>
                  {locationFilterQuery.trim().length < 2
                    ? 'Nhập ít nhất 2 ký tự để tìm địa điểm.'
                    : 'Không tìm thấy địa điểm phù hợp.'}
                </Text>
              ) : (
                locationPredictions.map((pred) => (
                  <TouchableOpacity
                    key={pred.place_id}
                    style={styles.menuRow}
                    disabled={Boolean(resolvingLocationId)}
                    onPress={() => void handleSelectLocationPrediction(pred)}
                  >
                    <Ionicons
                      name="location-outline"
                      size={18}
                      color={colors.primary}
                      style={{ marginRight: 10 }}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.menuRowText} numberOfLines={1}>
                        {pred.structured_formatting?.main_text || pred.description}
                      </Text>
                      <Text style={styles.postMetaText} numberOfLines={1}>
                        {pred.structured_formatting?.secondary_text || pred.description}
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal Báo cáo bài viết */}
      <Modal
        visible={!!reportPost}
        transparent
        animationType="slide"
        onRequestClose={() => setReportPost(null)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, { paddingTop: Platform.OS === 'ios' ? 40 : 28 }]}
        >
          <View style={styles.reportModalSheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Báo cáo bài viết</Text>
              <TouchableOpacity onPress={() => setReportPost(null)}>
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              bounces={false}
              overScrollMode="never"
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <Text style={styles.reportFieldLabel}>Chọn lý do báo cáo</Text>
              <View style={styles.reportReasonGrid}>
                {REPORT_REASONS.map((reason) => {
                  const active = reportReason === reason;
                  return (
                    <TouchableOpacity
                      key={reason}
                      style={[styles.reportReasonChip, active && styles.reportReasonChipActive]}
                      onPress={() => setReportReason(reason)}
                      activeOpacity={0.8}
                    >
                      <Text
                        style={[
                          styles.reportReasonText,
                          active && styles.reportReasonTextActive,
                        ]}
                      >
                        {reason}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.reportFieldLabel}>Mô tả chi tiết</Text>
              <TextInput
                style={styles.reportDetailInput}
                placeholder="Nhập thông tin bổ sung về vi phạm (tuỳ chọn)..."
                placeholderTextColor={colors.textMuted}
                value={reportDetail}
                onChangeText={setReportDetail}
                multiline
                maxLength={500}
              />

              <TouchableOpacity
                style={styles.reportSubmitBtn}
                onPress={handleSubmitReport}
                activeOpacity={0.85}
              >
                <Text
                  style={styles.reportSubmitBtnText}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  allowFontScaling={false}
                >
                  Gửi báo cáo
                </Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal Hồ sơ công khai của tác giả */}
      <Modal
        visible={authorModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => setAuthorModal({ visible: false, loading: false })}
      >
        <View style={styles.authorModalOverlay}>
          <View style={[styles.authorModalCard, styles.authorModalCardFlush]}>
            {authorModal.loading ? (
              <ActivityIndicator size="large" color={colors.primary} style={{ marginVertical: 28 }} />
            ) : (
              <>
                <View style={styles.authorModalCover}>
                  {authorModal.coverUrl ? (
                    <ResilientImage
                      uri={authorModal.coverUrl}
                      style={StyleSheet.absoluteFill}
                      containerStyle={StyleSheet.absoluteFill}
                      fallback={
                        <TerracottaCoverGradient variant="hero" id="communityAuthorCoverGrad" />
                      }
                    />
                  ) : (
                    <TerracottaCoverGradient variant="hero" id="communityAuthorCoverGrad" />
                  )}
                </View>
                <View style={styles.authorModalInner}>
                  <Avatar
                    uri={authorModal.avatarUrl || null}
                    name={authorModal.displayName || authorModal.username || 'R'}
                    size="lg"
                    style={[styles.authorModalAvatar, styles.authorModalAvatarOverlap]}
                  />
                <Text style={styles.authorModalTitle} numberOfLines={2}>
                  {authorModal.displayName || authorModal.username}
                </Text>
                {authorModal.username ? (
                  <Text style={styles.authorModalSub}>@{authorModal.username}</Text>
                ) : null}
                {authorModal.error ? (
                  <Text selectable style={[styles.postMetaText, { color: colors.danger, marginVertical: 6 }]}>
                    {authorModal.error}
                  </Text>
                ) : null}
                {authorModal.bio ? (
                  <Text style={styles.authorModalBio}>{authorModal.bio}</Text>
                ) : null}
                {authorModal.vehicleName ? (
                  <Text style={styles.authorModalVehicle}>
                    Phương tiện: {authorModal.vehicleName}
                  </Text>
                ) : null}
                <View style={styles.authorStatsRow}>
                  <View style={{ flex: 1, alignItems: 'center' }}>
                    <Text style={styles.authorStatNum}>{authorModal.followerCount ?? 0}</Text>
                    <Text style={styles.authorStatLbl}>Người theo dõi</Text>
                  </View>
                  <View style={styles.authorStatDivider} />
                  <View style={{ flex: 1, alignItems: 'center' }}>
                    <Text style={styles.authorStatNum}>{authorModal.followingCount ?? 0}</Text>
                    <Text style={styles.authorStatLbl}>Đang theo dõi</Text>
                  </View>
                </View>
                {authorModal.userId && !isSameId(authorModal.userId, currentUser?.id) ? (
                  <TouchableOpacity
                    style={[
                      authorModal.viewerIsFollowing
                        ? styles.authorModalFollowOutline
                        : styles.authorModalFollowBtn,
                    ]}
                    onPress={async () => {
                      const uid = authorModal.userId!;
                      const ok = await handleToggleFollow(uid);
                      if (!ok) return;
                      setAuthorModal((prev) => ({
                        ...prev,
                        viewerIsFollowing: !prev.viewerIsFollowing,
                        followerCount:
                          typeof prev.followerCount === 'number'
                            ? Math.max(0, prev.followerCount + (!prev.viewerIsFollowing ? 1 : -1))
                            : prev.followerCount,
                      }));
                    }}
                  >
                    <Text
                      style={
                        authorModal.viewerIsFollowing
                          ? styles.authorModalFollowOutlineText
                          : styles.authorModalFollowBtnText
                      }
                    >
                      {authorModal.viewerIsFollowing ? 'Đang theo dõi' : 'Theo dõi'}
                    </Text>
                  </TouchableOpacity>
                ) : null}
                  <TouchableOpacity
                    style={styles.authorModalCloseBtn}
                    onPress={() => setAuthorModal({ visible: false, loading: false })}
                  >
                    <Text style={styles.authorModalCloseText}>Đóng</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
            {authorModal.loading ? (
              <View style={styles.authorModalFooterPad}>
                <TouchableOpacity
                  style={styles.authorModalCloseBtn}
                  onPress={() => setAuthorModal({ visible: false, loading: false })}
                >
                  <Text style={styles.authorModalCloseText}>Đóng</Text>
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
        </View>
        <AppToast inModal active={authorModal.visible} />
      </Modal>

      {/* Modal xem chi tiết lộ trình chia sẻ (CHỈ hiển thị các trường tác giả công khai, kể cả bài của mình) */}
      <Modal
        visible={!!sharedTripModalPost}
        transparent
        animationType="slide"
        onRequestClose={() => setSharedTripModalPost(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.sharedTripModalSheet}>
            {sharedTripModalPost && sharedTripModalPost.tripAttachment ? (() => {
              const post = sharedTripModalPost;
              const att = post.tripAttachment!;
              const exposed = getExposedTripMeta(post);
              const firstImg = (post.assets || []).find(
                (a) => !a.contentType?.startsWith('video/') && Boolean(a.url)
              );
              const canApply = Boolean(
                att.available &&
                exposed.showEndpoints &&
                att.origin &&
                att.destination &&
                isValidExploreCoord(att.origin.lat, att.origin.lng) &&
                isValidExploreCoord(att.destination.lat, att.destination.lng)
              );

              return (
                <>
                  <View style={styles.sharedTripHeader}>
                    <View style={{ flex: 1, marginRight: 10 }}>
                      <View style={styles.sharedTripBadgeRow}>
                        <View style={styles.sharedTripKindBadge}>
                          <Ionicons name="compass-outline" size={11} color={colors.primaryDark} />
                          <Text style={styles.sharedTripKindText} numberOfLines={1} allowFontScaling={false}>
                            Lộ trình chia sẻ
                          </Text>
                        </View>
                        {post.author?.username ? (
                          <Text style={styles.sharedTripAuthorText} numberOfLines={1}>
                            @{post.author.username}
                          </Text>
                        ) : null}
                      </View>
                      <Text style={styles.sharedTripTitle} numberOfLines={2}>
                        {decodeHtmlEntities(att.name || 'Lộ trình chuyến đi')}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={styles.sharedTripCloseBtn}
                      onPress={() => setSharedTripModalPost(null)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name="close" size={20} color={colors.textSecondary} />
                    </TouchableOpacity>
                  </View>

                  <ScrollView
                    style={styles.sharedTripScroll}
                    contentContainerStyle={styles.sharedTripScrollContent}
                    showsVerticalScrollIndicator={false}
                    bounces={false}
                  >
                    <View style={styles.sharedTripHero}>
                      {firstImg ? (
                        <ResilientImage
                          uri={firstImg.url}
                          assetId={firstImg.assetId}
                          style={StyleSheet.absoluteFill}
                          containerStyle={StyleSheet.absoluteFill}
                          overlay={
                            <CardScrimGradient
                              id="sharedTripHeroScrim"
                              opacityTop={0.14}
                              opacityMid={0.28}
                              opacityBottom={0.68}
                            />
                          }
                          fallback={
                            <TerracottaCoverGradient variant="route" id="sharedTripHeroGrad" />
                          }
                        />
                      ) : (
                        <TerracottaCoverGradient variant="route" id="sharedTripHeroGrad" />
                      )}
                      {post.ratingAverage != null && post.ratingCount > 0 ? (
                        <View style={styles.sharedTripHeroRating}>
                          <Ionicons name="star" size={12} color={colors.warning} />
                          <Text style={styles.sharedTripHeroRatingText} allowFontScaling={false}>
                            {`${post.ratingAverage.toFixed(1)} (${post.ratingCount})`}
                          </Text>
                        </View>
                      ) : null}
                    </View>

                    {(exposed.showDistance || (exposed.showDuration && exposed.durationInfo.label) || exposed.showStatus) ? (
                      <View style={styles.sharedMetricsCard}>
                        {exposed.showDistance ? (
                          <View style={styles.sharedMetricCol}>
                            <Ionicons name="speedometer-outline" size={16} color={colors.primary} />
                            <Text style={styles.sharedMetricValue} numberOfLines={1}>
                              {`${exposed.distanceKm} km`}
                            </Text>
                            <Text style={styles.sharedMetricLabel}>Quãng đường</Text>
                          </View>
                        ) : null}
                        {exposed.showDuration && exposed.durationInfo.label ? (
                          <View style={styles.sharedMetricCol}>
                            <Ionicons name="calendar-outline" size={16} color={colors.primary} />
                            <Text style={styles.sharedMetricValue} numberOfLines={1}>
                              {exposed.durationInfo.days === 1
                                ? '1 ngày'
                                : `${exposed.durationInfo.days}N${exposed.durationInfo.nights}Đ`}
                            </Text>
                            <Text style={styles.sharedMetricLabel}>Thời lượng</Text>
                          </View>
                        ) : null}
                        {exposed.showStatus && att.status ? (
                          <View style={styles.sharedMetricCol}>
                            <Ionicons name="flag-outline" size={16} color={colors.primary} />
                            <Text style={styles.sharedMetricValue} numberOfLines={1}>
                              {getTripStatusLabel(att.status)}
                            </Text>
                            <Text style={styles.sharedMetricLabel}>Trạng thái</Text>
                          </View>
                        ) : null}
                      </View>
                    ) : null}

                    {exposed.showEndpoints ? (
                      <>
                        <Text style={styles.sharedSectionHeading}>Điểm đi và điểm đến</Text>
                        <View style={styles.sharedTimelineCard}>
                          <View style={styles.sharedTimelineRow}>
                            <View style={styles.sharedTimelineLeft}>
                              <View style={styles.routeDotStart} />
                              <View style={styles.sharedTimelineLine} />
                            </View>
                            <View style={styles.sharedTimelineBody}>
                              <Text style={styles.sharedRoleStart}>Điểm xuất phát</Text>
                              <Text style={styles.sharedStopName}>
                                {decodeHtmlEntities(att.origin?.name || 'Chưa có thông tin')}
                              </Text>
                            </View>
                          </View>
                          <View style={styles.sharedTimelineRow}>
                            <View style={styles.sharedTimelineLeft}>
                              <View style={styles.routeDotEnd} />
                            </View>
                            <View style={[styles.sharedTimelineBody, { paddingBottom: 0 }]}>
                              <Text style={styles.sharedRoleEnd}>Điểm đến</Text>
                              <Text style={styles.sharedStopName}>
                                {decodeHtmlEntities(att.destination?.name || 'Chưa có thông tin')}
                              </Text>
                            </View>
                          </View>
                        </View>
                      </>
                    ) : null}

                    {exposed.cleanSharedNote ? (
                      <>
                        <Text style={styles.sharedSectionHeading}>Ghi chú được chia sẻ</Text>
                        <View style={styles.sharedNoteCard}>
                          <Text selectable style={styles.sharedNoteBody}>
                            {exposed.cleanSharedNote}
                          </Text>
                        </View>
                      </>
                    ) : null}

                    <View style={styles.sharedPrivacyHint}>
                      <Ionicons name="shield-checkmark-outline" size={14} color={colors.textSecondary} />
                      <Text style={styles.sharedPrivacyHintText}>
                        Chỉ hiển thị các thông tin do tác giả lựa chọn chia sẻ trong bài viết.
                      </Text>
                    </View>
                  </ScrollView>

                  <View style={styles.sharedTripFooter}>
                    <TouchableOpacity
                      style={[styles.sharedApplyBtn, !canApply && { opacity: 0.55 }]}
                      disabled={!canApply}
                      activeOpacity={0.85}
                      onPress={() => handleOpenRouteInExplore(post)}
                    >
                      <Ionicons name="map-outline" size={17} color={colors.textLight} />
                      <Text
                        style={styles.sharedApplyBtnText}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        allowFontScaling={false}
                      >
                        Áp dụng & xem trên bản đồ
                      </Text>
                    </TouchableOpacity>
                  </View>
                </>
              );
            })() : null}
          </View>
        </View>
      </Modal>

      {/* Modal xem full ảnh / video theo gallery (dùng chung MediaLightboxModal) */}
      <MediaLightboxModal
        assets={
          previewGallery
            ? previewGallery.assets.map((a) => ({
                url: a.url,
                assetId: a.assetId,
                contentType: a.contentType,
              }))
            : undefined
        }
        initialIndex={previewGallery?.index ?? 0}
        onClose={() => setPreviewGallery(null)}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 12,
    backgroundColor: colors.background,
  },
  headerTitleBlock: {
    flex: 1,
    marginRight: 12,
  },
  headerTitle: {
    fontSize: 23,
    lineHeight: 28,
    fontWeight: '800',
    color: colors.heading,
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: '500',
    color: colors.textMuted,
    marginTop: 1,
  },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingHorizontal: 15,
    paddingVertical: 9,
    borderRadius: 999,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
    elevation: 3,
    overflow: 'hidden',
  },
  createBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  tabBarWrap: {
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  tabBar: {
    flexDirection: 'row',
    padding: 4,
    gap: 4,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    overflow: 'hidden',
  },
  tabPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 10,
    backgroundColor: 'transparent',
    overflow: 'hidden',
  },
  tabPillActive: {
    backgroundColor: colors.primary,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.14,
    shadowRadius: 3,
    elevation: 2,
  },
  tabPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
    includeFontPadding: false,
  },
  tabPillTextActive: {
    color: '#FFFFFF',
  },
  scrollView: { flex: 1 },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 30,
  },
  postCard: {
    backgroundColor: colors.card,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: 16,
    marginBottom: 16,
    overflow: 'hidden',
    elevation: 3,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.07,
    shadowRadius: 12,
  },
  postHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  postAuthorAvatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1.5,
    borderColor: colors.border,
    flexShrink: 0,
  },
  commentAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    flexShrink: 0,
  },
  replyAvatar: {
    width: 26,
    height: 26,
    borderRadius: 13,
    flexShrink: 0,
  },
  postAuthorInfo: {
    flex: 1,
    marginLeft: 10,
    marginRight: 8,
  },
  postAuthorNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  postAuthorName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.heading,
    flexShrink: 1,
  },
  followTextBtn: {
    paddingHorizontal: 2,
    paddingVertical: 2,
  },
  followTextOnly: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  followPillActive: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: colors.primary,
    overflow: 'hidden',
  },
  followPillTextActive: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  postMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  postMetaText: {
    fontSize: 12,
    color: colors.textSecondary,
    flexShrink: 1,
  },
  audienceTag: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
  audienceTagText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  menuBtn: {
    padding: 4,
  },
  postBody: {
    fontSize: 14.5,
    lineHeight: 21,
    color: colors.textPrimary,
    marginBottom: 10,
  },
  attachmentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
    marginBottom: 11,
    maxWidth: '100%',
    overflow: 'hidden',
  },
  attachmentChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.heading,
    flexShrink: 1,
  },
  momentInlineBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.cardBg,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  momentInlineBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  routeStoryCard: {
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 12,
    overflow: 'hidden',
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07,
    shadowRadius: 6,
    elevation: 2,
  },
  routeStoryHeader: {
    position: 'relative',
    minHeight: 72,
    paddingHorizontal: 12,
    paddingVertical: 10,
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  routeStoryHeaderTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 6,
  },
  routeStoryBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  routeStoryKindPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  routeStoryKindText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.heading,
  },
  routeStoryStatusPill: {
    backgroundColor: 'rgba(93, 58, 41, 0.14)',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  routeStoryStatusText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.heading,
  },
  routeStoryRatingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: 'rgba(28, 17, 10, 0.72)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  routeStoryRatingText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.textLight,
  },
  routeStoryTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '800',
    color: colors.heading,
  },
  routeStoryBody: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 11,
  },
  routeThreadBox: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 8,
    overflow: 'hidden',
  },
  routeThreadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  routeThreadDotCol: {
    width: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  routeDotStart: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.success,
  },
  routeDotEnd: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.primaryDark,
  },
  routeThreadLineCol: {
    width: 10,
    height: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routeThreadLine: {
    width: 1.5,
    height: 10,
    backgroundColor: colors.border,
  },
  routeThreadText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  routeMetricStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  routeMetricPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: 9,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  routeMetricText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.heading,
  },
  routeNoteStrip: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  routeNoteText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.textSecondary,
  },
  routeStoryFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    paddingTop: 9,
    marginTop: 2,
    gap: 8,
  },
  routeStoryHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
  },
  routeStoryHintText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  routeStoryMapBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primary,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
    flexShrink: 0,
    overflow: 'hidden',
  },
  routeStoryMapBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.textLight,
  },
  mediaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  mediaTile: {
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: colors.surface,
    position: 'relative',
  },
  mediaTileSingle: {
    width: '100%',
    height: 236,
    borderRadius: 16,
  },
  mediaTilePair: {
    width: '48.8%',
    height: 176,
  },
  mediaTileHalf: {
    width: '48.8%',
    height: 138,
  },
  mediaTileTripleHero: {
    width: '100%',
    height: 174,
    borderRadius: 16,
  },
  mediaTripleBottomRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 6,
  },
  mediaTileTripleSub: {
    flex: 1,
    height: 120,
  },
  mediaTileImage: {
    width: '100%',
    height: '100%',
  },
  videoTilePlaceholder: {
    width: '100%',
    height: '100%',
    backgroundColor: '#2A1D15',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 10,
  },
  videoTileLabel: {
    marginTop: 6,
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '600',
  },
  extraMediaOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.48)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  extraMediaText: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '800',
  },
  quickSaveBtn: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(28, 17, 10, 0.58)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  postActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    paddingTop: 10,
    marginTop: 2,
    gap: 6,
  },
  postActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 5,
    gap: 6,
  },
  postActionText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  loadMoreBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    marginTop: 4,
    borderRadius: 12,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  loadMoreText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.primary,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.52)',
    justifyContent: 'flex-end',
  },
  menuSheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 34 : 20,
    overflow: 'hidden',
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    alignSelf: 'center',
    marginBottom: 14,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.heading,
    flex: 1,
    marginRight: 10,
    marginBottom: 4,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  menuRowText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.heading,
  },
  commentsSheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 18,
    paddingHorizontal: 18,
    paddingBottom: Platform.OS === 'ios' ? 28 : 14,
    height: '86%',
    maxHeight: '92%',
    overflow: 'hidden',
  },
  commentsScroll: {
    flex: 1,
    marginBottom: 10,
  },
  emptyCommentsText: {
    fontSize: 13.5,
    color: colors.textSecondary,
    textAlign: 'center',
    paddingVertical: 24,
  },
  commentCard: {
    marginBottom: 12,
  },
  commentTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  commentBubble: {
    flex: 1,
    marginLeft: 8,
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: 10,
    overflow: 'hidden',
  },
  commentAuthor: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.heading,
    marginBottom: 2,
  },
  commentBody: {
    fontSize: 13.5,
    lineHeight: 19,
    color: colors.textPrimary,
  },
  commentMetaActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginLeft: 40,
    marginTop: 4,
  },
  commentTime: {
    fontSize: 11.5,
    color: colors.textMuted,
  },
  commentActionLink: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  viewRepliesBtn: {
    marginLeft: 40,
    marginTop: 6,
    alignSelf: 'flex-start',
  },
  viewRepliesText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primary,
  },
  replyCard: {
    flexDirection: 'row',
    marginLeft: 40,
    marginTop: 8,
    padding: 8,
    borderRadius: 12,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  commentContextBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 6,
  },
  commentContextText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.heading,
    flex: 1,
    marginRight: 8,
  },
  commentMediaPreviewBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 8,
    marginBottom: 8,
    overflow: 'hidden',
  },
  commentMediaImgThumb: {
    width: 48,
    height: 48,
    borderRadius: 10,
    marginRight: 10,
    backgroundColor: colors.cardBg,
    overflow: 'hidden',
  },
  commentMediaVideoThumb: {
    width: 48,
    height: 48,
    borderRadius: 10,
    marginRight: 10,
    backgroundColor: '#2A1D15',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  commentMediaLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.heading,
  },
  commentMediaSub: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 2,
  },
  commentInputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  commentAttachBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  commentTextInput: {
    flex: 1,
    minHeight: 40,
    maxHeight: 96,
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 8,
    fontSize: 14,
    color: colors.textPrimary,
  },
  commentSendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.92)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  lightboxCloseBtn: {
    position: 'absolute',
    top: 48,
    right: 20,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  lightboxImage: {
    width: '94%',
    height: '76%',
  },
  videoPlayerWrap: {
    width: '96%',
    height: 300,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  filterSection: {
    paddingVertical: 8,
    backgroundColor: colors.background,
  },
  filterScrollContent: {
    paddingHorizontal: 16,
    gap: 8,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 6.5,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1,
    overflow: 'hidden',
  },
  filterChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.heading,
  },
  filterChipTextActive: {
    color: '#FFFFFF',
  },
  postTypeBadgeRow: {
    flexDirection: 'row',
    marginBottom: 8,
  },
  postTypeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  postTypeBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  tripAttHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2,
    gap: 6,
  },
  tripAttStatusPill: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  tripAttStatusText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.heading,
  },
  tripAttRouteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 3,
    flexWrap: 'wrap',
  },
  tripAttRouteText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.heading,
    flexShrink: 1,
  },
  tripAttMetaText: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  tripAttNoteText: {
    fontSize: 12,
    color: colors.textPrimary,
    marginTop: 4,
    lineHeight: 16,
  },
  ratingPopoverBar: {
    position: 'absolute',
    bottom: 50,
    left: 12,
    right: 12,
    zIndex: 30,
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 9,
    overflow: 'hidden',
    elevation: 6,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 8,
  },
  sharedTripModalSheet: {
    height: '80%',
    maxHeight: '88%',
    backgroundColor: colors.background,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    overflow: 'hidden',
  },
  sharedTripHeader: {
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
  sharedTripBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  sharedTripKindBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    overflow: 'hidden',
  },
  sharedTripKindText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  sharedTripAuthorText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
    flexShrink: 1,
  },
  sharedTripTitle: {
    fontSize: 17.5,
    lineHeight: 23,
    fontWeight: '800',
    color: colors.heading,
  },
  sharedTripCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  sharedTripScroll: {
    flex: 1,
  },
  sharedTripScrollContent: {
    padding: 20,
    paddingBottom: 24,
  },
  sharedTripHero: {
    width: '100%',
    height: 152,
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: colors.surface,
    marginBottom: 14,
  },
  sharedTripHeroRating: {
    position: 'absolute',
    top: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(28, 17, 10, 0.72)',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  sharedTripHeroRatingText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.textLight,
  },
  sharedMetricsCard: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 12,
    paddingHorizontal: 8,
    marginBottom: 16,
    overflow: 'hidden',
  },
  sharedMetricCol: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 4,
  },
  sharedMetricValue: {
    fontSize: 13.5,
    fontWeight: '800',
    color: colors.heading,
  },
  sharedMetricLabel: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  sharedSectionHeading: {
    fontSize: 13.5,
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 8,
  },
  sharedTimelineCard: {
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    marginBottom: 14,
    overflow: 'hidden',
  },
  sharedTimelineRow: {
    flexDirection: 'row',
  },
  sharedTimelineLeft: {
    width: 16,
    alignItems: 'center',
    marginRight: 10,
    paddingTop: 5,
  },
  sharedTimelineLine: {
    flex: 1,
    width: 2,
    minHeight: 20,
    backgroundColor: colors.borderLight,
    marginVertical: 3,
  },
  sharedTimelineBody: {
    flex: 1,
    paddingBottom: 12,
  },
  sharedRoleStart: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.success,
    marginBottom: 2,
  },
  sharedRoleEnd: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primaryDark,
    marginBottom: 2,
  },
  sharedStopName: {
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: '700',
    color: colors.heading,
  },
  sharedNoteCard: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: 13,
    marginBottom: 14,
    overflow: 'hidden',
  },
  sharedNoteBody: {
    fontSize: 13.5,
    lineHeight: 20,
    color: colors.textPrimary,
  },
  sharedPrivacyHint: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    backgroundColor: colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: 11,
    paddingVertical: 9,
    overflow: 'hidden',
  },
  sharedPrivacyHintText: {
    flex: 1,
    fontSize: 11.5,
    lineHeight: 17,
    color: colors.textSecondary,
  },
  sharedTripFooter: {
    backgroundColor: colors.card,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 30 : 18,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  sharedApplyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: colors.primary,
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 16,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
    elevation: 3,
    overflow: 'hidden',
  },
  sharedApplyBtnText: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.textLight,
  },
  ratingPopoverInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  ratingPopoverStarBtn: {
    padding: 2,
  },
  ratingPopoverRemoveBtn: {
    marginLeft: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: colors.dangerBg,
    overflow: 'hidden',
  },
  ratingPopoverHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  ratingPopoverHintText: {
    flex: 1,
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 17,
  },
  removeRatingText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.danger,
  },
  locationModalSheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 18,
    paddingHorizontal: 18,
    paddingBottom: Platform.OS === 'ios' ? 28 : 14,
    height: '78%',
    maxHeight: '90%',
    overflow: 'hidden',
  },
  locationModalScroll: {
    flex: 1,
  },
  locSearchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    height: 42,
    marginBottom: 10,
    overflow: 'hidden',
  },
  locSearchInput: {
    flex: 1,
    fontSize: 13.5,
    color: colors.textPrimary,
    paddingVertical: 0,
  },
  reportModalSheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 18,
    paddingHorizontal: 18,
    paddingBottom: Platform.OS === 'ios' ? 30 : 18,
    maxHeight: '86%',
    overflow: 'hidden',
  },
  reportFieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.heading,
    marginBottom: 8,
    marginTop: 4,
  },
  reportReasonGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  reportReasonChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  reportReasonChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  reportReasonText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.heading,
  },
  reportReasonTextActive: {
    color: '#FFFFFF',
  },
  reportDetailInput: {
    minHeight: 90,
    maxHeight: 140,
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    color: colors.textPrimary,
    textAlignVertical: 'top',
    marginBottom: 14,
  },
  reportSubmitBtn: {
    backgroundColor: colors.danger,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  reportSubmitBtnText: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#FFFFFF',
    includeFontPadding: false,
  },
  authorModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.52)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  authorModalCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: colors.card,
    borderRadius: 20,
    padding: 22,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  authorModalCardFlush: {
    padding: 0,
    paddingBottom: 20,
    alignItems: 'stretch',
  },
  authorModalCover: {
    width: '100%',
    height: 92,
    backgroundColor: colors.borderLight,
    overflow: 'hidden',
  },
  authorModalInner: {
    paddingHorizontal: 22,
    alignItems: 'center',
  },
  authorModalFooterPad: {
    paddingHorizontal: 22,
  },
  authorModalAvatarOverlap: {
    marginTop: -34,
    borderWidth: 3,
    borderColor: colors.card,
  },
  authorModalAvatar: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 2,
    borderColor: colors.primary,
    marginBottom: 8,
  },
  authorModalTitle: {
    fontSize: 17.5,
    fontWeight: '800',
    color: colors.heading,
    marginTop: 8,
    textAlign: 'center',
  },
  authorModalSub: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.primary,
    marginTop: 2,
    marginBottom: 8,
  },
  authorModalBio: {
    fontSize: 13.5,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 6,
  },
  authorModalVehicle: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.heading,
    marginBottom: 8,
  },
  authorStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingVertical: 10,
    marginVertical: 8,
    overflow: 'hidden',
  },
  authorStatNum: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.heading,
  },
  authorStatLbl: {
    fontSize: 11.5,
    color: colors.textSecondary,
  },
  authorStatDivider: {
    width: 1,
    height: 24,
    backgroundColor: colors.border,
  },
  authorModalFollowBtn: {
    width: '100%',
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 6,
    overflow: 'hidden',
  },
  authorModalFollowBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  authorModalFollowOutline: {
    width: '100%',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 6,
    overflow: 'hidden',
  },
  authorModalFollowOutlineText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.heading,
  },
  authorModalCloseBtn: {
    width: '100%',
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    marginTop: 8,
    overflow: 'hidden',
  },
  authorModalCloseText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.heading,
  },
});

export default CommunityScreen;
