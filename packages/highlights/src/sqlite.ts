import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import {
  createHighlightSchema,
  editHighlightSchema,
  highlightListQuerySchema,
  type CreateHighlight,
  type EditHighlight,
  type HighlightListQuery,
  type HighlightView,
  type ScopedMemoryRecord
} from '@keeco/contracts';
import {
  SessionPolicy,
  ProjectError,
  contentVisible,
  contentSourceInputSeq,
  SQLITE_SESSION_RECOVERY_FILTER,
  type SessionSqliteDatabase,
  type SessionSqlStatement,
  type SessionStore,
  type SqliteProjects
} from '@keeco/session';
import { withdrawHighlightView } from './retention.js';
import { enableMemoryHighlightRetention, itemRetentionMigration } from './sqlite-retention.js';
import { HighlightsError, itemTextOf, type HighlightActor, type PgHighlights } from './service.js';

/** Both storage adapters serve the same authenticated HTTP and client contract. */
export type HighlightsRepository = Pick<
  PgHighlights,
  | 'create'
  | 'read'
  | 'edit'
  | 'dismiss'
  | 'restore'
  | 'setHidden'
  | 'setPinned'
  | 'setFeatured'
  | 'listPersonal'
  | 'listProject'
  | 'listSession'
  | 'sessionCount'
  | 'canOrganizeDiscovery'
>;
type Stored = HighlightView & { eventKey: string; redacted?: boolean };
const clip = (value: string, length: number) => value.replace(/\s+/g, ' ').trim().slice(0, length);

/** Local favorites belong to the workspace SQLite owner, never to a cloud fallback. */
export class SqliteHighlights implements HighlightsRepository {
  private readonly policy: SessionPolicy;
  private constructor(
    private readonly db: SessionSqliteDatabase,
    private readonly projects: SqliteProjects,
    sessions: SessionStore
  ) {
    this.policy = new SessionPolicy({ store: sessions });
  }

  static async open(db: SessionSqliteDatabase, projects: SqliteProjects, sessions: SessionStore) {
    const version = Number(
      (await db.query("SELECT version FROM keeco_schema_versions WHERE domain='highlights'"))
        .rows[0]?.version ?? 0
    );
    if (version <= 1)
      await db.migrate('highlights', 1, [
        {
          script: true,
          sql: `
      CREATE TABLE highlights(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,actor_id TEXT NOT NULL,
        event_key TEXT NOT NULL,facts TEXT NOT NULL,UNIQUE(tenant_id,actor_id,event_key));
      CREATE TABLE highlight_preferences(highlight_id TEXT NOT NULL REFERENCES highlights(id),
        account_id TEXT NOT NULL,hidden INTEGER NOT NULL DEFAULT 0,pinned INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(highlight_id,account_id));
      CREATE TABLE highlight_ops(id TEXT PRIMARY KEY,highlight_id TEXT NOT NULL REFERENCES highlights(id),
        actor_id TEXT NOT NULL,op TEXT NOT NULL,created_at INTEGER NOT NULL);
    `
        }
      ]);
    if (version <= 2)
      await db.migrate('highlights', 2, [
        { sql: 'SELECT * FROM pragma_foreign_key_check', expectRows: 0 },
        { sql: 'SELECT owner_id FROM host_owners WHERE singleton=1', expectRows: 1 },
        {
          sql: `SELECT 1 FROM highlight_preferences p WHERE p.account_id NOT IN
        (SELECT owner_id FROM host_owners UNION SELECT account_id FROM host_owner_legacy_accounts)`,
          expectRows: 0
        },
        {
          sql: `SELECT 1 FROM highlights h WHERE
        (json_extract(facts,'$.scope.kind')='personal' AND json_extract(facts,'$.scope.id') NOT IN
          (SELECT owner_id FROM host_owners UNION SELECT account_id FROM host_owner_legacy_accounts)) OR
        (json_extract(facts,'$.source.memoryScope.kind')='personal' AND json_extract(facts,'$.source.memoryScope.id') NOT IN
          (SELECT owner_id FROM host_owners UNION SELECT account_id FROM host_owner_legacy_accounts))`,
          expectRows: 0
        },
        {
          sql: 'CREATE TABLE host_highlight_preferences_backup AS SELECT * FROM highlight_preferences'
        },
        { sql: 'CREATE TABLE host_highlight_facts_backup AS SELECT id,facts FROM highlights' },
        {
          sql: `UPDATE highlight_preferences SET account_id=COALESCE(
        (SELECT owner_id FROM host_owner_legacy_accounts m WHERE m.account_id=highlight_preferences.account_id),account_id)`
        },
        { sql: 'ALTER TABLE highlight_preferences RENAME COLUMN account_id TO owner_id' },
        {
          sql: `UPDATE highlights SET facts=json_set(facts,'$.scope.id',COALESCE(
        (SELECT owner_id FROM host_owner_legacy_accounts m WHERE m.account_id=json_extract(highlights.facts,'$.scope.id')),
        json_extract(facts,'$.scope.id'))) WHERE json_extract(facts,'$.scope.kind')='personal'`
        },
        {
          sql: `UPDATE highlights SET facts=json_set(facts,'$.source.memoryScope.id',COALESCE(
        (SELECT owner_id FROM host_owner_legacy_accounts m WHERE m.account_id=json_extract(highlights.facts,'$.source.memoryScope.id')),
        json_extract(facts,'$.source.memoryScope.id'))) WHERE json_extract(facts,'$.source.memoryScope.kind')='personal'`
        },
        { sql: 'SELECT * FROM pragma_foreign_key_check', expectRows: 0 }
      ]);
    await db.migrate('highlights', 3, itemRetentionMigration);
    await enableMemoryHighlightRetention(db);
    return new SqliteHighlights(db, projects, sessions);
  }

  private async ownerId(actor: HighlightActor) {
    try {
      return await this.projects.ownerId(actor);
    } catch (error) {
      if (error instanceof ProjectError) throw new HighlightsError('highlight_denied');
      throw error;
    }
  }
  private async project(actor: HighlightActor, id: string) {
    try {
      return await this.projects.get(actor, id);
    } catch (error) {
      if (error instanceof ProjectError) throw new HighlightsError('highlight_denied');
      throw error;
    }
  }
  private async session(actor: HighlightActor, id: string) {
    const access = await this.policy.readingPosition(actor, id, {
      type: 'human',
      id: actor.userId
    });
    if (!access) throw new HighlightsError('highlight_denied');
    return access;
  }
  async canOrganizeDiscovery(actor: HighlightActor, id: string) {
    return (await this.session(actor, id)).position.audience !== 'members';
  }
  private async memory(kind: string, id: string): Promise<ScopedMemoryRecord | null> {
    // Memory is optional in a host without native execution. Do not create its tables here.
    if (
      !(
        await this.db.query(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_records'"
        )
      ).rows.length
    )
      return null;
    const row = (
      await this.db.query('SELECT facts FROM memory_records WHERE scope_kind=? AND scope_id=?', [
        kind,
        id
      ])
    ).rows[0];
    return row ? (JSON.parse(String(row.facts)) as ScopedMemoryRecord) : null;
  }
  private async item(actor: HighlightActor, sessionId: string, id: string) {
    const { position } = await this.session(actor, sessionId);
    const row = (
      await this.db.query(
        `SELECT * FROM session_items WHERE tenant_id=? AND session_id=? AND id=? AND ${SQLITE_SESSION_RECOVERY_FILTER}`,
        [actor.tenantId, sessionId, id]
      )
    ).rows[0];
    if (!row) return null;
    const payload = JSON.parse(String(row.payload));
    if (
      !['members', 'editors', 'owner'].includes(String(row.audience)) ||
      !contentVisible(
        position,
        row.audience as 'members' | 'editors' | 'owner',
        contentSourceInputSeq(payload)
      )
    )
      throw new HighlightsError('highlight_denied');
    return { id: String(row.id), payload, storedPayload: String(row.payload) };
  }
  private op(actor: HighlightActor, id: string, op: string): SessionSqlStatement {
    return {
      sql: 'INSERT INTO highlight_ops VALUES(?,?,?,?,?)',
      params: [newEntityId(), id, actor.userId, op, Date.now()]
    };
  }
  private async stored(actor: HighlightActor, id: string): Promise<Stored | null> {
    const row = (
      await this.db.query('SELECT facts FROM highlights WHERE id=? AND tenant_id=?', [
        id,
        actor.tenantId
      ])
    ).rows[0];
    return row ? (JSON.parse(String(row.facts)) as Stored) : null;
  }
  private async view(actor: HighlightActor, stored: Stored): Promise<HighlightView | null> {
    const account = await this.ownerId(actor);
    const { eventKey: _eventKey, redacted, ...view } = structuredClone(stored);
    let available: boolean;
    try {
      if (view.scope.kind === 'session') {
        const access = await this.session(actor, view.scope.id);
        const item = await this.item(actor, view.scope.id, view.source.id);
        available = !!item;
        const text = itemTextOf(item?.payload);
        view.excerptDrifted =
          view.source.locator?.quote && text !== null
            ? !text.includes(view.source.locator.quote)
            : null;
        view.canDismiss = view.actor.id === actor.userId || access.position.audience !== 'members';
        view.source.projectId =
          (await this.projects.sessionProjects(actor, [view.scope.id]))[view.scope.id] ?? null;
      } else {
        if (view.scope.kind === 'personal') {
          if (view.scope.id !== account) return null;
        } else await this.project(actor, view.scope.id);
        const memory = await this.memory(view.scope.kind, view.scope.id);
        available = !!memory && !memory.deleted && memory.id === view.source.id;
        if (available && memory?.revision !== view.occurrence?.revision) {
          // An additive revision keeps the mark. Recheck its persisted state in case
          // the source transaction withdrew it after this view loaded its snapshot.
          available = !!(
            await this.db.query(
              `SELECT 1 FROM highlights WHERE id=? AND json_extract(facts,'$.revision')=?
               AND NOT COALESCE(json_extract(facts,'$.redacted'),0)
               AND EXISTS (SELECT 1 FROM keeco_schema_versions WHERE domain='highlight-memory-withdrawal' AND version=1)`,
              [view.id, stored.revision]
            )
          ).rows.length;
        }
        view.currentStatus = memory?.deleted
          ? '已遗忘'
          : memory?.enabled
            ? '参与后续任务'
            : '已停用';
        view.canDismiss = true;
      }
      view.canFeature = false;
      if (view.source.projectId) {
        try {
          await this.project(actor, view.source.projectId);
          view.canFeature = true;
        } catch (error) {
          if (!(error instanceof HighlightsError)) throw error;
        }
      }
    } catch (error) {
      if (error instanceof HighlightsError) return null;
      throw error;
    }
    view.canEdit = view.canDismiss && available;
    view.source.available = available;
    view.featureProjectId = view.source.projectId;
    view.featured = view.featured && stored.featureProjectId === view.source.projectId;
    view.actor.isMe = view.actor.id === actor.userId;
    view.actor.name = view.actor.isMe ? '我' : '成员';
    const pref = (
      await this.db.query(
        'SELECT hidden,pinned FROM highlight_preferences WHERE highlight_id=? AND owner_id=?',
        [view.id, account]
      )
    ).rows[0];
    view.hiddenForMe = !!pref?.hidden;
    view.pinnedForMe = !!pref?.pinned;
    if (!available || redacted) return withdrawHighlightView(view, '来源已不可用');
    return view;
  }
  async read(actor: HighlightActor, id: string) {
    const stored = await this.stored(actor, id);
    return stored ? this.view(actor, stored) : null;
  }
  async create(actor: HighlightActor, raw: CreateHighlight): Promise<HighlightView> {
    const input = createHighlightSchema.parse(raw);
    return this.db.coordinate('highlights', async () => {
      const account = await this.ownerId(actor);
      let sourceGuard: SessionSqlStatement;
      let scope: HighlightView['scope'], source: HighlightView['source'];
      let title: string,
        excerpt: string | null,
        occurrence: HighlightView['occurrence'] = null;
      let eventKey: string;
      if (input.source.kind === 'memory_record') {
        const { scopeKind, scopeId } = input.source;
        if (
          input.scope.kind !== scopeKind ||
          (input.scope.kind === 'project' && input.scope.projectId !== scopeId)
        )
          throw new HighlightsError('highlight_invalid');
        if (scopeKind === 'personal') {
          if (scopeId !== account) throw new HighlightsError('highlight_denied');
        } else await this.project(actor, scopeId);
        await enableMemoryHighlightRetention(this.db);
        const memory = await this.memory(scopeKind, scopeId);
        if (!memory || memory.deleted) throw new HighlightsError('highlight_invalid');
        sourceGuard = {
          sql: "SELECT 1 FROM memory_records WHERE id=? AND revision=? AND NOT json_extract(facts,'$.deleted')",
          params: [memory.id, memory.revision],
          expectRows: 1
        };
        scope = { kind: scopeKind, id: scopeId };
        source = {
          kind: 'memory_record',
          id: memory.id,
          available: true,
          sessionId: null,
          projectId: scopeKind === 'project' ? scopeId : null,
          locator: null,
          memoryScope: scope
        };
        title = memory.title || '记忆';
        excerpt = memory.body ? clip(memory.body, 400) : null;
        occurrence = { revision: memory.revision };
        eventKey = `memory:${memory.id}:${memory.revision}`;
      } else {
        const { sessionId } = input.source;
        if (input.scope.kind !== 'session' || input.scope.sessionId !== sessionId)
          throw new HighlightsError('highlight_invalid');
        await this.session(actor, sessionId);
        let itemId: string;
        if (input.source.kind === 'artifact_version') {
          const row = (
            await this.db.query(
              `SELECT id FROM session_items WHERE tenant_id=? AND session_id=? AND kind='artifact_version'
            AND json_extract(payload,'$.resourceId')=? AND json_extract(payload,'$.versionRef')=?
            AND ${SQLITE_SESSION_RECOVERY_FILTER} ORDER BY through_seq DESC LIMIT 1`,
              [actor.tenantId, sessionId, input.source.resourceId, input.source.versionRef]
            )
          ).rows[0];
          if (!row) throw new HighlightsError('highlight_invalid');
          itemId = String(row.id);
        } else itemId = input.source.itemId;
        const item = await this.item(actor, sessionId, itemId);
        if (!item) throw new HighlightsError('highlight_invalid');
        sourceGuard = {
          sql: `SELECT 1 FROM session_items WHERE tenant_id=? AND session_id=? AND id=? AND payload=? AND ${SQLITE_SESSION_RECOVERY_FILTER}`,
          params: [actor.tenantId, sessionId, itemId, item.storedPayload],
          expectRows: 1
        };
        const text = itemTextOf(item.payload);
        const quote = input.source.kind === 'session_item' ? input.source.quote : undefined;
        if (input.source.kind === 'session_item' && (!text || (quote && !text.includes(quote))))
          throw new HighlightsError('highlight_invalid');
        const projectId =
          (await this.projects.sessionProjects(actor, [sessionId]))[sessionId] ?? null;
        scope = { kind: 'session', id: sessionId };
        source = {
          kind: input.source.kind,
          id: itemId,
          sessionId,
          projectId,
          available: true,
          locator:
            input.source.kind === 'artifact_version'
              ? { itemId, resourceId: input.source.resourceId, versionRef: input.source.versionRef }
              : { itemId, ...(quote ? { quote } : {}) }
        };
        title = text ? clip(quote || text, 60) : '收藏文件';
        excerpt = text ? clip(quote || text, 400) : null;
        eventKey = `${source.kind}:${sessionId}:${itemId}:${createHash('sha256').update(JSON.stringify(source.locator)).digest('hex')}`;
      }
      const findExisting = async (key: string) =>
        (
          await this.db.query(
            'SELECT facts FROM highlights WHERE tenant_id=? AND actor_id=? AND event_key=?',
            [actor.tenantId, actor.userId, key]
          )
        ).rows[0];
      let existing = await findExisting(eventKey);
      // Preserve an earlier favorite and its links when its owner also records a decision.
      if (
        input.type === 'decision' &&
        input.source.kind === 'session_item' &&
        existing &&
        (JSON.parse(String(existing.facts)) as Stored).type !== 'decision'
      ) {
        eventKey += ':decision';
        existing = await findExisting(eventKey);
      }
      const now = new Date().toISOString();
      const stored: Stored = existing
        ? JSON.parse(String(existing.facts))
        : {
            id: newEntityId(),
            eventKey,
            scope,
            source,
            type: input.type,
            actor: { kind: 'human', id: actor.userId, task: null },
            title: input.title || title,
            note: input.note ?? null,
            excerpt,
            reason: null,
            occurrence,
            currentStatus: null,
            status: 'active',
            revision: 1,
            excerptDrifted: false,
            featured: false,
            hiddenForMe: false,
            pinnedForMe: false,
            canDismiss: true,
            canEdit: true,
            canFeature: false,
            createdAt: now,
            updatedAt: now,
            dismissedAt: null
          };
      if (existing) {
        stored.status = 'active';
        stored.dismissedAt = null;
        stored.updatedAt = now;
        stored.revision++;
      }
      await this.commit([
        sourceGuard,
        {
          sql: 'INSERT INTO highlights VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET facts=excluded.facts WHERE highlights.facts=?',
          params: [
            stored.id,
            actor.tenantId,
            actor.userId,
            eventKey,
            JSON.stringify(stored),
            existing ? String(existing.facts) : null
          ],
          expectRows: 1
        },
        this.op(actor, stored.id, existing ? 'restore' : 'create')
      ]);
      return (await this.read(actor, stored.id))!;
    });
  }
  private async commit(statements: SessionSqlStatement[]) {
    try {
      await this.db.transaction(statements);
    } catch (error) {
      if (error instanceof Error && error.message === 'sqlite_compare_and_swap_failed')
        throw new HighlightsError('highlight_conflict');
      throw error;
    }
  }
  private async mutate(
    actor: HighlightActor,
    id: string,
    op: string,
    work: (stored: Stored, view: HighlightView) => void
  ) {
    return this.db.coordinate('highlights', async () => {
      const stored = await this.stored(actor, id);
      const view = stored && (await this.view(actor, stored));
      if (!stored || !view) throw new HighlightsError('highlight_not_found');
      const revision = stored.revision;
      work(stored, view);
      stored.revision++;
      stored.updatedAt = new Date().toISOString();
      await this.commit([
        {
          sql: "UPDATE highlights SET facts=? WHERE id=? AND json_extract(facts,'$.revision')=?",
          params: [JSON.stringify(stored), id, revision],
          expectRows: 1
        },
        this.op(actor, id, op)
      ]);
      return (await this.read(actor, id))!;
    });
  }
  edit(actor: HighlightActor, id: string, raw: EditHighlight) {
    const input = editHighlightSchema.parse(raw);
    return this.mutate(actor, id, 'edit', (stored, view) => {
      if (!view.canEdit) throw new HighlightsError('highlight_denied');
      if (stored.revision !== input.expectedRevision)
        throw new HighlightsError('highlight_conflict');
      if (input.title !== undefined) stored.title = input.title;
      if (input.note !== undefined) stored.note = input.note;
    });
  }
  dismiss(actor: HighlightActor, id: string) {
    return this.status(actor, id, 'dismissed');
  }
  restore(actor: HighlightActor, id: string) {
    return this.status(actor, id, 'active');
  }
  private status(actor: HighlightActor, id: string, status: 'active' | 'dismissed') {
    return this.mutate(actor, id, status === 'active' ? 'restore' : 'dismiss', (stored, view) => {
      if (!view.canDismiss) throw new HighlightsError('highlight_denied');
      stored.status = status;
      stored.dismissedAt = status === 'dismissed' ? new Date().toISOString() : null;
    });
  }
  async setFeatured(actor: HighlightActor, id: string, featured: boolean) {
    await this.mutate(actor, id, featured ? 'feature' : 'unfeature', (stored, view) => {
      if (!view.canFeature) throw new HighlightsError('highlight_denied');
      stored.featured = featured;
      stored.featureProjectId = view.source.projectId;
    });
  }
  setHidden(actor: HighlightActor, id: string, hidden: boolean) {
    return this.preference(actor, id, 'hidden', hidden);
  }
  setPinned(actor: HighlightActor, id: string, pinned: boolean) {
    return this.preference(actor, id, 'pinned', pinned);
  }
  private async preference(
    actor: HighlightActor,
    id: string,
    key: 'hidden' | 'pinned',
    value: boolean
  ) {
    await this.db.coordinate('highlights', async () => {
      const account = await this.ownerId(actor);
      if (!(await this.read(actor, id))) throw new HighlightsError('highlight_not_found');
      await this.db.transaction([
        {
          sql: `INSERT INTO highlight_preferences(highlight_id,owner_id,${key}) VALUES(?,?,?) ON CONFLICT(highlight_id,owner_id) DO UPDATE SET ${key}=excluded.${key}`,
          params: [id, account, value ? 1 : 0]
        },
        this.op(actor, id, `${key}:${value}`)
      ]);
    });
  }
  async listSession(actor: HighlightActor, id: string, query: Partial<HighlightListQuery> = {}) {
    await this.ownerId(actor);
    await this.session(actor, id);
    return this.list(actor, query, (view) => view.scope.kind === 'session' && view.scope.id === id);
  }
  async listProject(actor: HighlightActor, id: string, query: Partial<HighlightListQuery> = {}) {
    await this.project(actor, id);
    return this.list(actor, query, (view) => view.source.projectId === id);
  }
  async listPersonal(actor: HighlightActor, query: Partial<HighlightListQuery> = {}) {
    await this.ownerId(actor);
    return this.list(actor, query, () => true);
  }
  async sessionCount(actor: HighlightActor, id: string) {
    return (await this.listSession(actor, id, { limit: 1 })).total;
  }
  private async list(
    actor: HighlightActor,
    raw: Partial<HighlightListQuery>,
    include: (view: HighlightView) => boolean
  ) {
    const query = highlightListQuerySchema.parse(raw);
    const views: HighlightView[] = [];
    const rows = (
      await this.db.query('SELECT facts FROM highlights WHERE tenant_id=?', [actor.tenantId])
    ).rows;
    for (const row of rows) {
      const view = await this.view(actor, JSON.parse(String(row.facts)));
      if (!view || !include(view)) continue;
      const status = query.status ?? (query.includeDismissed ? 'all' : 'active');
      if (status !== 'all' && view.status !== status) continue;
      if ((query.hidden ?? 'visible') !== 'all' && view.hiddenForMe !== (query.hidden === 'hidden'))
        continue;
      if (
        (query.origin === 'mine' && !view.actor.isMe) ||
        (query.origin === 'system' && view.actor.kind !== 'system')
      )
        continue;
      if (
        (query.type && query.type !== view.type) ||
        (query.projectId && query.projectId !== view.source.projectId)
      )
        continue;
      if (query.q) {
        let original: string | null = null;
        if (view.source.available) {
          original = view.source.sessionId
            ? itemTextOf((await this.item(actor, view.source.sessionId, view.source.id))?.payload)
            : ((await this.memory(view.scope.kind, view.scope.id))?.body ?? null);
        }
        if (
          ![view.title, view.note, view.excerpt, view.reason, original]
            .join('\n')
            .toLowerCase()
            .includes(query.q.toLowerCase())
        )
          continue;
      }
      views.push(view);
    }
    views.sort(
      (a, b) =>
        Number(b.pinnedForMe) - Number(a.pinnedForMe) ||
        Number(b.featured) - Number(a.featured) ||
        b.createdAt.localeCompare(a.createdAt) ||
        b.id.localeCompare(a.id)
    );
    let offset = 0;
    if (query.cursor) {
      const id = Buffer.from(query.cursor, 'base64url').toString('utf8');
      const index = views.findIndex((view) => view.id === id);
      if (index < 0) throw new HighlightsError('highlight_invalid');
      offset = index + 1;
    }
    const limit = query.limit ?? 30;
    const highlights = views.slice(offset, offset + limit);
    return {
      highlights,
      total: views.length,
      nextCursor:
        offset + limit < views.length
          ? Buffer.from(highlights.at(-1)!.id).toString('base64url')
          : null
    };
  }
}
