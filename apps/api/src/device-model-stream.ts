/**
 * Device-model wire reader — moved ONE package down (phase 5d enterprise,
 * 2026-10-23). The bounded ndjson/JSON response parser now lives in
 * `@keeco/execution-plane/portable` (`local-connected-models.ts` imports it
 * there; `Buffer.byteLength` became the shared `utf8ByteLength` port so the
 * mobile trusted bundle loads the SAME parser). This module keeps the
 * desktop import paths (`./device-model-stream.js` in device-resources and
 * the tests) working as a pure re-export — one implementation, zero drift.
 */
export {
  DEVICE_MODEL_STREAM_TYPE,
  deviceModelErrorCode,
  readDeviceModelResponse
} from '@keeco/execution-plane/portable';
