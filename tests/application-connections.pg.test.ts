import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { ApplicationService, PgAppCatalog, PgAppInstallations } from '@keeco/app-store';
import { boundedTestDatabase, dropTestSchema } from './helpers/bounded-test-database.js';

it.skipIf(!existsSync('.local/test-database.yaml'))(
  'persists canonical connection references and invalidates installation state in isolated PostgreSQL',
  async () => {
    const config = await loadConfig('.local/test-database.yaml');
    if (!config.database) throw new Error('Isolated test database required');
    const schema = `app_connections_${randomBytes(8).toString('hex')}`;
    const pool = createPool(boundedTestDatabase(config.database, schema), () => {});
    let service: ApplicationService | undefined;
    try {
      await pool.query(`CREATE SCHEMA "${schema}"`);
      for (const name of [
        '0395_application_catalog',
        '0396_application_installations',
        '0397_application_manifest',
        '0399_application_preparations',
        '0400_application_connections',
        '0402_application_installation_history'
      ])
        await pool.query(await readFile(`migrations/${name}.sql`, 'utf8'));
      const owner = { kind: 'local-owner' as const, id: newEntityId() };
      const target = {
        kind: 'server-service' as const,
        host: 'web' as const,
        hostId: newEntityId()
      };
      const catalog = new PgAppCatalog(pool);
      const installations = new PgAppInstallations(pool, catalog);
      service = new ApplicationService(
        catalog,
        [
          {
            files: [
              {
                path: 'app.yaml',
                base64: (
                  await readFile(
                    new URL('./fixtures/app-definitions/mcp/app.yaml', import.meta.url)
                  )
                ).toString('base64')
              }
            ]
          }
        ],
        installations
      );
      service.attachConnectionAuthority('fixture-mcp', 'mcp', {
        inspect: async () => ({ state: 'connected', revision: '1' })
      });
      const [detail] = await service.initialize(owner);
      const record = await service.requestInstallation(owner, target, {
        requestKey: 'pg-connection',
        appId: detail!.app.id,
        versionId: detail!.version.id,
        configuration: {}
      });
      const input = {
        expectedRevision: record.controlRevision,
        key: 'knowledge-service',
        authority: { service: 'fixture-mcp', reference: 'owned-reference' },
        configuration: {}
      };
      const outcomes = await Promise.allSettled([
        service.bindConnection(owner, record.id, input),
        service.bindConnection(owner, record.id, input)
      ]);
      expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(outcomes.filter((result) => result.status === 'rejected')).toHaveLength(1);
      const reopened = new PgAppInstallations(pool, catalog);
      const bindings = await reopened.connections.list(owner, record.id);
      expect(bindings).toHaveLength(1);
      expect(bindings[0]).toMatchObject({ authority: { revision: '1' }, state: 'connected' });
      await expect(
        reopened.connections.list({ kind: 'local-owner', id: newEntityId() }, record.id)
      ).rejects.toMatchObject({ code: 'app_not_found' });
      const connected = (await reopened.get(owner, record.id))!;
      const configured = await reopened.configure(owner, record.id, connected.controlRevision, {});
      expect(configured.id).toBe(record.id);
      expect((await reopened.history(owner, record.id))[0]).toEqual(connected);
      await expect(
        pool.query(
          'UPDATE application_installation_history SET record_json=$1 WHERE installation_id=$2',
          ['{}', record.id]
        )
      ).rejects.toThrow('app_installation_history_immutable');
      const current = (await reopened.get(owner, record.id))!;
      const removing = await reopened.control(owner, record.id, {
        action: 'uninstall',
        expectedRevision: current.controlRevision
      });
      const removed = await reopened.completeRemoval(owner, record.id, removing.controlRevision);
      expect(removed.connectionIds).toEqual([]);
      expect(await reopened.connections.list(owner, record.id)).toEqual([]);
    } finally {
      await service?.dispose();
      try {
        await dropTestSchema(pool, schema);
      } finally {
        await pool.end();
      }
    }
  }
);
