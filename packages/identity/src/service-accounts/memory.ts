import type { IdentityStore } from '../store.js';
import { MemoryDirectoryTx } from '../authorization-memory.js';
import type { DirectoryTx } from '../role-directory.js';
import type {
  ServiceAccountPrincipal,
  ServiceAccountReadQuery,
  ServiceAccountStore
} from './port.js';
import type {
  ServiceAccountGrant,
  ServiceAccountOwnerFact,
  ServiceAccountRecord,
  ServiceAccountWriteInput
} from './types.js';
import { ServiceAccountError, newServiceAccountId } from './types.js';

/**
 * In-memory service-account store — the behavioral-test and no-database
 * backend. Contract twin of PgServiceAccountStore: writes are staged on the
 * caller's memory transaction (visible only at commit, undone on failure),
 * the owner is validated against the injected user store exactly like the
 * legacy INSERT..SELECT join, and foreign/absent transaction handles are
 * rejected before anything is staged.
 */
export class InMemoryServiceAccountStore implements ServiceAccountStore {
  private readonly records = new Map<string, ServiceAccountRecord>();

  constructor(private readonly users: IdentityStore) {}

  private ownTx(tx: DirectoryTx): MemoryDirectoryTx {
    if (!(tx instanceof MemoryDirectoryTx)) {
      throw new Error('transaction handle required by InMemoryServiceAccountStore');
    }
    return tx;
  }

  private async requireOwner(tenantId: string, ownerUserId: string): Promise<void> {
    // Legacy createAccountSQL join: same tenant, active, exists. The blank
    // owner must already have been defaulted by the service.
    const owner = await this.users.getUser(ownerUserId);
    if (!owner || owner.tenantId !== tenantId || owner.status !== 'active') {
      throw new ServiceAccountError(
        'invalid',
        'invalid_owner',
        'service account owner must be an active user in the same tenant'
      );
    }
  }

  async create(input: ServiceAccountWriteInput, tx: DirectoryTx): Promise<ServiceAccountRecord> {
    const staged = this.ownTx(tx);
    await this.requireOwner(input.tenantId, input.ownerUserId ?? '');
    const now = new Date().toISOString();
    let id = newServiceAccountId();
    while (this.records.has(id)) id = newServiceAccountId();
    const record: ServiceAccountRecord = {
      id,
      tenantId: input.tenantId,
      ownerUserId: input.ownerUserId ?? '',
      name: input.name,
      description: input.description ?? '',
      status: input.status === 'disabled' ? 'disabled' : 'active',
      scopes: [...(input.scopes ?? [])],
      endpointScope: [...(input.endpointScope ?? [])],
      modelScope: [...(input.modelScope ?? [])],
      workspaceScope: [...(input.workspaceScope ?? [])],
      ipAllowlist: [...(input.ipAllowlist ?? [])],
      revision: 1,
      createdAt: now,
      updatedAt: now
    };
    staged.stage(
      () => this.records.set(id, record),
      () => this.records.delete(id)
    );
    return record;
  }

  async update(
    id: string,
    input: ServiceAccountWriteInput,
    tx: DirectoryTx
  ): Promise<ServiceAccountRecord> {
    const staged = this.ownTx(tx);
    await this.requireOwner(input.tenantId, input.ownerUserId ?? '');
    const existing = this.records.get(id);
    if (!existing || existing.tenantId !== input.tenantId) {
      throw new ServiceAccountError(
        'not_found',
        'service_account_not_found',
        'service account not found'
      );
    }
    const next: ServiceAccountRecord = {
      ...existing,
      ownerUserId: input.ownerUserId ?? '',
      name: input.name,
      description: input.description ?? '',
      status: input.status === 'disabled' ? 'disabled' : 'active',
      scopes: [...(input.scopes ?? [])],
      endpointScope: [...(input.endpointScope ?? [])],
      modelScope: [...(input.modelScope ?? [])],
      workspaceScope: [...(input.workspaceScope ?? [])],
      ipAllowlist: [...(input.ipAllowlist ?? [])],
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString()
    };
    staged.stage(
      () => this.records.set(id, next),
      () => this.records.set(id, existing)
    );
    return next;
  }

  async list(tenantId: string): Promise<ServiceAccountRecord[]> {
    return [...this.records.values()]
      .filter((record) => record.tenantId === tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }

  async get(tenantId: string, id: string): Promise<ServiceAccountRecord | null> {
    const record = this.records.get(id);
    return record && record.tenantId === tenantId ? record : null;
  }

  async authorize(tenantId: string, id: string): Promise<ServiceAccountGrant | null> {
    const record = await this.get(tenantId, id);
    if (!record || record.status !== 'active') return null;
    return {
      ownerUserId: record.ownerUserId,
      scopes: record.scopes,
      endpointScope: record.endpointScope,
      modelScope: record.modelScope,
      workspaceScope: record.workspaceScope,
      ipAllowlist: record.ipAllowlist
    };
  }

  async readPrincipal(query: ServiceAccountReadQuery): Promise<ServiceAccountPrincipal | null> {
    const record = await this.get(query.tenantId, query.subjectId);
    if (!record) return null;
    return {
      kind: 'service',
      id: record.id,
      tenantId: record.tenantId,
      status: record.status,
      revision: record.revision,
      ownerUserId: record.ownerUserId,
      owner: await this.ownerFact(record.tenantId, record.ownerUserId),
      scopes: record.scopes,
      endpointScope: record.endpointScope,
      modelScope: record.modelScope,
      workspaceScope: record.workspaceScope,
      ipAllowlist: record.ipAllowlist,
      workspaceAllowed:
        query.workspaceId === undefined
          ? null
          : record.workspaceScope.length === 0 || record.workspaceScope.includes(query.workspaceId)
    };
  }

  /** The owner join, as a fact: same tenant, or the owner is 'missing'. */
  private async ownerFact(tenantId: string, ownerUserId: string): Promise<ServiceAccountOwnerFact> {
    const owner = await this.users.getUser(ownerUserId);
    if (!owner || owner.tenantId !== tenantId) return { userId: ownerUserId, status: 'missing' };
    return { userId: ownerUserId, status: owner.status };
  }
}
