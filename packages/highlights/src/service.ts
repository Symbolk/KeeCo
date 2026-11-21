/**
 * Highlights (重点) domain service — docs/plans/2026-10-11-highlights-design.md.
 *
 * One Highlight entity per marked fact. The server is the only writer of
 * actor identity: humans arrive as authenticated principals through the API,
 * system rows are minted by the internal discovery streams only. Dismiss and
 * restore are human actions by construction — no code path lets a system
 * actor cancel or overwrite a human marking, and a human dismissal is
 * recorded as a suppression the system can never re-create past.
 */

import { withdrawHighlightView, withdrawnHighlightText } from './retention.js';
import { createHash } from 'node:crypto';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { newEntityId } from '@keeco/ids';
import { sessionItemVisibleSql } from '@keeco/session';
import {
  type CreateHighlight,
  type EditHighlight,
  type HighlightListQuery,
  type HighlightScope,
  type HighlightSourceKind,
  type HighlightType,
  type HighlightView,
  createHighlightSchema,
  editHighlightSchema,
  highlightListQuerySchema
} from '@keeco/contracts';

export class HighlightsError extends Error {
  constructor(
    readonly code:
      'highlight_denied' | 'highlight_not_found' | 'highlight_invalid' | 'highlight_conflict'
  ) {
    super(code);
    this.name = 'HighlightsError';
  }
}

/** Authenticated human principal; assigned by the API layer, never by a body. */
export interface HighlightActor {
  tenantId: string;
  userId: string;
  readableMemoryScopes?: { kind: string; id: string }[];
}

export interface SystemHighlightCandidate {
  tenantId: string;
  scope: { kind: HighlightScope; id: string };
  task: 'memory-events' | 'approval-events' | 'semantic-analysis';
  type: HighlightType;
  title: string;
  note?: string | null;
  reason?: string | null;
  excerpt?: string | null;
  source: {
    kind: HighlightSourceKind;
    id: string;
    locator?: Record<string, unknown> | null;
    eventKey: string;
  };
  /** One system highlight per key — routine repeats collapse instead of piling up. */
  systemKey: string;
  occurrence?: Record<string, unknown>;
  /** Consecutive system marks sharing this prefix within a day update one row. */
  collapsePrefix?: string;
  sessionId?: string | null;
  evidenceItemIds?: string[];
  evidenceTexts?: Record<string, string>;
  redacted?: boolean;
}

export type SystemCreateOutcome =
  | { outcome: 'created'; id: string }
  | { outcome: 'updated'; id: string }
  | { outcome: 'replayed'; id: string }
  | { outcome: 'suppressed' };

interface HighlightRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  scope_kind: HighlightScope;
  scope_id: string;
  type: HighlightType;
  actor_kind: 'human' | 'system';
  actor_id: string;
  title: string;
  note: string | null;
  reason: string | null;
  excerpt: string | null;
  source_kind: HighlightSourceKind;
  source_id: string;
  source_locator: Record<string, unknown> | null;
  source_event_key: string;
  system_key: string | null;
  occurrence: Record<string, unknown> | null;
  status: 'active' | 'dismissed';
  featured_at: Date | null;
  featured_by: string | null;
  revision: number;
  created_at: Date;
  updated_at: Date;
  dismissed_at: Date | null;
  dismissed_by: string | null;
  // joined
  hidden?: boolean;
  pinned?: boolean;
  source_session_id?: string | null;
  source_project_id?: string | null;
  source_available?: boolean;
  approval_status?: string | null;
  approval_expires_at?: Date | null;
  approval_decided_by?: string | null;
  source_text?: string | null;
  redacted: boolean;
  actor_name?: string;
  source_label?: string;
  memory_scope_kind?: string;
  memory_scope_id?: string;
  feature_project_id?: string | null;
}

type DB = Pool | PoolClient;

const locatorHash = (locator: Record<string, unknown> | null | undefined): string =>
  createHash('sha256')
    .update(locator ? JSON.stringify([locator.itemId, locator.quote ?? null]) : '[]')
    .digest('hex');

const clip = (text: string, max: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** Message text as the timeline shows it — one extraction, used by marking,
 * validation, drift detection and discovery alike. */
export function itemTextOf(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const text = (payload as Record<string, unknown>).text;
  if (typeof text === 'string' && text.trim()) return text;
  const excerpt = (payload as Record<string, unknown>).excerpt;
  if (typeof excerpt === 'string' && excerpt.trim()) return excerpt;
  const summary = (payload as Record<string, unknown>).summary;
  if (typeof summary === 'string' && summary.trim()) return summary;
  return null;
}

const audienceVisible = (audience: string | null | undefined, role: string): boolean => {
  if (audience === 'owner') return role === 'owner';
  if (audience === 'editors') return role === 'owner' || role === 'editor';
  return true;
};

export class PgHighlights {
  constructor(private readonly pool: Pool) {}

  async canOrganizeDiscovery(actor: HighlightActor, sessionId: string): Promise<boolean> {
    return this.canOrganize(this.pool, actor, { kind: 'session', id: sessionId });
  }

  // ---- identity / access ------------------------------------------------------------------

  private async accountIdOf(db: DB, userId: string): Promise<string | null> {
    const result = await db.query<{ id: string }>(
      `SELECT a.id FROM identity_accounts a
       JOIN identity_account_memberships m ON m.account_id=a.id AND m.status='linked'
       JOIN identity_users u ON u.id=m.user_id AND u.status='active'
       JOIN identity_tenants t ON t.id=u.tenant_id AND t.status='active'
       WHERE m.user_id=$1 AND a.status='active' LIMIT 1`,
      [userId]
    );
    return result.rows[0]?.id ?? null;
  }

  private async sessionRoleOf(
    db: DB,
    userId: string,
    sessionId: string
  ): Promise<{ role: string; tenantId: string } | null> {
    const result = await db.query<{ tenant_id: string; role: string }>(
      `SELECT s.tenant_id, m.role FROM sessions s
       JOIN session_memberships m ON m.session_id=s.id AND m.tenant_id=s.tenant_id
         AND m.principal_type='human' AND m.principal_id=$2 AND m.status='active'
       WHERE s.id=$1 AND s.lifecycle<>'tombstoned'
         AND EXISTS(SELECT 1 FROM identity_users u JOIN identity_tenants t ON t.id=u.tenant_id
           WHERE u.id=$2 AND u.status='active' AND t.status='active')`,
      [sessionId, userId]
    );
    const row = result.rows[0];
    return row ? { role: row.role, tenantId: row.tenant_id } : null;
  }

  private async projectAccessOf(
    db: DB,
    userId: string,
    projectId: string
  ): Promise<{ tenantId: string } | null> {
    const result = await db.query<{ tenant_id: string }>(
      `SELECT p.tenant_id FROM projects p JOIN identity_users u ON u.id=p.owner_user_id
       JOIN identity_tenants t ON t.id=p.tenant_id WHERE p.id=$1 AND p.owner_user_id=$2
       AND u.status='active' AND t.status='active'`,
      [projectId, userId]
    );
    const row = result.rows[0];
    return row ? { tenantId: row.tenant_id } : null;
  }

  /** Scope organizer = the person who curates a shared scope: session
   * owner/editor, project owner, personal account member. */
  private async canOrganize(
    db: DB,
    actor: HighlightActor,
    scope: { kind: HighlightScope; id: string }
  ): Promise<boolean> {
    if (scope.kind === 'session') {
      const access = await this.sessionRoleOf(db, actor.userId, scope.id);
      return !!access && ['owner', 'editor'].includes(access.role);
    }
    if (scope.kind === 'project') return !!(await this.projectAccessOf(db, actor.userId, scope.id));
    const account = await this.accountIdOf(db, actor.userId);
    return account === scope.id;
  }

  private async canRead(
    db: DB,
    actor: HighlightActor,
    scope: { kind: HighlightScope; id: string }
  ): Promise<boolean> {
    if (scope.kind === 'session') return !!(await this.sessionRoleOf(db, actor.userId, scope.id));
    if (scope.kind === 'project') return !!(await this.projectAccessOf(db, actor.userId, scope.id));
    return (await this.accountIdOf(db, actor.userId)) === scope.id;
  }

  // ---- human commands -----------------------------------------------------------------------

  async create(actor: HighlightActor, input: CreateHighlight): Promise<HighlightView> {
    const parsed = createHighlightSchema.parse(input);
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const highlight = await this.createWithin(db, actor, parsed);
      await db.query('COMMIT');
      return highlight;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      db.release();
    }
  }

  private async createWithin(
    db: PoolClient,
    actor: HighlightActor,
    input: CreateHighlight
  ): Promise<HighlightView> {
    let scope: { kind: HighlightScope; id: string };
    let source: {
      kind: HighlightSourceKind;
      id: string;
      locator: Record<string, unknown> | null;
      eventKey: string;
      excerpt: string | null;
      title: string;
    };

    if (input.source.kind === 'session_item') {
      const { sessionId, itemId } = input.source;
      if (input.scope.kind !== 'session' || input.scope.sessionId !== sessionId)
        throw new HighlightsError('highlight_invalid');
      const access = await this.sessionRoleOf(db, actor.userId, sessionId);
      if (!access) throw new HighlightsError('highlight_denied');
      const item = await db.query<{ id: string; kind: string; audience: string; payload: unknown }>(
        `SELECT i.id,i.kind,i.audience,i.payload FROM session_items i WHERE i.session_id=$1 AND i.id=$2 AND ${sessionItemVisibleSql('i', '$3')} FOR SHARE OF i`,
        [sessionId, itemId, actor.userId]
      );
      const row = item.rows[0];
      if (!row || !audienceVisible(row.audience, access.role))
        throw new HighlightsError('highlight_invalid');
      const text = itemTextOf(row.payload);
      if (input.source.quote) {
        if (!text || !text.includes(input.source.quote))
          throw new HighlightsError('highlight_invalid');
        const at = text.indexOf(input.source.quote);
        source = {
          kind: 'session_item',
          id: itemId,
          locator: {
            itemId,
            quote: input.source.quote,
            prefix: text.slice(Math.max(0, at - 80), at) || null,
            suffix:
              text.slice(at + input.source.quote.length, at + input.source.quote.length + 80) ||
              null
          },
          eventKey: `quote:${sessionId}:${itemId}:${locatorHash({ itemId, quote: input.source.quote })}`,
          excerpt: clip(input.source.quote, 400),
          title: clip(input.source.quote, 60)
        };
      } else {
        if (!text) throw new HighlightsError('highlight_invalid');
        source = {
          kind: 'session_item',
          id: itemId,
          locator: { itemId },
          eventKey: `quote:${sessionId}:${itemId}`,
          excerpt: clip(text, 400),
          title: clip(text, 60)
        };
      }
      scope = { kind: 'session', id: sessionId };
    } else if (input.source.kind === 'artifact_version') {
      const { sessionId, resourceId, versionRef } = input.source;
      if (input.scope.kind !== 'session' || input.scope.sessionId !== sessionId)
        throw new HighlightsError('highlight_invalid');
      const access = await this.sessionRoleOf(db, actor.userId, sessionId);
      if (!access) throw new HighlightsError('highlight_denied');
      const found = await db.query<{ id: string; audience: string }>(
        `SELECT i.id,i.audience FROM session_items i
         WHERE session_id=$1 AND kind='artifact_version' AND ${sessionItemVisibleSql('i', '$4')}
           AND payload->>'resourceId'=$2 AND payload->>'versionRef'=$3
         ORDER BY through_seq DESC LIMIT 1 FOR SHARE OF i`,
        [sessionId, resourceId, versionRef, actor.userId]
      );
      const row = found.rows[0];
      if (!row || !audienceVisible(row.audience, access.role))
        throw new HighlightsError('highlight_invalid');
      scope = { kind: 'session', id: sessionId };
      source = {
        kind: 'artifact_version',
        id: row.id,
        locator: { itemId: row.id, resourceId, versionRef },
        eventKey: `file:${sessionId}:${resourceId}:${versionRef}`,
        excerpt: null,
        title: '文件重点'
      };
    } else {
      const { scopeKind, scopeId } = input.source;
      const record = await db.query<{
        id: string;
        revision: number;
        deleted: boolean;
        title: string;
        body: string | null;
      }>(
        `SELECT id, revision, deleted, title, body FROM memory_records
         WHERE scope_kind=$1 AND scope_id=$2 AND NOT deleted LIMIT 1 FOR SHARE`,
        [scopeKind, scopeId]
      );
      const row = record.rows[0];
      if (!row) throw new HighlightsError('highlight_invalid');
      if (scopeKind === 'personal') {
        if (input.scope.kind !== 'personal') throw new HighlightsError('highlight_invalid');
        if ((await this.accountIdOf(db, actor.userId)) !== scopeId)
          throw new HighlightsError('highlight_denied');
        scope = { kind: 'personal', id: scopeId };
      } else {
        if (input.scope.kind !== 'project' || input.scope.projectId !== scopeId)
          throw new HighlightsError('highlight_invalid');
        if (!(await this.projectAccessOf(db, actor.userId, scopeId)))
          throw new HighlightsError('highlight_denied');
        scope = { kind: 'project', id: scopeId };
      }
      source = {
        kind: 'memory_record',
        id: row.id,
        locator: { recordId: row.id, revision: row.revision },
        eventKey: `memory:${row.id}:${row.revision}`,
        excerpt: row.body ? clip(row.body, 400) : null,
        title:
          row.title ||
          clip(row.body ?? '', 60) ||
          (scopeKind === 'project' ? '项目记忆' : '个人记忆')
      };
    }

    const dedupeKey = `human:${actor.tenantId}:${scope.kind}:${scope.id}:${actor.userId}:${
      source.eventKey
    }:${locatorHash(source.locator)}`;
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [dedupeKey]);
    const existing = await db.query<{ id: string }>(
      `SELECT id FROM highlights
       WHERE scope_kind=$1 AND scope_id=$2 AND actor_kind='human' AND actor_id=$3
         AND source_event_key=$4`,
      [scope.kind, scope.id, actor.userId, source.eventKey]
    );
    const id = existing.rows[0]?.id ?? newEntityId();
    if (existing.rows.length) {
      await db.query(
        "UPDATE highlights SET status='active',dismissed_at=NULL,dismissed_by=NULL WHERE id=$1",
        [id]
      );
      await db.query(
        'DELETE FROM highlight_suppressions WHERE scope_kind=$1 AND scope_id=$2 AND type=$3 AND source_kind=$4 AND source_id=$5 AND locator_hash=$6',
        [
          scope.kind,
          scope.id,
          input.type,
          source.kind,
          source.id,
          this.suppressionHash(source.kind, source.eventKey, source.locator)
        ]
      );
    }
    if (!existing.rows.length) {
      await db.query(
        `INSERT INTO highlights(id,tenant_id,scope_kind,scope_id,type,actor_kind,actor_id,
           title,note,reason,excerpt,source_kind,source_id,source_locator,source_event_key,
           system_key,occurrence,status)
         VALUES($1,$2,$3,$4,$5,'human',$6,$7,$8,NULL,$9,$10,$11,$12,$13,NULL,'{}','active')`,
        [
          id,
          actor.tenantId,
          scope.kind,
          scope.id,
          input.type,
          actor.userId,
          input.title || source.title,
          input.note ?? null,
          source.excerpt,
          source.kind,
          source.id,
          JSON.stringify(source.locator),
          source.eventKey
        ]
      );
      await this.logOp(db, id, 'create', 'human', actor.userId);
    }
    const view = await this.readWithin(db, actor, id);
    if (!view) throw new HighlightsError('highlight_invalid');
    return view;
  }

  /** Human-only by construction: no system code path calls this. */
  async dismiss(actor: HighlightActor, id: string): Promise<HighlightView> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const row = await this.lockRow(db, id);
      if (row.status === 'dismissed') {
        await db.query('COMMIT');
        const replayed = await this.readWithin(db, actor, id);
        if (!replayed) throw new HighlightsError('highlight_denied');
        return replayed;
      }
      if (!(await this.canManage(db, actor, row))) throw new HighlightsError('highlight_denied');
      const suppressKey = {
        scope_kind: row.scope_kind,
        scope_id: row.scope_id,
        type: row.type,
        source_kind: row.source_kind,
        source_id: row.source_id,
        locator_hash: this.suppressionHash(
          row.source_kind,
          row.source_event_key,
          row.source_locator
        )
      };
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `suppress:${row.tenant_id}:${JSON.stringify(Object.values(suppressKey))}`
      ]);
      await db.query(
        `UPDATE highlights SET status='dismissed', dismissed_at=now(), dismissed_by=$2,
           updated_at=now(), revision=revision+1 WHERE id=$1`,
        [id, actor.userId]
      );
      await db.query(
        `INSERT INTO highlight_suppressions(tenant_id,scope_kind,scope_id,type,source_kind,source_id,locator_hash,created_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
        [
          row.tenant_id,
          suppressKey.scope_kind,
          suppressKey.scope_id,
          suppressKey.type,
          suppressKey.source_kind,
          suppressKey.source_id,
          suppressKey.locator_hash,
          actor.userId
        ]
      );
      await this.logOp(db, id, 'dismiss', 'human', actor.userId);
      await db.query('COMMIT');
      const view = await this.readWithin(db, actor, id);
      if (!view) throw new HighlightsError('highlight_denied');
      return view;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      db.release();
    }
  }

  /** Restore re-activates the same entity — the ID never changes (design §5). */
  async restore(actor: HighlightActor, id: string): Promise<HighlightView> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const row = await this.lockRow(db, id);
      if (!(await this.canManage(db, actor, row))) throw new HighlightsError('highlight_denied');
      await db.query(
        `DELETE FROM highlight_suppressions
         WHERE scope_kind=$1 AND scope_id=$2 AND type=$3 AND source_kind=$4 AND source_id=$5
           AND locator_hash=$6`,
        [
          row.scope_kind,
          row.scope_id,
          row.type,
          row.source_kind,
          row.source_id,
          this.suppressionHash(row.source_kind, row.source_event_key, row.source_locator)
        ]
      );
      await db.query(
        `UPDATE highlights SET status='active', dismissed_at=NULL, dismissed_by=NULL,
           updated_at=now(), revision=revision+1 WHERE id=$1`,
        [id]
      );
      await this.logOp(db, id, 'restore', 'human', actor.userId);
      await db.query('COMMIT');
      const view = await this.readWithin(db, actor, id);
      if (!view) throw new HighlightsError('highlight_denied');
      return view;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      db.release();
    }
  }

  async edit(actor: HighlightActor, id: string, input: EditHighlight): Promise<HighlightView> {
    const parsed = editHighlightSchema.parse(input);
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      const row = await this.lockRow(db, id);
      // Humans may curate any row's title/note (design §4); the system itself
      // never calls this method.
      if (row.redacted || !(await this.canManage(db, actor, row)))
        throw new HighlightsError('highlight_denied');
      const updated = await db.query<{ revision: number }>(
        `UPDATE highlights SET title=COALESCE($2,title), note=$3, curated=true, updated_at=now(), revision=revision+1
         WHERE id=$1 AND revision=$4 RETURNING revision`,
        [
          id,
          parsed.title ?? null,
          parsed.note === undefined ? row.note : parsed.note,
          parsed.expectedRevision
        ]
      );
      if (!updated.rows.length) throw new HighlightsError('highlight_conflict');
      await this.logOp(db, id, 'edit', 'human', actor.userId, {
        ...(parsed.title !== undefined ? { title: parsed.title } : {}),
        ...(parsed.note !== undefined ? { note: parsed.note } : {})
      });
      await db.query('COMMIT');
      const view = await this.readWithin(db, actor, id);
      if (!view) throw new HighlightsError('highlight_denied');
      return view;
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      db.release();
    }
  }

  /** Personal display state: hide-for-me never touches the shared entity. */
  async setHidden(actor: HighlightActor, id: string, hidden: boolean): Promise<void> {
    const db = this.pool;
    const row = await db.query<{ scope_kind: HighlightScope; scope_id: string }>(
      `SELECT scope_kind, scope_id FROM highlights WHERE id=$1`,
      [id]
    );
    const scope = row.rows[0];
    if (!scope || !(await this.readWithin(db, actor, id)))
      throw new HighlightsError('highlight_denied');
    await db.query(
      `INSERT INTO highlight_user_state(user_id,highlight_id,hidden,pin_updated_at)
       VALUES($1,$2,$3,now())
       ON CONFLICT (user_id,highlight_id) DO UPDATE SET hidden=$3, pin_updated_at=now()`,
      [actor.userId, id, hidden]
    );
    await this.logOp(db, id, hidden ? 'hide' : 'unhide', 'human', actor.userId);
  }

  async setPinned(actor: HighlightActor, id: string, pinned: boolean): Promise<void> {
    const db = this.pool;
    const row = await db.query<{ scope_kind: HighlightScope; scope_id: string }>(
      `SELECT scope_kind, scope_id FROM highlights WHERE id=$1`,
      [id]
    );
    const scope = row.rows[0];
    if (!scope || !(await this.readWithin(db, actor, id)))
      throw new HighlightsError('highlight_denied');
    await db.query(
      `INSERT INTO highlight_user_state(user_id,highlight_id,pinned,pin_updated_at)
       VALUES($1,$2,$3,now())
       ON CONFLICT (user_id,highlight_id) DO UPDATE SET pinned=$3, pin_updated_at=now()`,
      [actor.userId, id, pinned]
    );
    await this.logOp(db, id, pinned ? 'pin' : 'unpin', 'human', actor.userId);
  }

  /** Project shared curation (design §3: 精选). P0 organizers are project owners. */
  async setFeatured(actor: HighlightActor, id: string, featured: boolean): Promise<void> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      await this.lockRow(db, id);
      const view = await this.readWithin(db, actor, id);
      const projectId = view?.source.projectId;
      if (!view || !projectId || !(await this.projectAccessOf(db, actor.userId, projectId)))
        throw new HighlightsError('highlight_denied');
      if (featured)
        await db.query(
          'INSERT INTO highlight_project_features(project_id,highlight_id,created_by) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [projectId, id, actor.userId]
        );
      else
        await db.query(
          'DELETE FROM highlight_project_features WHERE project_id=$1 AND highlight_id=$2',
          [projectId, id]
        );
      await this.logOp(db, id, featured ? 'feature' : 'unfeature', 'human', actor.userId);
      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      db.release();
    }
  }

  // ---- system path (discovery only) ---------------------------------------------------------

  async systemCreate(candidate: SystemHighlightCandidate): Promise<SystemCreateOutcome> {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      if (candidate.source.kind === 'memory_record') {
        const source = (
          await db.query('SELECT revision,deleted FROM memory_records WHERE id=$1 FOR SHARE', [
            candidate.source.id
          ])
        ).rows[0];
        if (!source) {
          await db.query('COMMIT');
          return { outcome: 'suppressed' };
        }
        const job = (
          await db.query(
            "SELECT redacted FROM highlight_discovery_jobs WHERE stream='memory' AND source_id=$1 AND event_key=$2",
            [
              candidate.source.id,
              String(candidate.source.locator?.revision ?? candidate.occurrence?.revision)
            ]
          )
        ).rows[0];
        if (source.deleted || job?.redacted || candidate.redacted)
          candidate = {
            ...candidate,
            redacted: true,
            ...withdrawnHighlightText('记忆曾发生变化'),
            occurrence: {},
            source: { ...candidate.source, locator: null }
          };
      } else if (candidate.source.kind === 'session_item') {
        const ids = [
          ...new Set([candidate.source.id, ...(candidate.evidenceItemIds ?? [])])
        ].sort();
        const sources = await db.query(
          'SELECT id,payload FROM session_items WHERE id=ANY($1::text[]) ORDER BY id FOR SHARE',
          [ids]
        );
        if (sources.rows.length !== ids.length) {
          await db.query('COMMIT');
          return { outcome: 'suppressed' };
        }
        for (const source of sources.rows) {
          const expected = candidate.evidenceTexts?.[source.id];
          if (expected !== undefined && itemTextOf(source.payload) !== expected)
            throw new HighlightsError('highlight_conflict');
        }
        const text = itemTextOf(sources.rows.find((s) => s.id === candidate.source.id)?.payload);
        if (
          candidate.source.locator?.quote &&
          !text?.includes(String(candidate.source.locator.quote))
        )
          throw new HighlightsError('highlight_conflict');
      }
      const suppressKey = [
        candidate.scope.kind,
        candidate.scope.id,
        candidate.type,
        candidate.source.kind,
        candidate.source.id,
        this.suppressionHash(
          candidate.source.kind,
          candidate.source.eventKey,
          candidate.source.locator
        )
      ];
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `suppress:${candidate.tenantId}:${JSON.stringify(suppressKey)}`
      ]);
      const suppressed = await db.query(
        `SELECT 1 FROM highlight_suppressions
        WHERE scope_kind=$1 AND scope_id=$2 AND type=$3 AND source_kind=$4 AND source_id=$5
          AND locator_hash=$6`,
        suppressKey
      );
      if (suppressed.rowCount) {
        await db.query('COMMIT');
        return { outcome: 'suppressed' };
      }
      const existing = await db.query<{ id: string; status: string }>(
        `SELECT id, status FROM highlights WHERE actor_kind='system' AND system_key=$1`,
        [candidate.systemKey]
      );
      if (existing.rows.length) {
        await db.query('COMMIT');
        return existing.rows[0]!.status === 'active'
          ? { outcome: 'replayed', id: existing.rows[0]!.id }
          : { outcome: 'suppressed' };
      }
      const id = newEntityId();
      await db.query(
        `INSERT INTO highlights(id,tenant_id,scope_kind,scope_id,type,actor_kind,actor_id,
           title,note,reason,excerpt,source_kind,source_id,source_locator,source_event_key,
           system_key,occurrence,status,source_session_id,evidence_item_ids,redacted)
         VALUES($1,$2,$3,$4,$5,'system',$6,$7,NULL,$8,$9,$10,$11,$12,$13,$14,$15,'active',$16,$17,$18)
         ON CONFLICT (system_key) WHERE actor_kind='system' DO NOTHING`,
        [
          id,
          candidate.tenantId,
          candidate.scope.kind,
          candidate.scope.id,
          candidate.type,
          candidate.task,
          candidate.title,
          candidate.reason ?? null,
          candidate.excerpt ?? null,
          candidate.source.kind,
          candidate.source.id,
          JSON.stringify(candidate.source.locator ?? null),
          candidate.source.eventKey,
          candidate.systemKey,
          JSON.stringify(candidate.occurrence ?? {}),
          candidate.sessionId ?? (candidate.scope.kind === 'session' ? candidate.scope.id : null),
          candidate.evidenceItemIds ?? [],
          candidate.redacted ?? false
        ]
      );
      const landed = await db.query<{ id: string }>(
        `SELECT id FROM highlights WHERE actor_kind='system' AND system_key=$1`,
        [candidate.systemKey]
      );
      if (landed.rows[0]?.id !== id) {
        // A concurrent writer landed the same key first — this is a replay.
        await db.query('COMMIT');
        return { outcome: 'replayed', id: landed.rows[0]!.id };
      }
      await this.logOp(db, id, 'system-create', 'system', candidate.task);
      await db.query('COMMIT');
      return { outcome: 'created', id };
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      db.release();
    }
  }

  // ---- reads --------------------------------------------------------------------------------

  async listSession(
    actor: HighlightActor,
    sessionId: string,
    query: Partial<HighlightListQuery> = {}
  ): Promise<{ highlights: HighlightView[]; total: number; nextCursor: string | null }> {
    const access = await this.sessionRoleOf(this.pool, actor.userId, sessionId);
    if (!access) throw new HighlightsError('highlight_denied');
    return this.listWithin(actor, query, {
      where: `((h.scope_kind='session' AND h.scope_id=$1) OR h.source_session_id=$1)`,
      params: [sessionId],
      sessionRole: access.role
    });
  }

  async listProject(
    actor: HighlightActor,
    projectId: string,
    query: Partial<HighlightListQuery> = {}
  ): Promise<{ highlights: HighlightView[]; total: number; nextCursor: string | null }> {
    if (!(await this.projectAccessOf(this.pool, actor.userId, projectId)))
      throw new HighlightsError('highlight_denied');
    return this.listWithin(actor, query, {
      where: `(h.scope_kind='project' AND h.scope_id=$1)
        OR (h.scope_kind='session' AND EXISTS(
          SELECT 1 FROM project_sessions ps WHERE ps.project_id=$1 AND ps.session_id=COALESCE(h.source_session_id,CASE WHEN h.scope_kind='session' THEN h.scope_id END)))`,
      params: [projectId],
      sessionRole: 'owner'
    });
  }

  /** Personal overview: everything this account can read, deduped by id. */
  async listPersonal(
    actor: HighlightActor,
    query: Partial<HighlightListQuery> = {}
  ): Promise<{ highlights: HighlightView[]; total: number; nextCursor: string | null }> {
    const accountId = await this.accountIdOf(this.pool, actor.userId);
    if (!accountId) throw new HighlightsError('highlight_denied');
    return this.listWithin(actor, query, {
      where: `(h.scope_kind='personal' AND h.scope_id=$1)
        OR (h.scope_kind='session' AND EXISTS(
          SELECT 1 FROM session_memberships m WHERE m.session_id=h.scope_id
            AND m.principal_type='human' AND m.principal_id=$2 AND m.status='active'
            AND EXISTS(SELECT 1 FROM sessions s WHERE s.id=m.session_id AND s.lifecycle<>'tombstoned')))
        OR (h.scope_kind='project' AND EXISTS(
          SELECT 1 FROM projects p WHERE p.id=h.scope_id AND p.owner_user_id=$2))`,
      params: [accountId, actor.userId],
      sessionRole: null,
      personalUserId: actor.userId
    });
  }

  async read(actor: HighlightActor, id: string): Promise<HighlightView | null> {
    return this.readWithin(this.pool, actor, id);
  }

  async sessionCount(actor: HighlightActor, sessionId: string): Promise<number> {
    const access = await this.sessionRoleOf(this.pool, actor.userId, sessionId);
    if (!access) throw new HighlightsError('highlight_denied');
    return (await this.listSession(actor, sessionId, { limit: 1 })).total;
  }

  // ---- internals ------------------------------------------------------------------------------

  private async lockRow(db: PoolClient, id: string): Promise<HighlightRow> {
    const result = await db.query<HighlightRow>(`SELECT * FROM highlights WHERE id=$1 FOR UPDATE`, [
      id
    ]);
    const row = result.rows[0];
    if (!row) throw new HighlightsError('highlight_not_found');
    return row;
  }

  private async canManage(db: DB, actor: HighlightActor, row: HighlightRow): Promise<boolean> {
    const allowed = await db.query(
      'SELECT 1 FROM highlights h WHERE h.id=$1 AND ' + this.visibilitySql('$2', '$3'),
      [
        row.id,
        actor.userId,
        actor.readableMemoryScopes ? JSON.stringify(actor.readableMemoryScopes) : null
      ]
    );
    if (!allowed.rowCount) return false;
    if (row.actor_kind === 'human' && row.actor_id === actor.userId) return true;
    return this.canOrganize(db, actor, { kind: row.scope_kind, id: row.scope_id });
  }

  private async logOp(
    db: DB,
    highlightId: string,
    op: string,
    actorKind: 'human' | 'system',
    actorId: string,
    detail?: Record<string, unknown>
  ): Promise<void> {
    await db.query(
      `INSERT INTO highlight_ops(id,highlight_id,op,actor_kind,actor_id,detail)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [
        newEntityId(),
        highlightId,
        op,
        actorKind,
        actorId,
        JSON.stringify(op === 'edit' ? { edited: true } : (detail ?? {}))
      ]
    );
  }

  private suppressionHash(
    kind: string,
    eventKey: string,
    locator: Record<string, unknown> | null | undefined
  ) {
    return kind === 'memory_record' || kind === 'tool_approval'
      ? createHash('sha256').update(eventKey).digest('hex')
      : locatorHash(locator);
  }

  private scopeVisibleSql(user: string): string {
    return `(EXISTS(SELECT 1 FROM identity_users u JOIN identity_tenants t ON t.id=u.tenant_id
      WHERE u.id=${user} AND u.status='active' AND t.status='active') AND (
      (h.scope_kind='session' AND EXISTS(SELECT 1 FROM sessions s JOIN session_memberships m
        ON m.session_id=s.id AND m.tenant_id=s.tenant_id WHERE s.id=h.scope_id AND s.lifecycle<>'tombstoned'
        AND m.principal_id=${user} AND m.principal_type='human' AND m.status='active'))
      OR (h.scope_kind='project' AND EXISTS(SELECT 1 FROM projects p WHERE p.id=h.scope_id AND p.owner_user_id=${user}))
      OR (h.scope_kind='personal' AND EXISTS(SELECT 1 FROM identity_accounts a JOIN identity_account_memberships m
        ON m.account_id=a.id WHERE a.id=h.scope_id AND a.status='active' AND m.user_id=${user} AND m.status='linked'))))`;
  }

  private visibilitySql(user: string, memoryScopes = 'NULL'): string {
    const itemVisible = sessionItemVisibleSql('i', user);
    return `${this.scopeVisibleSql(user)} AND CASE h.source_kind
      WHEN 'session_item' THEN EXISTS(SELECT 1 FROM session_items i WHERE i.id=h.source_id AND ${itemVisible})
      WHEN 'artifact_version' THEN EXISTS(SELECT 1 FROM session_items i WHERE i.id=h.source_id
        AND i.kind='artifact_version' AND ${itemVisible})
      WHEN 'memory_record' THEN EXISTS(SELECT 1 FROM memory_records r WHERE r.id=h.source_id AND
        CASE WHEN ${memoryScopes}::jsonb IS NOT NULL THEN EXISTS(SELECT 1 FROM jsonb_to_recordset(${memoryScopes}::jsonb) AS access(kind text,id text) WHERE access.kind=r.scope_kind AND access.id=r.scope_id)
        ELSE ((r.scope_kind='personal' AND EXISTS(SELECT 1 FROM identity_account_memberships am
          JOIN identity_accounts aa ON aa.id=am.account_id AND aa.status='active' AND aa.owner_user_id=am.user_id
          JOIN identity_users mu ON mu.id=am.user_id AND mu.status='active'
          JOIN identity_tenants mt ON mt.id=mu.tenant_id AND mt.status='active' AND NOT mt.sso_required
          WHERE am.account_id=r.scope_id AND am.user_id=${user} AND am.status='linked'))
        OR (r.scope_kind='project' AND EXISTS(SELECT 1 FROM projects p JOIN identity_account_memberships pm ON pm.user_id=p.owner_user_id AND pm.account_id=p.owner_account_id AND pm.status='linked' JOIN identity_accounts pa ON pa.id=pm.account_id AND pa.status='active' WHERE p.id=r.scope_id AND p.owner_user_id=${user}))) END)
      WHEN 'tool_approval' THEN EXISTS(SELECT 1 FROM agent_run_tool_approvals a JOIN agent_runs ar ON ar.id=a.run_id
        JOIN sessions ss ON ss.id=ar.session_id AND ss.lifecycle<>'tombstoned'
        JOIN session_memberships am ON am.session_id=ss.id AND am.tenant_id=ss.tenant_id
        WHERE a.run_id=split_part(h.source_id,':',1) AND a.call_id=substring(h.source_id from position(':' in h.source_id)+1)
          AND am.principal_type='human' AND am.principal_id=${user} AND am.status='active'
          AND (am.history_grant OR EXISTS(SELECT 1 FROM session_inputs si WHERE si.session_id=ss.id
            AND (si.target_run_id=ar.id OR si.claim->>'runId'=ar.id) AND si.input_seq>=COALESCE(am.history_from_input_seq,ss.next_input_seq))))
      ELSE false END
      AND (h.source_session_id IS NULL OR EXISTS(SELECT 1 FROM sessions origin JOIN session_memberships om ON om.session_id=origin.id
        WHERE origin.id=h.source_session_id AND origin.lifecycle<>'tombstoned' AND om.principal_id=${user} AND om.principal_type='human' AND om.status='active'))
      AND NOT EXISTS(SELECT 1 FROM unnest(h.evidence_item_ids) eid
        WHERE NOT EXISTS(SELECT 1 FROM session_items i WHERE i.id=eid AND ${itemVisible}))`;
  }

  private sourceJoins(): string {
    return `LEFT JOIN session_items si ON si.id=h.source_id AND h.source_kind IN ('session_item','artifact_version')
      LEFT JOIN memory_records mr ON mr.id=h.source_id AND h.source_kind='memory_record'
      LEFT JOIN agent_run_tool_approvals ap ON h.source_kind='tool_approval'
        AND ap.run_id=split_part(h.source_id,':',1) AND ap.call_id=substring(h.source_id from position(':' in h.source_id)+1)
      LEFT JOIN sessions ss ON ss.id=COALESCE(h.source_session_id,CASE WHEN h.scope_kind='session' THEN h.scope_id END)
      LEFT JOIN project_sessions ps ON ps.session_id=ss.id
      LEFT JOIN projects sp ON sp.id=CASE WHEN h.scope_kind='project' THEN h.scope_id ELSE ps.project_id END
      LEFT JOIN identity_users author ON author.id=h.actor_id AND h.actor_kind='human'`;
  }

  private columns(): string {
    return `h.*,COALESCE(us.hidden,false) AS hidden,COALESCE(us.pinned,false) AS pinned,
      (NOT h.redacted AND CASE h.source_kind WHEN 'memory_record' THEN NOT COALESCE(mr.deleted,true)
        WHEN 'session_item' THEN si.id IS NOT NULL WHEN 'artifact_version' THEN si.id IS NOT NULL
        WHEN 'tool_approval' THEN ap.run_id IS NOT NULL ELSE false END) AS source_available,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('itemId',ei.id,'text',left(COALESCE(ei.payload->>'text',ei.payload->>'excerpt',''),400),'role',ei.kind) ORDER BY ei.through_seq),'[]'::jsonb)
        FROM session_items ei WHERE ei.id IN (SELECT jsonb_array_elements_text(COALESCE(h.occurrence->'evidenceItemIds','[]')))) AS evidence,
      si.payload AS source_payload,ap.status AS approval_status,ap.expires_at AS approval_expires_at,
      ss.id AS source_session_id,sp.id AS source_project_id,sp.owner_user_id AS project_owner,
      COALESCE(ss.title,sp.name,'记忆') AS source_label,author.display_name AS actor_name,
      mr.deleted AS memory_deleted,mr.enabled AS memory_enabled,
      mr.scope_kind AS memory_scope_kind,mr.scope_id AS memory_scope_id,
      hf.created_at AS feature_at, h.created_at::text AS cursor_created,
      COALESCE(hf.created_at,'epoch'::timestamptz)::text AS cursor_feature`;
  }

  private async listWithin(
    actor: HighlightActor,
    query: Partial<HighlightListQuery>,
    scope: { where: string; params: unknown[]; sessionRole: string | null; personalUserId?: string }
  ): Promise<{ highlights: HighlightView[]; total: number; nextCursor: string | null }> {
    const q = highlightListQuerySchema.parse(query ?? {}),
      limit = q.limit ?? 30;
    const params = [...scope.params];
    const bind = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };
    const user = bind(actor.userId);
    const memoryScopes = bind(
      actor.readableMemoryScopes ? JSON.stringify(actor.readableMemoryScopes) : null
    );
    const filters = [`(${scope.where})`, this.visibilitySql(user, memoryScopes)];
    if (q.status === 'dismissed') filters.push("h.status='dismissed'");
    else if (q.status !== 'all' && !q.includeDismissed) filters.push("h.status='active'");
    if (q.origin === 'mine') filters.push(`h.actor_kind='human' AND h.actor_id=${user}`);
    if (q.origin === 'system') filters.push("h.actor_kind='system'");
    if (q.type) filters.push(`h.type=${bind(q.type)}`);
    if (q.projectId) filters.push(`sp.id=${bind(q.projectId)}`);
    if (q.hidden === 'hidden') filters.push('COALESCE(us.hidden,false)=true');
    else if (q.hidden !== 'all') filters.push('COALESCE(us.hidden,false)=false');
    if (q.q) {
      const needle = bind(`%${q.q.replace(/[\\%_]/g, '\\$&')}%`);
      filters.push(
        `(h.title ILIKE ${needle} OR h.note ILIKE ${needle} OR h.reason ILIKE ${needle} OR h.excerpt ILIKE ${needle})`
      );
    }
    const joins = `${this.sourceJoins()} LEFT JOIN highlight_user_state us ON us.highlight_id=h.id AND us.user_id=${user}
      LEFT JOIN highlight_project_features hf ON hf.highlight_id=h.id AND hf.project_id=sp.id`;
    const total = await this.pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM highlights h ${joins} WHERE ${filters.join(' AND ')}`,
      params
    );
    if (q.cursor) {
      try {
        const c: unknown = JSON.parse(Buffer.from(q.cursor, 'base64url').toString());
        if (
          !Array.isArray(c) ||
          c.length !== 4 ||
          typeof c[0] !== 'boolean' ||
          typeof c[1] !== 'string' ||
          typeof c[2] !== 'string' ||
          typeof c[3] !== 'string' ||
          !Number.isFinite(Date.parse(c[1])) ||
          !Number.isFinite(Date.parse(c[2]))
        )
          throw new Error('invalid');
        filters.push(
          `(COALESCE(us.pinned,false),COALESCE(hf.created_at,'epoch'::timestamptz),h.created_at,h.id)<(${bind(c[0])}::boolean,${bind(c[1])}::timestamptz,${bind(c[2])}::timestamptz,${bind(c[3])})`
        );
      } catch {
        throw new HighlightsError('highlight_invalid');
      }
    }
    const rows = await this.pool.query<HighlightRow>(
      `SELECT ${this.columns()} FROM highlights h ${joins}
      WHERE ${filters.join(' AND ')} ORDER BY COALESCE(us.pinned,false) DESC,
      COALESCE(hf.created_at,'epoch'::timestamptz) DESC,h.created_at DESC,h.id DESC LIMIT ${bind(limit + 1)}`,
      params
    );
    const page = rows.rows.slice(0, limit),
      last = page.at(-1);
    return {
      highlights: await Promise.all(
        page.map(async (row) =>
          this.viewOf(row, await this.canManage(this.pool, actor, row), actor)
        )
      ),
      total: total.rows[0]?.count ?? 0,
      nextCursor:
        rows.rows.length > limit && last
          ? Buffer.from(
              JSON.stringify([!!last.pinned, last.cursor_feature, last.cursor_created, last.id])
            ).toString('base64url')
          : null
    };
  }

  private async readWithin(
    db: DB,
    actor: HighlightActor,
    id: string
  ): Promise<HighlightView | null> {
    const rows = await db.query<HighlightRow>(
      `SELECT ${this.columns()} FROM highlights h ${this.sourceJoins()}
      LEFT JOIN highlight_user_state us ON us.highlight_id=h.id AND us.user_id=$2
      LEFT JOIN highlight_project_features hf ON hf.highlight_id=h.id AND hf.project_id=sp.id
      WHERE h.id=$1 AND ${this.visibilitySql('$2', '$3')}`,
      [
        id,
        actor.userId,
        actor.readableMemoryScopes ? JSON.stringify(actor.readableMemoryScopes) : null
      ]
    );
    const row = rows.rows[0];
    return row ? this.viewOf(row, await this.canManage(db, actor, row), actor) : null;
  }

  private viewOf(row: HighlightRow, canManage: boolean, actor: HighlightActor): HighlightView {
    const available = row.source_available !== false && !row.redacted;
    const locator = available ? (row.source_locator as HighlightView['source']['locator']) : null;
    const text = itemTextOf(row.source_payload);
    let currentStatus: string | null =
      row.source_kind === 'memory_record'
        ? row.memory_deleted
          ? '已遗忘'
          : row.memory_enabled
            ? '参与后续任务'
            : '已停用'
        : null;
    if (row.source_kind === 'tool_approval')
      currentStatus =
        row.approval_status === 'approved'
          ? row.approval_expires_at && row.approval_expires_at.getTime() <= Date.now()
            ? '已到期'
            : '有效'
          : row.approval_status === 'rejected'
            ? '已拒绝'
            : row.approval_status === 'cancelled'
              ? '已撤销'
              : null;
    const view: HighlightView = {
      id: row.id,
      scope: { kind: row.scope_kind, id: row.scope_id },
      type: row.type,
      actor: {
        kind: row.actor_kind,
        id: row.actor_id,
        task: row.actor_kind === 'system' ? row.actor_id : null,
        name: row.actor_kind === 'human' ? row.actor_name || '成员' : '系统',
        isMe: row.actor_id === actor.userId
      },
      title: row.title,
      note: available ? row.note : null,
      reason: available ? row.reason : null,
      excerpt: available ? row.excerpt : null,
      source: {
        kind: row.source_kind,
        id: row.source_id,
        sessionId: row.source_session_id ?? null,
        projectId: row.source_project_id ?? null,
        available,
        locator,
        label: row.source_label ?? '来源',
        ...(row.memory_scope_kind && row.memory_scope_id
          ? { memoryScope: { kind: row.memory_scope_kind, id: row.memory_scope_id } }
          : {})
      },
      occurrence: row.occurrence,
      currentStatus,
      status: row.status,
      revision: row.revision,
      evidence: available ? (row.evidence ?? []) : [],
      excerptDrifted: locator?.quote && text !== null ? !text.includes(locator.quote) : null,
      featured: !!row.feature_at,
      featureProjectId: row.source_project_id ?? null,
      hiddenForMe: !!row.hidden,
      pinnedForMe: !!row.pinned,
      canDismiss: canManage,
      canEdit: canManage,
      canFeature: !!row.source_project_id && row.project_owner === actor.userId,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      dismissedAt: row.dismissed_at?.toISOString() ?? null
    };
    return row.redacted ? withdrawHighlightView(view, '记忆或来源已变化') : view;
  }
}
