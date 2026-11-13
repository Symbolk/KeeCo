import { StoredAppConnections, type AppConnections } from './application-connections.js';
import { newEntityId } from '@keeco/ids';
import {
  appEntityIdSchema,
  appHostTargetSchema,
  appOwnerSchema,
  appInstallationSchema,
  appInstallRequestSchema,
  appInstallationControlSchema,
  appInstallationFailureSchema,
  appPreparedRevisionSchema,
  type AppPreparedRevision,
  type AppInstallationFailure,
  type AppHostTarget,
  type AppInstallation,
  type AppInstallationControl,
  type AppInstallRequest,
  type AppOwner
} from '@keeco/contracts';
import {
  ApplicationError,
  type AppCatalog,
  type ApplicationDatabase,
  type ApplicationStatement
} from './application-catalog.js';
import { validateApplicationConfiguration } from './application-configuration.js';

export interface AppInstallations {
  readonly connections: AppConnections;
  withRecordCommitGuard<T>(expected: AppInstallation, work: () => Promise<T>): Promise<T>;
  /** Owner-provided predicates, to be executed in the caller's atomic transaction. */
  useCommitGuards(
    owner: AppOwner,
    installationId: string,
    runtimeId: string,
    revisionId: string,
    controlRevision: number
  ): Promise<ApplicationStatement[]>;
  withUseCommitGuard<T>(
    owner: AppOwner,
    installationId: string,
    runtimeId: string,
    revisionId: string,
    controlRevision: number,
    work: () => Promise<T>
  ): Promise<T>;
  request(
    owner: AppOwner,
    target: AppHostTarget,
    input: AppInstallRequest
  ): Promise<AppInstallation>;
  get(owner: AppOwner, installationId: string): Promise<AppInstallation | null>;
  list(owner: AppOwner): Promise<AppInstallation[]>;
  control(
    owner: AppOwner,
    installationId: string,
    input: AppInstallationControl
  ): Promise<AppInstallation>;
  configure(
    owner: AppOwner,
    installationId: string,
    expectedRevision: number,
    configuration: unknown
  ): Promise<AppInstallation>;
  history(owner: AppOwner, installationId: string): Promise<AppInstallation[]>;
  revisions(owner: AppOwner, installationId: string): Promise<AppPreparedRevision[]>;
  changeVersion(
    owner: AppOwner,
    installationId: string,
    expectedRevision: number,
    versionId: string,
    configuration: unknown
  ): Promise<AppInstallation>;
  completeRemoval(
    owner: AppOwner,
    installationId: string,
    expectedRevision: number
  ): Promise<AppInstallation>;
  beginPreparation(
    owner: AppOwner,
    installationId: string,
    target: AppHostTarget,
    runtimeId: string,
    expectedRevision: number,
    ttlMs?: number
  ): Promise<AppPreparation>;
  inspectPreparation(owner: AppOwner, lease: AppPreparationLease): Promise<AppInstallation>;
  renewPreparation(
    owner: AppOwner,
    lease: AppPreparationLease,
    ttlMs?: number
  ): Promise<AppPreparationLease>;
  commitPreparation(
    owner: AppOwner,
    lease: AppPreparationLease,
    revision: AppPreparedRevision
  ): Promise<AppInstallation>;
  failPreparation(
    owner: AppOwner,
    lease: AppPreparationLease,
    failure: AppInstallationFailure
  ): Promise<AppInstallation>;
  effectiveRevision(
    owner: AppOwner,
    installationId: string,
    runtimeId: string
  ): Promise<AppPreparedRevision | null>;
}

export interface AppPreparationLease {
  id: string;
  installationId: string;
  runtimeId: string;
  controlRevision: number;
  expiresAt: number;
}
export interface AppPreparation {
  installation: AppInstallation;
  lease: AppPreparationLease;
}

function normalized(value: unknown): unknown {
  return Array.isArray(value)
    ? value.map(normalized)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([key, child]) => [key, normalized(child)])
        )
      : value;
}
function read(row: Record<string, unknown>): AppInstallation {
  return appInstallationSchema.parse(JSON.parse(String(row['record_json'])));
}

/** Request/control persistence. Only a preparation coordinator may establish an
 * effective revision; creating a row never reports a working installation. */
export class StoredAppInstallations implements AppInstallations {
  readonly connections: AppConnections;
  constructor(
    private readonly db: ApplicationDatabase,
    private readonly catalog: AppCatalog,
    private readonly now: () => number = Date.now
  ) {
    this.connections = new StoredAppConnections(db, catalog, {
      get: (owner, id) => this.get(owner, id),
      write: (record, revision) => this.write(record, revision)
    });
  }

  async withRecordCommitGuard<T>(expected: AppInstallation, work: () => Promise<T>): Promise<T> {
    const record = appInstallationSchema.parse(expected);
    if (!this.db.withCommitGuard) throw new ApplicationError('app_unavailable');
    return this.db.withCommitGuard(
      [
        {
          sql: `SELECT i.id FROM application_installations i
      JOIN application_versions v ON v.id=? AND v.app_id=i.app_id
      WHERE i.id=? AND i.owner_kind=? AND i.owner_id=? AND i.record_json=?
      AND v.published_at IS NOT NULL AND v.revoked_at IS NULL`,
          params: [
            record.requestedVersionId,
            record.id,
            record.owner.kind,
            record.owner.id,
            JSON.stringify(record)
          ],
          expectRows: 1,
          beforeCommit: true
        }
      ],
      work
    );
  }

  async withUseCommitGuard<T>(
    owner: AppOwner,
    installationId: string,
    runtimeId: string,
    revisionId: string,
    controlRevision: number,
    work: () => Promise<T>
  ): Promise<T> {
    if (!this.db.withCommitGuard) throw new ApplicationError('app_unavailable');
    return this.db.withCommitGuard(
      await this.useCommitGuards(owner, installationId, runtimeId, revisionId, controlRevision),
      work
    );
  }

  async useCommitGuards(
    owner: AppOwner,
    installationId: string,
    runtimeId: string,
    revisionId: string,
    controlRevision: number
  ): Promise<ApplicationStatement[]> {
    const revision = await this.effectiveRevision(owner, installationId, runtimeId);
    const record = await this.get(owner, installationId);
    if (
      !record ||
      !revision ||
      revision.id !== revisionId ||
      revision.controlRevision !== controlRevision ||
      record.controlRevision !== controlRevision
    )
      throw new ApplicationError('app_conflict');
    return [
      {
        sql: `SELECT i.id FROM application_installations i
        JOIN application_preparation_leases l ON l.installation_id=i.id
        JOIN application_prepared_revisions r ON r.installation_id=i.id AND r.id=?
        JOIN application_versions v ON v.id=r.version_id AND v.app_id=i.app_id
        JOIN applications a ON a.id=i.app_id
        JOIN application_heads h ON h.app_id=a.id
        JOIN application_versions current ON current.id=h.version_id AND current.app_id=a.id
        WHERE i.id=? AND i.owner_kind=? AND i.owner_id=? AND i.record_json=?
        AND l.runtime_id=? AND l.control_revision=? AND l.expires_at>__APP_NOW_MS__
        AND r.record_json=? AND v.published_at IS NOT NULL AND v.revoked_at IS NULL
        AND current.published_at IS NOT NULL AND current.revoked_at IS NULL
        AND ((a.owner_kind=? AND a.owner_id=?) OR a.visibility='public')`,
        params: [
          revisionId,
          record.id,
          record.owner.kind,
          record.owner.id,
          JSON.stringify(record),
          runtimeId,
          controlRevision,
          JSON.stringify(revision),
          record.owner.kind,
          record.owner.id
        ],
        expectRows: 1,
        beforeCommit: true
      }
    ];
  }

  async get(owner: AppOwner, installationId: string): Promise<AppInstallation | null> {
    const actor = appOwnerSchema.parse(owner);
    appEntityIdSchema.parse(installationId);
    const row = (
      await this.db.read(
        'SELECT record_json FROM application_installations WHERE id=? AND owner_kind=? AND owner_id=?',
        [installationId, actor.kind, actor.id]
      )
    )[0];
    return row ? read(row) : null;
  }
  async list(owner: AppOwner): Promise<AppInstallation[]> {
    const actor = appOwnerSchema.parse(owner);
    return (
      await this.db.read(
        'SELECT record_json FROM application_installations WHERE owner_kind=? AND owner_id=? ORDER BY id',
        [actor.kind, actor.id]
      )
    ).map(read);
  }
  private async current(owner: AppOwner, installationId: string, revision: number) {
    if (!Number.isSafeInteger(revision) || revision < 1) throw new ApplicationError('app_invalid');
    const record = await this.get(owner, installationId);
    if (!record) throw new ApplicationError('app_not_found');
    if (record.controlRevision !== revision) throw new ApplicationError('app_conflict');
    return record;
  }
  private write(record: AppInstallation, previousRevision: number): ApplicationStatement {
    appInstallationSchema.parse(record);
    return {
      sql: 'UPDATE application_installations SET control_revision=?,record_json=? WHERE id=? AND owner_kind=? AND owner_id=? AND control_revision=?',
      params: [
        record.controlRevision,
        JSON.stringify(record),
        record.id,
        record.owner.kind,
        record.owner.id,
        previousRevision
      ],
      expectRows: 1
    };
  }

  async request(
    owner: AppOwner,
    target: AppHostTarget,
    input: AppInstallRequest
  ): Promise<AppInstallation> {
    const actor = appOwnerSchema.parse(owner),
      host = appHostTargetSchema.parse(target),
      request = appInstallRequestSchema.parse(input);
    const requestJson = JSON.stringify(normalized({ target: host, input: request }));
    return this.db.coordinate(async () => {
      const existing = (
        await this.db.read(
          'SELECT record_json,request_json FROM application_installations WHERE owner_kind=? AND owner_id=? AND request_key=?',
          [actor.kind, actor.id, request.requestKey]
        )
      )[0];
      if (existing) {
        if (existing['request_json'] !== requestJson) throw new ApplicationError('app_conflict');
        return read(existing);
      }
      const version = await this.catalog.getVersion(actor, request.appId, request.versionId);
      if (!version) throw new ApplicationError('app_not_found');
      if (version.revokedAt) throw new ApplicationError('app_revoked');
      if (!version.definition.requirements.hosts.includes(host.host))
        throw new ApplicationError('app_unavailable');
      validateApplicationConfiguration(
        version.definition.requirements.configurationSchema,
        request.configuration
      );
      const now = new Date().toISOString();
      const record: AppInstallation = {
        id: newEntityId(),
        appId: request.appId,
        owner: actor,
        target: host,
        requestedVersionId: version.id,
        effective: null,
        configuration: request.configuration,
        connectionIds: [],
        grantIds: [],
        desiredState: 'enabled',
        observedState: 'pending',
        controlRevision: 1,
        failure: null,
        createdAt: now,
        updatedAt: now
      };
      await this.db.write([
        {
          sql: `SELECT released.id FROM application_versions released
          JOIN applications a ON a.id=released.app_id
          JOIN application_heads h ON h.app_id=a.id
          JOIN application_versions current ON current.id=h.version_id AND current.app_id=a.id
          WHERE released.id=? AND released.app_id=? AND released.published_at IS NOT NULL
          AND released.revoked_at IS NULL AND current.revoked_at IS NULL AND current.published_at IS NOT NULL
          AND ((a.owner_kind=? AND a.owner_id=?) OR a.visibility='public')`,
          params: [version.id, request.appId, actor.kind, actor.id],
          expectRows: 1
        },
        {
          sql: 'INSERT INTO application_installations(id,app_id,owner_kind,owner_id,request_key,request_json,control_revision,record_json) VALUES(?,?,?,?,?,?,?,?)',
          params: [
            record.id,
            record.appId,
            actor.kind,
            actor.id,
            request.requestKey,
            requestJson,
            1,
            JSON.stringify(record)
          ]
        }
      ]);
      return record;
    });
  }

  async control(
    owner: AppOwner,
    installationId: string,
    input: AppInstallationControl
  ): Promise<AppInstallation> {
    const command = appInstallationControlSchema.parse(input);
    return this.db.coordinate(async () => {
      const record = await this.current(owner, installationId, command.expectedRevision);
      if (record.desiredState === 'uninstalled' || record.desiredState === 'uninstalling')
        throw new ApplicationError('app_conflict');
      const desiredState =
        command.action === 'enable'
          ? 'enabled'
          : command.action === 'disable'
            ? 'disabled'
            : 'uninstalling';
      const next: AppInstallation = {
        ...record,
        desiredState,
        observedState: desiredState === 'enabled' ? 'pending' : desiredState,
        effective: null,
        failure: null,
        controlRevision: record.controlRevision + 1,
        updatedAt: new Date().toISOString()
      };
      await this.db.write([this.write(next, record.controlRevision), this.clearLease(record.id)]);
      return next;
    });
  }

  async configure(
    owner: AppOwner,
    installationId: string,
    expectedRevision: number,
    configuration: unknown
  ): Promise<AppInstallation> {
    return this.db.coordinate(async () => {
      const record = await this.current(owner, installationId, expectedRevision);
      if (record.desiredState !== 'enabled' && record.desiredState !== 'disabled')
        throw new ApplicationError('app_conflict');
      const version = await this.catalog.getVersion(owner, record.appId, record.requestedVersionId);
      if (!version || version.revokedAt) throw new ApplicationError('app_revoked');
      const validated = validateApplicationConfiguration(
        version.definition.requirements.configurationSchema,
        configuration
      );
      const next = appInstallationSchema.parse({
        ...record,
        configuration: validated,
        effective: null,
        failure: null,
        observedState: record.desiredState === 'disabled' ? 'disabled' : 'pending',
        controlRevision: record.controlRevision + 1,
        updatedAt: new Date().toISOString()
      });
      await this.db.write([
        this.archive(record),
        this.write(next, expectedRevision),
        this.clearLease(record.id)
      ]);
      return next;
    });
  }

  async history(owner: AppOwner, installationId: string): Promise<AppInstallation[]> {
    if (!(await this.get(owner, installationId))) throw new ApplicationError('app_not_found');
    return (
      await this.db.read(
        'SELECT record_json FROM application_installation_history WHERE installation_id=? ORDER BY id DESC',
        [installationId]
      )
    ).map(read);
  }
  private archive(record: AppInstallation): ApplicationStatement {
    return {
      sql: 'INSERT INTO application_installation_history(id,installation_id,record_json) VALUES(?,?,?)',
      params: [newEntityId(), record.id, JSON.stringify(record)]
    };
  }

  /** Owned immutable history is management evidence, never an executable binding. */
  async revisions(owner: AppOwner, installationId: string): Promise<AppPreparedRevision[]> {
    if (!(await this.get(owner, installationId))) throw new ApplicationError('app_not_found');
    const rows = await this.db.read(
      'SELECT record_json FROM application_prepared_revisions WHERE installation_id=? ORDER BY id DESC',
      [installationId]
    );
    return rows.map((row) =>
      appPreparedRevisionSchema.parse(JSON.parse(String(row['record_json'])))
    );
  }

  async changeVersion(
    owner: AppOwner,
    installationId: string,
    expectedRevision: number,
    versionId: string,
    configuration: unknown
  ): Promise<AppInstallation> {
    appEntityIdSchema.parse(versionId);
    return this.db.coordinate(async () => {
      const record = await this.current(owner, installationId, expectedRevision);
      if (!['enabled', 'disabled'].includes(record.desiredState))
        throw new ApplicationError('app_conflict');
      const app = await this.catalog.get(owner, record.appId);
      const version = await this.catalog.getVersion(owner, record.appId, versionId);
      const previous = await this.revisions(owner, installationId);
      const history = await this.history(owner, installationId);
      if (
        !version ||
        version.revokedAt ||
        (app?.publication.versionId !== versionId &&
          !previous.some((row) => row.versionId === versionId) &&
          !history.some((row) => row.requestedVersionId === versionId))
      )
        throw new ApplicationError('app_revoked');
      if (!version.definition.requirements.hosts.includes(record.target.host))
        throw new ApplicationError('app_unavailable');
      const next = appInstallationSchema.parse({
        ...record,
        requestedVersionId: versionId,
        configuration: validateApplicationConfiguration(
          version.definition.requirements.configurationSchema,
          configuration
        ),
        effective: null,
        failure: null,
        connectionIds: [],
        grantIds: [],
        observedState: record.desiredState === 'disabled' ? 'disabled' : 'pending',
        controlRevision: record.controlRevision + 1,
        updatedAt: new Date().toISOString()
      });
      await this.db.write([
        this.archive(record),
        this.write(next, expectedRevision),
        this.clearLease(record.id),
        { sql: 'DELETE FROM application_connections WHERE installation_id=?', params: [record.id] }
      ]);
      return next;
    });
  }

  /** Host-only completion after component disposal and app-specific binding cleanup. */
  async completeRemoval(
    owner: AppOwner,
    installationId: string,
    expectedRevision: number
  ): Promise<AppInstallation> {
    return this.db.coordinate(async () => {
      const record = await this.current(owner, installationId, expectedRevision);
      if (record.desiredState !== 'uninstalling') throw new ApplicationError('app_conflict');
      const next: AppInstallation = {
        ...record,
        desiredState: 'uninstalled',
        observedState: 'uninstalled',
        effective: null,
        failure: null,
        connectionIds: [],
        grantIds: [],
        controlRevision: record.controlRevision + 1,
        updatedAt: new Date().toISOString()
      };
      await this.db.write([
        this.write(next, expectedRevision),
        this.clearLease(record.id),
        { sql: 'DELETE FROM application_connections WHERE installation_id=?', params: [record.id] }
      ]);
      return next;
    });
  }

  private clearLease(installationId: string): ApplicationStatement {
    return {
      sql: 'DELETE FROM application_preparation_leases WHERE installation_id=?',
      params: [installationId]
    };
  }
  private expiry(ttlMs: number) {
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 120000)
      throw new ApplicationError('app_invalid');
    return this.now() + ttlMs;
  }
  private async liveLease(owner: AppOwner, lease: AppPreparationLease, allowExpired = false) {
    appEntityIdSchema.parse(lease.id);
    appEntityIdSchema.parse(lease.runtimeId);
    const record = await this.current(owner, lease.installationId, lease.controlRevision);
    const row = (
      await this.db.read(
        `SELECT id FROM application_preparation_leases
      WHERE installation_id=? AND id=? AND runtime_id=? AND control_revision=?${allowExpired ? '' : ' AND expires_at>?'}`,
        [
          record.id,
          lease.id,
          lease.runtimeId,
          lease.controlRevision,
          ...(allowExpired ? [] : [this.now()])
        ]
      )
    )[0];
    if (!row || record.desiredState !== 'enabled') throw new ApplicationError('app_conflict');
    return record;
  }
  private async availableVersion(owner: AppOwner, record: AppInstallation) {
    const app = await this.catalog.get(owner, record.appId);
    const version = await this.catalog.getVersion(owner, record.appId, record.requestedVersionId);
    if (!app?.publication.versionId || !version || version.revokedAt)
      throw new ApplicationError('app_revoked');
    return version;
  }

  /** Host-only lease acquisition; caller identity cannot supply a different host target. */
  async beginPreparation(
    owner: AppOwner,
    installationId: string,
    target: AppHostTarget,
    runtimeId: string,
    expectedRevision: number,
    ttlMs = 60000
  ): Promise<AppPreparation> {
    const host = appHostTargetSchema.parse(target);
    appEntityIdSchema.parse(runtimeId);
    const expiresAt = this.expiry(ttlMs);
    return this.db.coordinate(async () => {
      const record = await this.current(owner, installationId, expectedRevision);
      if (
        record.desiredState !== 'enabled' ||
        JSON.stringify(normalized(record.target)) !== JSON.stringify(normalized(host))
      )
        throw new ApplicationError('app_forbidden');
      const active = (
        await this.db.read(
          'SELECT id FROM application_preparation_leases WHERE installation_id=? AND expires_at>?',
          [record.id, this.now()]
        )
      )[0];
      if (active) throw new ApplicationError('app_conflict');
      await this.availableVersion(owner, record);
      const next: AppInstallation = {
        ...record,
        effective: null,
        observedState: 'pending',
        failure: null,
        controlRevision: record.controlRevision + 1,
        updatedAt: new Date(this.now()).toISOString()
      };
      const lease: AppPreparationLease = {
        id: newEntityId(),
        installationId: record.id,
        runtimeId,
        controlRevision: next.controlRevision,
        expiresAt
      };
      await this.db.write([
        this.clearLease(record.id),
        this.write(next, record.controlRevision),
        {
          sql: 'INSERT INTO application_preparation_leases(installation_id,id,runtime_id,control_revision,expires_at) VALUES(?,?,?,?,?)',
          params: [record.id, lease.id, runtimeId, lease.controlRevision, expiresAt]
        }
      ]);
      return { installation: next, lease };
    });
  }
  async inspectPreparation(owner: AppOwner, lease: AppPreparationLease): Promise<AppInstallation> {
    const record = await this.liveLease(owner, lease);
    await this.availableVersion(owner, record);
    return record;
  }
  async renewPreparation(
    owner: AppOwner,
    lease: AppPreparationLease,
    ttlMs = 60000
  ): Promise<AppPreparationLease> {
    const expiresAt = this.expiry(ttlMs);
    return this.db.coordinate(async () => {
      const record = await this.liveLease(owner, lease);
      await this.availableVersion(owner, record);
      await this.db.write([
        {
          sql: 'UPDATE application_preparation_leases SET expires_at=? WHERE installation_id=? AND id=? AND expires_at>?',
          params: [expiresAt, record.id, lease.id, this.now()],
          expectRows: 1
        }
      ]);
      return { ...lease, expiresAt };
    });
  }
  async commitPreparation(
    owner: AppOwner,
    lease: AppPreparationLease,
    input: AppPreparedRevision
  ): Promise<AppInstallation> {
    const revision = appPreparedRevisionSchema.parse(input);
    return this.db.coordinate(async () => {
      const record = await this.liveLease(owner, lease);
      const version = await this.availableVersion(owner, record);
      if (
        record.observedState !== 'pending' ||
        revision.installationId !== record.id ||
        revision.versionId !== record.requestedVersionId ||
        revision.controlRevision !== record.controlRevision ||
        revision.capabilities.some((cap) => cap.appId !== record.appId) ||
        revision.bindings.some(
          (binding) =>
            !version.definition.components.some(
              (component) => component.key === binding.componentKey
            )
        )
      )
        throw new ApplicationError('app_invalid');
      const next: AppInstallation = {
        ...record,
        effective: { versionId: revision.versionId, revisionId: revision.id },
        observedState: 'ready',
        failure: null,
        updatedAt: new Date(this.now()).toISOString()
      };
      await this.db.write([
        {
          sql: 'INSERT INTO application_prepared_revisions(id,installation_id,version_id,record_json) VALUES(?,?,?,?)',
          params: [revision.id, record.id, revision.versionId, JSON.stringify(revision)]
        },
        this.write(next, record.controlRevision)
      ]);
      return next;
    });
  }
  async failPreparation(
    owner: AppOwner,
    lease: AppPreparationLease,
    failure: AppInstallationFailure
  ): Promise<AppInstallation> {
    const checked = appInstallationFailureSchema.parse(failure);
    return this.db.coordinate(async () => {
      const record = await this.liveLease(owner, lease, true);
      const next: AppInstallation = {
        ...record,
        effective: null,
        observedState: 'failed',
        failure: checked,
        updatedAt: new Date(this.now()).toISOString()
      };
      await this.db.write([this.write(next, record.controlRevision), this.clearLease(record.id)]);
      return next;
    });
  }
  async effectiveRevision(
    owner: AppOwner,
    installationId: string,
    runtimeId: string
  ): Promise<AppPreparedRevision | null> {
    appEntityIdSchema.parse(runtimeId);
    return this.db.coordinate(async () => {
      const record = await this.get(owner, installationId);
      if (
        !record?.effective ||
        record.desiredState !== 'enabled' ||
        record.observedState !== 'ready'
      )
        return null;
      const lease = (
        await this.db.read(
          'SELECT id FROM application_preparation_leases WHERE installation_id=? AND runtime_id=? AND control_revision=? AND expires_at>?',
          [record.id, runtimeId, record.controlRevision, this.now()]
        )
      )[0];
      if (!lease) return null;
      try {
        await this.availableVersion(owner, record);
      } catch (error) {
        if (error instanceof ApplicationError && error.code === 'app_revoked') return null;
        throw error;
      }
      const row = (
        await this.db.read(
          'SELECT record_json FROM application_prepared_revisions WHERE id=? AND installation_id=? AND version_id=?',
          [record.effective.revisionId, record.id, record.effective.versionId]
        )
      )[0];
      return row ? appPreparedRevisionSchema.parse(JSON.parse(String(row['record_json']))) : null;
    });
  }
}
