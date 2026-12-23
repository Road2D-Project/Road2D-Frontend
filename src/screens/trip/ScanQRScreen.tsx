/**
 * ScanQRScreen.tsx
 * Màn hình quét mã QR để tham gia chuyến đi (từ nút (+) trên HomeScreen).
 *
 * Tính năng:
 * - Quét trực tiếp bằng CameraView (expo-camera)
 * - Bật/tắt đèn flash
 * - Chọn ảnh chứa mã QR từ thư viện máy (expo-image-picker + scanFromURLAsync)
 * - Tự động trích xuất token/tripId và gọi tripService.joinTrip(token)
 * - Thông báo chuẩn khi quét trúng trip đã tham gia: "Bạn đã ở trong chuyến đi này rồi!"
 *   kèm nút "Xem chuyến đi" để mở trực tiếp chi tiết chuyến đi.
 */

import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  Alert,
  StatusBar,
  Dimensions,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, Feather } from '@expo/vector-icons';
import { CameraView, useCameraPermissions, scanFromURLAsync } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { ScanQRScreenNavigationProp, ScanQRRouteProp } from '../../types/navigation';
import tripService from '../../services/api/tripService';
import { useTripStore } from '../../store/useTripStore';
import { LoadingScreen } from '../../components/common/LoadingScreen';
import { getTripErrorMessage } from '../../utils/tripError';
import { copyOrShareErrorReport } from '../../utils/apiError';
import { colors } from '../../theme/colors';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const SCAN_BOX_SIZE = Math.min(SCREEN_WIDTH * 0.72, 280);
const SCAN_MASK = 'rgba(0, 0, 0, 0.62)';

/** Trích xuất token và tripId từ chuỗi QR (hỗ trợ JSON, URL deep link, hoặc raw UUID) */
function parseQRData(raw: string): { token: string; tripId?: string } {
  const str = raw.trim();
  // 1. Dạng JSON: {"token": "...", "tripId": "..."}
  if (str.startsWith('{') && str.endsWith('}')) {
    try {
      const parsed = JSON.parse(str);
      if (parsed.token) {
        return { token: String(parsed.token).trim(), tripId: parsed.tripId ? String(parsed.tripId) : undefined };
      }
    } catch {
      // Bỏ qua nếu parse JSON lỗi
    }
  }

  // 2. Dạng URL: road2d://join/<token>?tripId=... hoặc https://road2d.app/join/<token>?tripId=...
  if (str.includes('join/')) {
    const afterJoin = str.split('join/')[1];
    const [tokenPart, queryPart] = afterJoin.split('?');
    const token = tokenPart.replace(/\/+$/, '').trim();
    let tripId: string | undefined;
    if (queryPart) {
      const match = queryPart.match(/tripId=([a-zA-Z0-9-]+)/);
      if (match) {
        tripId = match[1];
      }
    }
    return { token, tripId };
  }

  // 3. Chuỗi token raw (UUID hoặc invite code)
  return { token: str };
}

const ScanQRScreen = () => {
  const navigation = useNavigation<ScanQRScreenNavigationProp>();
  const route = useRoute<ScanQRRouteProp>();
  const [permission, requestPermission] = useCameraPermissions();

  const [torch, setTorch] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [scanned, setScanned] = useState(false);
  const isProcessingRef = useRef(false);
  const lastHandledTokenRef = useRef<string | null>(null);

  // Modal trạng thái: Đã ở trong chuyến đi
  const [alreadyMemberModal, setAlreadyMemberModal] = useState<{
    visible: boolean;
    tripId?: string;
  }>({ visible: false });

  // Modal trạng thái: Tham gia thành công
  const [successModal, setSuccessModal] = useState<{
    visible: boolean;
    tripId?: string;
    tripName?: string;
    isPending?: boolean;
  }>({ visible: false });

  /** Xử lý mã QR / token tham gia chuyến đi (từ camera, ảnh hoặc deep link) */
  const handleJoinByToken = useCallback(async (rawCode: string) => {
    if (!rawCode || isProcessingRef.current) return;
    isProcessingRef.current = true;
    setIsProcessing(true);
    setScanned(true);

    const { token, tripId } = parseQRData(rawCode);

    if (!token) {
      isProcessingRef.current = false;
      setIsProcessing(false);
      Alert.alert(
        'Mã không hợp lệ',
        'Nội dung mã QR không đúng định dạng của Road2D.',
        [{ text: 'Quét lại', onPress: () => { setScanned(false); } }]
      );
      return;
    }

    try {
      const joinedTrip = await tripService.joinTrip(token);
      await useTripStore.getState().fetchTrips().catch(() => {});
      const targetTripId = joinedTrip.id || tripId;
      const isPending =
        joinedTrip.isPendingJoinRequest ||
        (joinedTrip as any)?.membershipStatus === 'pending' ||
        (joinedTrip as any)?.status === 'pending';

      setSuccessModal({
        visible: true,
        tripId: targetTripId,
        tripName: joinedTrip.name,
        isPending,
      });
    } catch (err: any) {
      const status = err?.response?.status;
      const errorMsg = String(err?.response?.data?.message || err?.response?.data?.error || err?.message || '');

      // Trường hợp: Đã là thành viên của chuyến đi (409 Conflict)
      if (status === 409 || errorMsg.includes('already a trip member')) {
        let matchedTripId = tripId || (err as any)?.existingTrip?.id;

        // Nếu chưa có tripId, thử tra danh sách chuyến đi hiện có của user
        if (!matchedTripId) {
          try {
            const myTrips = await tripService.getTrips();
            const found = myTrips.find((t) => t.id === token || t.inviteCode === token);
            if (found) {
              matchedTripId = found.id;
            }
          } catch {
            // Bỏ qua lỗi phụ
          }
        }

        setAlreadyMemberModal({
          visible: true,
          tripId: matchedTripId,
        });
      } else if (status === 404 || errorMsg.includes('not found')) {
        const msg = getTripErrorMessage(
          err,
          'Mã mời không tồn tại hoặc đã bị huỷ bỏ bởi Trưởng đoàn.'
        );
        Alert.alert(
          'Không tìm thấy chuyến đi',
          msg,
          [
            {
              text: 'Sao chép / Gửi lỗi',
              onPress: () => {
                setScanned(false);
                void copyOrShareErrorReport('Không tìm thấy chuyến đi', msg);
              },
            },
            { text: 'Quét lại', onPress: () => { setScanned(false); } },
          ]
        );
      } else {
        const msg = getTripErrorMessage(
          err,
          'Đã có lỗi xảy ra khi tham gia chuyến đi. Vui lòng thử lại sau.'
        );
        Alert.alert(
          'Không thể tham gia',
          msg,
          [
            {
              text: 'Sao chép / Gửi lỗi',
              onPress: () => {
                setScanned(false);
                void copyOrShareErrorReport('Không thể tham gia chuyến đi', msg);
              },
            },
            { text: 'Thử lại', onPress: () => { setScanned(false); } },
          ]
        );
      }
    } finally {
      isProcessingRef.current = false;
      setIsProcessing(false);
    }
  }, []);

  // Tự động xử lý token khi mở qua deep link road2d://join/:initialToken
  useEffect(() => {
    const initialToken = route.params?.initialToken?.trim();
    if (initialToken && lastHandledTokenRef.current !== initialToken) {
      lastHandledTokenRef.current = initialToken;
      handleJoinByToken(initialToken);
    }
  }, [route.params?.initialToken, handleJoinByToken]);

  /** Callback từ CameraView */
  const onBarcodeScanned = (result: { data?: string }) => {
    if (scanned || isProcessingRef.current || !result.data) return;
    handleJoinByToken(result.data);
  };

  /** Chọn ảnh từ máy và quét QR qua scanFromURLAsync */
  const handlePickImage = async () => {
    setScanned(true);
    try {
      const pickerResult = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 1,
      });

      if (pickerResult.canceled || !pickerResult.assets?.[0]?.uri) {
        setScanned(false);
        return;
      }

      const imageUri = pickerResult.assets[0].uri;
      setIsProcessing(true);

      const scanResults = await scanFromURLAsync(imageUri, ['qr']);
      if (scanResults && scanResults.length > 0 && scanResults[0].data) {
        await handleJoinByToken(scanResults[0].data);
      } else {
        setIsProcessing(false);
        setScanned(false);
        Alert.alert(
          'Không tìm thấy mã QR',
          'Không phát hiện mã QR nào trong hình ảnh đã chọn. Vui lòng thử lại với ảnh rõ nét hơn.',
          [{ text: 'Đồng ý' }]
        );
      }
    } catch (err: unknown) {
      setIsProcessing(false);
      setScanned(false);
      const msg = getTripErrorMessage(
        err,
        'Không thể đọc hình ảnh đã chọn. Vui lòng thử lại.'
      );
      Alert.alert('Lỗi đọc ảnh', msg, [
        {
          text: 'Sao chép / Gửi lỗi',
          onPress: () => {
            void copyOrShareErrorReport('Lỗi đọc ảnh QR', msg);
          },
        },
        { text: 'Đóng', style: 'cancel' },
      ]);
    }
  };

  return (
    <View style={styles.root}>
      {!permission ? (
        <SafeAreaView style={styles.permissionContainer} edges={['top', 'bottom']}>
          <StatusBar barStyle="dark-content" />
          <LoadingScreen message="Đang kiểm tra quyền máy ảnh..." />
        </SafeAreaView>
      ) : !permission.granted ? (
        <SafeAreaView style={styles.permissionContainer} edges={['top', 'bottom']}>
          <StatusBar barStyle="dark-content" />
          {/* Header */}
          <View style={styles.topHeader}>
            <TouchableOpacity style={styles.headerBackBtn} onPress={() => navigation.goBack()}>
              <Ionicons name="arrow-back" size={24} color={colors.heading} />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Quét mã QR</Text>
            <View style={{ width: 40 }} />
          </View>

          <View style={styles.permissionCard}>
            <View style={styles.permissionIconCircle}>
              <Ionicons name="camera-outline" size={52} color={colors.primary} />
            </View>
            <Text style={styles.permissionTitle}>Cần quyền truy cập Máy ảnh</Text>
            <Text style={styles.permissionDesc}>
              Road2D cần quyền sử dụng máy ảnh để quét mã QR và kết nối bạn vào các chuyến đi cùng bạn bè.
            </Text>

            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={requestPermission}
              activeOpacity={0.85}
            >
              <Ionicons name="camera" size={18} color="#FFF" style={{ marginRight: 8 }} />
              <Text style={styles.primaryBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                Cấp quyền máy ảnh
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.secondaryBtn}
              onPress={handlePickImage}
              disabled={isProcessing}
              activeOpacity={0.85}
            >
              <Ionicons name="images-outline" size={18} color={colors.primary} style={{ marginRight: 8 }} />
              <Text style={styles.secondaryBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                Tải ảnh từ thư viện
              </Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      ) : (
        <View style={styles.container}>
          <StatusBar barStyle="light-content" />

          {/* Camera Fullscreen */}
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            enableTorch={torch}
            barcodeScannerSettings={{
              barcodeTypes: ['qr'],
            }}
            onBarcodeScanned={scanned ? undefined : onBarcodeScanned}
          />

          {/* Mask tối màu xung quanh khung quét */}
          <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
            {/* Vùng tối phía trên */}
            <View style={[styles.maskTop, { height: (SCREEN_HEIGHT - SCAN_BOX_SIZE) / 2 - 40 }]} />

            {/* Dải giữa chứa khung quét */}
            <View style={[styles.maskCenterRow, { height: SCAN_BOX_SIZE }]}>
              <View style={[styles.maskSide, { width: (SCREEN_WIDTH - SCAN_BOX_SIZE) / 2 }]} />

              {/* Khung ngắm quét QR */}
              <View style={[styles.scanBox, { width: SCAN_BOX_SIZE, height: SCAN_BOX_SIZE }]}>
                {/* 4 góc bo của khung */}
                <View style={[styles.corner, styles.cornerTL]} />
                <View style={[styles.corner, styles.cornerTR]} />
                <View style={[styles.corner, styles.cornerBL]} />
                <View style={[styles.corner, styles.cornerBR]} />
              </View>

              <View style={[styles.maskSide, { width: (SCREEN_WIDTH - SCAN_BOX_SIZE) / 2 }]} />
            </View>

            {/* Vùng tối phía dưới */}
            <View style={styles.maskBottom}>
              <Text style={styles.scanInstruction}>
                Căn chỉnh mã QR chuyến đi vào giữa khung hình
              </Text>

              {/* Nút chọn ảnh từ thư viện */}
              <TouchableOpacity
                style={styles.galleryBtn}
                onPress={handlePickImage}
                disabled={isProcessing}
                activeOpacity={0.8}
              >
                <Ionicons name="images-outline" size={20} color="#FFF" style={{ marginRight: 8 }} />
                <Text style={styles.galleryBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                  Chọn ảnh từ máy
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Top Bar Header */}
          <SafeAreaView style={styles.headerBar} edges={['top']}>
            <TouchableOpacity
              style={styles.headerCircleBtn}
              onPress={() => navigation.goBack()}
              activeOpacity={0.8}
            >
              <Ionicons name="arrow-back" size={22} color="#FFF" />
            </TouchableOpacity>

            <Text style={styles.headerBarTitle}>Quét mã QR</Text>

            <TouchableOpacity
              style={[styles.headerCircleBtn, torch && styles.headerCircleBtnActive]}
              onPress={() => setTorch((t) => !t)}
              activeOpacity={0.8}
            >
              <Ionicons name={torch ? 'flash' : 'flash-off'} size={20} color="#FFF" />
            </TouchableOpacity>
          </SafeAreaView>
        </View>
      )}

      {/* Loading Overlay khi đang xử lý API */}
      {isProcessing && (
        <View style={styles.processingOverlay}>
          <View style={styles.processingCard}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={styles.processingText}>Đang kiểm tra chuyến đi...</Text>
          </View>
        </View>
      )}

      {/* ── Modal 1: Đã ở trong chuyến đi này rồi ──────────────────────────── */}
      <Modal
        visible={alreadyMemberModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setAlreadyMemberModal({ visible: false });
          setScanned(false);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalBox}>
            <View style={styles.modalIconCircleNotice}>
              <Ionicons name="information-circle" size={46} color={colors.primary} />
            </View>

            <Text style={styles.modalTitle}>Đã ở trong chuyến đi</Text>
            <Text style={styles.modalMessage}>
              Bạn đã ở trong chuyến đi này rồi.
            </Text>

            <View style={styles.modalButtonColumn}>
              {alreadyMemberModal.tripId ? (
                <TouchableOpacity
                  style={styles.modalPrimaryBtn}
                  onPress={() => {
                    const id = alreadyMemberModal.tripId!;
                    setAlreadyMemberModal({ visible: false });
                    navigation.replace('TripDetails', { tripId: id });
                  }}
                  activeOpacity={0.85}
                >
                  <Text style={styles.modalPrimaryBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                    Xem chuyến đi
                  </Text>
                  <Feather name="arrow-right" size={16} color="#FFF" style={{ marginLeft: 6 }} />
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={styles.modalPrimaryBtn}
                  onPress={() => {
                    setAlreadyMemberModal({ visible: false });
                    navigation.navigate('Home');
                  }}
                  activeOpacity={0.85}
                >
                  <Text style={styles.modalPrimaryBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                    Về trang chủ
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={styles.modalSecondaryBtn}
                onPress={() => {
                  setAlreadyMemberModal({ visible: false });
                  setScanned(false);
                }}
                activeOpacity={0.7}
              >
                <Text style={styles.modalSecondaryBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                  Quét mã khác
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── Modal 2: Tham gia thành công ─────────────────────────────────── */}
      <Modal
        visible={successModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setSuccessModal({ visible: false });
          navigation.navigate('Home');
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalBox}>
            <View style={styles.modalIconCircleSuccess}>
              <Ionicons name="checkmark-circle" size={46} color={colors.success} />
            </View>

            <Text style={styles.modalTitle}>
              {successModal.isPending ? 'Đã gửi yêu cầu' : 'Tham gia thành công'}
            </Text>

            <Text style={styles.modalMessage}>
              {successModal.isPending
                ? 'Yêu cầu tham gia đã gửi đến Trưởng đoàn. Bạn sẽ nhận thông báo khi được duyệt.'
                : `Bạn đã tham gia chuyến đi "${successModal.tripName || 'Road2D'}" thành công.`}
            </Text>

            <View style={styles.modalButtonColumn}>
              {successModal.tripId && !successModal.isPending ? (
                <TouchableOpacity
                  style={styles.modalPrimaryBtn}
                  onPress={() => {
                    const id = successModal.tripId!;
                    setSuccessModal({ visible: false });
                    navigation.replace('TripDetails', { tripId: id });
                  }}
                  activeOpacity={0.85}
                >
                  <Text style={styles.modalPrimaryBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                    Xem chi tiết chuyến đi
                  </Text>
                </TouchableOpacity>
              ) : null}

              <TouchableOpacity
                style={successModal.isPending ? styles.modalPrimaryBtn : styles.modalSecondaryBtn}
                onPress={() => {
                  setSuccessModal({ visible: false });
                  navigation.navigate('Home');
                }}
                activeOpacity={0.7}
              >
                <Text
                  style={
                    successModal.isPending
                      ? styles.modalPrimaryBtnText
                      : styles.modalSecondaryBtnText
                  }
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  allowFontScaling={false}
                >
                  Về trang chủ
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

export default ScanQRScreen;

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  container: {
    flex: 1,
    backgroundColor: '#000',
  },

  // ── Header Bar ──
  headerBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 12,
    zIndex: 10,
  },
  headerBarTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFF',
  },
  headerCircleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCircleBtnActive: {
    backgroundColor: colors.primary,
  },

  // ── Viewfinder Mask ──
  maskTop: {
    width: '100%',
    minHeight: 110,
    backgroundColor: SCAN_MASK,
  },
  maskCenterRow: {
    flexDirection: 'row',
    width: '100%',
  },
  maskSide: {
    backgroundColor: SCAN_MASK,
  },
  maskBottom: {
    flex: 1,
    backgroundColor: SCAN_MASK,
    alignItems: 'center',
    paddingTop: 24,
    paddingHorizontal: 24,
  },

  scanBox: {
    position: 'relative',
    backgroundColor: 'transparent',
  },
  corner: {
    position: 'absolute',
    width: 26,
    height: 26,
    borderColor: colors.primary,
  },
  cornerTL: {
    top: 0,
    left: 0,
    borderTopWidth: 4,
    borderLeftWidth: 4,
    borderTopLeftRadius: 6,
  },
  cornerTR: {
    top: 0,
    right: 0,
    borderTopWidth: 4,
    borderRightWidth: 4,
    borderTopRightRadius: 6,
  },
  cornerBL: {
    bottom: 0,
    left: 0,
    borderBottomWidth: 4,
    borderLeftWidth: 4,
    borderBottomLeftRadius: 6,
  },
  cornerBR: {
    bottom: 0,
    right: 0,
    borderBottomWidth: 4,
    borderRightWidth: 4,
    borderBottomRightRadius: 6,
  },

  scanInstruction: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.surface,
    textAlign: 'center',
    marginBottom: 32,
    fontWeight: '500',
  },
  galleryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.4)',
  },
  galleryBtnText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '600',
  },

  // ── Processing Overlay ──
  processingOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 20,
  },
  processingCard: {
    backgroundColor: colors.card,
    paddingVertical: 24,
    paddingHorizontal: 32,
    borderRadius: 18,
    alignItems: 'center',
    overflow: 'hidden',
  },
  processingText: {
    marginTop: 14,
    fontSize: 15,
    fontWeight: '600',
    color: colors.heading,
  },

  // ── Permission State ──
  permissionContainer: {
    flex: 1,
    backgroundColor: colors.background,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerBackBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.heading,
  },
  permissionCard: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  permissionIconCircle: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: '#F7EFE9',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  permissionTitle: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '700',
    color: colors.heading,
    textAlign: 'center',
    marginBottom: 10,
  },
  permissionDesc: {
    fontSize: 14.5,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 28,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    width: '100%',
    paddingVertical: 14,
    borderRadius: 14,
    marginBottom: 12,
  },
  primaryBtnText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderWidth: 1.5,
    borderColor: colors.primary,
    width: '100%',
    paddingVertical: 13,
    borderRadius: 14,
  },
  secondaryBtnText: {
    color: colors.primary,
    fontSize: 16,
    fontWeight: '700',
  },

  // ── Modals ──
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  modalBox: {
    backgroundColor: colors.card,
    borderRadius: 22,
    paddingVertical: 28,
    paddingHorizontal: 24,
    alignItems: 'center',
    width: '100%',
    maxWidth: 340,
    overflow: 'hidden',
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.15,
        shadowRadius: 10,
      },
      android: {
        elevation: 6,
      },
    }),
  },
  modalIconCircleNotice: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#FDF1E8',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  modalIconCircleSuccess: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: '#E8F5E9',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: colors.heading,
    textAlign: 'center',
    marginBottom: 8,
  },
  modalMessage: {
    fontSize: 15,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 24,
  },
  modalButtonColumn: {
    width: '100%',
    gap: 10,
  },
  modalPrimaryBtn: {
    flexDirection: 'row',
    backgroundColor: colors.primary,
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  modalPrimaryBtnText: {
    color: '#FFF',
    fontSize: 15.5,
    fontWeight: '700',
  },
  modalSecondaryBtn: {
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F5ECE3',
    width: '100%',
  },
  modalSecondaryBtnText: {
    color: colors.heading,
    fontSize: 15,
    fontWeight: '600',
  },
});
