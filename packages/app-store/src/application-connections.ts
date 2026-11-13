import { newEntityId } from '@keeco/ids';
import {
  appConnectionBindingSchema,
  appConnectionSchema,
  appInstallationSchema,
  appKeySchema,
  type AppConnection,
  type AppConnectionBinding,
  type AppInstallation,
  type AppOwner,
  type AppVersion
} from '@keeco/contracts';
import {
  ApplicationError,
  type AppCatalog,
  type ApplicationDatabase,
  type ApplicationStatement
} from './application-catalog.js';
import { validateApplicationConfiguration } from './application-configuration.js';

export type ApplicationConnectionObservation = {
  state: AppConnection['state'];
  revision: string;
};
/** Existing connection owners retain credentials, consent, egress and invocation authority.
 * An observation validates a reference for this owner; it never grants a tool call. */
export interface ApplicationConnectionAuthority {
  inspect(input: {
    installation: AppInstallation;
    version: AppVersion;
    requirement: AppVersion['definition']['requirements']['connections'][number];
    binding: Pick<AppConnectionBinding, 'authority' | 'configuration'>;
  }): Promise<ApplicationConnectionObservation | null>;
}
export interface AppConnections {
  list(owner: AppOwner, installationId: string): Promise<AppConnection[]>;
  bind(
    owner: AppOwner,
    installationId: string,
    input: AppConnectionBinding,
    observation: ApplicationConnectionObservation
  ): Promise<AppInstallation>;
  remove(
    owner: AppOwner,
    installationId: string,
    key: string,
    expectedRevision: number
  ): Promise<AppInstallation>;
}

/** App-scoped references only. Every mutation invalidates installation readiness atomically. */
export class StoredAppConnections implements AppConnections {
  constructor(
    private readonly db: ApplicationDatabase,
    private readonly catalog: AppCatalog,
    private readonly installations: {
      get(owner: AppOwner, id: string): Promise<AppInstallation | null>;
      write(record: AppInstallation, previousRevision: number): ApplicationStatement;
    }
  ) {}

  private async current(owner: AppOwner, id: string, expectedRevision?: number) {
    const record = await this.installations.get(owner, id);
    if (!record) throw new ApplicationError('app_not_found');
    if (expectedRevision !== undefined && record.controlRevision !== expectedRevision)
      throw new ApplicationError('app_conflict');
    return record;
  }
  private async rows(installationId: string): Promise<AppConnection[]> {
    return (
      await this.db.read(
        'SELECT record_json FROM application_connections WHERE installation_id=? ORDER BY connection_key',
        [installationId]
      )
    ).map((row) => appConnectionSchema.parse(JSON.parse(String(row['record_json']))));
  }
  async list(owner: AppOwner, installationId: string): Promise<AppConnection[]> {
    const installation = await this.current(owner, installationId);
    const rows = await this.rows(installation.id);
    // Read-only callers can race a rebind. Refuse a torn projection rather than report it ready.
    if (
      rows.length !== installation.connectionIds.length ||
      rows.some((row) => !installation.connectionIds.includes(row.id))
    )
      throw new ApplicationError('app_conflict');
    return rows;
  }
  private next(record: AppInstallation, ids: string[]) {
    if (record.desiredState !== 'enabled' && record.desiredState !== 'disabled')
      throw new ApplicationError('app_conflict');
    return appInstallationSchema.parse({
      ...record,
      connectionIds: ids,
      effective: null,
      failure: null,
      observedState: record.desiredState === 'disabled' ? 'disabled' : 'pending',
      controlRevision: record.controlRevision + 1,
      updatedAt: new Date().toISOString()
    });
  }
  private invalidate(record: AppInstallation, next: AppInstallation): ApplicationStatement[] {
    return [
      this.installations.write(next, record.controlRevision),
      {
        sql: 'DELETE FROM application_preparation_leases WHERE installation_id=?',
        params: [record.id]
      }
    ];
  }
  async bind(
    owner: AppOwner,
    installationId: string,
    input: AppConnectionBinding,
    observation: ApplicationConnectionObservation
  ): Promise<AppInstallation> {
    const command = appConnectionBindingSchema.parse(input);
    const observed = structuredClone(observation);
    return this.db.coordinate(async () => {
      const installation = await this.current(owner, installationId, command.expectedRevision);
      const version = await this.catalog.getVersion(
        owner,
        installation.appId,
        installation.requestedVersionId
      );
      if (!version || version.revokedAt) throw new ApplicationError('app_revoked');
      const requirement = version.definition.requirements.connections.find(
        (entry) => entry.key === command.key
      );
      if (!requirement) throw new ApplicationError('app_invalid');
      const configuration = validateApplicationConfiguration(
        requirement.configurationSchema,
        command.configuration
      );
      const rows = await this.list(owner, installation.id);
      const previous = rows.find((row) => row.key === command.key);
      const now = new Date().toISOString();
      const connection = appConnectionSchema.parse({
        id: previous?.id ?? newEntityId(),
        installationId: installation.id,
        key: requirement.key,
        adapter: requirement.adapter,
        authority: { ...command.authority, revision: observed.revision },
        configuration,
        state: observed.state,
        revision: (previous?.revision ?? 0) + 1,
        createdAt: previous?.createdAt ?? now,
        updatedAt: now
      });
      const next = this.next(installation, [
        ...rows.filter((row) => row.id !== connection.id).map((row) => row.id),
        connection.id
      ]);
      await this.db.write([
        {
          sql: `SELECT v.id FROM application_versions v JOIN applications a ON a.id=v.app_id
          JOIN application_heads h ON h.app_id=a.id JOIN application_versions current ON current.id=h.version_id AND current.app_id=a.id
          WHERE v.id=? AND v.app_id=? AND v.published_at IS NOT NULL AND v.revoked_at IS NULL
          AND current.published_at IS NOT NULL AND current.revoked_at IS NULL
          AND ((a.owner_kind=? AND a.owner_id=?) OR a.visibility='public')`,
          params: [version.id, installation.appId, owner.kind, owner.id],
          expectRows: 1
        },
        ...this.invalidate(installation, next),
        previous
          ? {
              sql: 'UPDATE application_connections SET revision=?,record_json=? WHERE id=? AND installation_id=? AND revision=?',
              params: [
                connection.revision,
                JSON.stringify(connection),
                connection.id,
                installation.id,
                previous.revision
              ],
              expectRows: 1
            }
          : {
              sql: 'INSERT INTO application_connections(id,installation_id,connection_key,revision,record_json) VALUES(?,?,?,?,?)',
              params: [
                connection.id,
                installation.id,
                connection.key,
                connection.revision,
                JSON.stringify(connection)
              ]
            }
      ]);
      return next;
    });
  }
  async remove(
    owner: AppOwner,
    installationId: string,
    key: string,
    expectedRevision: number
  ): Promise<AppInstallation> {
    appKeySchema.parse(key);
    return this.db.coordinate(async () => {
      const installation = await this.current(owner, installationId, expectedRevision);
      const previous = (await this.list(owner, installation.id)).find((row) => row.key === key);
      if (!previous) throw new ApplicationError('app_not_found');
      const next = this.next(
        installation,
        installation.connectionIds.filter((id) => id !== previous.id)
      );
      await this.db.write([
        ...this.invalidate(installation, next),
        {
          sql: 'DELETE FROM application_connections WHERE id=? AND installation_id=? AND revision=?',
          params: [previous.id, installation.id, previous.revision],
          expectRows: 1
        }
      ]);
      return next;
    });
  }
}
