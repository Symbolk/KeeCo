/**
 * Device event ingress (A05, design E/07, matrix R12).
 *
 * The wire protocol carries requests and replies; device-originated samples
 * arrive out of band (a gateway adapter, a BLE/MQTT callback or a vendor SDK
 * loop). This module is the production composition between that link and the
 * session: it owns a `DeviceEventSequencer` and releases ordered,
 * de-duplicated events into `DeviceSession.pushEvent`.
 *
 * Composition, not a second authority:
 * - dedup, reorder, bounded delay and bounded memory stay in
 *   `event-sequencer.ts`;
 * - buffering, capability checks and TTL stay in `DeviceSession`;
 * - a revoked or non-negotiated session refuses the release; the refusal is
 *   counted as refused, never as delivered.
 *
 * The caller owns the clock (`sweep()`), exactly like the sequencer: the link
 * never schedules timers and imports nothing from node:*.
 */

import type { DeviceSession } from './device-session.js';
import {
  DeviceEventSequencer,
  type DeviceEvent,
  type DeviceEventIngress,
  type DeviceEventSequencerOptions,
  type DeviceEventSequencerStatus
} from './event-sequencer.js';

/** Sequencer options without the sink: the session is the sink here. */
export type DeviceEventIngressOptions = Omit<DeviceEventSequencerOptions, 'release'>;

export interface DeviceEventIngressLink {
  /** Feeds one device-assigned sample; an in-order one releases before return. */
  push(event: DeviceEvent): DeviceEventIngress;
  /** Releases held runs whose delay window elapsed; the host calls this. */
  sweep(): void;
  status(): DeviceEventSequencerStatus;
  /** Terminal: discards held events and refuses later pushes. */
  close(): void;
}

export function attachDeviceEventIngress(
  session: DeviceSession,
  options: DeviceEventIngressOptions
): DeviceEventIngressLink {
  const sequencer = new DeviceEventSequencer({
    ...options,
    release: (event) => session.pushEvent(event.kind, event.payload).accepted
  });
  return {
    push: (event) => sequencer.push(event),
    sweep: () => sequencer.sweep(),
    status: () => sequencer.status(),
    close: () => sequencer.close()
  };
}
