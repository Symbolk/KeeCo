import type { StandardResourceContext, StandardPluginService } from '@keeco/plugin-platform';
import type { SecretsBox } from '@keeco/secrets';
import type { McpIntentStore } from './store.js';
import type { InstalledMcpPrincipal, InstalledMcpStore } from './installed-store.js';
import type {
  McpInputDecisionPort,
  McpLimits,
  McpProcessHost,
  McpConnectionProfile,
  McpTool
} from './types.js';

export type InstalledMcpAction = 'approve' | 'connect' | 'list' | 'call' | 'recover';
export interface InstalledMcpPolicy {
  /**
   * The existing identity/workspace authority resolves the trusted subject that an
   * activation runs as (never a claim carried by the package or the request body).
   * Returning null refuses the activation.
   */
  activationPrincipal(
    context: StandardResourceContext,
    signal: AbortSignal
  ): Promise<InstalledMcpPrincipal | null>;
  /** Current grants for this principal on this installed component; consulted on every operation. */
  authorize(input: {
    principal: InstalledMcpPrincipal;
    installationId: string;
    componentId: string;
    operation: InstalledMcpAction;
    toolName?: string;
    signal: AbortSignal;
  }): Promise<boolean>;
}
/** Narrow byte-reader view of the Artifact service (ArtifactService.openReader satisfies it). */
export interface InstalledMcpArtifactPort {
  openReader(
    tenantId: string,
    id: string,
    context: { signal: AbortSignal }
  ): Promise<{
    record: {
      id: string;
      tenantId: string;
      status: string;
      digest: string | null;
      sizeBytes: number;
    };
    reader: { next(): Promise<IteratorResult<Uint8Array>>; close(): Promise<void> };
  }>;
}
export interface InstalledMcpReleaseReceipt {
  bindingId: string;
  ownerId: string;
  released: true;
}
export interface InstalledMcpOptions {
  store: InstalledMcpStore;
  /** The real StandardPluginService (or a late-bound delegate to it). */
  platform: Pick<StandardPluginService, 'inspect' | 'authorizeComponent'>;
  artifacts: InstalledMcpArtifactPort;
  policy: InstalledMcpPolicy;
  secrets: Pick<SecretsBox, 'encrypt' | 'decrypt'>;
  intents: McpIntentStore;
  /**
   * B06/V89: the process owner for stdio components. Without it a stdio
   * approval is persistable but activation refuses (stdio_host_missing) —
   * never silently downgraded to another transport.
   */
  host?: McpProcessHost;
  resolveHttpEndpoint?(context: StandardResourceContext, declared: string): string | null;
  /** A trusted host may bind a shipped component to its selected local peer. Null disables that client. */
  resolveHttpPeer?(
    context: StandardResourceContext
  ): { url: string; serverName: string } | null | undefined;
  /** Resolves portable package declarations to a host-owned, content-bound executable identity.
   * Preparation never launches code; the normal persisted approval is still required. */
  standardStdio?: {
    prepare(
      context: StandardResourceContext,
      config: Record<string, unknown>,
      signal: AbortSignal
    ): Promise<{
      executableId: string;
      isolationProfile: string;
    }>;
  };
  /**
   * B06/V88: fired when the served catalog changed observably (revocation
   * withdrew a binding, a live observation changed the tool set, a binding
   * suspended) so a projection may resync immediately instead of waiting for
   * its next poll. Observation only; never authority.
   */
  onCatalogChange?(): void;
  /**
   * Human/operator decision port for elicitation (P25d HTTP 管理面). When
   * absent the client never advertises the elicitation capability, so a peer
   * asking for input is declined/kept unknown — never auto-fulfilled.
   */
  decisions?: McpInputDecisionPort;
  limits?: Partial<McpLimits>;
  /** Host policy for stateful drivers whose subprocess owns resources across tool calls. */
  holdSession?(packageKey: string): boolean;
  /** Deadline for one activation/resume (artifact read + approval + catalog probe). Default 30s. */
  activationTimeoutMs?: number;
  /**
   * Durable owner takeover boundary. The owner stops admission and starts IO
   * cleanup `closeTimeoutMs` before expiry. Default 90s.
   */
  ownerLeaseTtlMs?: number;
  /** Lease renewal cadence. Default 10s; must leave one full cleanup deadline. */
  ownerLeaseRenewMs?: number;
  /** Optional bounded diagnostic sink; it is never an execution authority. */
  onOwnerDiagnostic?(event: {
    name: 'lease_renew_failed' | 'lease_lost' | 'lease_cleanup_failed';
    tenantId: string;
    bindingId: string;
    message: string;
  }): void;
  /**
   * Trusted owner-routing receipt for a binding still marked live by ANOTHER owner
   * process (crash without suspend). Absence never implies that process has closed.
   */
  remoteRelease?(input: {
    tenantId: string;
    bindingId: string;
    ownerId: string;
  }): Promise<InstalledMcpReleaseReceipt>;
}
export interface ApproveInstalledMcp {
  principal: InstalledMcpPrincipal;
  installationId: string;
  componentId: string;
  packageDigest: string;
  /** Current approval revision (null when none exists); mismatch is a conflict. */
  expectedRevision: number | null;
  /** Must equal the URL of the registered component configuration in the verified artifact bytes ('' for stdio). */
  url: string;
  /** Explicitly approved socket addresses for that URL's host (empty for stdio). */
  addresses: string[];
  allowPrivateNetwork: boolean;
  /** Deprecated input accepted for old clients; installed connections always negotiate automatically. */
  profile?: McpConnectionProfile;
  /** Ignored when supplied by an older client. */
  tools?: string[];
  /** Outbound secret supplied by an authorized operator; never gateway_api_keys hash material. */
  headers: Readonly<Record<string, string>>;
  /** Explicit configuration update that retains sealed material at the same source binding. */
  preserveCredentials?: boolean;
  /**
   * B06/V89 (stdio only): the operator-approved environment map for the
   * spawned child. Sealed like headers; the child inherits NOTHING else.
   */
  environment?: Readonly<Record<string, string>>;
}
export interface RevokeInstalledMcpApproval {
  principal: InstalledMcpPrincipal;
  installationId: string;
  componentId: string;
  packageDigest: string;
  expectedRevision: number;
}
/** A component this owner process currently serves; the executor projects these as operations. */
export interface InstalledMcpReadyComponent {
  /** Trusted activation scope; absent legacy projections cannot be used by a user task. */
  principal?: InstalledMcpPrincipal;
  tenantId: string;
  installationId: string;
  controlVersion: number;
  packageKey: string;
  packageDigest: string;
  componentId: string;
  componentName: string;
  tools: McpTool[];
}
