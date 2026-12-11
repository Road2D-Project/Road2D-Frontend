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
  | TrackingOnLeaveFrame;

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
    };
