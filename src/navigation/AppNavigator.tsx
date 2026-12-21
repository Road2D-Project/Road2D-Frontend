import React, { useEffect } from 'react';
import { NavigationContainer, LinkingOptions } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import LoginScreen from '../screens/auth/LoginScreen';
import TripDetailsScreen from '../screens/trip/TripDetailsScreen';
import CreateTripScreen from '../screens/trip/CreateTripScreen';
import TeamRosterScreen from '../screens/trip/TeamRosterScreen';
import LiveTrackingScreen from '../screens/map/LiveTrackingScreen';
import CreateRouteScreen from '../screens/trip/CreateRouteScreen';
import AllUpcomingTripsScreen from '../screens/home/AllUpcomingTripsScreen';
import TripHistoryScreen from '../screens/home/TripHistoryScreen';
import ConversationScreen from '../screens/chat/ConversationScreen';
import ConversationDetailsScreen from '../screens/chat/ConversationDetailsScreen';
import ScanQRScreen from '../screens/trip/ScanQRScreen';
import CreateBranchScreen from '../screens/trip/CreateBranchScreen';
import NotificationScreen from '../screens/home/NotificationScreen';
import CreatePostScreen from '../screens/community/CreatePostScreen';
import FriendsScreen from '../screens/profile/FriendsScreen';
import GroupsScreen from '../screens/profile/GroupsScreen';
import TabNavigator from './TabNavigator';
import { LoadingScreen } from '../components/common/LoadingScreen';
import type { RootStackParamList } from '../types/navigation';
import { useAuthStore } from '../store/useAuthStore';
import authService from '../services/api/authService';

const Stack = createNativeStackNavigator<RootStackParamList>();

const linkingConfig: LinkingOptions<RootStackParamList> = {
  prefixes: ['road2d://'],
  config: {
    screens: {
      ScanQR: 'join/:initialToken',
    },
  },
};

/**
 * AppNavigator — Root Stack Navigator
 *
 * Cây navigation (xem chi tiết tại src/types/navigation.ts):
 *
 *   Login  →  Home (Tabs)
 *                ├── TabHome       (HomeScreen)
 *                ├── TabMap        (ExploreMapScreen)
 *                ├── TabCommunity  (CommunityScreen)
 *                ├── TabChat       (ChatScreen)
 *                └── TabProfile    (ProfileScreen)
 *          →  TripDetails
 *          →  CreateTrip  →  TeamRoster  →  LiveTracking
 *          →  CreateRoute
 *          →  AllUpcomingTrips
 *
 * Quy tắc:
 * - initialRouteName='Login': mọi session bắt đầu từ Login (sẽ thay bằng auth check ở Phase 2)
 * - headerShown: false toàn bộ — mỗi screen tự quản lý header của mình
 * - Thêm screen mới → khai báo kiểu trong RootStackParamList trước
 */
const AppNavigator = () => {
  const { isHydrated, isAuthenticated } = useAuthStore();

  // Đồng bộ hồ sơ mới nhất từ server khi mở lại app (tránh dữ liệu stale từ AsyncStorage)
  useEffect(() => {
    if (!isHydrated || !isAuthenticated) return;
    let isActive = true;
    authService
      .getMe()
      .then((me) => {
        if (isActive && me) {
          useAuthStore.getState().updateUser({
            id: me.id,
            username: me.username,
            displayName: me.displayName,
            name: me.displayName || me.username,
            nickname: me.displayName || me.username,
            bio: me.bio,
            vehicleName: me.vehicleName,
            vehicle: me.vehicleName,
            vehicleNote: me.vehicleNote ?? '',
            vehicleId: me.vehicleNote ?? '',
            email: me.email,
            numberPhone: me.numberPhone,
            phone: me.numberPhone || undefined,
            avatar: me.avatarUrl || '',
            avatarUrl: me.avatarUrl,
            followerCount: me.followerCount,
            followingCount: me.followingCount,
          });
        }
      })
      .catch(() => {
        // Bỏ qua nếu thiết bị đang ngoại tuyến; interceptor sẽ xử lý nếu 401
      });
    return () => {
      isActive = false;
    };
  }, [isHydrated, isAuthenticated]);

  if (!isHydrated) {
    return <LoadingScreen message="Đang khởi tạo..." />;
  }

  return (
    <NavigationContainer linking={linkingConfig}>
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          animation: 'slide_from_right',
          animationDuration: 260,
          gestureEnabled: true,
        }}
      >
        {!isAuthenticated ? (
          // --- Chưa đăng nhập ---
          <Stack.Screen
            name="Login"
            component={LoginScreen}
            options={{
              animation: 'fade',
              animationTypeForReplace: 'pop',
            }}
          />
        ) : (
          // --- Đã đăng nhập ---
          <>
            {/* Main (Tabs) */}
            <Stack.Screen name="Home" component={TabNavigator} options={{ animation: 'fade' }} />

            {/* Trip flow */}
            <Stack.Screen name="TripDetails" component={TripDetailsScreen} />
            <Stack.Screen
              name="CreateTrip"
              component={CreateTripScreen}
              options={{ animation: 'slide_from_bottom' }}
            />
            <Stack.Screen name="TeamRoster" component={TeamRosterScreen} />
            <Stack.Screen name="LiveTracking" component={LiveTrackingScreen} />

            {/* Route flow */}
            <Stack.Screen
              name="CreateRoute"
              component={CreateRouteScreen}
              options={{ animation: 'slide_from_bottom' }}
            />

            {/* List screens */}
            <Stack.Screen name="AllUpcomingTrips" component={AllUpcomingTripsScreen} />
            <Stack.Screen name="TripHistory" component={TripHistoryScreen} />

            {/* Chat */}
            <Stack.Screen name="Conversation" component={ConversationScreen} />
            <Stack.Screen name="ConversationDetails" component={ConversationDetailsScreen} />

            {/* Community Post Composer */}
            <Stack.Screen
              name="CreatePost"
              component={CreatePostScreen}
              options={{ animation: 'slide_from_bottom' }}
            />

            {/* Branch flow */}
            <Stack.Screen
              name="CreateBranch"
              component={CreateBranchScreen}
              options={{ animation: 'slide_from_bottom' }}
            />

            {/* QR Scanner */}
            <Stack.Screen
              name="ScanQR"
              component={ScanQRScreen}
              options={{ animation: 'slide_from_bottom' }}
            />

            {/* Notification */}
            <Stack.Screen
              name="Notification"
              component={NotificationScreen}
              options={{ animation: 'slide_from_bottom' }}
            />

            {/* Friends & Groups */}
            <Stack.Screen
              name="Friends"
              component={FriendsScreen}
              options={{ animation: 'slide_from_bottom' }}
            />
            <Stack.Screen
              name="Groups"
              component={GroupsScreen}
              options={{ animation: 'slide_from_bottom' }}
            />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
};

export default AppNavigator;
