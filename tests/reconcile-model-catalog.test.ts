import { describe, expect, it } from 'vitest';
// @ts-expect-error The read-only operator script is intentionally plain Node ESM.
import * as script from '../scripts/migrate-data/reconcile-model-catalog.mjs';

const { parseArgs, reconcileModelCatalog } = script;

describe('read-only model catalog reconciliation', () => {
  it('requires explicit, distinct schemas and a config path', () => {
    expect(parseArgs(['--config', 'a.yaml', '--source', 'public', '--target', 'keeco'])).toEqual({
      config: 'a.yaml',
      source: 'public',
      target: 'keeco'
    });
    expect(() => parseArgs(['--source', 'public', '--target', 'keeco'])).toThrow('Usage');
    expect(() =>
      parseArgs(['--config', 'a.yaml', '--source', 'public;DROP', '--target', 'keeco'])
    ).toThrow('Invalid');
    expect(() =>
      parseArgs(['--config', 'a.yaml', '--source', 'keeco', '--target', 'keeco'])
    ).toThrow('differ');
  });

  it('reports ID matches and field drift without writing or returning row values', async () => {
    const statements: string[] = [];
    const client = {
      async query(sql: string) {
        statements.push(sql);
        if (sql.startsWith('BEGIN') || sql === 'ROLLBACK') return { rows: [] };
        if (sql.includes('information_schema.columns')) {
          return {
            rows: ['id', 'tenant_id', 'status', 'credential_ref'].map((column_name) => ({
              column_name
            }))
          };
        }
        if (sql.includes('AS source_count')) {
          return {
            rows: [
              {
                source_count: 2,
                matched_by_id: 1,
                missing_by_id: 1,
                tenant_remapped: 1,
                status: 1,
                credential_ref: 0
              }
            ]
          };
        }
        if (sql.includes('AS source_tenant')) {
          return { rows: [{ source_tenant: 'old', target_tenant: 'local', count: 1 }] };
        }
        if (sql.includes("scope='tenant'")) return { rows: [{ count: 1 }] };
        if (sql.includes('AS count')) return { rows: [{ count: 3 }] };
        throw new Error('Unexpected query');
      }
    };
    const report = await reconcileModelCatalog(client, 'public', 'keeco');
    expect(report.tables.models).toEqual({
      sourceCount: 2,
      targetCount: 3,
      matchedById: 1,
      missingById: 1,
      tenantRemapped: 1,
      tenantPairs: [{ source_tenant: 'old', target_tenant: 'local', count: 1 }],
      differingCommonFields: { status: 1 }
    });
    expect(report.tenantGrantSubjectMismatch).toBe(1);
    expect(statements[0]).toContain('READ ONLY');
    expect(statements.at(-1)).toBe('ROLLBACK');
    expect(statements.every((sql) => !/\b(INSERT|UPDATE|DELETE|CREATE|DROP)\b/i.test(sql))).toBe(
      true
    );
    expect(JSON.stringify(report)).not.toContain('credential_ref');
  });

  it('rolls back when the target schema is incompatible', async () => {
    const statements: string[] = [];
    const client = {
      async query(sql: string) {
        statements.push(sql);
        return { rows: [] };
      }
    };
    await expect(reconcileModelCatalog(client, 'public', 'keeco')).rejects.toThrow(
      'Missing required columns'
    );
    expect(statements.at(-1)).toBe('ROLLBACK');
  });
});
