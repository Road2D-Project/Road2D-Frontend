import React, { useState, useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { WebView as MediaWebView } from 'react-native-webview';
import { ResilientImage } from './ResilientImage';
import { saveMediaToGallery } from '../../utils/saveMedia';
import { showErrorAlert } from '../../utils/apiError';
import { colors } from '../../theme/colors';

export interface LightboxMediaAsset {
  url: string;
  assetId?: string;
  contentType?: string;
  subtitle?: string;
}

interface MediaLightboxModalProps {
  asset?: LightboxMediaAsset | null;
  assets?: LightboxMediaAsset[];
  initialIndex?: number;
  /** Render dạng overlay tuyệt đối trong Modal hiện tại để tránh lỗi lồng 2 Modal trên iOS. */
  inline?: boolean;
  allowSave?: boolean;
  onClose: () => void;
}

const escapeHtmlAttr = (raw: string): string =>
  raw
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

/**
 * Modal xem toàn màn hình Ảnh / Video / Âm thanh dùng chung cho Cộng đồng và Chat.
 */
export const MediaLightboxModal = ({
  asset,
  assets,
  initialIndex = 0,
  inline = false,
  allowSave = true,
  onClose,
}: MediaLightboxModalProps) => {
  const insets = useSafeAreaInsets();
  const gallery = assets && assets.length > 0 ? assets : asset ? [asset] : [];
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setActiveIndex(Math.max(0, Math.min(initialIndex, Math.max(0, gallery.length - 1))));
  }, [initialIndex, gallery.length]);

  useEffect(() => {
    setSavedToast(null);
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, [activeIndex, asset?.url]);

  const currentAsset = gallery[activeIndex] ?? null;
  const isVideo = Boolean(currentAsset?.contentType?.startsWith('video/'));
  const isAudio = Boolean(currentAsset?.contentType?.startsWith('audio/'));
  const safeSrc = currentAsset?.url ? escapeHtmlAttr(currentAsset.url) : '';
  const hasPrev = activeIndex > 0;
  const hasNext = activeIndex < gallery.length - 1;
  const canSave = allowSave && Boolean(currentAsset?.url) && !isAudio;

  const handleSaveCurrent = async () => {
    if (!currentAsset?.url || saving) return;
    setSaving(true);
    try {
      const result = await saveMediaToGallery({
        url: currentAsset.url,
        assetId: currentAsset.assetId,
        contentType: currentAsset.contentType,
      });
      if (result === 'saved') {
        const msg = isVideo ? 'Đã lưu video về máy' : 'Đã lưu ảnh về máy';
        setSavedToast(msg);
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        toastTimerRef.current = setTimeout(() => setSavedToast(null), 2200);
      }
    } catch (err: unknown) {
      showErrorAlert('Không thể lưu tệp', err, 'Vui lòng thử lại sau.');
    } finally {
      setSaving(false);
    }
  };

  if (gallery.length === 0) {
    return null;
  }

  const content = (
    <View style={inline ? styles.inlineOverlay : styles.overlay}>
      <View
        style={[styles.topBar, { top: Math.max(insets.top, 14) + 8 }]}
        pointerEvents="box-none"
      >
        <View style={styles.topBarLeft}>
          {canSave ? (
            <TouchableOpacity
              style={[styles.saveBtn, saving && styles.saveBtnDisabled]}
              onPress={() => void handleSaveCurrent()}
              disabled={saving}
              activeOpacity={0.82}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Lưu về máy"
            >
              {saving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons name="download-outline" size={18} color="#FFFFFF" />
              )}
              <Text
                style={styles.saveBtnText}
                numberOfLines={1}
                adjustsFontSizeToFit
                allowFontScaling={false}
              >
                {saving ? 'Đang lưu...' : 'Lưu về máy'}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {gallery.length > 1 ? (
          <View style={styles.counterPill}>
            <Text style={styles.counterText} numberOfLines={1} allowFontScaling={false}>
              {activeIndex + 1} / {gallery.length}
            </Text>
          </View>
        ) : null}

        <TouchableOpacity
          style={styles.closeBtn}
          onPress={onClose}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityLabel="Đóng"
        >
          <Ionicons name="close" size={26} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      {currentAsset ? (
        isVideo ? (
          <View style={styles.videoWrap}>
            <MediaWebView
              key={`vid_${currentAsset.assetId || activeIndex}`}
              source={{
                html: `<!DOCTYPE html><html><body style="margin:0;background:#000;display:flex;align-items:center;justify-content:center;height:100vh;"><video controls autoplay playsinline style="max-width:100%;max-height:100%;" src="${safeSrc}"></video></body></html>`,
              }}
              style={styles.webView}
              allowsInlineMediaPlayback
            />
          </View>
        ) : isAudio ? (
          <View style={styles.audioWrap}>
            <Ionicons name="musical-notes-outline" size={40} color="#FFFFFF" style={{ marginBottom: 12 }} />
            <MediaWebView
              key={`aud_${currentAsset.assetId || activeIndex}`}
              source={{
                html: `<!DOCTYPE html><html><body style="margin:0;background:#1E140F;display:flex;align-items:center;justify-content:center;height:100vh;"><audio controls autoplay style="width:92%;" src="${safeSrc}"></audio></body></html>`,
              }}
              style={styles.audioWebView}
            />
          </View>
        ) : (
          <ResilientImage
            key={`img_${currentAsset.assetId || activeIndex}`}
            uri={currentAsset.url}
            assetId={currentAsset.assetId}
            style={styles.image}
            resizeMode="contain"
            showRetry
          />
        )
      ) : null}

      {gallery.length > 1 ? (
        <View style={styles.navRow} pointerEvents="box-none">
          <TouchableOpacity
            style={[styles.navArrowBtn, !hasPrev && styles.navArrowBtnDisabled]}
            disabled={!hasPrev}
            onPress={() => hasPrev && setActiveIndex((i) => i - 1)}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityLabel="Mục trước"
          >
            <Ionicons name="chevron-back" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.navArrowBtn, !hasNext && styles.navArrowBtnDisabled]}
            disabled={!hasNext}
            onPress={() => hasNext && setActiveIndex((i) => i + 1)}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityLabel="Mục tiếp theo"
          >
            <Ionicons name="chevron-forward" size={24} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      ) : null}

      {savedToast ? (
        <View style={styles.savedToastPill}>
          <Ionicons name="checkmark-circle" size={16} color={colors.primaryDark} />
          <Text style={styles.savedToastText} numberOfLines={1} allowFontScaling={false}>
            {savedToast}
          </Text>
        </View>
      ) : null}

      {currentAsset?.subtitle ? (
        <View style={styles.footer}>
          <Text style={styles.subtitle} numberOfLines={1}>
            {currentAsset.subtitle}
          </Text>
        </View>
      ) : null}
    </View>
  );

  if (inline) {
    return content;
  }

  return (
    <Modal
      visible={gallery.length > 0}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      {content}
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.92)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  inlineOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.94)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 12,
    zIndex: 9999,
    elevation: 99,
  },
  topBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    zIndex: 10,
  },
  topBarLeft: {
    flexShrink: 1,
    minWidth: 40,
    alignItems: 'flex-start',
  },
  saveBtn: {
    height: 40,
    borderRadius: 20,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.18)',
    overflow: 'hidden',
  },
  saveBtnDisabled: {
    opacity: 0.7,
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  savedToastPill: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 88 : 68,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: colors.border,
    borderWidth: 1,
    borderColor: 'rgba(168, 90, 50, 0.28)',
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.16,
    shadowRadius: 8,
    zIndex: 20,
    elevation: 6,
  },
  savedToastText: {
    color: colors.heading,
    fontSize: 12.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    overflow: 'hidden',
  },
  image: {
    width: '96%',
    height: '72%',
  },
  videoWrap: {
    width: '96%',
    height: 320,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  webView: {
    flex: 1,
    backgroundColor: '#000',
  },
  audioWrap: {
    width: '92%',
    padding: 20,
    borderRadius: 16,
    backgroundColor: '#1E140F',
    alignItems: 'center',
    overflow: 'hidden',
  },
  audioWebView: {
    width: '100%',
    height: 76,
    backgroundColor: '#1E140F',
  },
  footer: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 40 : 24,
    left: 20,
    right: 20,
    alignItems: 'center',
  },
  counterPill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.16)',
    flexShrink: 0,
    overflow: 'hidden',
  },
  counterText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  navRow: {
    position: 'absolute',
    left: 14,
    right: 14,
    top: '48%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    zIndex: 10,
  },
  navArrowBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  navArrowBtnDisabled: {
    opacity: 0.25,
  },
  subtitle: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 12,
    lineHeight: 18,
  },
});

export default MediaLightboxModal;
