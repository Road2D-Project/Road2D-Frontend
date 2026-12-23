import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  Image,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  StyleProp,
  ImageStyle,
  ViewStyle,
  ImageResizeMode,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import assetService from '../../services/api/assetService';
import { colors } from '../../theme/colors';

export interface ResilientImageProps {
  uri?: string | null;
  assetId?: string;
  style?: StyleProp<ImageStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  resizeMode?: ImageResizeMode;
  fallback?: React.ReactNode;
  overlay?: React.ReactNode;
  showRetry?: boolean;
  compact?: boolean;
  onRefreshUrl?: () => Promise<string | null | undefined>;
}

/**
 * Component hiển thị ảnh có khả năng tự phục hồi:
 * - Khi R2 Presigned URL hết hạn (hoặc lỗi mạng tạm thời), tự gọi `onRefreshUrl` hoặc
 *   `assetService.getAsset(assetId)` để xin lại link mới (1 lần).
 * - Nếu không có `assetId`, tự thử tải lại 1 lần sau 700ms.
 * - Khi vẫn lỗi, hiển thị `fallback` truyền vào (ví dụ TerracottaCoverGradient) hoặc
 *   placeholder đồng bộ Terracotta–Cream kèm nút tải lại nhẹ nhàng.
 */
export const ResilientImage: React.FC<ResilientImageProps> = ({
  uri,
  assetId,
  style,
  containerStyle,
  resizeMode = 'cover',
  fallback,
  overlay,
  showRetry = false,
  compact = false,
  onRefreshUrl,
}) => {
  const [activeUri, setActiveUri] = useState<string | null | undefined>(uri);
  const [failed, setFailed] = useState(false);
  const [refreshAttempted, setRefreshAttempted] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [isRefreshingUrl, setIsRefreshingUrl] = useState(false);

  const isMountedRef = useRef(true);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearRetryTimer();
    };
  }, [clearRetryTimer]);

  useEffect(() => {
    clearRetryTimer();
    setActiveUri(uri);
    setFailed(false);
    setRefreshAttempted(false);
    setRetryCount(0);
    setReloadNonce(0);
    setIsRefreshingUrl(false);
  }, [uri, assetId, clearRetryTimer]);

  const attemptRefreshUrl = useCallback(async (): Promise<boolean> => {
    if (!onRefreshUrl && !assetId) {
      return false;
    }
    setRefreshAttempted(true);
    setIsRefreshingUrl(true);
    try {
      const nextUrl = onRefreshUrl
        ? await onRefreshUrl()
        : (await assetService.getAsset(assetId as string))?.url;
      if (!isMountedRef.current) return false;
      setIsRefreshingUrl(false);
      if (typeof nextUrl === 'string' && nextUrl.trim().length > 0) {
        setActiveUri(nextUrl.trim());
        setFailed(false);
        setReloadNonce((n) => n + 1);
        return true;
      }
      setFailed(true);
      return false;
    } catch {
      if (!isMountedRef.current) return false;
      setIsRefreshingUrl(false);
      setFailed(true);
      return false;
    }
  }, [assetId, onRefreshUrl]);

  const handleError = useCallback(() => {
    if (!isMountedRef.current) return;
    if (!refreshAttempted && (onRefreshUrl || assetId)) {
      void attemptRefreshUrl();
      return;
    }
    if (retryCount === 0 && !onRefreshUrl && !assetId) {
      clearRetryTimer();
      retryTimerRef.current = setTimeout(() => {
        if (!isMountedRef.current) return;
        setRetryCount(1);
        setReloadNonce((n) => n + 1);
      }, 700);
      return;
    }
    setFailed(true);
  }, [attemptRefreshUrl, assetId, clearRetryTimer, onRefreshUrl, refreshAttempted, retryCount]);

  const handleManualRetry = useCallback(() => {
    clearRetryTimer();
    setFailed(false);
    if (onRefreshUrl || assetId) {
      void attemptRefreshUrl();
      return;
    }
    setActiveUri(uri);
    setRetryCount(0);
    setReloadNonce((n) => n + 1);
  }, [assetId, attemptRefreshUrl, clearRetryTimer, onRefreshUrl, uri]);

  const hasCustomWrapper = Boolean(containerStyle || overlay);

  if (isRefreshingUrl) {
    const loaderStyle: StyleProp<ViewStyle> = containerStyle
      ? [styles.placeholder, containerStyle]
      : [styles.placeholder, style as StyleProp<ViewStyle>];
    return (
      <View style={loaderStyle}>
        <ActivityIndicator size="small" color={colors.primary} />
      </View>
    );
  }

  if (failed || !activeUri) {
    if (fallback !== undefined) {
      if (containerStyle) {
        return <View style={[styles.wrap, containerStyle]}>{fallback}</View>;
      }
      return <>{fallback}</>;
    }

    const placeholderStyle: StyleProp<ViewStyle> = containerStyle
      ? [styles.placeholder, containerStyle]
      : [styles.placeholder, style as StyleProp<ViewStyle>];

    if (showRetry) {
      return (
        <TouchableOpacity
          style={placeholderStyle}
          activeOpacity={0.8}
          onPress={handleManualRetry}
          accessibilityLabel="Tải lại ảnh"
        >
          <Ionicons
            name="image-outline"
            size={compact ? 18 : 24}
            color={colors.textMuted}
          />
          {!compact ? (
            <View style={styles.retryRow}>
              <Ionicons name="refresh-outline" size={12} color={colors.primaryDark} />
              <Text
                style={styles.retryText}
                numberOfLines={1}
                adjustsFontSizeToFit
                allowFontScaling={false}
              >
                Tải lại ảnh
              </Text>
            </View>
          ) : null}
        </TouchableOpacity>
      );
    }

    return (
      <View style={placeholderStyle}>
        <Ionicons
          name="image-outline"
          size={compact ? 18 : 24}
          color={colors.textMuted}
        />
      </View>
    );
  }

  const imageNode = (
    <Image
      key={reloadNonce}
      source={{ uri: activeUri }}
      style={style}
      resizeMode={resizeMode}
      onError={handleError}
    />
  );

  if (hasCustomWrapper) {
    return (
      <View style={[styles.wrap, containerStyle]}>
        {imageNode}
        {overlay}
      </View>
    );
  }

  return imageNode;
};

const styles = StyleSheet.create({
  wrap: {
    overflow: 'hidden',
  },
  placeholder: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  retryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: colors.cardBg,
    overflow: 'hidden',
  },
  retryText: {
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
    color: colors.primaryDark,
  },
});

export default ResilientImage;
