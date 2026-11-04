import { migrateLocalOwnerTables } from '@keeco/identity/portable';
import { newEntityId, isEntityId } from '@keeco/ids';
import type { SqliteDatabase } from '@keeco/storage';
import { CoreMemoryError } from './core-memory.js';
import { CallGate } from './admission.js';
import type { MemoryCommands, MemoryWritePolicySource, MemoryWriteTarget } from './commands.js';
import {
  memoryMaterialDigest,
  type ResourceMemoryProvider,
  type ResourceMemoryRequest,
  type ResourceMemoryMaterials
} from './materials.js';

/** Host resolves a verified actor to the authoritative account; request userId is never an account claim. */
export interface PersonalMemoryAuthority {
  resolve(request: ResourceMemoryRequest, write: boolean): Promise<{ ownerId: string } | null>;
}
export class SqlitePersonalMemory
  implements MemoryCommands, MemoryWritePolicySource, ResourceMemoryProvider
{
  private readonly gate = new CallGate();
  private constructor(
    private readonly db: SqliteDatabase,
    private readonly authority: PersonalMemoryAuthority
  ) {}
  static async open(db: SqliteDatabase, authority: PersonalMemoryAuthority) {
    await db.migrate('personal-memory', 1, [
      {
        sql: 'CREATE TABLE personal_memory(account_id TEXT PRIMARY KEY,id TEXT NOT NULL UNIQUE,revision INTEGER NOT NULL,body TEXT NOT NULL,deleted INTEGER NOT NULL)'
      },
      {
        sql: 'CREATE TABLE personal_memory_versions(account_id TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,deleted INTEGER NOT NULL,PRIMARY KEY(account_id,revision))'
      },
      {
        sql: 'CREATE TABLE personal_memory_commands(account_id TEXT NOT NULL,command_id TEXT NOT NULL,fingerprint TEXT NOT NULL,receipt TEXT NOT NULL,PRIMARY KEY(account_id,command_id))'
      }
    ]);
    await migrateLocalOwnerTables(db, 'personal_memory', [
      { table: 'personal_memory', legacyColumn: 'account_id', ownerColumn: 'owner_id' },
      { table: 'personal_memory_versions', legacyColumn: 'account_id', ownerColumn: 'owner_id' },
      { table: 'personal_memory_commands', legacyColumn: 'account_id', ownerColumn: 'owner_id' }
    ]);
    return new SqlitePersonalMemory(db, authority);
  }
  close() {
    this.gate.close();
  }
  drain() {
    return this.gate.drain();
  }
  private async resolve(request: ResourceMemoryRequest, write: boolean) {
    request.signal?.throwIfAborted();
    const value = await this.authority.resolve(request, write);
    if (!value || !isEntityId(value.ownerId)) throw new CoreMemoryError('memory_denied');
    return value.ownerId;
  }
  async writePolicy(request: ResourceMemoryRequest) {
    const id = await this.resolve(request, true);
    return { scopes: [{ kind: 'personal' as const, id, enabled: true }] };
  }
  command(
    request: ResourceMemoryRequest,
    input: MemoryWriteTarget & { expectedRevision?: number },
    commandId: string
  ) {
    return this.gate.run(
      () => new Error('core_memory_closed'),
      async () => {
        const ownerId = await this.resolve(request, true);
        if (
          input.scope !== 'personal' ||
          (input.scopeId !== undefined && input.scopeId !== ownerId)
        )
          throw new CoreMemoryError('memory_denied');
        if (
          !commandId ||
          commandId.length > 200 ||
          (!input.forget && typeof input.text !== 'string') ||
          Buffer.byteLength(input.text ?? '') > 65536
        )
          throw new CoreMemoryError('memory_invalid');
        const body = input.forget ? '' : input.text!;
        const fingerprint = memoryMaterialDigest(
          JSON.stringify([body, input.forget, input.expectedRevision ?? null])
        );
        return this.db.coordinate(`personal-memory:${ownerId}`, async () => {
          const prior = (
            await this.db.query(
              'SELECT fingerprint,receipt FROM personal_memory_commands WHERE owner_id=? AND command_id=?',
              [ownerId, commandId]
            )
          ).rows[0];
          if (prior) {
            if ((await this.resolve(request, true)) !== ownerId)
              throw new CoreMemoryError('memory_denied');
            if (prior.fingerprint !== fingerprint) throw new CoreMemoryError('memory_conflict');
            return {
              ...(JSON.parse(String(prior.receipt)) as { id: string; revision: number }),
              replayed: true
            };
          }
          const row = (
            await this.db.query('SELECT id,revision FROM personal_memory WHERE owner_id=?', [
              ownerId
            ])
          ).rows[0];
          if (
            input.expectedRevision !== undefined &&
            input.expectedRevision !== Number(row?.revision ?? 0)
          )
            throw new CoreMemoryError('memory_conflict');
          const receipt = {
            id: row ? String(row.id) : newEntityId(),
            revision: Number(row?.revision ?? 0) + 1,
            replayed: false
          };
          if ((await this.resolve(request, true)) !== ownerId)
            throw new CoreMemoryError('memory_denied');
          request.signal?.throwIfAborted();
          await this.db.transaction([
            row
              ? {
                  sql: 'UPDATE personal_memory SET revision=?,body=?,deleted=? WHERE owner_id=? AND revision=? RETURNING id',
                  params: [
                    receipt.revision,
                    body,
                    Number(input.forget),
                    ownerId,
                    Number(row.revision)
                  ],
                  expectRows: 1
                }
              : {
                  sql: 'INSERT INTO personal_memory VALUES(?,?,?,?,?)',
                  params: [ownerId, receipt.id, receipt.revision, body, Number(input.forget)]
                },
            {
              sql: 'INSERT INTO personal_memory_versions VALUES(?,?,?,?)',
              params: [ownerId, receipt.revision, body, Number(input.forget)]
            },
            {
              sql: 'INSERT INTO personal_memory_commands VALUES(?,?,?,?)',
              params: [ownerId, commandId, fingerprint, JSON.stringify(receipt)]
            }
          ]);
          return receipt;
        });
      }
    );
  }
  readMaterials(request: ResourceMemoryRequest): Promise<ResourceMemoryMaterials> {
    return this.gate.run(
      () => new Error('core_memory_closed'),
      async () => {
        const ownerId = await this.resolve(request, false);
        const row = (
          await this.db.query('SELECT * FROM personal_memory WHERE owner_id=? AND deleted=0', [
            ownerId
          ])
        ).rows[0];
        if ((await this.resolve(request, false)) !== ownerId)
          throw new CoreMemoryError('memory_denied');
        return {
          format: 'keeco.resource-memory.v1',
          scope: {
            kind: 'resource',
            tenantId: request.tenantId,
            userId: request.userId,
            sessionId: request.sessionId
          },
          trust: 'reference',
          materials: row
            ? [
                {
                  source: {
                    provider: 'keeco.core-memory',
                    resourceType: 'personal',
                    id: String(row.id),
                    part: 'markdown',
                    revision: String(row.revision),
                    digest: memoryMaterialDigest(String(row.body))
                  },
                  label: '个人记忆',
                  visibility: 'private',
                  form: 'original',
                  mediaType: 'text/plain',
                  text: String(row.body)
                }
              ]
            : []
        };
      }
    );
  }
}
