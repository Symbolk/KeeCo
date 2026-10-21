import type { SqliteDatabase } from '@keeco/storage';
import {
  InMemoryAkoStore,
  type AkoStore,
  type AkoSuite,
  type AkoCandidate,
  type AkoReport,
  type SkillUpgradeRequest
} from '@keeco/plugins/builtin/skills';

/** Per-entity persistence; promotion transitions reuse the shared domain implementation. */
export class SqliteAkoStore implements AkoStore {
  static async open(db: SqliteDatabase) {
    await db.migrate('ako', 1, [
      {
        sql: 'CREATE TABLE ako_records(tenant_id TEXT NOT NULL,id TEXT NOT NULL,kind TEXT NOT NULL,body TEXT NOT NULL CHECK(json_valid(body)),PRIMARY KEY(tenant_id,id,kind))'
      }
    ]);
    return new SqliteAkoStore(db);
  }
  constructor(private readonly db: SqliteDatabase) {}
  private async save(kind: string, row: { tenantId: string; id: string }) {
    await this.db.query('INSERT INTO ako_records VALUES(?,?,?,?)', [
      row.tenantId,
      row.id,
      kind,
      JSON.stringify(row)
    ]);
  }
  private async read<T>(tenantId: string, id: string, kind: string): Promise<T | null> {
    const row = (
      await this.db.query('SELECT body FROM ako_records WHERE tenant_id=? AND id=? AND kind=?', [
        tenantId,
        id,
        kind
      ])
    ).rows[0];
    return row ? JSON.parse(String(row.body)) : null;
  }
  saveSuite(row: AkoSuite) {
    return this.save('suite', row);
  }
  getSuite(tenantId: string, id: string) {
    return this.read<AkoSuite>(tenantId, id, 'suite');
  }
  saveCandidate(row: AkoCandidate) {
    return this.save('candidate', row);
  }
  getCandidate(tenantId: string, id: string) {
    return this.read<AkoCandidate>(tenantId, id, 'candidate');
  }
  saveReport(row: AkoReport) {
    return this.save('report', row);
  }
  getReport(tenantId: string, id: string) {
    return this.read<AkoReport>(tenantId, id, 'report');
  }
  async listReports(tenantId: string, candidateId: string): Promise<AkoReport[]> {
    return (
      await this.db.query(
        "SELECT body FROM ako_records WHERE tenant_id=? AND kind='report' AND json_extract(body,'$.candidateId')=? ORDER BY json_extract(body,'$.createdAt') DESC,id DESC LIMIT 100",
        [tenantId, candidateId]
      )
    ).rows.map((row) => JSON.parse(String(row.body)));
  }
  async listSuites(tenantId: string, userId: string): Promise<AkoSuite[]> {
    return (
      await this.db.query(
        "SELECT body FROM ako_records WHERE tenant_id=? AND kind='suite' AND json_extract(body,'$.createdBy')=? ORDER BY json_extract(body,'$.createdAt') DESC,id DESC LIMIT 100",
        [tenantId, userId]
      )
    ).rows.map((row) => JSON.parse(String(row.body)));
  }
  async saveUpgrade(row: SkillUpgradeRequest) {
    const r = await this.db.transaction([
      {
        sql: "INSERT INTO ako_records VALUES(?,?,'upgrade',?) ON CONFLICT DO NOTHING",
        params: [row.tenantId, row.id, JSON.stringify(row)]
      },
      {
        sql: "SELECT body FROM ako_records WHERE tenant_id=? AND id=? AND kind='upgrade'",
        params: [row.tenantId, row.id]
      }
    ]);
    return JSON.parse(String(r[1]!.rows[0]!.body)) as SkillUpgradeRequest;
  }
  getUpgrade(tenantId: string, id: string) {
    return this.read<SkillUpgradeRequest>(tenantId, id, 'upgrade');
  }
  private async transition<K extends 'decideUpgrade' | 'claimUpgrade' | 'finishUpgrade'>(
    kind: K,
    input: Parameters<AkoStore[K]>[0]
  ): Promise<SkillUpgradeRequest | null> {
    return this.db.coordinate(
      `ako-upgrade:${JSON.stringify([input.tenantId, input.id])}`,
      async () => {
        const current = await this.getUpgrade(input.tenantId, input.id);
        if (!current) return null;
        const domain = new InMemoryAkoStore();
        await domain.saveUpgrade(current);
        const apply = domain[kind].bind(domain) as (
          input: Parameters<AkoStore[K]>[0]
        ) => Promise<SkillUpgradeRequest | null>;
        const result = await apply(input);
        if (result)
          await this.db.query(
            "UPDATE ako_records SET body=? WHERE tenant_id=? AND id=? AND kind='upgrade'",
            [JSON.stringify(result), input.tenantId, input.id]
          );
        return result;
      }
    );
  }
  decideUpgrade(input: Parameters<AkoStore['decideUpgrade']>[0]) {
    return this.transition('decideUpgrade', input);
  }
  claimUpgrade(input: Parameters<AkoStore['claimUpgrade']>[0]) {
    return this.transition('claimUpgrade', input);
  }
  finishUpgrade(input: Parameters<AkoStore['finishUpgrade']>[0]) {
    return this.transition('finishUpgrade', input);
  }
}
