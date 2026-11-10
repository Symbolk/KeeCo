/**
 * @keeco/asr (P15 batch 4): streaming ASR bridging ported from the
 * legacy Go `asr` module — tenant provider settings with credential sealing,
 * per-user recognition preferences, the provider-neutral stream client
 * contract, and the three upstream WebSocket dialers.
 */
export * from './types.js';
export type { AsrStore, AsrCredentialCipher } from './store.js';
export { MemoryAsrStore } from './memory.js';
export { PgAsrStore } from './pg.js';
export { SqliteAsrStore, type AsrAccountCipher, type AsrOwnerDatabase } from './sqlite.js';
export {
  AsrService,
  type AsrClientFactory,
  type AsrSettingsView,
  type AsrPreferenceView,
  type UpdateAsrSettingsInput,
  type UpdateAsrPreferenceInput
} from './service.js';
export {
  dialAsrProvider,
  dialXfyunRTASR,
  dialAliyunDashScope,
  dialAliyunDashScopeAt,
  dialOpenAICompatible,
  xfyunRTASRSignature,
  parseXfyunRTASRMessage,
  parseDashScopeMessage,
  parseOpenAICompatibleMessage,
  AsrProviderError,
  ERR_ASR_PROVIDER_UNSUPPORTED
} from './outbound/index.js';

export { AsrEventQueue } from './outbound/queue.js';

export { dialNodeSpeechSocket } from './socket-node.js';
