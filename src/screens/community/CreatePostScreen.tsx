/**
 * CreatePostScreen.tsx
 *
 * Màn hình Tạo / Chỉnh sửa bài viết toàn trang (phong cách Facebook Composer,
 * đồng bộ bảng màu Terracotta - Cream trong UI_GUIDELINES.md):
 * - Dropdown chọn Chế độ hiển thị kèm icon tượng trưng ở đầu
 * - Chọn tối đa 6 ảnh/video (hiện cảnh báo sớm dung lượng nếu vượt 5 MB / 25 MB)
 * - Mở popup riêng có ô tìm kiếm tên chuyến đi để đính kèm (hoặc gỡ khi sửa bài),
 *   luôn fetch dữ liệu thật từ Backend (`GET /v1/trips`).
 */

import React, { useState, useRef, useMemo, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  TouchableOpacity,
  TextInput,
  Modal,
  Alert,
  StatusBar,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation, useRoute } from '@react-navigation/native';
import { colors } from '../../theme/colors';
import { ListLoadingState } from '../../components/common/LoadingScreen';
import { ResilientImage } from '../../components/common/ResilientImage';
import { Avatar } from '../../components/ui/Avatar';
import { useAuthStore } from '../../store/useAuthStore';
import { showToast } from '../../store/useToastStore';
import socialService, {
  PostAudience,
  PostType,
  sanitizeTripDisplayFields,
  TripDisplayField,
} from '../../services/api/socialService';
import assetService, {
  inferMimeTypeFromFileName,
  MAX_IMAGE_BYTES,
  MAX_POST_TOTAL_BYTES,
  MAX_VIDEO_BYTES,
} from '../../services/api/assetService';
import tripService from '../../services/api/tripService';
import { normalizeTripStatus } from '../../utils/idUtils';
import planningService from '../../services/api/planningService';
import { goongMapService, PlacePrediction } from '../../services/api/goongMapService';
import { copyOrShareErrorReport, showErrorAlert } from '../../utils/apiError';
import { getTripErrorMessage } from '../../utils/tripError';
import type { Trip } from '../../types';
import type {
  CreatePostRouteProp,
  CreatePostScreenNavigationProp,
} from '../../types/navigation';

interface DraftMediaItem {
  key: string;
  uri: string;
  name: string;
  contentType: string;
  sizeBytes?: number;
  existingAssetId?: string;
}

interface AudienceOptionMeta {
  value: PostAudience;
  label: string;
  description: string;
  icon: keyof typeof Ionicons.glyphMap;
}

const AUDIENCE_OPTIONS: AudienceOptionMeta[] = [
  {
    value: 'authenticated',
    label: 'Công khai',
    description: 'Mọi thành viên Road2D đều xem được bài viết',
    icon: 'globe-outline',
  },
  {
    value: 'followers',
    label: 'Người theo dõi',
    description: 'Chỉ những người đang theo dõi bạn xem được',
    icon: 'people-outline',
  },
  {
    value: 'private',
    label: 'Riêng tư',
    description: 'Chỉ mình bạn có thể xem bài viết này',
    icon: 'lock-closed-outline',
  },
];

const POST_TYPE_OPTIONS: Array<{
  value: 'normal' | 'trip';
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { value: 'normal', label: 'Thảo luận', icon: 'chatbubble-ellipses-outline' },
  { value: 'trip', label: 'Khoảnh khắc', icon: 'map-outline' },
];

type MomentExtraOptionKey = 'totalDistance' | 'duration' | 'note' | 'status';

const MOMENT_DISPLAY_OPTIONS: Array<{
  key: MomentExtraOptionKey;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { key: 'totalDistance', label: 'Quãng đường (km)', icon: 'speedometer-outline' },
  { key: 'duration', label: 'Thời gian (ngày đêm)', icon: 'calendar-outline' },
  { key: 'note', label: 'Ghi chú hành trình', icon: 'document-text-outline' },
  { key: 'status', label: 'Trạng thái chuyến đi', icon: 'flag-outline' },
];

const generateUuidV4 = (): string =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });

function getTripStatusText(status?: string): string {
  const s = (status || '').toUpperCase();
  if (s === 'ACTIVE' || s === 'STAY') return 'Đang diễn ra';
  if (s === 'COMPLETED') return 'Đã hoàn thành';
  if (s === 'CANCELLED') return 'Đã huỷ';
  if (s === 'LOCKED') return 'Đã khoá đội hình';
  return 'Sắp diễn ra';
}

function formatShortDate(iso?: string): string {
  if (!iso) return 'Chưa định ngày';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Chưa định ngày';
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

const CreatePostScreen = () => {
  const navigation = useNavigation<CreatePostScreenNavigationProp>();
  const route = useRoute<CreatePostRouteProp>();
  const editingPost = route.params?.editingPost;

  const currentUser = useAuthStore((s) => s.user);
  const displayName = currentUser?.nickname || currentUser?.username || 'Thành viên';

  const [draftBody, setDraftBody] = useState(editingPost?.body || '');
  const [draftAudience, setDraftAudience] = useState<PostAudience>(
    editingPost?.audience || 'authenticated'
  );
  const [audienceDropdownOpen, setAudienceDropdownOpen] = useState(false);

  const [draftTripId, setDraftTripId] = useState<string | null>(
    editingPost?.tripAttachment?.id || null
  );
  const [selectedTripName, setSelectedTripName] = useState<string>(
    editingPost?.tripAttachment?.name || ''
  );

  const initialPostType: PostType = editingPost
    ? editingPost.type || (editingPost.tripAttachment ? 'trip' : 'normal')
    : 'normal';
  const [draftType, setDraftType] = useState<PostType>(initialPostType);

  const initialFields = Array.isArray(editingPost?.tripDisplayFields)
    ? editingPost.tripDisplayFields
    : [];
  const [showTotalDistance, setShowTotalDistance] = useState<boolean>(
    editingPost ? initialFields.includes('totalDistance') : true
  );
  const [showDuration, setShowDuration] = useState<boolean>(
    editingPost
      ? initialFields.includes('startTime') || initialFields.includes('endTime')
      : true
  );
  const [showNote, setShowNote] = useState<boolean>(
    editingPost ? initialFields.includes('note') : true
  );
  const [showStatus, setShowStatus] = useState<boolean>(
    editingPost ? initialFields.includes('status') : true
  );

  const [draftLocation, setDraftLocation] = useState<{ id: string; name: string } | null>(
    editingPost?.location
      ? { id: editingPost.location.id, name: editingPost.location.name }
      : null
  );

  const [locationPickerVisible, setLocationPickerVisible] = useState(false);
  const [locationSearchQuery, setLocationSearchQuery] = useState('');
  const [locationPredictions, setLocationPredictions] = useState<PlacePrediction[]>([]);
  const [searchingLocation, setSearchingLocation] = useState(false);
  const [resolvingLocationId, setResolvingLocationId] = useState<string | null>(null);
  const locationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [draftMedia, setDraftMedia] = useState<DraftMediaItem[]>(() =>
    (editingPost?.assets || []).map((a) => ({
      key: a.assetId,
      uri: a.url,
      name: a.assetName,
      contentType: a.contentType,
      sizeBytes: a.sizeBytes,
      existingAssetId: a.assetId,
    }))
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const postOpIdRef = useRef<string>(generateUuidV4());

  // Popup chọn & tìm kiếm chuyến đi (luôn fetch BE)
  const [tripPickerVisible, setTripPickerVisible] = useState(false);
  const [tripSearchQuery, setTripSearchQuery] = useState('');
  const [backendTrips, setBackendTrips] = useState<Trip[]>([]);
  const [loadingTrips, setLoadingTrips] = useState(false);
  const [tripsLoadError, setTripsLoadError] = useState<string | null>(null);

  const selectedAudienceMeta =
    AUDIENCE_OPTIONS.find((opt) => opt.value === draftAudience) || AUDIENCE_OPTIONS[0];

  const loadBackendTrips = useCallback(async () => {
    setLoadingTrips(true);
    setTripsLoadError(null);
    try {
      const list = await tripService.getTrips();
      const safeList = Array.isArray(list) ? list : [];
      setBackendTrips(safeList);
      if (draftTripId) {
        const matched = safeList.find((t) => t.id === draftTripId);
        if (matched?.name) {
          setSelectedTripName(matched.name);
        }
      }
    } catch (err: unknown) {
      setTripsLoadError(
        getTripErrorMessage(err, 'Không thể tải danh sách chuyến đi.')
      );
    } finally {
      setLoadingTrips(false);
    }
  }, [draftTripId]);

  useEffect(() => {
    void loadBackendTrips();
  }, [loadBackendTrips]);

  useEffect(() => {
    return () => {
      if (locationTimerRef.current) clearTimeout(locationTimerRef.current);
    };
  }, []);

  const handleOpenTripPicker = () => {
    if (editingPost) {
      Alert.alert(
        'Chuyến đi cố định',
        'Không thể thay đổi chuyến đi đính kèm sau khi bài viết đã được đăng.'
      );
      return;
    }
    setAudienceDropdownOpen(false);
    setTripPickerVisible(true);
    void loadBackendTrips();
  };

  const handleOpenLocationPicker = () => {
    setAudienceDropdownOpen(false);
    setLocationPickerVisible(true);
  };

  const handleLocationSearchChange = (text: string) => {
    setLocationSearchQuery(text);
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

  const handleSelectCatalogLocation = async (pred: PlacePrediction) => {
    if (resolvingLocationId) return;
    setResolvingLocationId(pred.place_id);
    try {
      const ensured = await planningService.ensureLocation(pred.place_id);
      setDraftLocation({
        id: ensured.locationId,
        name: ensured.name || pred.structured_formatting?.main_text || pred.description,
      });
      setLocationPickerVisible(false);
      setLocationSearchQuery('');
      setLocationPredictions([]);
    } catch (err: unknown) {
      showErrorAlert(
        'Không thể gắn địa điểm',
        err,
        'Không thể xác thực địa điểm này. Vui lòng chọn lại.'
      );
    } finally {
      setResolvingLocationId(null);
    }
  };

  const handleSelectPostType = (nextType: 'normal' | 'trip') => {
    if (editingPost) return;
    setDraftType(nextType);
    if (nextType === 'normal') {
      setDraftTripId(null);
      setSelectedTripName('');
    } else if (!draftTripId) {
      setTripPickerVisible(true);
      void loadBackendTrips();
    }
  };

  const toggleMomentOption = (key: MomentExtraOptionKey) => {
    if (key === 'totalDistance') {
      setShowTotalDistance((prev) => !prev);
    } else if (key === 'duration') {
      setShowDuration((prev) => !prev);
    } else if (key === 'note') {
      setShowNote((prev) => !prev);
    } else if (key === 'status') {
      setShowStatus((prev) => !prev);
    }
  };

  const isMomentOptionActive = (key: MomentExtraOptionKey): boolean => {
    if (key === 'totalDistance') return showTotalDistance;
    if (key === 'duration') return showDuration;
    if (key === 'note') return showNote;
    return showStatus;
  };

  const buildValidTripDisplayFields = useCallback((): TripDisplayField[] => {
    const raw: TripDisplayField[] = ['routeEndpoints'];
    if (showTotalDistance) {
      raw.push('totalDistance');
    }
    if (showDuration) {
      raw.push('startTime', 'endTime');
    }
    if (showNote) {
      raw.push('note');
    }
    if (showStatus) {
      raw.push('status');
    }
    return sanitizeTripDisplayFields(raw);
  }, [showTotalDistance, showDuration, showNote, showStatus]);

  const completedTrips = useMemo(
    () => backendTrips.filter((t) => normalizeTripStatus(t.status) === 'COMPLETED'),
    [backendTrips]
  );

  const selectedTripObj = useMemo(
    () => backendTrips.find((t) => t.id === draftTripId) || null,
    [backendTrips, draftTripId]
  );

  const filteredTrips = useMemo(() => {
    const q = tripSearchQuery.trim().toLowerCase();
    if (!q) return completedTrips;
    return completedTrips.filter((t) => {
      const nameMatch = (t.name || '').toLowerCase().includes(q);
      const noteMatch = (t.note || '').toLowerCase().includes(q);
      return nameMatch || noteMatch;
    });
  }, [completedTrips, tripSearchQuery]);

  const totalMediaBytes = useMemo(
    () => draftMedia.reduce((sum, item) => sum + (item.sizeBytes || 0), 0),
    [draftMedia]
  );

  const canSubmit =
    draftType === 'normal'
      ? Boolean(draftBody.trim() || draftMedia.length > 0)
      : Boolean(draftTripId);

  const handleClose = () => {
    if (isSubmitting) return;
    const origLocationId = editingPost?.location?.id || null;
    const currentFields = buildValidTripDisplayFields();
    const origFields = Array.isArray(editingPost?.tripDisplayFields)
      ? editingPost.tripDisplayFields
      : [];
    const hasUnsaved = editingPost
      ? draftBody.trim() !== (editingPost.body || '').trim() ||
        draftAudience !== editingPost.audience ||
        (draftLocation?.id || null) !== origLocationId ||
        draftMedia.length !== (editingPost.assets?.length || 0) ||
        (editingPost.type === 'trip' &&
          JSON.stringify([...currentFields].sort()) !==
            JSON.stringify([...origFields].sort()))
      : Boolean(
          draftBody.trim() ||
            draftTripId ||
            draftMedia.length > 0 ||
            draftLocation
        );

    if (!hasUnsaved) {
      navigation.goBack();
      return;
    }

    Alert.alert(
      'Huỷ soạn bài viết',
      'Những nội dung chưa lưu sẽ bị mất. Bạn có chắc chắn muốn quay lại không?',
      [
        { text: 'Tiếp tục viết', style: 'cancel' },
        { text: 'Bỏ thay đổi', style: 'destructive', onPress: () => navigation.goBack() },
      ]
    );
  };

  const handlePickMedia = async () => {
    setAudienceDropdownOpen(false);
    const remaining = 6 - draftMedia.length;
    if (remaining <= 0) {
      Alert.alert('Giới hạn tệp', 'Mỗi bài viết tối đa 6 ảnh hoặc video.');
      return;
    }

    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        allowsMultipleSelection: true,
        selectionLimit: remaining,
        quality: 0.72,
      });
      if (result.canceled || !result.assets?.length) return;

      const accepted: DraftMediaItem[] = [];
      const oversizedNames: string[] = [];

      result.assets.slice(0, remaining).forEach((asset, idx) => {
        const fileName =
          asset.fileName ||
          `media_${Date.now()}_${idx}.${asset.type === 'video' ? 'mp4' : 'jpg'}`;
        const mime =
          asset.mimeType ||
          inferMimeTypeFromFileName(
            fileName,
            asset.type === 'video' ? 'video/mp4' : 'image/jpeg'
          );
        const normalizedMime = mime.toLowerCase() === 'image/jpg' ? 'image/jpeg' : mime;

        if (asset.fileSize && asset.fileSize > 0) {
          const isVideo = normalizedMime.startsWith('video/');
          const limit = isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
          if (asset.fileSize > limit) {
            const mb = (asset.fileSize / 1_000_000).toFixed(2);
            const limitMb = isVideo ? '25 MB' : '50 MB (50.000.000 bytes)';
            oversizedNames.push(`${fileName} (${mb} MB / tối đa ${limitMb})`);
            return;
          }
        }

        accepted.push({
          key: `${Date.now()}_${idx}_${fileName}`,
          uri: asset.uri,
          name: fileName,
          contentType: normalizedMime,
          sizeBytes: asset.fileSize,
        });
      });

      if (accepted.length > 0) {
        setDraftMedia((prev) => [...prev, ...accepted].slice(0, 6));
      }

      if (oversizedNames.length > 0) {
        Alert.alert(
          'Tệp vượt giới hạn dung lượng',
          `Các tệp sau vượt quá giới hạn tối đa cho phép và không thể đính kèm:\n${oversizedNames.join('\n')}`
        );
      }
    } catch (err: unknown) {
      showErrorAlert(
        'Không thể mở thư viện',
        err,
        'Vui lòng cấp quyền truy cập thư viện ảnh/video trên thiết bị.'
      );
    }
  };

  const handleSubmit = async () => {
    if (isSubmitting) return;
    const trimmedBody = draftBody.trim();
    if (draftType === 'normal' && !trimmedBody && draftMedia.length === 0) {
      Alert.alert(
        'Bài viết trống',
        'Vui lòng nhập nội dung hoặc chọn ảnh/video cho bài viết.'
      );
      return;
    }
    if (draftType !== 'normal' && !draftTripId) {
      Alert.alert(
        'Chưa chọn chuyến đi',
        'Bài viết Khoảnh khắc bắt buộc phải đính kèm một chuyến đi đã hoàn thành.'
      );
      return;
    }
    if (!editingPost && draftType === 'trip') {
      if (!selectedTripObj || normalizeTripStatus(selectedTripObj.status) !== 'COMPLETED') {
        Alert.alert(
          'Chuyến đi chưa hoàn thành',
          'Chỉ chuyến đi đã hoàn thành mới được đính kèm vào bài viết Khoảnh khắc.'
        );
        return;
      }
    }

    setAudienceDropdownOpen(false);
    setIsSubmitting(true);
    try {
      const assetIds: string[] = [];
      let totalBytes = 0;
      for (const item of draftMedia) {
        if (item.existingAssetId) {
          assetIds.push(item.existingAssetId);
          totalBytes += item.sizeBytes || 0;
        } else {
          const uploaded = await assetService.uploadAsset(
            {
              uri: item.uri,
              name: item.name,
              contentType: item.contentType,
              sizeBytes: item.sizeBytes,
            },
            'POST'
          );
          totalBytes += uploaded.sizeBytes || 0;
          if (totalBytes > MAX_POST_TOTAL_BYTES) {
            throw new Error(
              'Tổng dung lượng ảnh và video đính kèm trong một bài viết vượt quá 100 MB.'
            );
          }
          assetIds.push(uploaded.assetId);
          setDraftMedia((prev) =>
            prev.map((m) =>
              m.key === item.key ? { ...m, existingAssetId: uploaded.assetId } : m
            )
          );
        }
      }

      if (editingPost) {
        const updatePayload: Parameters<typeof socialService.updatePost>[1] = {
          expectedRevision: editingPost.revision,
          body: trimmedBody,
          audience: draftAudience,
          assetIds,
        };
        if (draftLocation) {
          updatePayload.locationId = draftLocation.id;
        } else if (editingPost.location) {
          updatePayload.locationId = null;
        }
        if (editingPost.type === 'trip') {
          updatePayload.tripDisplayFields = buildValidTripDisplayFields();
        }
        await socialService.updatePost(editingPost.id, updatePayload);
      } else {
        const createPayload: Parameters<typeof socialService.createPost>[0] = {
          clientOperationId: postOpIdRef.current,
          type: draftType,
          body: trimmedBody || undefined,
          audience: draftAudience,
          locationId: draftLocation?.id || undefined,
          assetIds: assetIds.length > 0 ? assetIds : undefined,
        };
        if (draftType === 'trip' && draftTripId) {
          createPayload.tripId = draftTripId;
          createPayload.tripDisplayFields = buildValidTripDisplayFields();
        }
        await socialService.createPost(createPayload);
        postOpIdRef.current = generateUuidV4();
      }

      showToast(editingPost ? 'Đã cập nhật bài viết' : 'Đã đăng bài viết');
      navigation.goBack();
    } catch (err: unknown) {
      showErrorAlert('Không thể lưu bài viết', err, 'Vui lòng thử lại sau.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <StatusBar barStyle="dark-content" />

      {/* Header kiểu Facebook Composer */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.closeBtn}
          onPress={handleClose}
          disabled={isSubmitting}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="close" size={24} color={colors.heading} />
        </TouchableOpacity>

        <Text style={styles.headerTitle} numberOfLines={1}>
          {editingPost ? 'Chỉnh sửa bài viết' : 'Tạo bài viết'}
        </Text>

        <TouchableOpacity
          style={[
            styles.postSubmitBtn,
            (!canSubmit || isSubmitting) && styles.postSubmitBtnDisabled,
          ]}
          onPress={handleSubmit}
          disabled={!canSubmit || isSubmitting}
          activeOpacity={0.85}
        >
          {isSubmitting ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text
              style={styles.postSubmitBtnText}
              numberOfLines={1}
              adjustsFontSizeToFit
              allowFontScaling={false}
            >
              {editingPost ? 'Lưu' : 'Đăng'}
            </Text>
          )}
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Author Row + Dropdown chọn Chế độ hiển thị */}
          <View style={styles.authorSection}>
            <View style={styles.authorRow}>
              <Avatar
                uri={currentUser?.avatarUrl || currentUser?.avatar || null}
                name={displayName}
                size="md"
                style={styles.authorAvatarImg}
              />

              <View style={styles.authorInfo}>
                <Text style={styles.authorName} numberOfLines={1}>
                  {displayName}
                </Text>

                <TouchableOpacity
                  style={styles.audienceDropdownBtn}
                  onPress={() => setAudienceDropdownOpen((prev) => !prev)}
                  activeOpacity={0.8}
                >
                  <Ionicons
                    name={selectedAudienceMeta.icon}
                    size={14}
                    color={colors.primary}
                    style={{ marginRight: 6 }}
                  />
                  <Text
                    style={styles.audienceDropdownText}
                    numberOfLines={1}
                    allowFontScaling={false}
                  >
                    {selectedAudienceMeta.label}
                  </Text>
                  <Ionicons
                    name={audienceDropdownOpen ? 'chevron-up' : 'chevron-down'}
                    size={14}
                    color={colors.heading}
                    style={{ marginLeft: 4 }}
                  />
                </TouchableOpacity>
              </View>
            </View>

            {/* Menu Dropdown xổ xuống chọn Chế độ hiển thị */}
            {audienceDropdownOpen && (
              <View style={styles.audienceDropdownMenu}>
                {AUDIENCE_OPTIONS.map((opt, idx) => {
                  const isSelected = draftAudience === opt.value;
                  const isLast = idx === AUDIENCE_OPTIONS.length - 1;
                  return (
                    <TouchableOpacity
                      key={opt.value}
                      style={[
                        styles.audienceMenuItem,
                        !isLast && styles.audienceMenuItemDivider,
                        isSelected && styles.audienceMenuItemActive,
                      ]}
                      onPress={() => {
                        setDraftAudience(opt.value);
                        setAudienceDropdownOpen(false);
                      }}
                      activeOpacity={0.8}
                    >
                      <View
                        style={[
                          styles.audienceOptionIconBox,
                          isSelected && styles.audienceOptionIconBoxActive,
                        ]}
                      >
                        <Ionicons
                          name={opt.icon}
                          size={18}
                          color={isSelected ? '#FFFFFF' : colors.primary}
                        />
                      </View>
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <Text style={styles.audienceOptionTitle}>{opt.label}</Text>
                        <Text style={styles.audienceOptionDesc} numberOfLines={2}>
                          {opt.description}
                        </Text>
                      </View>
                      {isSelected && (
                        <Ionicons name="checkmark-circle" size={20} color={colors.primary} />
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>

          {/* Chọn loại bài viết (Normal / Trip / Recruitment) */}
          <View style={styles.configBlock}>
            <View style={styles.configHeaderRow}>
              <Text style={styles.configLabel}>Loại bài viết</Text>
              {editingPost ? (
                <Text style={styles.configLockedNote}>Cố định sau khi đăng</Text>
              ) : null}
            </View>
            <View style={styles.typeChipsRow}>
              {POST_TYPE_OPTIONS.map((opt) => {
                const isActive = draftType === opt.value;
                return (
                  <TouchableOpacity
                    key={opt.value}
                    style={[
                      styles.typeChip,
                      isActive && styles.typeChipActive,
                      editingPost && !isActive && { opacity: 0.45 },
                    ]}
                    disabled={Boolean(editingPost)}
                    onPress={() => handleSelectPostType(opt.value)}
                    activeOpacity={0.8}
                  >
                    <Ionicons
                      name={opt.icon}
                      size={14}
                      color={isActive ? '#FFFFFF' : colors.primary}
                    />
                    <Text
                      style={[
                        styles.typeChipText,
                        isActive && styles.typeChipTextActive,
                      ]}
                      numberOfLines={1}
                    >
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {draftType === 'trip' && (
              <View style={styles.subConfigWrap}>
                <Text style={styles.subConfigLabel}>Thông tin hiển thị trên thẻ chuyến đi</Text>
                <View style={styles.requiredEndpointPill}>
                  <Ionicons name="checkmark-circle" size={14} color={colors.primary} />
                  <Text style={styles.requiredEndpointText}>
                    Điểm đi và điểm đến
                  </Text>
                </View>
                <View style={styles.subChipsWrap}>
                  {MOMENT_DISPLAY_OPTIONS.map((opt) => {
                    const active = isMomentOptionActive(opt.key);
                    return (
                      <TouchableOpacity
                        key={opt.key}
                        style={[styles.subChip, active && styles.subChipActive]}
                        onPress={() => toggleMomentOption(opt.key)}
                        activeOpacity={0.8}
                      >
                        <Ionicons
                          name={opt.icon}
                          size={13}
                          color={active ? '#FFFFFF' : colors.primary}
                          style={{ marginRight: 5 }}
                        />
                        <Text
                          style={[
                            styles.subChipText,
                            active && styles.subChipTextActive,
                          ]}
                        >
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <Text style={styles.momentDisplayHint}>
                  Các tuỳ chọn này quyết định đúng những gì người đọc (kể cả bạn) thấy trên thẻ lộ trình chia sẻ.
                </Text>
              </View>
            )}
          </View>

          {/* Ô soạn nội dung rộng kiểu Facebook */}
          <TextInput
            style={styles.bodyInput}
            multiline
            placeholder="Bạn đang nghĩ gì về chuyến đi? Chia sẻ cung đường, cảnh đẹp hoặc lưu ý cho cộng đồng..."
            placeholderTextColor={colors.textMuted}
            value={draftBody}
            onChangeText={setDraftBody}
            onFocus={() => setAudienceDropdownOpen(false)}
            maxLength={5000}
            autoFocus={!editingPost}
          />
          {draftBody.length > 0 && (
            <Text style={styles.charCounter}>{draftBody.length}/5000</Text>
          )}

          {/* Địa điểm gắn thẻ */}
          {draftLocation ? (
            <View style={styles.attachedLocationChip}>
              <Ionicons name="location" size={16} color={colors.primary} style={{ marginRight: 6 }} />
              <Text style={styles.attachedLocationText} numberOfLines={1}>
                {draftLocation.name}
              </Text>
              <TouchableOpacity
                onPress={() => setDraftLocation(null)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close-circle" size={18} color={colors.textMuted} />
              </TouchableOpacity>
            </View>
          ) : null}

          {/* Thẻ Chuyến đi đang đính kèm (chỉ áp dụng cho Khoảnh khắc) */}
          {draftType === 'trip' && draftTripId ? (
            <View style={styles.attachedTripCard}>
              <View style={styles.attachedTripIconBox}>
                <Ionicons name="map" size={20} color={colors.primary} />
              </View>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.attachedTripCaption}>Chuyến đi đính kèm</Text>
                <Text style={styles.attachedTripTitle} numberOfLines={2}>
                  {selectedTripObj?.name || selectedTripName || 'Chuyến đi đã chọn'}
                </Text>
                {selectedTripObj ? (
                  <Text style={styles.attachedTripMeta} numberOfLines={1}>
                    {`${getTripStatusText(selectedTripObj.status)}, ${formatShortDate(selectedTripObj.startAt)}`}
                  </Text>
                ) : null}
              </View>
              {!editingPost ? (
                <TouchableOpacity
                  style={styles.changeTripBtn}
                  onPress={handleOpenTripPicker}
                  activeOpacity={0.8}
                >
                  <Text style={styles.changeTripBtnText} numberOfLines={1} allowFontScaling={false}>
                    Đổi chuyến
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : draftType === 'trip' && !editingPost ? (
            <TouchableOpacity
              style={styles.attachedTripCard}
              onPress={handleOpenTripPicker}
              activeOpacity={0.8}
            >
              <View style={styles.attachedTripIconBox}>
                <Ionicons name="map-outline" size={20} color={colors.primary} />
              </View>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.attachedTripCaption}>Bắt buộc cho Khoảnh khắc</Text>
                <Text style={styles.attachedTripTitle}>Chọn chuyến đi đính kèm</Text>
              </View>
              <View style={styles.changeTripBtn}>
                <Text style={styles.changeTripBtnText} numberOfLines={1} allowFontScaling={false}>
                  Chọn chuyến
                </Text>
              </View>
            </TouchableOpacity>
          ) : null}

          {/* Danh sách Ảnh / Video xem trước */}
          {draftMedia.length > 0 && (
            <View style={styles.mediaSection}>
              <View style={styles.mediaSectionHeaderRow}>
                <Text style={styles.mediaSectionLabel}>
                  Ảnh / Video đính kèm ({draftMedia.length}/6)
                </Text>
                {totalMediaBytes > 0 ? (
                  <Text
                    style={[
                      styles.mediaTotalSizeText,
                      totalMediaBytes > MAX_POST_TOTAL_BYTES && { color: colors.danger },
                    ]}
                  >
                    {`${(totalMediaBytes / 1_000_000).toFixed(1)} / 100 MB`}
                  </Text>
                ) : null}
              </View>
              <View style={styles.mediaGrid}>
                {draftMedia.map((m) => {
                  const isVideo = m.contentType.startsWith('video/');
                  return (
                    <View key={m.key} style={styles.mediaPreviewTile}>
                      {isVideo ? (
                        <View style={styles.videoPreviewPlaceholder}>
                          <Ionicons name="videocam" size={28} color="#FFFFFF" />
                          <Text style={styles.videoPreviewName} numberOfLines={1}>
                            Video
                          </Text>
                        </View>
                      ) : (
                        <Image source={{ uri: m.uri }} style={styles.mediaPreviewImg} />
                      )}
                      {m.sizeBytes && m.sizeBytes > 0 ? (
                        <View style={styles.mediaSizePill}>
                          <Text style={styles.mediaSizeText}>
                            {(m.sizeBytes / 1_000_000).toFixed(1)} MB
                          </Text>
                        </View>
                      ) : null}
                      <TouchableOpacity
                        style={styles.removeMediaBtn}
                        onPress={() =>
                          setDraftMedia((prev) => prev.filter((item) => item.key !== m.key))
                        }
                      >
                        <Ionicons name="close" size={15} color="#FFFFFF" />
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </View>
            </View>
          )}
        </ScrollView>

        {/* Thanh công cụ đính kèm dưới đáy (Facebook style) */}
        <View style={styles.bottomDock}>
          <Text style={styles.bottomDockTitle}>Thêm vào bài viết</Text>
          <View style={styles.bottomDockActions}>
            <TouchableOpacity
              style={[
                styles.dockActionBtn,
                draftMedia.length >= 6 && { opacity: 0.5 },
              ]}
              onPress={handlePickMedia}
              disabled={isSubmitting || draftMedia.length >= 6}
              activeOpacity={0.8}
            >
              <Ionicons name="images-outline" size={18} color={colors.primary} style={{ marginRight: 5 }} />
              <Text
                style={styles.dockActionText}
                numberOfLines={1}
                adjustsFontSizeToFit
                allowFontScaling={false}
              >
                {draftMedia.length > 0 ? `Ảnh (${draftMedia.length}/6)` : 'Ảnh / Video'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.dockActionBtn,
                draftLocation && styles.dockActionBtnActive,
              ]}
              onPress={handleOpenLocationPicker}
              disabled={isSubmitting}
              activeOpacity={0.8}
            >
              <Ionicons
                name={draftLocation ? 'location' : 'location-outline'}
                size={18}
                color={draftLocation ? '#FFFFFF' : colors.primary}
                style={{ marginRight: 5 }}
              />
              <Text
                style={[
                  styles.dockActionText,
                  draftLocation && styles.dockActionTextActive,
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                allowFontScaling={false}
              >
                {draftLocation ? 'Đổi địa điểm' : 'Địa điểm'}
              </Text>
            </TouchableOpacity>

            {/* Không lặp nút chọn chuyến ở thanh công cụ dưới khi thẻ chọn chuyến inline đã hiện ở bài Khoảnh khắc */}
          </View>
        </View>
      </KeyboardAvoidingView>

      {/* Popup riêng tìm kiếm & chọn Chuyến đi từ Backend */}
      <Modal
        visible={tripPickerVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setTripPickerVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, { paddingTop: Platform.OS === 'ios' ? 40 : 28 }]}
        >
          <View style={styles.tripPickerSheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle} numberOfLines={1}>
                Đính kèm chuyến đi
              </Text>
              <TouchableOpacity
                onPress={() => setTripPickerVisible(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {/* Thanh tìm kiếm tên chuyến đi */}
            <View style={styles.searchBar}>
              <Ionicons
                name="search-outline"
                size={18}
                color={colors.textMuted}
                style={{ marginRight: 8 }}
              />
              <TextInput
                style={styles.searchInput}
                placeholder="Tìm kiếm tên chuyến đi..."
                placeholderTextColor={colors.textMuted}
                value={tripSearchQuery}
                onChangeText={setTripSearchQuery}
                returnKeyType="search"
              />
              {tripSearchQuery.length > 0 && (
                <TouchableOpacity onPress={() => setTripSearchQuery('')}>
                  <Ionicons name="close-circle" size={18} color={colors.textMuted} />
                </TouchableOpacity>
              )}
            </View>

            <ScrollView
              style={styles.tripPickerScroll}
              contentContainerStyle={styles.tripPickerScrollContent}
              showsVerticalScrollIndicator={false}
              bounces={false}
              overScrollMode="never"
              nestedScrollEnabled
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
            >

              {loadingTrips && backendTrips.length === 0 ? (
                <ListLoadingState message="Đang tải danh sách chuyến đi..." count={3} />
              ) : tripsLoadError ? (
                <View style={styles.tripErrorBox}>
                  <Ionicons name="alert-circle-outline" size={32} color={colors.danger} />
                  <Text style={styles.tripErrorTitle}>Không thể tải chuyến đi</Text>
                  <Text selectable style={styles.tripErrorSub}>
                    {tripsLoadError}
                  </Text>
                  <View style={styles.tripErrorActions}>
                    <TouchableOpacity
                      style={styles.tripRetryBtn}
                      onPress={() => void loadBackendTrips()}
                    >
                      <Text style={styles.tripRetryBtnText}>Thử lại</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.tripCopyErrBtn}
                      onPress={() => {
                        void copyOrShareErrorReport(
                          'Không thể tải danh sách chuyến đi',
                          tripsLoadError
                        );
                      }}
                    >
                      <Text style={styles.tripCopyErrBtnText}>Sao chép lỗi</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : completedTrips.length === 0 ? (
                <View style={styles.tripEmptyBox}>
                  <Ionicons name="flag-outline" size={32} color={colors.primary} />
                  <Text style={styles.tripEmptyTitle}>Chưa có chuyến đi đã hoàn thành</Text>
                  <Text style={styles.tripEmptySub}>
                    Chỉ những chuyến đi đã hoàn thành mới có thể đính kèm vào bài viết Khoảnh khắc và nhận đánh giá sao.
                  </Text>
                </View>
              ) : filteredTrips.length === 0 ? (
                <View style={styles.tripEmptyBox}>
                  <Ionicons name="search-outline" size={30} color={colors.textMuted} />
                  <Text style={styles.tripEmptyTitle}>Không tìm thấy chuyến đi phù hợp</Text>
                  <Text style={styles.tripEmptySub}>
                    {`Không có chuyến đi nào khớp với từ khoá "${tripSearchQuery.trim()}".`}
                  </Text>
                </View>
              ) : (
                filteredTrips.map((t) => {
                  const isSelected = draftTripId === t.id;
                  return (
                    <TouchableOpacity
                      key={t.id}
                      style={[styles.tripRow, isSelected && styles.tripRowActive]}
                      onPress={() => {
                        setDraftTripId(t.id);
                        setSelectedTripName(t.name);
                        if (draftType === 'normal') {
                          setDraftType('trip');
                        }
                        setTripPickerVisible(false);
                      }}
                      activeOpacity={0.8}
                    >
                      {t.coverImage ? (
                        <ResilientImage
                          uri={t.coverImage}
                          style={styles.tripRowCover}
                          containerStyle={styles.tripRowCover}
                          compact
                          fallback={
                            <View style={styles.tripRowIconBox}>
                              <Ionicons name="map-outline" size={20} color={colors.primary} />
                            </View>
                          }
                        />
                      ) : (
                        <View style={styles.tripRowIconBox}>
                          <Ionicons name="map-outline" size={20} color={colors.primary} />
                        </View>
                      )}
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <Text style={styles.tripRowTitle} numberOfLines={1}>
                          {t.name}
                        </Text>
                        <Text style={styles.tripRowSub} numberOfLines={1}>
                          {`${getTripStatusText(t.status)}, ${formatShortDate(t.startAt)}`}
                        </Text>
                      </View>
                      {isSelected && (
                        <Ionicons name="checkmark-circle" size={20} color={colors.primary} />
                      )}
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Popup tìm kiếm & gắn Địa điểm đã xác thực (Goong -> POST /v1/planning/location) */}
      <Modal
        visible={locationPickerVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setLocationPickerVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, { paddingTop: Platform.OS === 'ios' ? 40 : 28 }]}
        >
          <View style={styles.tripPickerSheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle} numberOfLines={1}>
                Gắn địa điểm bài viết
              </Text>
              <TouchableOpacity
                onPress={() => setLocationPickerVisible(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <View style={styles.searchBar}>
              <Ionicons
                name="search-outline"
                size={18}
                color={colors.textMuted}
                style={{ marginRight: 8 }}
              />
              <TextInput
                style={styles.searchInput}
                placeholder="Tìm tỉnh, thành phố hoặc địa điểm..."
                placeholderTextColor={colors.textMuted}
                value={locationSearchQuery}
                onChangeText={handleLocationSearchChange}
                autoFocus
              />
              {searchingLocation ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : locationSearchQuery.length > 0 ? (
                <TouchableOpacity onPress={() => handleLocationSearchChange('')}>
                  <Ionicons name="close-circle" size={18} color={colors.textMuted} />
                </TouchableOpacity>
              ) : null}
            </View>

            <ScrollView
              style={styles.tripPickerScroll}
              contentContainerStyle={styles.tripPickerScrollContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              bounces={false}
              overScrollMode="never"
            >
              {draftLocation ? (
                <TouchableOpacity
                  style={styles.tripRow}
                  onPress={() => {
                    setDraftLocation(null);
                    setLocationPickerVisible(false);
                  }}
                >
                  <View style={styles.tripRowIconBox}>
                    <Ionicons name="remove-circle-outline" size={20} color={colors.danger} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.tripRowTitle, { color: colors.danger }]}>
                      Bỏ gắn địa điểm hiện tại
                    </Text>
                    <Text style={styles.tripRowSub} numberOfLines={1}>
                      {draftLocation.name}
                    </Text>
                  </View>
                </TouchableOpacity>
              ) : null}

              {locationSearchQuery.trim().length < 2 ? (
                <View style={styles.tripEmptyBox}>
                  <Ionicons name="location-outline" size={30} color={colors.primary} />
                  <Text style={styles.tripEmptyTitle}>Tìm kiếm địa điểm</Text>
                  <Text style={styles.tripEmptySub}>
                    Nhập tối thiểu 2 ký tự để tìm địa điểm xác thực cho bài viết.
                  </Text>
                </View>
              ) : locationPredictions.length === 0 && !searchingLocation ? (
                <View style={styles.tripEmptyBox}>
                  <Ionicons name="search-outline" size={28} color={colors.textMuted} />
                  <Text style={styles.tripEmptyTitle}>Không tìm thấy địa điểm</Text>
                  <Text style={styles.tripEmptySub}>
                    Hãy thử từ khoá khác ngắn gọn hơn.
                  </Text>
                </View>
              ) : (
                locationPredictions.map((pred) => {
                  const isBusy = resolvingLocationId === pred.place_id;
                  return (
                    <TouchableOpacity
                      key={pred.place_id}
                      style={styles.tripRow}
                      disabled={Boolean(resolvingLocationId)}
                      onPress={() => void handleSelectCatalogLocation(pred)}
                      activeOpacity={0.8}
                    >
                      <View style={styles.tripRowIconBox}>
                        {isBusy ? (
                          <ActivityIndicator size="small" color={colors.primary} />
                        ) : (
                          <Ionicons name="location-outline" size={20} color={colors.primary} />
                        )}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.tripRowTitle} numberOfLines={1}>
                          {pred.structured_formatting?.main_text || pred.description}
                        </Text>
                        <Text style={styles.tripRowSub} numberOfLines={2}>
                          {pred.structured_formatting?.secondary_text || pred.description}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
};

export default CreatePostScreen;

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  headerTitle: {
    flex: 1,
    fontSize: 17.5,
    fontWeight: '800',
    color: colors.heading,
    textAlign: 'center',
    marginHorizontal: 10,
  },
  postSubmitBtn: {
    minWidth: 74,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  postSubmitBtnDisabled: {
    opacity: 0.48,
  },
  postSubmitBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
    includeFontPadding: false,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 28,
  },
  authorSection: {
    marginBottom: 14,
  },
  authorRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  authorAvatarImg: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.surface,
  },
  authorAvatarFallback: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  authorAvatarLetter: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  authorInfo: {
    flex: 1,
    marginLeft: 12,
  },
  authorName: {
    fontSize: 15.5,
    fontWeight: '700',
    color: colors.heading,
    marginBottom: 4,
  },
  audienceDropdownBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
    overflow: 'hidden',
  },
  audienceDropdownText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.heading,
    includeFontPadding: false,
  },
  audienceDropdownMenu: {
    marginTop: 10,
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    elevation: 3,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
  },
  audienceMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  audienceMenuItemDivider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  audienceMenuItemActive: {
    backgroundColor: '#FAF5EE',
  },
  audienceOptionIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    overflow: 'hidden',
  },
  audienceOptionIconBoxActive: {
    backgroundColor: colors.primary,
  },
  audienceOptionTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.heading,
  },
  audienceOptionDesc: {
    fontSize: 11.5,
    color: colors.textSecondary,
    lineHeight: 16,
    marginTop: 1,
  },
  bodyInput: {
    minHeight: 160,
    fontSize: 16,
    lineHeight: 23,
    color: colors.textPrimary,
    textAlignVertical: 'top',
    paddingVertical: 8,
  },
  charCounter: {
    alignSelf: 'flex-end',
    fontSize: 11.5,
    color: colors.textMuted,
    marginTop: 4,
    marginBottom: 10,
  },
  attachedTripCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 12,
    marginTop: 8,
    marginBottom: 14,
    overflow: 'hidden',
  },
  attachedTripIconBox: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    overflow: 'hidden',
  },
  attachedTripCaption: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  attachedTripTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.heading,
    marginTop: 2,
  },
  attachedTripMeta: {
    fontSize: 11.5,
    color: colors.textSecondary,
    marginTop: 2,
  },
  mediaSection: {
    marginTop: 10,
  },
  mediaSectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.heading,
  },
  mediaSectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  mediaTotalSizeText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  mediaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  mediaPreviewTile: {
    width: '48.6%',
    height: 144,
    borderRadius: 12,
    backgroundColor: colors.surface,
    position: 'relative',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  mediaPreviewImg: {
    width: '100%',
    height: '100%',
  },
  videoPreviewPlaceholder: {
    width: '100%',
    height: '100%',
    backgroundColor: '#2A1D15',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 10,
  },
  videoPreviewName: {
    marginTop: 6,
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '600',
  },
  mediaSizePill: {
    position: 'absolute',
    bottom: 6,
    left: 6,
    backgroundColor: 'rgba(30, 20, 15, 0.72)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
  mediaSizeText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '600',
  },
  removeMediaBtn: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottomDock: {
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 12,
  },
  bottomDockTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
    marginBottom: 8,
  },
  bottomDockActions: {
    flexDirection: 'row',
    gap: 10,
  },
  dockActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 10,
    overflow: 'hidden',
  },
  dockActionBtnActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  dockActionText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.heading,
    includeFontPadding: false,
  },
  dockActionTextActive: {
    color: '#FFFFFF',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.52)',
    justifyContent: 'flex-end',
  },
  tripPickerSheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: Platform.OS === 'ios' ? 34 : 20,
    height: '86%',
    maxHeight: '92%',
    overflow: 'hidden',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sheetTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: '800',
    color: colors.heading,
    marginRight: 10,
  },
  searchBar: {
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
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.textPrimary,
    paddingVertical: 0,
  },
  tripPickerScroll: {
    flex: 1,
  },
  tripPickerScrollContent: {
    paddingBottom: 28,
  },
  tripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.borderLight,
    backgroundColor: colors.card,
    marginBottom: 10,
    overflow: 'hidden',
  },
  tripRowActive: {
    backgroundColor: '#FAF5EE',
    borderColor: colors.primary,
  },
  tripRowIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    overflow: 'hidden',
  },
  tripRowCover: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.surface,
    marginRight: 12,
  },
  tripRowTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.heading,
  },
  tripRowSub: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  tripErrorBox: {
    alignItems: 'center',
    padding: 20,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginTop: 8,
    overflow: 'hidden',
  },
  tripErrorTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.heading,
    marginTop: 8,
    marginBottom: 4,
  },
  tripErrorSub: {
    fontSize: 12.5,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
  },
  tripErrorActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  tripRetryBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
    overflow: 'hidden',
  },
  tripRetryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  tripCopyErrBtn: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    overflow: 'hidden',
  },
  tripCopyErrBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  tripEmptyBox: {
    alignItems: 'center',
    padding: 24,
  },
  tripEmptyTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.heading,
    marginTop: 8,
    textAlign: 'center',
  },
  tripEmptySub: {
    fontSize: 12.5,
    color: colors.textSecondary,
    marginTop: 4,
    textAlign: 'center',
    lineHeight: 18,
  },
  configBlock: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: 12,
    marginBottom: 12,
    overflow: 'hidden',
  },
  configHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  configLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.heading,
  },
  configLockedNote: {
    fontSize: 11,
    color: colors.textSecondary,
    fontStyle: 'italic',
  },
  typeChipsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  typeChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 6,
    overflow: 'hidden',
  },
  typeChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  typeChipText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.heading,
  },
  typeChipTextActive: {
    color: '#FFFFFF',
  },
  subConfigWrap: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  subConfigLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
    marginBottom: 8,
  },
  subChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  subChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  subChipActive: {
    backgroundColor: colors.primaryDark,
    borderColor: colors.primaryDark,
  },
  subChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.heading,
  },
  subChipTextActive: {
    color: '#FFFFFF',
  },
  requiredEndpointPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginBottom: 8,
    overflow: 'hidden',
  },
  requiredEndpointText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.heading,
  },
  momentDisplayHint: {
    fontSize: 11,
    color: colors.textSecondary,
    lineHeight: 16,
    marginTop: 8,
  },
  changeTripBtn: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    overflow: 'hidden',
    flexShrink: 0,
  },
  changeTripBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
    includeFontPadding: false,
  },
  attachedLocationChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginTop: 6,
    marginBottom: 6,
    overflow: 'hidden',
  },
  attachedLocationText: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '700',
    color: colors.heading,
    marginRight: 8,
  },
});
