import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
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
import ScanQRScreen from '../screens/trip/ScanQRScreen';
import CreateBranchScreen from '../screens/trip/CreateBranchScreen';
import NotificationScreen from '../screens/home/NotificationScreen';
import FriendsScreen from '../screens/profile/FriendsScreen';
import GroupsScreen from '../screens/profile/GroupsScreen';
import TabNavigator from './TabNavigator';
import { LoadingScreen } from '../components/common/LoadingScreen';
import type { RootStackParamList } from '../types/navigation';
import { useAuthStore } from '../store/useAuthStore';

const Stack = createNativeStackNavigator<RootStackParamList>();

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

  if (!isHydrated) {
    return <LoadingScreen message="Đang khởi tạo..." />;
  }

  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        {!isAuthenticated ? (
          // --- Chưa đăng nhập ---
          <Stack.Screen name="Login" component={LoginScreen} />
        ) : (
          // --- Đã đăng nhập ---
          <>
            {/* Main (Tabs) */}
            <Stack.Screen name="Home" component={TabNavigator} />

            {/* Trip flow */}
            <Stack.Screen name="TripDetails" component={TripDetailsScreen} />
            <Stack.Screen name="CreateTrip" component={CreateTripScreen} />
            <Stack.Screen name="TeamRoster" component={TeamRosterScreen} />
            <Stack.Screen name="LiveTracking" component={LiveTrackingScreen} />

            {/* Route flow */}
            <Stack.Screen name="CreateRoute" component={CreateRouteScreen} />

            {/* List screens */}
            <Stack.Screen name="AllUpcomingTrips" component={AllUpcomingTripsScreen} />
            <Stack.Screen name="TripHistory" component={TripHistoryScreen} />

            {/* Chat */}
            <Stack.Screen name="Conversation" component={ConversationScreen} />

            {/* Branch flow */}
            <Stack.Screen name="CreateBranch" component={CreateBranchScreen} />

            {/* QR Scanner */}
            <Stack.Screen name="ScanQR" component={ScanQRScreen} />

            {/* Notification */}
            <Stack.Screen name="Notification" component={NotificationScreen} />

            {/* Friends & Groups */}
            <Stack.Screen name="Friends" component={FriendsScreen} />
            <Stack.Screen name="Groups" component={GroupsScreen} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
};

export default AppNavigator;
