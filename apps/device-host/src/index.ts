/**
 * Public surface of the restricted-device / gateway host.
 *
 * A runnable gateway supplies its own pairing store, sensor readers and
 * action handlers through these ports; this workspace deliberately ships no
 * simulated device, so a deployment cannot mistake placeholder data for a
 * real device connection.
 */

export * from './protocol.js';
export {
  DeviceSession,
  DeviceSessionError,
  normalizeCapabilities,
  parseDeviceLine,
  type DeviceActionPort,
  type DevicePairingPort,
  type DeviceSensorPort,
  type DeviceSessionOptions
} from './device-session.js';
export {
  DeviceHostServer,
  assertDeviceCapabilities,
  type DeviceHostAddress,
  type DeviceHostOptions,
  type DeviceTransport
} from './device-server.js';
export { attachGatewayLink, type GatewayLink, type GatewayLinkOptions } from './gateway-adapter.js';
export {
  DeviceEventSequencer,
  DEVICE_EVENT_MAX_SEQUENCE,
  DEVICE_EVENT_DEFAULT_MAX_PENDING,
  DEVICE_EVENT_DEFAULT_MAX_AHEAD,
  type DeviceEvent,
  type DeviceEventIngress,
  type DeviceEventIngressCode,
  type DeviceEventSequencerOptions,
  type DeviceEventSequencerStatus,
  type ReleasedDeviceEvent
} from './event-sequencer.js';
export {
  attachDeviceEventIngress,
  type DeviceEventIngressLink,
  type DeviceEventIngressOptions
} from './event-ingress.js';
