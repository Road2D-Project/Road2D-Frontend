/**
 * tracking.ts — Strict WebSocket wire protocol types matching Road2D-Backend:
 *   - utils/enum/DriveStatus.go
 *   - utils/enum/ConnectionStatus.go
 *   - module/tracking/model/message/Outbound.go
 *   - module/tracking/model/message/PositionMessage.go
 *   - module/tracking/OnMessage.go, OnJoin.go, OnLeave.go, Deviation.go
 *   - module/realtime/Envelope.go
 */

export type DriveStatus =
  | 'OnROUTE'
  | 'DEVIATED'
  | 'STOP'
  | 'EMERGENCY'
  | 'StayPublic'
  | 'StayPrivate'
  | 'COMPLETED';

export type ConnectionStatus =
  | 'CONNECTING'
  | 'UNSTABLE'
  | 'DISCONNECTED'
  | 'RECONNECTING';

export type RedirectStatus = 'pending' | 'ready' | 'failed' | 'cleared';

export type RedirectReason =
  | 'confirmed'
  | 'refresh'
  | 'rejoined'
  | 'arrivedStop'
  | 'hopNotReady'
  | 'providerError';

export interface RiderPositionItem {
  userId: string;
  lat: number;
  lng: number;
  batteryPercent: number;
  signalBars: number;
  driveStatus: DriveStatus;
  connectionStatus: ConnectionStatus;
}

export interface RiderPositionFrame {
  type: 'tracking.positions';
  payload: RiderPositionItem[];
}

export interface OffRoutePayload {
  userId: string;
  deviated: boolean;
  distanceM: number;
  branchId: string;
  hopIndex: number;
  lives: number;
}

export interface OffRouteFrame {
  type: 'tracking.offRoute';
  payload: OffRoutePayload;
}

export interface LifePayload {
  userId: string;
  lives: number;
  immuneUntil: string;
  exhausted: boolean;
}

export interface LifeFrame {
  type: 'tracking.life';
  payload: LifePayload;
}

export interface RedirectPoint {
  lat: number;
  lng: number;
}

export interface RedirectTarget {
  destinationId: string;
  name: string;
  lat: number;
  lng: number;
}

export interface RedirectPayload {
  userId: string;
  status: RedirectStatus;
  reason: RedirectReason;
  origin: RedirectPoint;
  target?: RedirectTarget;
  polyline?: string;
  distanceM?: number;
  durationS?: number;
}

export interface RedirectFrame {
  type: 'tracking.redirect';
  payload: RedirectPayload;
}

export interface StayModePayload {
  isChangeMode: boolean;
  message?: string;
}

/**
 * Backend OnMessage.go broadcasts "stayMode" (un-namespaced), while Outbound.go
 * also defines OutStayMode = "tracking.stayMode". Support both wire types.
 */
export interface StayModeFrame {
  type: 'stayMode' | 'tracking.stayMode';
  payload: StayModePayload;
}

export interface ConnectionPayload {
  userId: string;
  connectionStatus: ConnectionStatus;
}

export interface ConnectionFrame {
  type: 'tracking.connection';
  payload: ConnectionPayload;
}

export interface PresencePayload {
  userId: string;
  online: boolean;
}

export interface PresenceFrame {
  type: 'system.presence';
  payload: PresencePayload;
}

export interface SystemErrorPayload {
  code: 'invalid_type' | 'unknown_namespace' | (string & {});
}

export interface SystemErrorFrame {
  type: 'system.error';
  payload: SystemErrorPayload;
}

export interface TrackingSuccessFrame {
  type: 'tracking.success';
  payload: string;
}

export interface TrackingOnLeaveFrame {
  type: 'tracking.onLeave';
  payload: string;
}

/**
 * Snapshot redirect payload from module/tracking/model/TripCheckpoint.go.
 * Backend serializes origin & target using PascalCase (no JSON tags).
 */
export interface TrackingSnapshotRedirect {
  generation?: number;
  reason?: RedirectReason | string;
  retries?: number;
  hop?: number;
  origin?: { Lat?: number; Lng?: number; lat?: number; lng?: number };
  target?: {
    DestinationID?: string;
    Name?: string;
    Latitude?: number;
    Longitude?: number;
    Order?: number;
    destinationId?: string;
    name?: string;
    lat?: number;
    lng?: number;
  };
  polyline?: string;
  distanceM?: number;
  durationS?: number;
  requestedAt?: string;
  retryAt?: string;
  pending?: boolean;
  failed?: boolean;
}

export interface TrackingSnapshotRider {
  trackingStatus: DriveStatus | string;
  branchId?: string;
  hopIndex?: number;
  lat?: number;
  lng?: number;
  lives?: number;
  immuneUntil?: string;
  connectionStatus?: ConnectionStatus | string;
  observedAt?: string;
  awaitingFreshPosition?: boolean;
  redirect?: TrackingSnapshotRedirect;
}

export type TrackingSOSType = 'breakdown' | 'accident' | 'health';
export type TrackingSOSStatus = 'active' | 'expired' | 'resolved' | 'replaced' | string;

export interface TrackingSOSItem {
  id: string;
  tripId: string;
  userId: string;
  sosType: TrackingSOSType;
  version: number;
  startAt: string;
  endAt: string;
  status: TrackingSOSStatus;
  closedAt?: string | null;
  closeReason?: string;
}

export interface SOSChangedPayload {
  eventId: string;
  sos: TrackingSOSItem;
}

export interface SOSChangedFrame {
  type: 'tracking.sos.changed';
  payload: SOSChangedPayload;
}

export interface TrackingSnapshotPayload {
  tripId: string;
  revision?: number;
  status: 'active' | 'stay' | 'completed' | string;
  riders?: Record<string, TrackingSnapshotRider>;
  sos?: Record<string, TrackingSOSItem>;
  SOS?: Record<string, TrackingSOSItem>;
}

export interface TrackingSnapshotFrame {
  type: 'tracking.snapshot';
  payload: TrackingSnapshotPayload;
}

export type TrackingInboundFrame =
  | RiderPositionFrame
  | OffRouteFrame
  | LifeFrame
  | RedirectFrame
  | StayModeFrame
  | ConnectionFrame
  | PresenceFrame
  | SystemErrorFrame
  | TrackingSuccessFrame
  | TrackingOnLeaveFrame
  | TrackingSnapshotFrame
  | SOSChangedFrame;

/**
 * Outbound client-to-server payload for "tracking.position"
 * matching module/tracking/model/message/PositionMessage.go.
 */
export interface OutboundPositionPayload {
  lat: number;
  lng: number;
  batteryPercent: number;
  signalDbm: number;
}

export type TrackingOutboundFrame =
  | {
      type: 'tracking.position';
      payload: OutboundPositionPayload;
    }
  | {
      type: 'tracking.stayMode';
      payload: boolean;
    }
  | {
      type: 'tracking.userStayPublic';
      payload: boolean;
    }
  | {
      type: 'tracking.resync';
      payload: Record<string, never>;
    };

export type MemberStatus = 'normal' | 'lost' | 'no_signal' | 'lost_and_no_signal';

export interface TrackingMember {
  id: string;
  name: string;
  avatar: string;
  role: 'leader' | 'member' | 'sweeper';
  status: MemberStatus;
  lngLat: [number, number];
  speed: number | null;
  battery: number | null;
  distanceToLeader: number;
  signal: number | null;
  locationDesc: string;
  hasSOS?: boolean;
}

export const STATUS_COLORS: Record<
  MemberStatus,
  { bg: string; border: string; label: string; mapCircle: string }
> = {
  normal: { bg: '#FFFFFF', border: '#FFFFFF', label: 'Bình thường', mapCircle: '#FFFFFF' },
  lost: { bg: 'rgba(117,117,117,0.15)', border: '#757575', label: 'Lạc đường', mapCircle: '#757575' },
  no_signal: { bg: 'rgba(229,57,53,0.15)', border: '#E53935', label: 'Mất sóng', mapCircle: '#E53935' },
  lost_and_no_signal: {
    bg: 'rgba(229,57,53,0.15)',
    border: '#E53935',
    label: 'Lạc và mất sóng',
    mapCircle: '#E53935',
  },
};
