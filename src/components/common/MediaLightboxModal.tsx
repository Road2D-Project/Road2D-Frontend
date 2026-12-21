import React from 'react';
import {
  Modal,
  View,
  Text,
  Image,
  TouchableOpacity,
  StyleSheet,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { WebView as MediaWebView } from 'react-native-webview';
import { ResilientImage } from './ResilientImage';

export interface LightboxMediaAsset {
  url: string;
  assetId?: string;
  assetName?: string;
  contentType?: string;
  subtitle?: string;
}

interface MediaLightboxModalProps {
  asset: LightboxMediaAsset | null;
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
export const MediaLightboxModal = ({ asset, onClose }: MediaLightboxModalProps) => {
  const isVideo = Boolean(asset?.contentType?.startsWith('video/'));
  const isAudio = Boolean(asset?.contentType?.startsWith('audio/'));
  const safeSrc = asset?.url ? escapeHtmlAttr(asset.url) : '';

  return (
    <Modal
      visible={!!asset}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <TouchableOpacity
          style={styles.closeBtn}
          onPress={onClose}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Ionicons name="close" size={26} color="#FFFFFF" />
        </TouchableOpacity>

        {asset ? (
          isVideo ? (
            <View style={styles.videoWrap}>
              <MediaWebView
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
                source={{
                  html: `<!DOCTYPE html><html><body style="margin:0;background:#1E140F;display:flex;align-items:center;justify-content:center;height:100vh;"><audio controls autoplay style="width:92%;" src="${safeSrc}"></audio></body></html>`,
                }}
                style={styles.audioWebView}
              />
            </View>
          ) : (
            <ResilientImage
              uri={asset.url}
              assetId={asset.assetId}
              style={styles.image}
              resizeMode="contain"
              showRetry
            />
          )
        ) : null}

        {(asset?.assetName || asset?.subtitle) ? (
          <View style={styles.footer}>
            {asset?.assetName ? (
              <Text style={styles.title} numberOfLines={1}>
                {asset.assetName}
              </Text>
            ) : null}
            {asset?.subtitle ? (
              <Text style={styles.subtitle} numberOfLines={1}>
                {asset.subtitle}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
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
  closeBtn: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 52 : 36,
    right: 18,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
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
  title: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
    marginBottom: 2,
  },
  subtitle: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 12,
  },
});

export default MediaLightboxModal;
