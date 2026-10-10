import { newEntityId } from '@keeco/ids';
import { credentialKey } from './key.js';
import { assertGrantPayload, type CredentialStore } from './store.js';

/**
 * T6 connector authorization — the account-authorization seam for external
 * services, built ON the existing credential records (no second account
 * system): one sealed record per authorization, stored under the `connector`
 * scope of the shared CredentialStore, tenant-scoped and encrypted at rest by
 * that store. The record carries the authorization FACTS plus the
 * adapter-owned credential material; every public view and every sealed use
 * fact omits the credential — the agent spec and execution bindings receive
 * references only (credentials never enter an AgentSpec).
 *
 * Division of labor (plan §6.4): connectors answer "which external account,
 * which grants"; the ADAPTER owns the wire protocol of its service and is
 * first-party operator-composed code. MCP-style tool discovery stays with the
 * existing plugin lanes — connectors add no new plugin type.
 *
 * Revocation/expiry propagation: `authorizeUse` re-reads the record on every
 * call, so a revoked or expired authorization refuses immediately at both
 * admission and dispatch; a departing enterprise member loses the tenant
 * principal and with it every resolution path, while their personal rows stay
 * owner-locked (never deleted, never taken over).
 */

export const CONNECTOR_SCOPE = 'connector';
export const CONNECTOR_AUTHORIZATION_PREFIX = 'ca-';

export type ConnectorVisibility = 'personal' | 'organization';
export type ConnectorAuthorizationStatus = 'active' | 'revoked' | 'expired';
/** Mirrors the runtime's side-effect vocabulary without importing it. */
export type ConnectorOperationEffect = 'none' | 'idempotent' | 'external-unknown';

const AUTHORIZATION_ID = /^(?:ca-)?[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const IDENTIFIER = /^[a-z][a-z0-9-]*$/;

export class ConnectorAuthorizationError extends Error {
  constructor(
    readonly code:
      | 'connector_unknown'
      | 'connector_not_found'
      | 'connector_unauthorized'
      | 'connector_revoked'
      | 'connector_expired'
      | 'connector_scope_insufficient'
      | 'connector_invalid_input',
    message: string
  ) {
    super(message);
    this.name = 'ConnectorAuthorizationError';
  }
}

/** One operation an adapter's service exposes. Ids are dot-free lowercase. */
export interface ConnectorOperation {
  readonly id: string;
  readonly title: string;
  readonly effect: ConnectorOperationEffect;
  readonly description?: string;
  /** JSON-schema shape offered to the model; dispatch enforces it. */
  readonly inputSchema?: Record<string, unknown>;
  /** Capability version for `connector.<id>.<op>`; bumps when the input schema
   *  or semantics change so sealed pins and dispatch stay comparable. */
  readonly version?: string;
}

/** Shared default when an adapter operation declares no version. */
export const CONNECTOR_OPERATION_DEFAULT_VERSION = '1.0.0';

/** Result of an adapter refresh attempt. */
export type ConnectorRefreshResult =
  | { readonly kind: 'refreshed'; readonly credential: unknown; readonly expiresAt?: string | null }
  | { readonly kind: 'expired' };

/** Context handed to invoke; `signal` carries §151 cancel propagation. */
export interface ConnectorInvokeContext {
  readonly signal?: AbortSignal;
}

/** First-party adapter for one external service (operator-composed). */
export interface ConnectorAdapter {
  /** Lowercase dot-free identifier; capability ids are `connector.<id>.<op>`. */
  readonly id: string;
  readonly title: string;
  readonly operations: readonly ConnectorOperation[];
  /** Exchange account input (consent result / credential pair) for sealed
   *  adapter-owned credential material. Throws on refusal. */
  connect(input: Record<string, unknown>): Promise<unknown>;
  /** Refresh expiring material; 'expired' ends the authorization's usable life. */
  refresh(credential: unknown): Promise<ConnectorRefreshResult>;
  /** Invoke one catalog operation. A `tokenExpired` error marks a refreshable
   *  rejection; everything else is a terminal call failure. */
  invoke(
    operation: string,
    credential: unknown,
    input: Record<string, unknown>,
    context: ConnectorInvokeContext
  ): Promise<Record<string, unknown>>;
}

/** Adapter-thrown invoke failure; `tokenExpired` enables exactly one refresh retry. */
export class ConnectorInvokeError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly tokenExpired = false
  ) {
    super(message);
    this.name = 'ConnectorInvokeError';
  }
}

/** The sealed record payload. `credential` is adapter-owned opaque JSON. */
export interface ConnectorAuthorizationRecord {
  readonly authorizationId: string;
  readonly connectorId: string;
  readonly ownerUserId: string;
  readonly visibility: ConnectorVisibility;
  readonly accountLabel: string;
  readonly grantedOperations: readonly string[];
  readonly status: ConnectorAuthorizationStatus;
  readonly connectedAt: string;
  readonly revokedAt?: string | null;
  readonly expiresAt?: string | null;
  readonly credential: unknown;
}

/** Public view — presence facts only, never the credential. */
export interface ConnectorAuthorizationView {
  readonly authorizationId: string;
  readonly connectorId: string;
  readonly ownerUserId: string;
  readonly visibility: ConnectorVisibility;
  readonly accountLabel: string;
  readonly grantedOperations: readonly string[];
  readonly status: ConnectorAuthorizationStatus;
  readonly connectedAt: string;
  readonly expiresAt: string | null;
}

/** Sealed use facts for a binding — references, never credentials. */
export interface ConnectorUseFacts {
  readonly authorizationId: string;
  readonly connectorId: string;
  readonly ownerUserId: string;
  readonly accountLabel: string;
  readonly visibility: ConnectorVisibility;
  readonly grantedOperations: readonly string[];
}

export interface ConnectorCatalogEntry {
  readonly connectorId: string;
  readonly title: string;
  readonly operations: readonly ConnectorOperation[];
}

/** Effective status: expiry is derived at read time from expiresAt. */
export function effectiveConnectorStatus(
  record: ConnectorAuthorizationRecord
): ConnectorAuthorizationStatus {
  if (record.status === 'revoked') return 'revoked';
  if (record.expiresAt && Date.parse(record.expiresAt) <= Date.now()) return 'expired';
  return record.status;
}

function viewOf(record: ConnectorAuthorizationRecord): ConnectorAuthorizationView {
  return {
    authorizationId: record.authorizationId,
    connectorId: record.connectorId,
    ownerUserId: record.ownerUserId,
    visibility: record.visibility,
    accountLabel: record.accountLabel,
    grantedOperations: [...record.grantedOperations],
    status: effectiveConnectorStatus(record),
    connectedAt: record.connectedAt,
    expiresAt: record.expiresAt ?? null
  };
}

function parseRecord(payload: unknown, where: string): ConnectorAuthorizationRecord {
  assertGrantPayload(payload);
  const object = payload as Record<string, unknown>;
  const record: ConnectorAuthorizationRecord = {
    authorizationId: String(object.authorizationId ?? ''),
    connectorId: String(object.connectorId ?? ''),
    ownerUserId: String(object.ownerUserId ?? ''),
    visibility: object.visibility === 'organization' ? 'organization' : 'personal',
    accountLabel: String(object.accountLabel ?? ''),
    grantedOperations: Array.isArray(object.grantedOperations)
      ? object.grantedOperations.map(String)
      : [],
    status: object.status === 'revoked' || object.status === 'expired' ? object.status : 'active',
    connectedAt: String(object.connectedAt ?? ''),
    revokedAt: object.revokedAt === undefined ? null : (object.revokedAt as string | null),
    expiresAt: object.expiresAt === undefined ? null : (object.expiresAt as string | null),
    credential: object.credential
  };
  if (
    !AUTHORIZATION_ID.test(record.authorizationId) ||
    !IDENTIFIER.test(record.connectorId) ||
    record.ownerUserId.length < 1 ||
    record.accountLabel.length < 1 ||
    record.grantedOperations.length < 1 ||
    Number.isNaN(Date.parse(record.connectedAt)) ||
    (record.expiresAt != null && Number.isNaN(Date.parse(record.expiresAt)))
  )
    throw new ConnectorAuthorizationError(
      'connector_invalid_input',
      `connector authorization record is malformed (${where})`
    );
  return record;
}

export interface ConnectorAuthorizationServiceOptions {
  readonly store: CredentialStore;
  /** Operator-composed first-party adapters; an empty registry refuses every
   *  connector use honestly (fail closed) until a real service is attached. */
  readonly adapters: readonly ConnectorAdapter[];
}

/**
 * Authorization lifecycle over the shared credential seam. All writes go
 * through the store's `modifyRecord` (one record per authorization), so a
 * refresh reads, decides and replaces under the store's own lock — the seam's
 * documented refresh pattern.
 */
export class ConnectorAuthorizationService {
  private readonly adaptersById: Map<string, ConnectorAdapter>;

  constructor(private readonly options: ConnectorAuthorizationServiceOptions) {
    this.adaptersById = new Map(options.adapters.map((adapter) => [adapter.id, adapter]));
    for (const adapter of options.adapters) {
      if (!IDENTIFIER.test(adapter.id) || adapter.id.includes('.'))
        throw new ConnectorAuthorizationError(
          'connector_invalid_input',
          `connector adapter id must be a dot-free lowercase identifier (${adapter.id})`
        );
      const seen = new Set<string>();
      for (const operation of adapter.operations) {
        if (!IDENTIFIER.test(operation.id) || operation.id.includes('.'))
          throw new ConnectorAuthorizationError(
            'connector_invalid_input',
            `connector ${adapter.id} operation id must be a dot-free lowercase identifier (${operation.id})`
          );
        if (seen.has(operation.id))
          throw new ConnectorAuthorizationError(
            'connector_invalid_input',
            `connector ${adapter.id} declares operation ${operation.id} twice`
          );
        seen.add(operation.id);
      }
    }
  }

  adapterOf(connectorId: string): ConnectorAdapter | null {
    return this.adaptersById.get(connectorId) ?? null;
  }

  /** Public capability catalog (adapters + operations; no account facts). */
  catalog(): readonly ConnectorCatalogEntry[] {
    return [...this.adaptersById.values()].map((adapter) => ({
      connectorId: adapter.id,
      title: adapter.title,
      operations: adapter.operations
    }));
  }

  private keyOf(authorizationId: string): ReturnType<typeof credentialKey> {
    if (!AUTHORIZATION_ID.test(authorizationId))
      throw new ConnectorAuthorizationError(
        'connector_invalid_input',
        'authorizationId must be a UUID v7 (legacy ca- references remain readable)'
      );
    return credentialKey(CONNECTOR_SCOPE, authorizationId.startsWith(CONNECTOR_AUTHORIZATION_PREFIX)
      ? authorizationId : `${CONNECTOR_AUTHORIZATION_PREFIX}${authorizationId}`);
  }

  /**
   * 账号选择 (account choice): exchanges the consent/account input for
   * adapter-owned credential material and stores ONE sealed authorization.
   * The granted operations are the user's consent, bounded by the catalog.
   */
  async connect(input: {
    readonly tenantId: string;
    readonly userId: string;
    readonly connectorId: string;
    readonly visibility: ConnectorVisibility;
    readonly account: Record<string, unknown>;
  }): Promise<ConnectorAuthorizationView> {
    const adapter = this.adapterOf(input.connectorId);
    if (!adapter)
      throw new ConnectorAuthorizationError(
        'connector_unknown',
        `connector ${input.connectorId} is not composed on this runtime`
      );
    const granted = Array.isArray(input.account['operations'])
      ? (input.account['operations'] as unknown[]).map(String)
      : adapter.operations.map((operation) => operation.id);
    const catalogIds = new Set(adapter.operations.map((operation) => operation.id));
    for (const operation of granted)
      if (!catalogIds.has(operation))
        throw new ConnectorAuthorizationError(
          'connector_scope_insufficient',
          `connector ${input.connectorId} does not expose operation ${operation}`
        );
    if (granted.length === 0)
      throw new ConnectorAuthorizationError(
        'connector_scope_insufficient',
        'an authorization must grant at least one operation'
      );
    const credential = await adapter.connect(input.account);
    const authorizationId = newEntityId();
    const record: ConnectorAuthorizationRecord = {
      authorizationId,
      connectorId: adapter.id,
      ownerUserId: input.userId,
      visibility: input.visibility,
      accountLabel:
        typeof input.account['accountLabel'] === 'string' && input.account['accountLabel'].trim()
          ? input.account['accountLabel'].trim().slice(0, 200)
          : `${adapter.title} account`,
      grantedOperations: [...new Set(granted)],
      status: 'active',
      connectedAt: new Date().toISOString(),
      revokedAt: null,
      expiresAt: null,
      credential
    };
    await this.options.store.modifyRecord(input.tenantId, this.keyOf(authorizationId), () =>
      record
    );
    return viewOf(record);
  }

  /** The user's own authorizations plus organization-shared ones (views only). */
  async list(tenantId: string, userId: string): Promise<readonly ConnectorAuthorizationView[]> {
    const entries = await this.options.store.listRecords(tenantId);
    const views: ConnectorAuthorizationView[] = [];
    for (const entry of entries) {
      if (!entry.key.startsWith(`${CONNECTOR_SCOPE}/`)) continue;
      const payload = await this.options.store.readRecord(tenantId, entry.key);
      if (payload === undefined) continue;
      const record = parseRecord(payload, entry.key);
      if (record.ownerUserId === userId || record.visibility === 'organization')
        views.push(viewOf(record));
    }
    return views;
  }

  /**
   * 撤销传播 (revoke propagation): owner-only. The sealed credential stays in
   * the record (evidence, not deletion) but every later resolution refuses —
   * personal rows are never taken over by another member.
   */
  async revoke(tenantId: string, userId: string, authorizationId: string): Promise<ConnectorAuthorizationView> {
    // modifyRecord's contract: a mutate that returns undefined leaves the
    // record untouched and hands back the CURRENT payload — the already-revoked
    // path is exactly that, so one call covers revoke and idempotent re-revoke.
    const updated = await this.options.store.modifyRecord(tenantId, this.keyOf(authorizationId), async (current) => {
      if (current === undefined)
        throw new ConnectorAuthorizationError(
          'connector_not_found',
          `connector authorization ${authorizationId} does not exist`
        );
      const record = parseRecord(current, authorizationId);
      if (record.ownerUserId !== userId)
        throw new ConnectorAuthorizationError(
          'connector_unauthorized',
          'only the authorizing user may revoke a connector authorization'
        );
      if (effectiveConnectorStatus(record) === 'revoked') return undefined;
      return { ...record, status: 'revoked', revokedAt: new Date().toISOString() };
    });
    if (updated === undefined)
      throw new ConnectorAuthorizationError(
        'connector_not_found',
        `connector authorization ${authorizationId} does not exist`
      );
    return viewOf(parseRecord(updated, authorizationId));
  }

  /** Explicit refresh (user-initiated or scheduled): rotates the credential
   *  material under the store lock; a terminal 'expired' answer marks the
   *  authorization expired for good. */
  async refresh(tenantId: string, authorizationId: string): Promise<ConnectorAuthorizationView> {
    const adapter = await this.refreshingAdapter(tenantId, authorizationId);
    const updated = await this.options.store.modifyRecord(
      tenantId,
      this.keyOf(authorizationId),
      async (current) => this.refreshMutation(adapter, current, authorizationId)
    );
    return viewOf(parseRecord(updated, authorizationId));
  }

  private async refreshingAdapter(
    tenantId: string,
    authorizationId: string
  ): Promise<ConnectorAdapter> {
    const payload = await this.options.store.readRecord(tenantId, this.keyOf(authorizationId));
    if (payload === undefined)
      throw new ConnectorAuthorizationError(
        'connector_not_found',
        `connector authorization ${authorizationId} does not exist`
      );
    const record = parseRecord(payload, authorizationId);
    const adapter = this.adapterOf(record.connectorId);
    if (!adapter)
      throw new ConnectorAuthorizationError(
        'connector_unknown',
        `connector ${record.connectorId} is not composed on this runtime`
      );
    return adapter;
  }

  private async refreshMutation(
    adapter: ConnectorAdapter,
    current: unknown,
    authorizationId: string
  ): Promise<Record<string, unknown> | undefined> {
    if (current === undefined)
      throw new ConnectorAuthorizationError(
        'connector_not_found',
        `connector authorization ${authorizationId} does not exist`
      );
    const record = parseRecord(current, authorizationId);
    // Revoked authorizations never refresh (undefined = leave untouched).
    if (effectiveConnectorStatus(record) === 'revoked') return undefined;
    const refreshed = await adapter.refresh(record.credential);
    if (refreshed.kind === 'expired')
      return {
        ...record,
        status: 'expired',
        expiresAt: record.expiresAt ?? new Date().toISOString()
      } as unknown as Record<string, unknown>;
    return {
      ...record,
      status: 'active',
      expiresAt: refreshed.expiresAt ?? null,
      credential: refreshed.credential
    } as unknown as Record<string, unknown>;
  }

  /**
   * Admission-time authorization check + sealed facts: the record must exist,
   * be live (revoked/expired refuse), be usable by this principal (personal =
   * owner only — 跨账号误用 refuses), and grant every requested operation.
   * Never returns credential material.
   */
  async authorizeUse(
    tenantId: string,
    principalUserId: string,
    selection: {
      readonly connectorId: string;
      readonly authorizationId: string;
      readonly operations: readonly string[];
    }
  ): Promise<ConnectorUseFacts> {
    const adapter = this.adapterOf(selection.connectorId);
    if (!adapter)
      throw new ConnectorAuthorizationError(
        'connector_unknown',
        `connector ${selection.connectorId} is not composed on this runtime`
      );
    const payload = await this.options.store.readRecord(
      tenantId,
      this.keyOf(selection.authorizationId)
    );
    if (payload === undefined)
      throw new ConnectorAuthorizationError(
        'connector_not_found',
        `connector authorization ${selection.authorizationId} does not exist`
      );
    const record = parseRecord(payload, selection.authorizationId);
    if (record.connectorId !== selection.connectorId)
      throw new ConnectorAuthorizationError(
        'connector_not_found',
        `connector authorization ${selection.authorizationId} does not belong to connector ${selection.connectorId}`
      );
    const status = effectiveConnectorStatus(record);
    if (status === 'revoked')
      throw new ConnectorAuthorizationError(
        'connector_revoked',
        `connector authorization ${selection.authorizationId} was revoked`
      );
    if (status === 'expired')
      throw new ConnectorAuthorizationError(
        'connector_expired',
        `connector authorization ${selection.authorizationId} expired`
      );
    if (record.visibility === 'personal' && record.ownerUserId !== principalUserId)
      throw new ConnectorAuthorizationError(
        'connector_unauthorized',
        'a personal connector authorization is usable only by the account that created it'
      );
    const granted = new Set(record.grantedOperations);
    for (const operation of selection.operations) {
      if (!granted.has(operation))
        throw new ConnectorAuthorizationError(
          'connector_scope_insufficient',
          `operation ${operation} is not part of authorization ${selection.authorizationId}`
        );
      if (!adapter.operations.some((entry) => entry.id === operation))
        throw new ConnectorAuthorizationError(
          'connector_unknown',
          `connector ${selection.connectorId} does not expose operation ${operation}`
        );
    }
    return {
      authorizationId: record.authorizationId,
      connectorId: record.connectorId,
      ownerUserId: record.ownerUserId,
      accountLabel: record.accountLabel,
      visibility: record.visibility,
      grantedOperations: [...record.grantedOperations]
    };
  }

  /**
   * Dispatch-time resolution for the execution lane: full `authorizeUse`
   * revalidation, then the adapter + sealed credential handoff. The credential
   * crosses ONLY into the adapter's invoke call — it is never returned to a
   * caller or sealed into a binding.
   */
  async resolveForInvoke(
    tenantId: string,
    principalUserId: string,
    selection: {
      readonly connectorId: string;
      readonly authorizationId: string;
      readonly operations: readonly string[];
    }
  ): Promise<{ readonly adapter: ConnectorAdapter; readonly facts: ConnectorUseFacts }> {
    const facts = await this.authorizeUse(tenantId, principalUserId, selection);
    const adapter = this.adapterOf(facts.connectorId);
    if (!adapter)
      throw new ConnectorAuthorizationError(
        'connector_unknown',
        `connector ${facts.connectorId} is not composed on this runtime`
      );
    const payload = await this.options.store.readRecord(
      tenantId,
      this.keyOf(facts.authorizationId)
    );
    // authorizeUse already proved the record live; a vanish between the two
    // reads is a concurrent delete — fail closed, never guess.
    if (payload === undefined)
      throw new ConnectorAuthorizationError(
        'connector_not_found',
        `connector authorization ${facts.authorizationId} disappeared during resolution`
      );
    return { adapter, facts };
  }

  /**
   * One refresh retry after the adapter reported an expired token, under the
   * store lock. Returns the rotated credential, or null when the
   * authorization is gone/unusable — the caller settles the call honestly.
   */
  async refreshForInvoke(
    tenantId: string,
    authorizationId: string
  ): Promise<{ ok: true; credential: unknown } | { ok: false }> {
    let adapter: ConnectorAdapter;
    try {
      adapter = await this.refreshingAdapter(tenantId, authorizationId);
    } catch {
      return { ok: false };
    }
    try {
      const updated = await this.options.store.modifyRecord(
        tenantId,
        this.keyOf(authorizationId),
        async (current) => this.refreshMutation(adapter, current, authorizationId)
      );
      const record = parseRecord(updated, authorizationId);
      if (effectiveConnectorStatus(record) !== 'active') return { ok: false };
      return { ok: true, credential: record.credential };
    } catch {
      return { ok: false };
    }
  }

  /** The sealed credential for an invoke attempt (post-authorization). */
  async credentialOf(
    tenantId: string,
    authorizationId: string
  ): Promise<unknown> {
    const payload = await this.options.store.readRecord(tenantId, this.keyOf(authorizationId));
    if (payload === undefined)
      throw new ConnectorAuthorizationError(
        'connector_not_found',
        `connector authorization ${authorizationId} does not exist`
      );
    return parseRecord(payload, authorizationId).credential;
  }
}
