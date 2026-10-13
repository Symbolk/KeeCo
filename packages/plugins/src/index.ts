export { composeProfile } from './compose.js';
export { assertUnpublishedComposition, executionCompositionScope } from './admission.js';
export {
  resolveProfile,
  lockProfile,
  publishedEntriesForRole,
  type CompositionBundle,
  type ResolvedProfile,
  type CompositionArtifactPin,
  type LockedProfile,
  type PublishedCompositionRole
} from './bundle.js';
export {
  InMemoryCompositionPublicationStore,
  PgCompositionPublicationStore,
  compositionArtifactVerifier,
  type CompositionPublicationStore,
  type CompositionPublicationHead,
  type CompositionOwnerClaim,
  type CompositionOwnerRole,
  type UnconfirmedCompositionOwner,
  type CompositionArtifactVerifier
} from './publication.js';
export {
  assertLiteralCompositionConfig,
  openComposition,
  type Composition,
  type SessionPluginDescription,
  type PluginRegistration
} from './mount.js';
export {
  preparePublishedComposition,
  verifyMountedPublishedComposition,
  PublishedPreparationCleanupError,
  type TrustedPublishedCode,
  type TrustedPublishedModule
} from './prepare.js';
export {
  prepareOwnedPublishedComposition,
  type PreparedCompositionOwner
} from './owner-prepare.js';
export { disposePublishedComposition } from './owner-release.js';
export {
  accountIdentityRegistration,
  skillsRegistration,
  agentContextRegistration,
  automationRegistration,
  conversionRegistration,
  governedGatewayKeysRegistration,
  memoryPluginId,
  memoryRegistration,
  monitorRegistration,
  officeRegistration,
  tagsRegistration,
  teamSpacesRegistration,
  webSearchRegistration
} from './rows.js';
export {
  apiProfile,
  apiBundle,
  cordisHost,
  officeScopeBundle,
  officeScopeProfile,
  platformBundle,
  platformProfile,
  workerBundle,
  workerCapabilityBundle,
  workerCapabilityProfile,
  workerProfile,
  type CompositionEntry
} from './profile.js';
export {
  createCompositionRevision,
  createCompositionPlugin,
  type CompositionRevision
} from './preset.js';
export type { CompositionPatch } from './compose.js';

// Deterministic first-party code archives shared by the API stager and the
// CLI Worker, so both roles derive identical digests for the same pins (B01).
export {
  buildCodeArchive,
  decodeCodeArchive,
  deploymentPinPackages,
  digestCodeBytes,
  firstPartyCode,
  firstPartyClosure,
  isCodeArchive,
  packageNameOf,
  stripCodeArchivePackage,
  type DecodedCodeFile,
  type FirstPartyCode,
  type StrippedCodePackage
} from './trusted-code.js';
export {
  PublishedCodeRecovery,
  type ArchivedCodeSource,
  type PublishedCodeRecoveryOptions
} from './published-recovery.js';

export { desktopLiteStorageProfile, createDesktopLiteStoragePlugin } from './desktop-lite.js';
