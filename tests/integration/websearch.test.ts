import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import {
  PgPolicyStore,
  PgWebSearchAudit,
  WebSearchService,
  type WebSearchActor,
  type AuditEvent,
  type WebSearchOptions
} from '@keeco/websearch';

// Root executes this file serially. Never truncates or migrates configured application schema.
const descriptor = '.local/test-database.yaml';
const schema = `p21b_${randomUUID().replaceAll('-', '')}`;
const actor: WebSearchActor = {
  tenantId: 'preserved-tenant-a',
  workspaceId: 'workspace',
  subject: { kind: 'user', id: 'preserved-user' }
};
let pool: Pool;
let store: PgPolicyStore;
let audit: PgWebSearchAudit;
let service: WebSearchService;
let options: WebSearchOptions;
describe.skipIf(!existsSync(descriptor) || !existsSync('docs/verification/P21b-schema.sql'))(
  'P21b PostgreSQL isolated-schema authority',
  () => {
    beforeAll(async () => {
      const config = await loadConfig(descriptor);
      if (!config.database) throw new Error('explicit test database required');
      pool = createPool({ ...config.database, schema, maxConnections: 4 }, () => undefined);
      await pool.query(`CREATE SCHEMA "${schema}"`);
      try {
        await pool.query(`CREATE TABLE "${schema}".identity_tenants (id text PRIMARY KEY)`);
        await pool.query(`INSERT INTO "${schema}".identity_tenants VALUES ($1),($2)`, [
          actor.tenantId,
          'preserved-tenant-b'
        ]);
        await pool.query(await readFile('docs/verification/P21b-schema.sql', 'utf8'));
        store = new PgPolicyStore(pool, schema);
        audit = new PgWebSearchAudit(pool, schema);
        options = {
          store,
          audit,
          credentials: null,
          authorization: {
            async authorize() {
              return true;
            }
          },
          rate: {
            async checkRequest() {
              return { allowed: true };
            }
          },
          usage: { async record() {} }
        };
        service = new WebSearchService(options);
      } catch (error) {
        await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
        await pool.end();
        throw error;
      }
    });
    afterAll(async () => {
      await service?.close();
      if (pool && !pool.ended) {
        try {
          await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        } finally {
          await pool.end();
        }
      }
    });
    it('persists real policy and atomic audit across adapter recreation, with tenant IDs unchanged', async () => {
      await service.putPolicy(actor, {
        providerKind: 'duckduckgo',
        internetBlacklist: ['*.blocked.test'],
        userRateLimitPerMinute: 17,
        tenantRateLimitPerMinute: 117
      });
      const reopened = new PgPolicyStore(pool, schema);
      expect(await reopened.read(actor.tenantId)).toMatchObject({
        tenantId: actor.tenantId,
        internetBlacklist: ['blocked.test'],
        userRateLimitPerMinute: 17
      });
      expect((await reopened.read('preserved-tenant-b')).internetBlacklist).toEqual([]);
      const rows = await pool.query(
        `SELECT tenant_id,subject_id,payload FROM "${schema}".websearch_audit`
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]).toMatchObject({
        tenant_id: actor.tenantId,
        subject_id: actor.subject.id
      });
      await expect(reopened.read('invented')).rejects.toMatchObject({
        code: 'authentication_error'
      });
      expect(
        (await pool.query(`SELECT id FROM "${schema}".identity_tenants ORDER BY id`)).rows
      ).toEqual([{ id: 'preserved-tenant-a' }, { id: 'preserved-tenant-b' }]);
    });
    it('rolls policy and audit back together on audit failure and post-write revocation', async () => {
      const before = await store.read(actor.tenantId);
      const count = Number(
        (await pool.query(`SELECT count(*) AS n FROM "${schema}".websearch_audit`)).rows[0].n
      );
      const failure = new WebSearchService({
        ...options,
        audit: {
          async record(event, tx) {
            await audit.record(event, tx);
            throw new Error('forced audit rejection');
          }
        }
      });
      try {
        await expect(
          failure.putACL(actor, { internetBlacklist: ['must-rollback.test'] })
        ).rejects.toMatchObject({ code: 'unavailable' });
      } finally {
        await failure.close();
      }
      let granted = true;
      const revoke = new WebSearchService({
        ...options,
        authorization: {
          async authorize() {
            return granted;
          }
        },
        audit: {
          async record(event, tx) {
            await audit.record(event, tx);
            granted = false;
          }
        }
      });
      try {
        await expect(
          revoke.putACL(actor, { internetBlacklist: ['also-rollback.test'] })
        ).rejects.toMatchObject({ code: 'policy_denied' });
      } finally {
        await revoke.close();
      }
      expect(await store.read(actor.tenantId)).toEqual(before);
      expect(
        Number(
          (await pool.query(`SELECT count(*) AS n FROM "${schema}".websearch_audit`)).rows[0].n
        )
      ).toBe(count);
    });
    it('serializes concurrent first/existing policy updates without losing revisions', async () => {
      const before = (await store.read(actor.tenantId)).revision;
      await Promise.all(
        Array.from({ length: 5 }, (_, index) =>
          service.putACL(actor, { internetBlacklist: [`host-${index}.test`] })
        )
      );
      expect((await store.read(actor.tenantId)).revision).toBe(before + 5);
    });
    it('recovers durable SIEM pending events and uses compare-and-set acknowledgement', async () => {
      const event = {
        id: randomUUID(),
        tenantId: actor.tenantId,
        payload: { allowed: false, action: 'search', reason: 'dlp_violation', bytes: 0 },
        attempts: 0
      };
      await store.enqueue(event);
      const reopened = new PgPolicyStore(pool, schema);
      expect(await reopened.pending(10)).toContainEqual(event);
      await reopened.finish(event, false);
      await reopened.finish(event, true); // stale ack cannot delete retry
      expect(
        Number(
          (
            await pool.query(`SELECT attempts FROM "${schema}".websearch_siem_outbox WHERE id=$1`, [
              event.id
            ])
          ).rows[0].attempts
        )
      ).toBe(1);
      await reopened.finish({ ...event, attempts: 1 }, true);
      expect(await reopened.pending(10)).toEqual([]);
    });
    it('rejects corrupt policy rows and cross-tenant transaction writes', async () => {
      const before = await store.read(actor.tenantId);
      await expect(
        store.transaction(actor.tenantId, async (tx) => {
          await tx.save({ ...before, tenantId: 'preserved-tenant-b' });
        })
      ).rejects.toMatchObject({ code: 'invalid_request' });
      const event: AuditEvent = {
        id: randomUUID(),
        tenantId: 'preserved-tenant-b',
        subject: actor.subject,
        action: 'bad',
        resourceId: 'bad',
        at: new Date().toISOString(),
        payload: {}
      };
      await expect(
        store.transaction(actor.tenantId, async (tx) => audit.record(event, tx))
      ).rejects.toMatchObject({ code: 'unavailable' });
      await pool.query(
        `UPDATE "${schema}".websearch_policies SET policy=jsonb_set(policy,'{providerKind}','"unknown"') WHERE tenant_id=$1`,
        [actor.tenantId]
      );
      await expect(store.read(actor.tenantId)).rejects.toMatchObject({ code: 'unavailable' });
      await pool.query(
        `UPDATE "${schema}".websearch_policies SET policy=$2::jsonb WHERE tenant_id=$1`,
        [actor.tenantId, JSON.stringify(before)]
      );
    });
  }
);
