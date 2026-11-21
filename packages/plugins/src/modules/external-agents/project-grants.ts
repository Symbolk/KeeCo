import { migrateLocalOwnerTables } from '@keeco/identity/portable';
import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { homedir } from 'node:os';
import { newEntityId } from '@keeco/ids';
import type { SqliteDatabase } from '@keeco/storage/local';
import type { DesktopProvider } from './desktop-protocols.js';

export type ProjectGrantView = {
  id: string;
  provider: DesktopProvider | 'codex';
  path: string;
  state: 'pending' | 'active' | 'revoked';
  sessionId: string | null;
};
export interface ProjectAccess {
  id: string;
  path: string;
  validate(): Promise<void>;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const within = (parent: string, child: string) => {
  const path = relative(parent, child);
  return !path || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`));
};

/** User-selected directory authority. Paths never come from model/HTTP arguments. */
export class ExternalProjectGrants {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly dataRoot: string
  ) {}
  async initialize() {
    await this.db.migrate('external-project-grants', 1, [
      {
        sql: `CREATE TABLE external_project_grants (
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL, provider TEXT NOT NULL,
      path TEXT NOT NULL, device TEXT NOT NULL, inode TEXT NOT NULL,
      state TEXT NOT NULL, session_id TEXT, created_at TEXT NOT NULL, decided_at TEXT
    )`
      }
    ]);
    await migrateLocalOwnerTables(this.db, 'external_project_grants', [
      { table: 'external_project_grants', legacyColumn: 'account_id', ownerColumn: 'owner_id' }
    ]);
  }
  private async identity(selected: string) {
    if (!isAbsolute(selected)) throw new Error('project_directory_denied');
    const path = await realpath(selected);
    const home = await realpath(homedir());
    const data = await realpath(this.dataRoot);
    const forbidden = [
      '/Applications',
      '/System',
      '/Library',
      '/usr',
      '/bin',
      '/sbin',
      '/dev',
      '/private/etc',
      '/private/var/db',
      '/private/var/root'
    ];
    if (
      within(path, home) ||
      within(path, data) ||
      within(data, path) ||
      forbidden.some((root) => within(root, path)) ||
      path.split(sep).some((part) => part.startsWith('.') || part.endsWith('.app'))
    )
      throw new Error('project_directory_denied');
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('project_directory_denied');
    return { path, device: String(stat.dev), inode: String(stat.ino) };
  }
  async propose(
    ownerId: string,
    provider: DesktopProvider | 'codex',
    hostSelectedPath: string,
    sessionId?: string
  ) {
    if (!uuid.test(ownerId)) throw new Error('project_grant_owner_required');
    if (sessionId && !uuid.test(sessionId)) throw new Error('project_grant_session_required');
    const selected = await this.identity(hostSelectedPath);
    // Only restore consent already bound to this exact trusted session and
    // directory identity. Unbound legacy grants cannot authorize another session.
    if (sessionId) {
      const existing = (
        await this.db.query(
          `SELECT id FROM external_project_grants
         WHERE owner_id=? AND provider=? AND session_id=? AND state='active'
           AND path=? AND device=? AND inode=?
         ORDER BY decided_at DESC, id DESC LIMIT 1`,
          [ownerId, provider, sessionId, selected.path, selected.device, selected.inode]
        )
      ).rows[0];
      if (existing) return this.view(ownerId, provider, String(existing.id));
    }
    const id = newEntityId();
    await this.db.query(
      `INSERT INTO external_project_grants
      (id,owner_id,provider,path,device,inode,state,created_at,session_id)
      VALUES (?,?,?,?,?,?,'pending',?,?)`,
      [
        id,
        ownerId,
        provider,
        selected.path,
        selected.device,
        selected.inode,
        new Date().toISOString(),
        sessionId ?? null
      ]
    );
    return this.view(ownerId, provider, id);
  }
  private async row(ownerId: string, provider: DesktopProvider | 'codex', id: string) {
    const row = (
      await this.db.query(
        'SELECT * FROM external_project_grants WHERE id=? AND owner_id=? AND provider=?',
        [id, ownerId, provider]
      )
    ).rows[0];
    if (!row) throw new Error('project_grant_unavailable');
    return row;
  }
  async view(
    ownerId: string,
    provider: DesktopProvider | 'codex',
    id: string
  ): Promise<ProjectGrantView> {
    const row = await this.row(ownerId, provider, id);
    return {
      id,
      provider,
      path: String(row.path),
      state: row.state as ProjectGrantView['state'],
      sessionId: row.session_id as string | null
    };
  }
  async decide(
    ownerId: string,
    provider: DesktopProvider | 'codex',
    id: string,
    activate: boolean
  ) {
    const row = await this.row(ownerId, provider, id);
    if (activate) {
      if (row.state !== 'pending' || Date.now() - Date.parse(String(row.created_at)) > 300_000)
        throw new Error('project_grant_expired');
      const current = await this.identity(String(row.path));
      if (current.device !== row.device || current.inode !== row.inode)
        throw new Error('project_directory_changed');
    }
    await this.db.query(
      `UPDATE external_project_grants SET state=?,decided_at=?
      WHERE id=? AND owner_id=? AND provider=? AND state ${activate ? "= 'pending'" : "!= 'revoked'"}`,
      [activate ? 'active' : 'revoked', new Date().toISOString(), id, ownerId, provider]
    );
    return this.view(ownerId, provider, id);
  }
  async resolve(
    ownerId: string,
    provider: DesktopProvider | 'codex',
    id: string,
    sessionId: string
  ): Promise<ProjectAccess> {
    if (!uuid.test(sessionId)) throw new Error('project_grant_session_required');
    await this.db.query(
      `UPDATE external_project_grants SET session_id=?
      WHERE id=? AND owner_id=? AND provider=? AND state='active' AND session_id IS NULL`,
      [sessionId, id, ownerId, provider]
    );
    const validate = async () => {
      const row = await this.row(ownerId, provider, id);
      if (row.state !== 'active' || row.session_id !== sessionId)
        throw new Error('project_grant_revoked');
      const current = await this.identity(String(row.path));
      if (current.path !== row.path || current.device !== row.device || current.inode !== row.inode)
        throw new Error('project_directory_changed');
      return current.path;
    };
    return {
      id,
      path: await validate(),
      validate: async () => {
        await validate();
      }
    };
  }
}
