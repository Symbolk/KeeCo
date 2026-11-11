import { applyDomainMigrations } from '@keeco/storage/driver';
import { SqliteBranding, brandProfileSeed } from './branding-store-sqlite.js';
import type { SqliteDatabase, SqliteStatement } from '@keeco/storage/local';
import type { LoginHostRow, LoginHostStore, LoginHostTransaction } from './login-host-store.js';

class SqliteHostTransaction implements LoginHostTransaction {
  readonly statements: SqliteStatement[] = [];
  constructor(private readonly database: SqliteDatabase) {}
  async list() {
    return (
      await this.database.query(`SELECT record FROM platform_login_hosts
      ORDER BY json_extract(record,'$.is_default') DESC,hostname`)
    ).rows.map((row) => JSON.parse(String(row.record)) as LoginHostRow);
  }
  async get(id: string) {
    const row = (
      await this.database.query('SELECT record FROM platform_login_hosts WHERE id=?', [id])
    ).rows[0];
    return row ? (JSON.parse(String(row.record)) as LoginHostRow) : undefined;
  }
  async findHostname(hostname: string) {
    const row = (
      await this.database.query('SELECT record FROM platform_login_hosts WHERE hostname=?', [
        hostname
      ])
    ).rows[0];
    return row ? (JSON.parse(String(row.record)) as LoginHostRow) : undefined;
  }
  async hasDefault() {
    return !!(
      await this.database.query(
        "SELECT 1 FROM platform_login_hosts WHERE json_extract(record,'$.is_default')=1"
      )
    ).rows.length;
  }
  async clearDefaults() {
    this.statements.push({
      sql: `UPDATE platform_login_hosts SET record=json_set(record,'$.is_default',json('false'),'$.updated_at',?)
      WHERE json_extract(record,'$.is_default')=1`,
      params: [new Date().toISOString()]
    });
  }
  async insert(input: LoginHostRow) {
    const now = new Date().toISOString();
    const row = { ...input, created_at: now, updated_at: now };
    this.statements.push({
      sql: 'INSERT INTO platform_login_hosts(id,hostname,record) VALUES (?,?,?)',
      params: [row.id, row.hostname, JSON.stringify(row)],
      expectRows: 1
    });
    this.statements.push(brandProfileSeed(row.id));
    return row;
  }
  async update(id: string, input: LoginHostRow) {
    const current = await this.get(id);
    if (!current) throw Error('login_host_missing');
    const row = { ...current, ...input, updated_at: new Date().toISOString() };
    this.statements.push({
      sql: 'UPDATE platform_login_hosts SET record=? WHERE id=?',
      params: [JSON.stringify(row), id],
      expectRows: 1
    });
    return row;
  }
}

export class SqliteLoginHostStore implements LoginHostStore {
  private constructor(private readonly database: SqliteDatabase) {}
  static async open(database: SqliteDatabase) {
    await applyDomainMigrations(database, 'platform-login-hosts', [
      {
        version: 1,
        statements: [
          {
            sql: `CREATE TABLE platform_login_hosts(id TEXT PRIMARY KEY,hostname TEXT NOT NULL UNIQUE,record TEXT NOT NULL CHECK(json_valid(record)))`
          },
          {
            sql: `CREATE UNIQUE INDEX platform_login_host_default ON platform_login_hosts((1)) WHERE json_extract(record,'$.is_default')=1`
          },
          {
            sql: `CREATE TABLE platform_login_host_revision(singleton INTEGER PRIMARY KEY CHECK(singleton=1),revision INTEGER NOT NULL)`
          },
          { sql: `INSERT INTO platform_login_host_revision VALUES(1,0)` },
          {
            sql: `CREATE TABLE platform_oauth_settings(host_id TEXT NOT NULL REFERENCES platform_login_hosts(id),provider TEXT NOT NULL,
        record TEXT NOT NULL CHECK(json_valid(record)),PRIMARY KEY(host_id,provider))`
          }
        ]
      },
      {
        version: 2,
        statements: [
          {
            sql: 'CREATE TABLE platform_login_host_aliases(alias TEXT PRIMARY KEY,host_id TEXT NOT NULL REFERENCES platform_login_hosts(id))'
          }
        ]
      }
    ]);
    await SqliteBranding.open(database);
    return new SqliteLoginHostStore(database);
  }
  list() {
    return new SqliteHostTransaction(this.database).list();
  }
  get(id: string) {
    return new SqliteHostTransaction(this.database).get(id);
  }
  async within<T>(work: (tx: LoginHostTransaction) => Promise<T>) {
    return this.database.coordinate('platform-login-hosts', async () => {
      const revision = Number(
        (
          await this.database.query(
            'SELECT revision FROM platform_login_host_revision WHERE singleton=1'
          )
        ).rows[0]!.revision
      );
      const tx = new SqliteHostTransaction(this.database);
      const result = await work(tx);
      if (tx.statements.length)
        await this.database.transaction([
          {
            sql: 'UPDATE platform_login_host_revision SET revision=revision+1 WHERE singleton=1 AND revision=?',
            params: [revision],
            expectRows: 1
          },
          ...tx.statements
        ]);
      return result;
    });
  }
  async resolveOAuthHostAlias(alias: string) {
    return this.database.coordinate('platform-login-hosts', async () => {
      const existing = (
        await this.database.query('SELECT host_id FROM platform_login_host_aliases WHERE alias=?', [
          alias
        ])
      ).rows[0];
      if (existing) return String(existing.host_id);
      const host = (await this.list()).find((row) => row.is_default);
      if (!host)
        throw Object.assign(Error('No default login host configured'), {
          statusCode: 503,
          code: 'login_host_unavailable'
        });
      await this.database.query(
        'INSERT INTO platform_login_host_aliases(alias,host_id) VALUES(?,?)',
        [alias, host.id]
      );
      return host.id;
    });
  }
  async getOAuth(hostId: string, provider: string): Promise<Record<string, unknown> | undefined> {
    const row = (
      await this.database.query(
        'SELECT record FROM platform_oauth_settings WHERE host_id=? AND provider=?',
        [hostId, provider]
      )
    ).rows[0];
    return row ? JSON.parse(String(row.record)) : undefined;
  }
  async putOAuth(values: unknown[]) {
    const fields = [
      'host_id',
      'provider',
      'enabled',
      'client_id',
      'client_secret_sealed',
      'event_verification_token_sealed',
      'event_encrypt_key_sealed',
      'messaging_enabled',
      'redirect_uri',
      'scope',
      'auth_url',
      'token_url',
      'user_info_url',
      'extra_config'
    ];
    const incoming = Object.fromEntries(fields.map((key, i) => [key, values[i]]));
    const hostId = String(incoming.host_id),
      provider = String(incoming.provider);
    await this.database.coordinate('platform-login-hosts', async () => {
      const existing = await this.getOAuth(hostId, provider);
      const next = { ...existing, ...incoming };
      for (const field of [
        'client_id',
        'redirect_uri',
        'scope',
        'auth_url',
        'token_url',
        'user_info_url'
      ])
        if (!incoming[field] && existing) next[field] = existing[field];
      for (const field of [
        'client_secret_sealed',
        'event_verification_token_sealed',
        'event_encrypt_key_sealed'
      ])
        if (incoming[field] == null && existing) next[field] = existing[field];
      next.extra_config =
        typeof incoming.extra_config === 'string'
          ? JSON.parse(incoming.extra_config)
          : incoming.extra_config;
      next.created_at = existing?.created_at ?? new Date().toISOString();
      next.updated_at = new Date().toISOString();
      await this.database.transaction([
        {
          sql: `INSERT INTO platform_oauth_settings(host_id,provider,record) VALUES(?,?,?)
        ON CONFLICT(host_id,provider) DO UPDATE SET record=excluded.record`,
          params: [hostId, provider, JSON.stringify(next)]
        }
      ]);
    });
  }
}
