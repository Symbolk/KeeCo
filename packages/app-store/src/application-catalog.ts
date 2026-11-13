import { newEntityId } from '@keeco/ids';
import { parseAppDefinitionYaml } from './app-definition.js';
import {
  appEntityIdSchema,
  appItemInputSchema,
  appItemSchema,
  appOwnerSchema,
  appVersionInputSchema,
  appVersionSchema,
  type AppItem,
  type AppItemInput,
  type AppOwner,
  type AppVersion,
  type AppVersionInput
} from '@keeco/contracts';

export class ApplicationError extends Error {
  constructor(
    readonly code:
      | 'app_not_found'
      | 'app_conflict'
      | 'app_invalid'
      | 'app_revoked'
      | 'app_forbidden'
      | 'app_unavailable'
  ) {
    super(code);
    this.name = 'ApplicationError';
  }
}

export type ApplicationSqlValue = string | number | null;
export interface ApplicationStatement {
  sql: string;
  params?: ApplicationSqlValue[];
  expectRows?: number;
  beforeCommit?: true;
  repeatableRead?: true;
}
/** Borrowed database handle. Implementations own atomic batches and coordination. */
export interface ApplicationDatabase {
  read(sql: string, params: ApplicationSqlValue[]): Promise<Record<string, unknown>[]>;
  write(statements: ApplicationStatement[]): Promise<void>;
  coordinate<T>(work: () => Promise<T>): Promise<T>;
  withCommitGuard?<T>(guards: ApplicationStatement[], work: () => Promise<T>): Promise<T>;
}

export interface AppCatalog {
  create(owner: AppOwner, input: AppItemInput): Promise<AppItem>;
  get(owner: AppOwner, appId: string): Promise<AppItem | null>;
  list(owner: AppOwner): Promise<AppItem[]>;
  appendVersion(owner: AppOwner, appId: string, input: AppVersionInput): Promise<AppVersion>;
  getVersion(owner: AppOwner, appId: string, versionId: string): Promise<AppVersion | null>;
  listVersions(owner: AppOwner, appId: string): Promise<AppVersion[]>;
  publish(
    owner: AppOwner,
    appId: string,
    versionId: string,
    expectedRevision: number
  ): Promise<AppItem>;
  withdraw(owner: AppOwner, appId: string, expectedRevision: number): Promise<AppItem>;
  revoke(
    owner: AppOwner,
    appId: string,
    versionId: string,
    expectedRevision: number
  ): Promise<AppItem>;
}

const items = `SELECT a.*,h.version_id,h.revision,v.definition_json AS published_definition
  FROM applications a JOIN application_heads h ON h.app_id=a.id
  LEFT JOIN application_versions v ON v.id=h.version_id AND v.app_id=a.id`;
const visibility = `(a.owner_kind=? AND a.owner_id=?) OR
  (a.visibility='public' AND v.published_at IS NOT NULL AND v.revoked_at IS NULL)`;

function checked<T>(schema: { parse(value: unknown): T }, value: unknown): T {
  try {
    return schema.parse(value);
  } catch {
    throw new ApplicationError('app_invalid');
  }
}
function canonical(value: unknown): string {
  const normalize = (entry: unknown): unknown =>
    Array.isArray(entry)
      ? entry.map(normalize)
      : entry !== null && typeof entry === 'object'
        ? Object.fromEntries(
            Object.entries(entry)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([key, child]) => [key, normalize(child)])
          )
        : entry;
  return JSON.stringify(normalize(value));
}
function readItem(row: Record<string, unknown>): AppItem {
  const released = row['published_definition']
    ? JSON.parse(String(row['published_definition']))
    : null;
  return appItemSchema.parse({
    id: row['id'],
    owner: { kind: row['owner_kind'], id: row['owner_id'] },
    key: row['app_key'],
    kind: row['kind'],
    meta: released?.meta ?? JSON.parse(String(row['meta_json'])),
    visibility: row['visibility'],
    createdAt: row['created_at'],
    publication: { versionId: row['version_id'], revision: Number(row['revision']) }
  });
}
function readVersion(row: Record<string, unknown>): AppVersion {
  return appVersionSchema.parse({
    id: row['id'],
    appId: row['app_id'],
    artifactDigest: row['artifact_digest'],
    definition: JSON.parse(String(row['definition_json'])),
    appYaml: row['app_yaml'],
    createdAt: row['created_at'],
    revokedAt: row['revoked_at']
  });
}

/** Storage authority only. The publishing service must supply current admission evidence.
 * No old manifests, source projections, or generated execution bindings are accepted. */
export class StoredAppCatalog implements AppCatalog {
  constructor(private readonly db: ApplicationDatabase) {}

  async create(owner: AppOwner, input: AppItemInput): Promise<AppItem> {
    const actor = checked(appOwnerSchema, owner),
      data = checked(appItemInputSchema, input);
    const result: AppItem = {
      ...data,
      id: newEntityId(),
      owner: actor,
      createdAt: new Date().toISOString(),
      publication: { versionId: null, revision: 0 }
    };
    await this.db.coordinate(async () => {
      if (
        (
          await this.db.read(
            'SELECT id FROM applications WHERE owner_kind=? AND owner_id=? AND app_key=?',
            [actor.kind, actor.id, data.key]
          )
        ).length
      )
        throw new ApplicationError('app_conflict');
      await this.db.write([
        {
          sql: `INSERT INTO applications(id,owner_kind,owner_id,app_key,kind,meta_json,visibility,created_at) VALUES(?,?,?,?,?,?,?,?)`,
          params: [
            result.id,
            actor.kind,
            actor.id,
            data.key,
            data.kind,
            canonical(data.meta),
            data.visibility,
            result.createdAt
          ]
        },
        {
          sql: 'INSERT INTO application_heads(app_id,version_id,revision) VALUES(?,NULL,0)',
          params: [result.id]
        }
      ]);
    });
    return result;
  }

  async get(owner: AppOwner, appId: string): Promise<AppItem | null> {
    const actor = checked(appOwnerSchema, owner);
    checked(appEntityIdSchema, appId);
    const rows = await this.db.read(`${items} WHERE a.id=? AND (${visibility})`, [
      appId,
      actor.kind,
      actor.id
    ]);
    return rows[0] ? readItem(rows[0]) : null;
  }

  async list(owner: AppOwner): Promise<AppItem[]> {
    const actor = checked(appOwnerSchema, owner);
    return (
      await this.db.read(`${items} WHERE ${visibility} ORDER BY a.id`, [actor.kind, actor.id])
    ).map(readItem);
  }

  private async owned(owner: AppOwner, appId: string): Promise<AppItem> {
    const item = await this.get(owner, appId);
    if (!item || item.owner.kind !== owner.kind || item.owner.id !== owner.id)
      throw new ApplicationError('app_not_found');
    return item;
  }

  async appendVersion(owner: AppOwner, appId: string, input: AppVersionInput): Promise<AppVersion> {
    const data = checked(appVersionInputSchema, input);
    if (canonical(parseAppDefinitionYaml(data.appYaml)) !== canonical(data.definition))
      throw new ApplicationError('app_invalid');
    return this.db.coordinate(async () => {
      const app = await this.owned(owner, appId);
      if (data.definition.key !== app.key || data.definition.kind !== app.kind)
        throw new ApplicationError('app_invalid');
      const serialized = canonical(data.definition);
      const existing = (
        await this.db.read(
          'SELECT * FROM application_versions WHERE app_id=? AND version_label=?',
          [appId, data.definition.version]
        )
      )[0];
      if (existing) {
        if (
          existing['definition_json'] !== serialized ||
          existing['app_yaml'] !== data.appYaml ||
          existing['artifact_digest'] !== data.artifactDigest
        )
          throw new ApplicationError('app_conflict');
        return readVersion(existing);
      }
      const version: AppVersion = {
        ...data,
        id: newEntityId(),
        appId,
        createdAt: new Date().toISOString(),
        revokedAt: null
      };
      await this.db.write([
        {
          sql: `INSERT INTO application_versions(id,app_id,version_label,artifact_digest,definition_json,created_at,app_yaml) VALUES(?,?,?,?,?,?,?)`,
          params: [
            version.id,
            appId,
            data.definition.version,
            data.artifactDigest,
            serialized,
            version.createdAt,
            data.appYaml
          ]
        }
      ]);
      return version;
    });
  }

  async getVersion(owner: AppOwner, appId: string, versionId: string): Promise<AppVersion | null> {
    const actor = checked(appOwnerSchema, owner);
    checked(appEntityIdSchema, appId);
    checked(appEntityIdSchema, versionId);
    const row = (
      await this.db.read(
        `SELECT released.* FROM application_versions released
      JOIN applications a ON a.id=released.app_id JOIN application_heads h ON h.app_id=a.id
      LEFT JOIN application_versions v ON v.id=h.version_id AND v.app_id=a.id
      WHERE released.app_id=? AND released.id=? AND
      ((a.owner_kind=? AND a.owner_id=?) OR
       (a.visibility='public' AND released.published_at IS NOT NULL AND released.revoked_at IS NULL
        AND v.published_at IS NOT NULL AND v.revoked_at IS NULL))`,
        [appId, versionId, actor.kind, actor.id]
      )
    )[0];
    return row ? readVersion(row) : null;
  }

  async listVersions(owner: AppOwner, appId: string): Promise<AppVersion[]> {
    await this.owned(owner, appId);
    return (
      await this.db.read(
        'SELECT * FROM application_versions WHERE app_id=? ORDER BY created_at,id',
        [appId]
      )
    ).map(readVersion);
  }

  private checkRevision(app: AppItem, expected: number) {
    if (!Number.isSafeInteger(expected) || expected < 0) throw new ApplicationError('app_invalid');
    if (app.publication.revision !== expected) throw new ApplicationError('app_conflict');
  }

  async publish(
    owner: AppOwner,
    appId: string,
    versionId: string,
    expectedRevision: number
  ): Promise<AppItem> {
    return this.db.coordinate(async () => {
      const app = await this.owned(owner, appId);
      this.checkRevision(app, expectedRevision);
      const version = await this.getVersion(owner, appId, versionId);
      if (!version) throw new ApplicationError('app_not_found');
      if (version.revokedAt) throw new ApplicationError('app_revoked');
      await this.db.write([
        {
          sql: `UPDATE application_versions SET published_at=COALESCE(published_at,?) WHERE id=? AND app_id=? AND revoked_at IS NULL`,
          params: [new Date().toISOString(), versionId, appId],
          expectRows: 1
        },
        {
          sql: 'UPDATE application_heads SET version_id=?,revision=revision+1 WHERE app_id=? AND revision=?',
          params: [versionId, appId, expectedRevision],
          expectRows: 1
        }
      ]);
      return {
        ...app,
        meta: version.definition.meta,
        publication: { versionId, revision: expectedRevision + 1 }
      };
    });
  }

  async withdraw(owner: AppOwner, appId: string, expectedRevision: number): Promise<AppItem> {
    return this.db.coordinate(async () => {
      const app = await this.owned(owner, appId);
      this.checkRevision(app, expectedRevision);
      await this.db.write([
        {
          sql: 'UPDATE application_heads SET version_id=NULL,revision=revision+1 WHERE app_id=? AND revision=?',
          params: [appId, expectedRevision],
          expectRows: 1
        }
      ]);
      return (await this.get(owner, appId))!;
    });
  }

  async revoke(
    owner: AppOwner,
    appId: string,
    versionId: string,
    expectedRevision: number
  ): Promise<AppItem> {
    return this.db.coordinate(async () => {
      const app = await this.owned(owner, appId);
      this.checkRevision(app, expectedRevision);
      if (!(await this.getVersion(owner, appId, versionId)))
        throw new ApplicationError('app_not_found');
      await this.db.write([
        {
          sql: 'UPDATE application_versions SET revoked_at=COALESCE(revoked_at,?) WHERE app_id=? AND id=?',
          params: [new Date().toISOString(), appId, versionId],
          expectRows: 1
        },
        {
          sql: 'UPDATE application_heads SET version_id=CASE WHEN version_id=? THEN NULL ELSE version_id END,revision=revision+1 WHERE app_id=? AND revision=?',
          params: [versionId, appId, expectedRevision],
          expectRows: 1
        }
      ]);
      return (await this.get(owner, appId))!;
    });
  }
}
