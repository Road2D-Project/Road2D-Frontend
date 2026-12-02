import React, { useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  TouchableOpacity,
  Alert,
  StatusBar,
  Platform,
  Modal,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import type { ProfileScreenNavigationProp } from '../../types/navigation';
import { useAuthStore } from '../../store/useAuthStore';
import { useTripStore } from '../../store/useTripStore';
import authService from '../../services/api/authService';
import friendService from '../../services/api/friendService';
import groupService from '../../services/api/groupService';
import tokenStorage from '../../services/storage/tokenStorage';

const C = {
  primary: '#CD8554',
  primaryDark: '#A85A32',
  heading: '#5D3A29',
  text: '#3E2723',
  sub: '#6D4C41',
  bg: '#FDFBF7',
  card: '#FFFFFF',
  border: '#E8D0BC',
  error: '#E53935',
};

const DEFAULT_COVER = 'https://images.unsplash.com/photo-1469854523086-cc02fe5d8800?q=80&w=800';
const DEFAULT_AVATAR = 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?q=80&w=200';

const ProfileScreen = () => {
  const navigation = useNavigation<ProfileScreenNavigationProp>();

  const user = useAuthStore((s) => s.user);
  const updateUser = useAuthStore((s) => s.updateUser);
  const trips = useTripStore((s) => s.trips);
  const fetchTrips = useTripStore((s) => s.fetchTrips);

  const [friendsCount, setFriendsCount] = useState<number>(0);
  const [groupsCount, setGroupsCount] = useState<number>(0);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  // Edit Profile Modal
  const [showEditModal, setShowEditModal] = useState(false);
  const [editNickname, setEditNickname] = useState(user?.nickname || user?.name || '');
  const [editBio, setEditBio] = useState(user?.bio || 'Đam mê xê dịch · Cùng nhau trên mọi chặng đường');
  const [editVehicle, setEditVehicle] = useState(user?.vehicle || 'Honda Winner X 150cc');
  const [editVehicleId, setEditVehicleId] = useState(user?.vehicleId || 'Biển 30A-456.78');

  // SOS Emergency Contacts Modal
  const [showSosModal, setShowSosModal] = useState(false);
  const [sosContacts, setSosContacts] = useState([
    { id: '1', name: 'Cứu hộ giao thông 24/7', phone: '115' },
    { id: '2', name: 'Trưởng đoàn / Đội hỗ trợ kỹ thuật', phone: '0901234567' },
  ]);
  const [newSosName, setNewSosName] = useState('');
  const [newSosPhone, setNewSosPhone] = useState('');

  // Sync user from Backend `/auth/user/me` & friends count
  useFocusEffect(
    useCallback(() => {
      let isMounted = true;
      fetchTrips();

      authService
        .getMe()
        .then((me) => {
          if (!isMounted) return;
          updateUser({
            id: me.id,
            username: me.username,
            name: user?.nickname || me.username,
            email: me.email,
            numberPhone: me.numberPhone,
            phone: me.numberPhone || user?.phone,
            avatar: me.avatarUrl || user?.avatar || DEFAULT_AVATAR,
            avatarUrl: me.avatarUrl,
          });
        })
        .catch(() => { });

      friendService
        .getFriends()
        .then((res) => {
          if (!isMounted) return;
          setFriendsCount(res.count ?? res.friends.length);
        })
        .catch(() => { });

      groupService
        .listMyGroups()
        .then((groups) => {
          if (!isMounted) return;
          setGroupsCount(groups.length);
        })
        .catch(() => { });

      return () => {
        isMounted = false;
      };
    }, [fetchTrips])
  );

  // Thống kê thực tế từ danh sách chuyến đi
  const totalKm = useMemo(() => {
    return Math.round(trips.reduce((acc, t) => acc + (t.distanceKm || 0), 0));
  }, [trips]);

  const recentTrips = useMemo(() => {
    return trips.slice(0, 6);
  }, [trips]);

  const displayName = user?.nickname || user?.name || user?.username || 'Phượt Thủ Road2D';
  const displayUsername = user?.username ? `@${user.username}` : '@road2d_rider';
  const displayBio = user?.bio || 'Đam mê xê dịch · Cùng nhau trên mọi chặng đường';
  const displayVehicle = user?.vehicle || 'Honda Winner X 150cc';
  const displayVehicleId = user?.vehicleId || (user?.email ? `Email: ${user.email}` : 'Biển 30A-456.78');
  const displayAvatar =
    user?.avatarUrl ||
    user?.avatar ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=CD8554&color=fff`;

  // Upload Avatar thật lên Backend Object Storage
  const handlePickAndUploadAvatar = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });
      if (result.canceled || !result.assets?.[0]?.uri) return;
      const asset = result.assets[0];

      setUploadingAvatar(true);
      const uploadedUrl = await authService.uploadAvatarFromUri(
        asset.uri,
        asset.mimeType || 'image/jpeg'
      );
      updateUser({ avatar: uploadedUrl, avatarUrl: uploadedUrl });
      Alert.alert('Thành công', 'Ảnh đại diện của bạn đã được cập nhật!');
    } catch (err: any) {
      // Fallback local URI nếu Object Storage chưa bật
      Alert.alert(
        'Thông báo',
        err?.response?.data?.message || 'Không thể tải ảnh lên máy chủ lúc này.'
      );
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleDeleteAvatar = async () => {
    try {
      setUploadingAvatar(true);
      await authService.deleteAvatar();
      const fallback = `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=CD8554&color=fff`;
      updateUser({ avatar: fallback, avatarUrl: undefined });
      Alert.alert('Đã xoá', 'Đã gỡ ảnh đại diện hiện tại.');
    } catch (err: any) {
      Alert.alert('Lỗi', err?.response?.data?.message || 'Không thể xoá ảnh đại diện.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleSaveProfile = () => {
    updateUser({
      nickname: editNickname.trim() || displayName,
      name: editNickname.trim() || displayName,
      bio: editBio.trim(),
      vehicle: editVehicle.trim(),
      vehicleId: editVehicleId.trim(),
    });
    setShowEditModal(false);
  };

  const handleAddSosContact = () => {
    if (!newSosName.trim() || !newSosPhone.trim()) return;
    setSosContacts((prev) => [
      ...prev,
      { id: String(Date.now()), name: newSosName.trim(), phone: newSosPhone.trim() },
    ]);
    setNewSosName('');
    setNewSosPhone('');
  };

  // Đăng xuất chuẩn: Thu hồi RefreshToken trên Backend trước khi xoá token ở máy
  const handleLogout = async () => {
    try {
      const refreshToken = await tokenStorage.getRefreshToken();
      if (refreshToken) {
        await authService.logout(refreshToken).catch(() => { });
      }
    } finally {
      await tokenStorage.clearTokens();
      useAuthStore.getState().logout();
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />
      <ScrollView showsVerticalScrollIndicator={false} bounces={false}>
        {/* Cover Photo */}
        <View style={styles.coverContainer}>
          <Image source={{ uri: DEFAULT_COVER }} style={styles.coverImage} />
          <View style={styles.coverGradient} />
          <TouchableOpacity
            style={styles.settingsOverlay}
            onPress={() => {
              setEditNickname(user?.nickname || user?.name || '');
              setEditBio(displayBio);
              setEditVehicle(displayVehicle);
              setEditVehicleId(displayVehicleId);
              setShowEditModal(true);
            }}
          >
            <Ionicons name="settings-outline" size={22} color="#FFFFFF" />
          </TouchableOpacity>
        </View>

        <View style={styles.body}>
          {/* Avatar + Name */}
          <View style={styles.avatarRow}>
            <TouchableOpacity
              style={styles.avatarContainer}
              onPress={handlePickAndUploadAvatar}
              activeOpacity={0.85}
            >
              <Image source={{ uri: displayAvatar }} style={styles.avatar} />
              <View style={styles.levelBadge}>
                {uploadingAvatar ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Ionicons name="camera" size={11} color="#FFFFFF" />
                )}
              </View>
            </TouchableOpacity>
            <View style={styles.nameBlock}>
              <Text style={styles.name}>{displayName}</Text>
              <Text style={styles.username}>
                {displayUsername}
                {user?.email ? ` · ${user.email}` : ''}
              </Text>
            </View>
          </View>

          <Text style={styles.bio}>{displayBio}</Text>

          {/* Stats */}
          <View style={styles.statsRow}>
            <TouchableOpacity
              style={styles.statItem}
              onPress={() => navigation.navigate('AllUpcomingTrips')}
            >
              <Text style={styles.statValue}>{trips.length}</Text>
              <Text style={styles.statLabel}>Chuyến đi</Text>
            </TouchableOpacity>
            <View style={styles.statDivider} />
            <TouchableOpacity
              style={styles.statItem}
              onPress={() => navigation.navigate('TripHistory', { initialTab: 'completed' })}
            >
              <Text style={styles.statValue}>{totalKm.toLocaleString()}</Text>
              <Text style={styles.statLabel}>Km đã đi</Text>
            </TouchableOpacity>
            <View style={styles.statDivider} />
            <TouchableOpacity
              style={styles.statItem}
              onPress={() => navigation.navigate('Groups')}
            >
              <Text style={styles.statValue}>{groupsCount}</Text>
              <Text style={styles.statLabel}>Hội nhóm</Text>
            </TouchableOpacity>
            <View style={styles.statDivider} />
            <TouchableOpacity
              style={styles.statItem}
              onPress={() => navigation.navigate('Friends')}
            >
              <Text style={styles.statValue}>{friendsCount}</Text>
              <Text style={styles.statLabel}>Bạn bè</Text>
            </TouchableOpacity>
          </View>

          {/* Action buttons */}
          <View style={styles.actionsRow}>
            <TouchableOpacity
              style={styles.editBtn}
              onPress={() => {
                setEditNickname(user?.nickname || user?.name || '');
                setEditBio(displayBio);
                setEditVehicle(displayVehicle);
                setEditVehicleId(displayVehicleId);
                setShowEditModal(true);
              }}
            >
              <Ionicons name="pencil-outline" size={16} color="#FFFFFF" />
              <Text style={styles.editBtnText}>Chỉnh sửa hồ sơ</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.followBtn}
              onPress={() => navigation.navigate('Friends', { initialTab: 'search' })}
            >
              <Ionicons name="person-add-outline" size={15} color={C.primary} />
              <Text style={styles.followBtnText}>Tìm bạn bè</Text>
            </TouchableOpacity>
          </View>

          {/* Vehicle */}
          <View style={styles.vehicleCard}>
            <View style={styles.vehicleIconWrap}>
              <MaterialCommunityIcons name="motorbike" size={22} color={C.primary} />
            </View>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={styles.vehicleName}>{displayVehicle}</Text>
              <Text style={styles.vehicleId}>{displayVehicleId}</Text>
            </View>
            <TouchableOpacity
              onPress={() => {
                setEditNickname(user?.nickname || user?.name || '');
                setEditBio(displayBio);
                setEditVehicle(displayVehicle);
                setEditVehicleId(displayVehicleId);
                setShowEditModal(true);
              }}
            >
              <Text style={styles.changeVehicle}>Đổi xe</Text>
            </TouchableOpacity>
          </View>

          {/* Recent trips */}
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Chuyến đi của bạn</Text>
              <TouchableOpacity onPress={() => navigation.navigate('AllUpcomingTrips')}>
                <Text style={styles.seeAll}>Xem tất cả</Text>
              </TouchableOpacity>
            </View>
            {recentTrips.length === 0 ? (
              <Text style={{ fontSize: 13, color: C.sub }}>
                Bạn chưa tham gia chuyến đi nào. Hãy tạo chuyến đi mới!
              </Text>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {recentTrips.map((trip) => (
                  <TouchableOpacity
                    key={trip.id}
                    style={styles.tripCard}
                    onPress={() => navigation.navigate('TripDetails', { tripId: trip.id })}
                  >
                    <Image
                      source={{
                        uri:
                          trip.coverImage ||
                          'https://images.unsplash.com/photo-1596704153831-fbf22d4f58c7?q=80&w=200',
                      }}
                      style={styles.tripImage}
                    />
                    <Text style={styles.tripName} numberOfLines={1}>
                      {trip.name}
                    </Text>
                    <Text style={styles.tripKm}>
                      {trip.distanceKm > 0 ? `${trip.distanceKm} km` : 'Chưa tính lộ trình'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </View>

          {/* Menu */}
          <View style={styles.menuContainer}>
            <Text style={styles.menuTitle}>Tài khoản & Cộng đồng</Text>

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('Friends')}
            >
              <View style={styles.menuItemLeft}>
                <View style={styles.menuIconWrap}>
                  <Ionicons name="people-outline" size={20} color={C.primary} />
                </View>
                <Text style={styles.menuText}>Danh sách bạn bè & Lời mời</Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={C.border} />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('Groups')}
            >
              <View style={styles.menuItemLeft}>
                <View style={styles.menuIconWrap}>
                  <Ionicons name="people-circle-outline" size={20} color={C.primary} />
                </View>
                <Text style={styles.menuText}>Hội nhóm phượt của tôi</Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={C.border} />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('TripHistory', { initialTab: 'completed' })}
            >
              <View style={styles.menuItemLeft}>
                <View style={styles.menuIconWrap}>
                  <Ionicons name="bookmark-outline" size={20} color={C.primary} />
                </View>
                <Text style={styles.menuText}>Lịch sử & Cung đường đã lưu</Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={C.border} />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => navigation.navigate('Notification')}
            >
              <View style={styles.menuItemLeft}>
                <View style={styles.menuIconWrap}>
                  <Ionicons name="notifications-outline" size={20} color={C.primary} />
                </View>
                <Text style={styles.menuText}>Thông báo & Lời mời chuyến đi</Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={C.border} />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => setShowSosModal(true)}
            >
              <View style={styles.menuItemLeft}>
                <View style={styles.menuIconWrap}>
                  <Ionicons name="shield-checkmark-outline" size={20} color={C.primary} />
                </View>
                <Text style={styles.menuText}>Danh bạ khẩn cấp SOS</Text>
              </View>
              <Ionicons name="chevron-forward" size={17} color={C.border} />
            </TouchableOpacity>

            {/* Logout */}
            <TouchableOpacity
              style={[styles.menuItem, { borderBottomWidth: 0 }]}
              onPress={() =>
                Alert.alert('Đăng xuất', 'Bạn có chắc chắn muốn đăng xuất không?', [
                  { text: 'Huỷ', style: 'cancel' },
                  { text: 'Đăng xuất', style: 'destructive', onPress: handleLogout },
                ])
              }
            >
              <View style={styles.menuItemLeft}>
                <View style={[styles.menuIconWrap, { backgroundColor: '#FDECEA' }]}>
                  <Ionicons name="log-out-outline" size={20} color={C.error} />
                </View>
                <Text style={[styles.menuText, { color: C.error }]}>Đăng xuất</Text>
              </View>
            </TouchableOpacity>
          </View>

          <View style={{ height: 40 }} />
        </View>
      </ScrollView>

      {/* Modal Chỉnh sửa Hồ sơ & Phương tiện & Ảnh đại diện */}
      <Modal
        visible={showEditModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowEditModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Chỉnh sửa hồ sơ</Text>
              <TouchableOpacity onPress={() => setShowEditModal(false)}>
                <Ionicons name="close" size={24} color={C.sub} />
              </TouchableOpacity>
            </View>

            <View style={styles.modalAvatarRow}>
              <Image source={{ uri: displayAvatar }} style={styles.modalAvatar} />
              <View style={{ flex: 1, gap: 8 }}>
                <TouchableOpacity
                  style={styles.avatarActionBtn}
                  onPress={handlePickAndUploadAvatar}
                  disabled={uploadingAvatar}
                >
                  <Ionicons name="image-outline" size={16} color="#FFF" />
                  <Text style={styles.avatarActionText}>
                    {uploadingAvatar ? 'Đang tải ảnh...' : 'Tải ảnh đại diện mới'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.avatarDeleteBtn}
                  onPress={handleDeleteAvatar}
                  disabled={uploadingAvatar}
                >
                  <Text style={styles.avatarDeleteText}>Gỡ ảnh hiện tại</Text>
                </TouchableOpacity>
              </View>
            </View>

            <Text style={styles.fieldLabel}>Tên hiển thị / Biệt danh</Text>
            <TextInput
              style={styles.input}
              value={editNickname}
              onChangeText={setEditNickname}
              placeholder="Nhập tên hiển thị"
              placeholderTextColor="#A0938C"
            />

            <Text style={styles.fieldLabel}>Giới thiệu bản thân</Text>
            <TextInput
              style={styles.input}
              value={editBio}
              onChangeText={setEditBio}
              placeholder="Sở thích, cung đường yêu thích..."
              placeholderTextColor="#A0938C"
            />

            <Text style={styles.fieldLabel}>Phương tiện di chuyển</Text>
            <TextInput
              style={styles.input}
              value={editVehicle}
              onChangeText={setEditVehicle}
              placeholder="VD: Honda Winner X 150cc"
              placeholderTextColor="#A0938C"
            />

            <Text style={styles.fieldLabel}>Biển số / Ghi chú xe</Text>
            <TextInput
              style={styles.input}
              value={editVehicleId}
              onChangeText={setEditVehicleId}
              placeholder="VD: Biển 30A-456.78"
              placeholderTextColor="#A0938C"
            />

            <TouchableOpacity style={styles.saveModalBtn} onPress={handleSaveProfile}>
              <Text style={styles.saveModalBtnText}>Lưu hồ sơ</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Modal Danh bạ khẩn cấp SOS */}
      <Modal
        visible={showSosModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowSosModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Danh bạ khẩn cấp SOS</Text>
              <TouchableOpacity onPress={() => setShowSosModal(false)}>
                <Ionicons name="close" size={24} color={C.sub} />
              </TouchableOpacity>
            </View>

            {sosContacts.map((c) => (
              <View key={c.id} style={styles.sosItem}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.vehicleName}>{c.name}</Text>
                  <Text style={styles.vehicleId}>{c.phone}</Text>
                </View>
                <TouchableOpacity
                  onPress={() =>
                    setSosContacts((prev) => prev.filter((item) => item.id !== c.id))
                  }
                >
                  <Ionicons name="trash-outline" size={18} color={C.error} />
                </TouchableOpacity>
              </View>
            ))}

            <Text style={styles.fieldLabel}>Thêm liên hệ khẩn cấp</Text>
            <TextInput
              style={styles.input}
              placeholder="Tên người liên hệ"
              placeholderTextColor="#A0938C"
              value={newSosName}
              onChangeText={setNewSosName}
            />
            <TextInput
              style={[styles.input, { marginTop: 8 }]}
              placeholder="Số điện thoại"
              placeholderTextColor="#A0938C"
              keyboardType="phone-pad"
              value={newSosPhone}
              onChangeText={setNewSosPhone}
            />
            <TouchableOpacity style={styles.saveModalBtn} onPress={handleAddSosContact}>
              <Text style={styles.saveModalBtnText}>Thêm vào danh bạ SOS</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

// ─── Styles ────────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: C.bg,
    paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight : 0,
  },
  coverContainer: { width: '100%', height: 200, position: 'relative' },
  coverImage: { width: '100%', height: '100%' },
  coverGradient: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(30,10,0,0.25)',
  },
  settingsOverlay: {
    position: 'absolute',
    top: 14,
    right: 16,
    width: 38,
    height: 38,
    backgroundColor: 'rgba(0,0,0,0.35)',
    borderRadius: 19,
    justifyContent: 'center',
    alignItems: 'center',
  },
  body: {
    backgroundColor: C.bg,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    marginTop: -24,
    paddingHorizontal: 20,
    paddingTop: 20,
  },
  avatarRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    marginTop: -48,
    marginBottom: 12,
  },
  avatarContainer: {
    width: 88,
    height: 88,
    borderRadius: 44,
    borderWidth: 3,
    borderColor: C.bg,
    position: 'relative',
    shadowColor: C.heading,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 6,
  },
  avatar: { width: '100%', height: '100%', borderRadius: 41 },
  levelBadge: {
    position: 'absolute',
    bottom: 2,
    right: 2,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: C.primary,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: C.bg,
  },
  nameBlock: { marginLeft: 14, flex: 1, paddingBottom: 4 },
  name: { fontSize: 20, fontWeight: '800', color: C.heading },
  username: { fontSize: 13, color: C.sub, marginTop: 2 },
  bio: {
    fontSize: 14,
    color: C.sub,
    marginBottom: 16,
    lineHeight: 20,
  },
  statsRow: {
    flexDirection: 'row',
    backgroundColor: C.card,
    borderRadius: 18,
    paddingVertical: 16,
    marginBottom: 16,
    shadowColor: C.heading,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.07,
    shadowRadius: 8,
    elevation: 3,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: C.border,
  },
  statItem: { flex: 1, alignItems: 'center' },
  statValue: { fontSize: 18, fontWeight: '800', color: C.heading, marginBottom: 2 },
  statLabel: { fontSize: 11, color: C.sub, fontWeight: '500' },
  statDivider: { width: 1, height: 30, backgroundColor: C.border },
  actionsRow: { flexDirection: 'row', marginBottom: 16, gap: 10 },
  editBtn: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: C.primary,
    height: 46,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    shadowColor: C.primary,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 4,
  },
  editBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  followBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 16,
    height: 46,
    backgroundColor: C.card,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: C.primary,
  },
  followBtnText: { color: C.primary, fontWeight: '700', fontSize: 14 },
  vehicleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.card,
    width: '100%',
    borderRadius: 16,
    padding: 14,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: C.border,
  },
  vehicleIconWrap: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FDF0E6',
    justifyContent: 'center',
    alignItems: 'center',
  },
  vehicleName: { fontSize: 14, fontWeight: '700', color: C.text },
  vehicleId: { fontSize: 12, color: C.sub, marginTop: 2 },
  changeVehicle: { fontSize: 13, color: C.primary, fontWeight: '600' },
  sectionCard: {
    backgroundColor: C.card,
    width: '100%',
    borderRadius: 18,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: C.border,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: C.heading },
  seeAll: { fontSize: 13, color: C.primaryDark, fontWeight: '600' },
  tripCard: { width: 130, marginRight: 12 },
  tripImage: { width: 130, height: 90, borderRadius: 12, marginBottom: 6 },
  tripName: { fontSize: 13, fontWeight: '700', color: C.text, marginBottom: 2 },
  tripKm: { fontSize: 11, color: C.sub, marginBottom: 3 },
  menuContainer: {
    backgroundColor: C.card,
    width: '100%',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: C.border,
  },
  menuTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: C.heading,
    marginBottom: 8,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F5F0EC',
  },
  menuItemLeft: { flexDirection: 'row', alignItems: 'center' },
  menuIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#FDF0E6',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  menuText: { fontSize: 15, fontWeight: '500', color: C.text },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: C.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: Platform.OS === 'ios' ? 34 : 22,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: C.heading,
  },
  modalAvatarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginBottom: 12,
  },
  modalAvatar: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 2,
    borderColor: C.primary,
  },
  avatarActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: C.primary,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  avatarActionText: {
    color: '#FFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  avatarDeleteBtn: {
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: '#FAF5EE',
    borderWidth: 1,
    borderColor: C.border,
  },
  avatarDeleteText: {
    color: C.sub,
    fontSize: 12,
    fontWeight: '600',
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: C.heading,
    marginTop: 10,
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#FAF5EE',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: C.text,
  },
  saveModalBtn: {
    marginTop: 18,
    backgroundColor: C.primary,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  saveModalBtnText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
  },
  sosItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F5F0EC',
  },
});

export default ProfileScreen;
