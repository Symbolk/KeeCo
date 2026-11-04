import type { SqliteDatabase } from '@keeco/storage';
import { companionSettingsSchema } from '@keeco/contracts';

/** Called only by the identity-authorized claim driver or confirmed-merge recovery. */
export class CompanionClaim {
  constructor(private readonly db: SqliteDatabase) {}
  async initialize() {
    await this.db.migrate('companion-claim', 1, [
      {
        sql: `CREATE TABLE companion_claim_receipts (
      source_account_id TEXT NOT NULL, target_account_id TEXT NOT NULL,
      original_settings TEXT, completed_at TEXT NOT NULL,
      PRIMARY KEY(source_account_id,target_account_id))`
      }
    ]);
  }
  async apply(from: string, to: string, preview = false): Promise<void> {
    if (from === to) return;
    await this.db.coordinate('companion-claim', async () => {
      if (
        (
          await this.db.query(
            'SELECT 1 FROM companion_claim_receipts WHERE source_account_id=? AND target_account_id=?',
            [from, to]
          )
        ).rows.length
      )
        return;
      const source = (
        await this.db.query('SELECT revision,settings FROM companion_settings WHERE account_id=?', [
          from
        ])
      ).rows[0];
      const target = (
        await this.db.query('SELECT revision,settings FROM companion_settings WHERE account_id=?', [
          to
        ])
      ).rows[0];
      if (source && target) throw new Error('companion_claim_settings_conflict');
      const aliases = (
        await this.db.query(
          "SELECT source_id,session_id,tenant_id FROM session_aliases WHERE source_kind='personal-companion' AND source_id IN (?,?)",
          [from, to]
        )
      ).rows;
      if (
        aliases.some((a) => a['source_id'] === from) &&
        aliases.some((a) => a['source_id'] === to)
      )
        throw new Error('companion_claim_session_conflict');
      const settings = source
        ? companionSettingsSchema.parse(JSON.parse(String(source['settings'])))
        : null;
      const tables = new Set(
        (
          await this.db.query(
            "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('personal_todos','account_model_routing','companion_goal_exports')"
          )
        ).rows.map((row) => String(row['name']))
      );
      if (
        tables.has('personal_todos') &&
        (
          await this.db.query(
            'SELECT 1 FROM personal_todos a JOIN personal_todos b ON a.command_key=b.command_key WHERE a.account_id=? AND b.account_id=? LIMIT 1',
            [from, to]
          )
        ).rows.length
      )
        throw new Error('claim_todo_conflict');
      if (
        tables.has('account_model_routing') &&
        (
          await this.db.query(
            'SELECT count(*) AS count FROM account_model_routing WHERE account_id IN (?,?)',
            [from, to]
          )
        ).rows[0]?.['count'] === 2
      )
        throw new Error('claim_routing_conflict');
      // Remote execution receipts remain bound to their proven account. They cannot be
      // reassigned by renaming the local owner during a later account claim.
      if (
        tables.has('companion_goal_exports') &&
        (
          await this.db.query('SELECT 1 FROM companion_goal_exports WHERE account_id=? LIMIT 1', [
            from
          ])
        ).rows.length
      )
        throw new Error('companion_claim_cloud_goal_conflict');
      if (preview) return;
      const now = new Date().toISOString();
      await this.db.transaction([
        ...(tables.has('personal_todos')
          ? [
              {
                sql: 'UPDATE personal_todos SET account_id=? WHERE account_id=?',
                params: [to, from]
              }
            ]
          : []),
        ...(tables.has('account_model_routing')
          ? [
              {
                sql: 'UPDATE account_model_routing SET account_id=? WHERE account_id=?',
                params: [to, from]
              }
            ]
          : []),
        ...(settings
          ? [
              {
                sql: 'INSERT INTO companion_settings(account_id,revision,settings,updated_at) VALUES(?,?,?,?)',
                params: [
                  to,
                  Number(source!['revision']) + 1,
                  JSON.stringify({ ...settings, enabled: false }),
                  now
                ]
              }
            ]
          : target
            ? [
                {
                  sql: 'UPDATE companion_settings SET revision=revision+1,settings=?,updated_at=? WHERE account_id=?',
                  params: [
                    JSON.stringify({
                      ...companionSettingsSchema.parse(JSON.parse(String(target['settings']))),
                      enabled: false
                    }),
                    now,
                    to
                  ]
                }
              ]
            : []),
        {
          sql: "UPDATE session_aliases SET source_id=? WHERE source_kind='personal-companion' AND source_id=?",
          params: [to, from]
        },
        {
          sql: 'INSERT INTO companion_claim_receipts VALUES(?,?,?,?)',
          params: [
            from,
            to,
            source ? String(source['settings']) : target ? String(target['settings']) : null,
            now
          ]
        },
        {
          sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES ('',NULL,'account',?,'account.claim.companion','account',?,?,?)",
          params: [
            to,
            to,
            JSON.stringify({
              fromAccountId: from,
              paused: true,
              sessionIds: aliases.filter((a) => a['source_id'] === from).map((a) => a['session_id'])
            }),
            now
          ]
        }
      ]);
    });
  }
}
