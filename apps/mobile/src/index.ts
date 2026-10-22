/**
 * Browser-safe mobile surface (A05, design E/07).
 *
 * - `entry.ts` — tier resolution (M0/M1/M2), host capabilities, write gate;
 * - `pwa-shell.ts` — what the M0 companion shell runs: typed manifest,
 *   validated cached reads (always stale) and offline-write refusal;
 * - `pending-queue.ts` — the M1 offline write queue engine (order, identity,
 *   bounds, quarantine), with the durable store injected by the host.
 * - `drafts.ts` — M1 local drafts: text not yet submitted, versioned per
 *   target and never mistaken for a queued write.
 * - `pending-transport.ts` — the queue's HTTP sender and connectivity probe:
 *   per-request authorization, target-label routing, and the two failure
 *   kinds the queue acts on.
 * - `private-files.ts` — the host-private file binding, a bounded flat store
 *   over it, and the durable `MobileReadCachePort` the M0/M1 surface caches
 *   into (hashed file names, verified envelope keys, oldest-first eviction).
 * - `native-bridge.ts` — the platform-neutral native bridge contract and
 *   client adapter: versioned bounded request envelopes over an injected
 *   carrier, typed failures, cancellation and stream cursors. No carrier
 *   exists outside a real native shell, so every native capability stays
 *   unavailable in web/desktop builds.
 *
 * The M1/M2 host adapters live one level up in `apps/mobile/host/`
 * (`sqlite-driver.ts`, `sqlite-binding.ts`, `sqlite-sha256.ts`,
 * `pending-queue-sqlite.ts`, `drafts-sqlite.ts`, `authorization-cache.ts`,
 * `local-identity.ts`, `local-host.ts`, `shell-host.ts`, `run-ledger.ts`,
 * `execution.ts`).
 * They import `@keeco/storage/driver`, `@keeco/identity`,
 * `@keeco/agent-runtime` and `@keeco/plugin-platform`, while every module in
 * `src/` is bundled into the browser container and must stay browser-safe.
 */

export {
  MOBILE_TIERS,
  MOBILE_TIER_REQUIREMENTS,
  decideMobileWrite,
  missingMobileCapabilities,
  mobileStatusLabel,
  mobileTierBlocker,
  reportedMobileCapabilities,
  resolveMobileEntry,
  resolveMobileTier,
  type MobileEntryCapabilities,
  type MobileEntryRefusal,
  type MobileEntryResult,
  type MobileEnvironment,
  type MobileHostCapability,
  type MobileShell,
  type MobileTier,
  type MobileTierRefusal,
  type MobileTierResolution,
  type MobileWriteDecision
} from './entry.js';
export {
  createMobileManifest,
  createMobileReadSurface,
  type MobileCachedRead,
  type MobileManifestInput,
  type MobileReadCachePort,
  type MobileReadFailure,
  type MobileReadOutcome,
  type MobileReadSurface,
  type MobileShellHost,
  type MobileWebManifest
} from './pwa-shell.js';
export {
  MobileSendFailure,
  createMobilePendingQueue,
  mobilePendingWriteLabel,
  type MobileDrainOutcome,
  type MobileEnqueueOutcome,
  type MobileEnqueueRefusal,
  type MobilePendingQuarantine,
  type MobilePendingQueue,
  type MobilePendingQueueLimits,
  type MobilePendingQueueOptions,
  type MobilePendingWrite,
  type MobilePendingWriteState,
  type MobilePendingWriteStore,
  type MobilePendingWriter,
  type MobileSendFailureKind
} from './pending-queue.js';
export {
  createMobileDrafts,
  mobileDraftLabel,
  type MobileDraft,
  type MobileDraftGuard,
  type MobileDraftLimits,
  type MobileDraftRefusal,
  type MobileDraftSaveOutcome,
  type MobileDraftStore,
  type MobileDrafts,
  type MobileDraftsOptions
} from './drafts.js';
export {
  createMobileConnectivityProbe,
  createMobileHttpPendingWriter,
  type MobileAuthorizationOutcome,
  type MobileConnectivityProbe,
  type MobileConnectivityProbeOptions,
  type MobileHttpPendingWriterOptions,
  type MobilePendingTargetResolver,
  type MobilePendingTargetRoute
} from './pending-transport.js';
export {
  MobilePrivateFilesError,
  createMobilePrivateFileStore,
  createMobilePrivateReadCache,
  type MobilePrivateFileStore,
  type MobilePrivateFileStoreOptions,
  type MobilePrivateFileWriteOutcome,
  type MobilePrivateFilesFailureCode,
  type MobilePrivateReadCacheOptions,
  type PrivateFilesBinding
} from './private-files.js';
export {
  MOBILE_NATIVE_BRIDGE_CARRIER_KEY,
  MOBILE_NATIVE_BRIDGE_DEFAULT_DEADLINE_MS,
  MOBILE_NATIVE_BRIDGE_MAX_EARLY_BYTES,
  MOBILE_NATIVE_BRIDGE_MAX_EARLY_EVENTS,
  MOBILE_NATIVE_BRIDGE_MAX_ENVELOPE_BYTES,
  MOBILE_NATIVE_BRIDGE_MAX_REMEMBERED_CURSORS,
  MOBILE_NATIVE_BRIDGE_PROTOCOL_MAJOR,
  MOBILE_NATIVE_BRIDGE_PROTOCOL_MINOR,
  MOBILE_NATIVE_CAPABILITY_NAMES,
  MOBILE_NATIVE_OPERATIONS,
  MOBILE_NATIVE_STREAM_OPERATIONS,
  MobileNativeBridgeError,
  createMobileNativeBridge,
  isMobileNativeStreamOperation,
  isValidNativeBridgeChannel,
  isValidNativeBridgeKey,
  isValidNativeBridgeLabel,
  isValidNativeProtocolVersion,
  nativeBridgeEnvelopeBytes,
  nativeBridgeError,
  nativeBridgeFailure,
  readNativeBridgeCarrier,
  validateMobileNativeEventEnvelope,
  validateMobileNativeHostDescription,
  validateMobileNativeOperationPayload,
  validateMobileNativePayload,
  validateMobileNativeRequestEnvelope,
  validateMobileNativeResponseEnvelope,
  validateMobileNativeStreamAcceptance,
  type MobileNativeBridge,
  type MobileNativeBridgeCarrier,
  type MobileNativeBridgeFailure,
  type MobileNativeBridgeFailureCode,
  type MobileNativeBridgeOptions,
  type MobileNativeCapabilityName,
  type MobileNativeEventEnvelope,
  type MobileNativeFailureEnvelope,
  type MobileNativeHandshake,
  type MobileNativeHostDescription,
  type MobileNativeOperation,
  type MobileNativePayload,
  type MobileNativeProtocolVersion,
  type MobileNativeRequestEnvelope,
  type MobileNativeRequestOptions,
  type MobileNativeResponseEnvelope,
  type MobileNativeResultEnvelope,
  type MobileNativeStreamOperation,
  type MobileNativeStreamOptions,
  type MobileNativeStreamOutcome,
  type MobileNativeValidation
} from './native-bridge.js';
