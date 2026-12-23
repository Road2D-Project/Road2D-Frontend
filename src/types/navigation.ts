/**
 * navigation.ts
 * Type-safe navigation parameter definitions cho toàn bộ app.
 * Mọi screen type-check navigation.navigate() dựa trên file này.
 *
 * CÂY NAVIGATION:
 *
 * RootStack (NativeStack)
 * ├── Login              — LoginScreen
 * ├── Home               — TabNavigator
 * │   ├── TabHome        — HomeScreen
 * │   ├── TabMap         — ExploreMapScreen
 * │   ├── TabCommunity   — CommunityScreen
 * │   ├── TabChat        — ChatScreen
 * │   └── TabProfile     — ProfileScreen
 * ├── TripDetails        — TripDetailsScreen
 * ├── CreateTrip         — CreateTripScreen
 * ├── TeamRoster         — TeamRosterScreen
 * ├── LiveTracking       — LiveTrackingScreen
 * ├── CreateRoute        — CreateRouteScreen
 * ├── AllUpcomingTrips   — AllUpcomingTripsScreen
 * ├── TripHistory        — TripHistoryScreen
 * ├── Conversation       — ConversationScreen
 * ├── ConversationDetails — ConversationDetailsScreen
 * ├── CreatePost         — CreatePostScreen
 * ├── ScanQR             — ScanQRScreen
 * ├── CreateBranch       — CreateBranchScreen
 * ├── Notification       — NotificationScreen
 * └── Friends            — FriendsScreen
 */

import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type {
  CompositeNavigationProp,
  NavigatorScreenParams,
  RouteProp,
} from '@react-navigation/native';
import type { PostItem } from '../services/api/socialService';
import type { ExploreComboTrip } from '../services/api/exploreService';

// ─────────────────────────────────────────────
// Root Stack (NativeStack)
// ─────────────────────────────────────────────
export type RootStackParamList = {
  Login: undefined;
  Home: NavigatorScreenParams<TabParamList> | undefined; // chứa TabNavigator bên trong
  TripDetails: { tripId: string };
  CreateTrip:
  | {
    routeId?: string;
    customRoute?: any;
    initialTripName?: string;
    initialMembers?: any[];
    attachToTripId?: string;
  }
  | undefined;
  TeamRoster: { tripId: string };
  LiveTracking: { tripId: string };
  CreateRoute:
  | {
    initialOrigin?: any;
    initialDestination?: any;
    initialStops?: any[];
    initialTripName?: string;
    initialMembers?: any[];
    attachToTripId?: string;
  }
  | undefined;
  AllUpcomingTrips: undefined;
  TripHistory: { initialTab?: 'completed' | 'hidden' } | undefined;
  Conversation: {
    chatId: string;
    chatName: string;
    tripId?: string;
    isDirect?: boolean;
    memberCount?: number;
  };
  ConversationDetails: {
    conversationId: string;
    tripId: string;
    conversationName: string;
    myRole?: string;
  };
  CreatePost:
  | {
    editingPost?: PostItem;
  }
  | undefined;
  ScanQR: { initialToken?: string } | undefined;
  CreateBranch: { tripId: string };
  Notification: undefined;
  Friends: { initialTab?: 'friends' | 'requests' | 'search' } | undefined;
};

// ─────────────────────────────────────────────
// Bottom Tab Navigator
// ─────────────────────────────────────────────
export type TabParamList = {
  TabHome: undefined;
  TabMap: { previewCombo?: ExploreComboTrip; previewNonce?: number } | undefined;
  TabCommunity: { focusPostId?: string; focusNonce?: number } | undefined;
  TabChat: undefined;
  TabProfile: undefined;
};

// ─────────────────────────────────────────────
// Navigation props cho từng screen
// ─────────────────────────────────────────────

// Stack-only screens
export type LoginScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'Login'>;
export type TripDetailsScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'TripDetails'>;
export type CreateTripScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'CreateTrip'>;
export type TeamRosterScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'TeamRoster'>;
export type LiveTrackingScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'LiveTracking'>;
export type CreateRouteScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'CreateRoute'>;
export type AllUpcomingTripsScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'AllUpcomingTrips'>;
export type TripHistoryScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'TripHistory'>;
export type ConversationScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'Conversation'>;
export type ConversationDetailsScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'ConversationDetails'>;
export type CreatePostScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'CreatePost'>;
export type ScanQRScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'ScanQR'>;
export type CreateBranchScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'CreateBranch'>;
export type NotificationScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'Notification'>;
export type FriendsScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'Friends'>;

// Tab screens — có thể navigate cả trong Tab lẫn trong Stack nên dùng CompositeNavigationProp
export type HomeScreenNavigationProp = CompositeNavigationProp<
  BottomTabNavigationProp<TabParamList, 'TabHome'>,
  NativeStackNavigationProp<RootStackParamList>
>;
export type ExploreMapScreenNavigationProp = CompositeNavigationProp<
  BottomTabNavigationProp<TabParamList, 'TabMap'>,
  NativeStackNavigationProp<RootStackParamList>
>;
export type CommunityScreenNavigationProp = CompositeNavigationProp<
  BottomTabNavigationProp<TabParamList, 'TabCommunity'>,
  NativeStackNavigationProp<RootStackParamList>
>;
export type ChatScreenNavigationProp = CompositeNavigationProp<
  BottomTabNavigationProp<TabParamList, 'TabChat'>,
  NativeStackNavigationProp<RootStackParamList>
>;
export type ProfileScreenNavigationProp = CompositeNavigationProp<
  BottomTabNavigationProp<TabParamList, 'TabProfile'>,
  NativeStackNavigationProp<RootStackParamList>
>;

// ─────────────────────────────────────────────
// Route props (dùng khi cần đọc params)
// ─────────────────────────────────────────────
export type TripDetailsRouteProp = RouteProp<RootStackParamList, 'TripDetails'>;
export type CreateTripRouteProp = RouteProp<RootStackParamList, 'CreateTrip'>;
export type TeamRosterRouteProp = RouteProp<RootStackParamList, 'TeamRoster'>;
export type LiveTrackingRouteProp = RouteProp<RootStackParamList, 'LiveTracking'>;
export type CreateRouteRouteProp = RouteProp<RootStackParamList, 'CreateRoute'>;
export type AllUpcomingTripsRouteProp = RouteProp<RootStackParamList, 'AllUpcomingTrips'>;
export type TripHistoryRouteProp = RouteProp<RootStackParamList, 'TripHistory'>;
export type ConversationRouteProp = RouteProp<RootStackParamList, 'Conversation'>;
export type ConversationDetailsRouteProp = RouteProp<RootStackParamList, 'ConversationDetails'>;
export type CreatePostRouteProp = RouteProp<RootStackParamList, 'CreatePost'>;
export type ScanQRRouteProp = RouteProp<RootStackParamList, 'ScanQR'>;
export type CreateBranchRouteProp = RouteProp<RootStackParamList, 'CreateBranch'>;
export type NotificationRouteProp = RouteProp<RootStackParamList, 'Notification'>;
export type FriendsRouteProp = RouteProp<RootStackParamList, 'Friends'>;
export type ExploreMapRouteProp = RouteProp<TabParamList, 'TabMap'>;
