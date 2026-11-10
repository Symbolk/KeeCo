/**
 * Restricted-device / gateway host protocol (A05, design E/07).
 *
 * A device host is deliberately smaller than the desktop host: it has no
 * business runtime, no Cordis Context and no authority of its own. It can
 * collect a finite, negotiated set of readings, run a finite set of declared
 * actions, and buffer bounded events for a gateway. Everything else is
 * refused by the op allowlist.
 *
 * This module is neutral (no node:* / Electron / DOM imports) so the same
 * shapes compile in a Node host, a gateway adapter and tests.
 */

export const DEVICE_PROTOCOL_VERSION = 1 as const;

/** One request line may not exceed this many bytes before parsing. */
export const DEVICE_MAX_LINE_BYTES = 32 * 1024;

export const DEVICE_OPS = [
  'hello',
  'negotiate',
  'collect',
  'action',
  'buffer.status',
  'buffer.flush'
] as const;
export type DeviceOp = (typeof DEVICE_OPS)[number];

export const DEVICE_ID_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,63}$/u;
export const DEVICE_ACTION_PATTERN = /^[a-z][a-z0-9._-]{0,63}$/u;

/** Hard ceilings; a negotiation may lower them but never raise them. */
export const DEVICE_CEILINGS = {
  maxCollectWindowMs: 60_000,
  maxSamples: 512,
  maxBufferedEvents: 1024,
  maxBufferTtlMs: 10 * 60_000,
  maxActionsPerMinute: 30,
  maxFlushEvents: 256
} as const;

export interface DeviceLimits {
  maxCollectWindowMs: number;
  maxSamples: number;
  maxBufferedEvents: number;
  maxBufferTtlMs: number;
  maxActionsPerMinute: number;
}

export interface DeviceCapabilities {
  /** Sensor ids this device can read. */
  collect: string[];
  /** Action ids this device may execute. */
  actions: string[];
  /** Event kinds this device can buffer for the gateway. */
  streams: string[];
  limits: DeviceLimits;
}

export interface DeviceHello {
  v: 1;
  /** Request correlation id (echoed in the reply). */
  id: string;
  op: 'hello';
  /** Stable device identity; the pairing record is looked up by it. */
  deviceId: string;
  /** Pairing credential; verified by the host, never echoed back. */
  token: string;
  device: { model: string; firmware: string };
}

export interface DeviceNegotiateRequest {
  v: 1;
  id: string;
  op: 'negotiate';
  /** Optional narrowing request; absent means "accept the host default". */
  limits?: Partial<DeviceLimits>;
}

export interface DeviceCollectRequest {
  v: 1;
  id: string;
  op: 'collect';
  sensor: string;
  windowMs: number;
  maxSamples?: number;
}

export interface DeviceActionRequest {
  v: 1;
  id: string;
  op: 'action';
  action: string;
  /** Flat, bounded parameters; the host re-validates against its own schema. */
  params?: Record<string, string | number | boolean>;
}

export interface DeviceBufferStatusRequest {
  v: 1;
  id: string;
  op: 'buffer.status';
}

export interface DeviceBufferFlushRequest {
  v: 1;
  id: string;
  op: 'buffer.flush';
  max?: number;
}

export type DeviceRequest =
  | DeviceHello
  | DeviceNegotiateRequest
  | DeviceCollectRequest
  | DeviceActionRequest
  | DeviceBufferStatusRequest
  | DeviceBufferFlushRequest;

export interface DeviceSample {
  at: string;
  value: number;
  unit: string;
}

export interface DeviceBufferedEvent {
  seq: number;
  kind: string;
  at: string;
  /** Opaque, bounded payload; the gateway owns its meaning. */
  payload: string;
}

export interface DeviceNegotiated {
  sessionId: string;
  deviceId: string;
  capabilities: DeviceCapabilities;
  negotiatedAt: string;
}

export interface DeviceCollectResult {
  sensor: string;
  samples: DeviceSample[];
  /** True when the ceiling cut the requested window or samples. */
  truncated: boolean;
}

export interface DeviceActionReceipt {
  action: string;
  accepted: boolean;
  code: string;
  detail?: string;
}

export interface DeviceBufferStatus {
  buffered: number;
  capacity: number;
  expired: number;
  oldestAt: string | null;
}

export interface DeviceBufferFlush {
  events: DeviceBufferedEvent[];
  remaining: number;
}

export type DeviceErrorCode =
  | 'device_line_too_large'
  | 'device_json_invalid'
  | 'device_request_invalid'
  | 'device_pairing_rejected'
  | 'device_session_revoked'
  | 'device_not_negotiated'
  | 'device_sensor_unknown'
  | 'device_action_unknown'
  | 'device_limit_exceeded'
  | 'device_action_throttled'
  | 'device_event_kind_unknown'
  | 'device_storage_failed'
  | 'device_host_failed';

export interface DeviceErrorBody {
  code: DeviceErrorCode;
  message: string;
}

export interface DeviceReply {
  v: 1;
  id: string | null;
  ok: boolean;
  result?: unknown;
  error?: DeviceErrorBody;
}
