import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { newEntityId } from '@keeco/ids';
import type { MessagePublic, OuterRunPublic, ParticipantPublic } from '@keeco/contracts';
import { toLegacyRunView } from './collaboration-legacy-view.js';
import type { OuterRunRecord } from '../retired-execution/index.js';
import {
  participantRoleToSessionRole,
  SessionEventReader,
  SessionParticipants,
  readingPositionOf,
  type SessionMembershipRecord,
  type SessionRecord,
  type SessionService,
  type SessionStore
} from '@keeco/session';

/**
 * US11 collaboration retirement, slice (a) — the session-backed translation
 * layer for the LEGACY collaboration surface (map §2 Collaboration row, map
 * §5 "遗留协作 WS/页面不动，继续指向兼容层"). This service is the compat
 * contract: the legacy frontend keeps speaking collaborationIds, and every
 * one of them resolves through HERE onto the unified Session surface — no
 * CollaborationService instantiation, no outer-run authority, and NEVER a
 * new collaborations row.
 *
 * Handle discipline (the slice-(a) decision, recorded in
 * KEECO-RUNTIME-STATUS.md):
 *
 * - a handle is OPAQUE. Historical handles are pre-0164 collaboration row
 *   ids resolved via the `session_aliases(kind='collaboration')` backfill;
 *   compat-minted handles are server-minted ids whose alias points at the
 *   new Session. Direct Session ids are accepted only by Session routes.
 * - a resolved handle with a live Session is TRANSLATED: reads synthesize
 *   the legacy envelope from session facts, enriched read-only from the
 *   historical row when one exists; writes never touch legacy tables.
 * - a historical row WITHOUT a session binding is READ-ONLY: served
 *   from the legacy tables through the historical audience gate (data is preserved, never
 *   rewritten), and outer-run-style writes refuse honestly with the
 *   retirement notice instead of resurrecting the retired aggregate.
 *
 * kind/purpose fidelity: the neutral Session deliberately carries no
 * collaboration-shaped business fields (no "outer coordination facts" on
 * Session, per the final-boundary decision). Envelopes for compat-minted
 * handles derive the neutral defaults ('personal' / 'general'); envelopes
 * for historical handles keep the row's stored values. Residual-list item:
 * the legacy kind/purpose filters see neutral values on new handles.
 */
export interface LegacyCollaborationRow {
  readonly id: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly kind: 'personal' | 'group' | 'task';
  readonly purpose: 'general' | 'conversion' | 'automation';
  readonly title: string;
  readonly sessionId: string | null;
  /** Legacy rename CAS column (migration 0067); 1 on pre-column rows. */
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** What a legacy handle resolved to, and what the translation may do. */
export type LegacyCollaborationHandle =
  | {
      readonly disposition: 'translated';
      /** The handle exactly as the client addressed it. */
      readonly handle: string;
      readonly sessionId: string;
      /** The session the handle resolved to (the translation's authority). */
      readonly session: SessionRecord;
      /** Historical row when this handle has one (read-only enrichment). */
      readonly historical: LegacyCollaborationRow | null;
    }
  | {
      readonly disposition: 'readonly';
      readonly handle: string;
      readonly historical: LegacyCollaborationRow;
    };

/** The legacy envelope shape (contracts collaborationPublicSchema). */
export interface LegacyCollaborationEnvelope {
  readonly collaborationId: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly kind: 'personal' | 'group' | 'task';
  readonly purpose: 'general' | 'conversion' | 'automation';
  readonly title: string;
  readonly sessionId: string | null;
  /**
   * Legacy CAS version (0067). Translated handles project the session's
   * `revision` (the same CAS column the unified rename uses); readonly rows
   * carry the stored value. Retired-field translation, not a business fact.
   */
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Structural match of the legacy event row (no @keeco/collaboration import). */
export interface LegacyCollaborationEvent {
  readonly collaborationId: string;
  readonly seq: number;
  readonly type: string;
  readonly occurredAt: Date;
  readonly payload: Record<string, unknown>;
  /** The acting principal where one is knowable (session actor, payload actor). */
  readonly actor: { type: string; id: string };
}

/** One list entry: the handle plus what it resolved to. */
export interface LegacyCollaborationListEntry {
  readonly handle: string;
  readonly disposition: 'translated' | 'readonly';
  readonly envelope: LegacyCollaborationEnvelope;
}

const NEUTRAL_KIND = 'personal' as const;
const NEUTRAL_PURPOSE = 'general' as const;

/** The legacy mutating actions the compat route layer gates on. */
export type LegacyCollaborationAction =
  | 'message.post'
  | 'message.withdraw'
  | 'participant.add'
  | 'run.submit'
  | 'run.command'
  | 'run.input';

/**
 * The legacy role→action table, replicated verbatim so the compat routes stop
 * importing @keeco/collaboration while keeping identical gate semantics.
 * Translated handles reach it through the US08 inverse role map, so a session
 * editor (legacy contributor) keeps exactly the contributor actions.
 */
const ROLE_ACTIONS: Record<
  'owner' | 'coordinator' | 'contributor' | 'reviewer' | 'observer',
  readonly LegacyCollaborationAction[]
> = {
  owner: [
    'message.post',
    'message.withdraw',
    'participant.add',
    'run.submit',
    'run.command',
    'run.input'
  ],
  coordinator: [
    'message.post',
    'message.withdraw',
    'participant.add',
    'run.submit',
    'run.command',
    'run.input'
  ],
  contributor: ['message.post', 'run.submit', 'run.command', 'run.input'],
  reviewer: ['message.post'],
  observer: []
};

export function legacyRoleAllowed(
  role: 'owner' | 'coordinator' | 'contributor' | 'reviewer' | 'observer',
  action: LegacyCollaborationAction
): boolean {
  return ROLE_ACTIONS[role].includes(action);
}

/** Conservative event-type → legacy message-type projection. */
function messageTypeOf(type: string): MessagePublic['type'] {
  if (type === 'question.asked') return 'question';
  if (type === 'input.accepted') return 'text';
  return 'system_notice';
}

/** A payload-recorded actor, when a legacy writer stored one. */
function payloadActor(payload: unknown): { type: string; id: string } | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const actor = (payload as Record<string, unknown>)['actor'];
  if (typeof actor !== 'object' || actor === null) return null;
  const type = (actor as Record<string, unknown>)['type'];
  const id = (actor as Record<string, unknown>)['id'];
  if (typeof type !== 'string' || typeof id !== 'string') return null;
  return { type, id };
}

/** Best-effort display text: the recorded excerpt (a question event carries
 *  its prompt under 'question'), else the event type. */
function excerptOf(payload: unknown, type: string): string {
  if (typeof payload === 'object' && payload !== null) {
    for (const key of ['excerpt', 'text', 'content', 'question'] as const) {
      const value = (payload as Record<string, unknown>)[key];
      if (typeof value === 'string' && value !== '') return value;
    }
  }
  return type;
}

/** Ledger status → legacy outer vocabulary (best-fitting member). */
function outerStatusOf(status: string): OuterRunPublic['status'] {
  switch (status) {
    case 'pending':
      return 'queued';
    case 'running':
      return 'running';
    case 'canceling':
      return 'cancelling';
    case 'succeeded':
      return 'succeeded';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'received';
  }
}

/** The run's submitted prompt, read defensively from the ledger input. */
function promptOf(input: unknown): string {
  if (typeof input === 'object' && input !== null) {
    for (const key of ['prompt', 'text', 'content'] as const) {
      const value = (input as Record<string, unknown>)[key];
      if (typeof value === 'string' && value !== '') return value;
    }
  }
  return '';
}

/**
 * The sealed model selection of a ledger run, read from its RunSubmit input
 * (modelPreference + execution preferences). Emitted only when the submit
 * actually carried a model choice — an omitted selection stays omitted, the
 * same honesty the historical model_selection column practiced.
 */
function modelOfRunInput(input: unknown): { model?: OuterRunRecord['model'] } {
  if (typeof input !== 'object' || input === null) return {};
  const record = input as Record<string, unknown>;
  const preference = record['modelPreference'];
  if (typeof preference !== 'string' || preference === '') return {};
  // Assembled through a mutable local (the reference type is readonly) with
  // only DEFINED values assigned — exactOptionalPropertyTypes honesty.
  const model: {
    identifier: string;
    thinkingEffort?: 'low' | 'standard' | 'high';
    speedPreference?: 'fast' | 'balanced' | 'stable';
    // NonNullable twice: indexed access on an optional property widens with
    // undefined, which exactOptionalPropertyTypes refuses on assignment down.
    parameters?: NonNullable<NonNullable<OuterRunRecord['model']>['parameters']>;
    parameterProfileRevision?: string;
  } = { identifier: preference };
  const effort = record['thinkingEffort'];
  if (effort === 'low' || effort === 'standard' || effort === 'high') model.thinkingEffort = effort;
  const speed = record['speedPreference'];
  if (speed === 'fast' || speed === 'balanced' || speed === 'stable') model.speedPreference = speed;
  const parameters = record['modelParameters'];
  if (typeof parameters === 'object' && parameters !== null)
    model.parameters = parameters as NonNullable<
      NonNullable<OuterRunRecord['model']>['parameters']
    >;
  const profileRevision = record['modelParameterProfileRevision'];
  if (typeof profileRevision === 'string' && profileRevision !== '')
    model.parameterProfileRevision = profileRevision;
  return { model };
}

interface HistoricalRow {
  id: string;
  tenant_id: string;
  workspace_id: string;
  kind: string;
  purpose: string;
  title: string;
  session_id: string | null;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

function toLegacyRow(row: HistoricalRow): LegacyCollaborationRow {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    workspaceId: row.workspace_id,
    kind: row.kind as LegacyCollaborationRow['kind'],
    purpose: row.purpose as LegacyCollaborationRow['purpose'],
    title: row.title,
    sessionId: row.session_id,
    version: Number(row.version),
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at)
  };
}

export interface CollaborationCompatOptions {
  store: SessionStore;
  pool: Pool;
  /** The unified submit surface; required for the translated write path. */
  sessions?: SessionService;
  /**
   * Read-only run-view projection for HISTORICAL rows (the
   * PgCollaborationObservations.runView shape — usage/steps/activities keyed
   * to collaboration_runs). Translated handles never consult it: their views
   * come from the run ledger + session facts.
   */
  observations?: { runView(runId: string): Promise<unknown> } | null;
  now?: () => Date;
}

export class CollaborationCompat {
  private readonly store: SessionStore;
  private readonly pool: Pool;
  private readonly sessions: SessionService | null;
  private readonly observations: { runView(runId: string): Promise<unknown> } | null;
  private readonly now: () => Date;

  constructor(options: CollaborationCompatOptions) {
    this.store = options.store;
    this.pool = options.pool;
    this.sessions = options.sessions ?? null;
    this.observations = options.observations ?? null;
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Resolve an opaque legacy handle. Alias first (historical backfill and
   * compat mints), then the legacy
   * row alone (read-only). Unknown handles resolve null — callers map that
   * to their honest 404, never to a fabricated envelope.
   */
  async resolve(tenantId: string, handle: string): Promise<LegacyCollaborationHandle | null> {
    const alias = await this.store.resolveAlias(tenantId, 'collaboration', handle);
    if (alias) {
      const session = await this.store.getSession({ tenantId }, alias.sessionId);
      if (session) {
        return {
          disposition: 'translated',
          handle,
          sessionId: session.id,
          session,
          historical: await this.historicalRow(tenantId, handle)
        };
      }
      // A dangling alias is a data-integrity wound, not a translation input:
      // fall through to the historical/unknown paths rather than fail-open.
    }
    const historical = await this.historicalRow(tenantId, handle);
    if (historical) {
      // 0166 birth/bound rows carry session_id; the alias pass above already
      // claimed translated handles, so a session_id here means the alias row
      // is missing — serve the row read-only (fail-closed translation).
      return { disposition: 'readonly', handle, historical };
    }
    return null;
  }

  /**
   * The compat create path (legacy POST /collaborations): mint ONE unified
   * Session under a fresh server-minted opaque handle and its
   * kind='collaboration' alias — `ensureSessionByAlias` does this
   * atomically with the owner membership. No collaborations row is ever
   * written; the returned handle is what the client keeps addressing.
   */
  async mint(input: {
    readonly tenantId: string;
    readonly workspaceId: string;
    readonly ownerId: string;
    readonly title: string;
  }): Promise<{ handle: string; sessionId: string; envelope: LegacyCollaborationEnvelope }> {
    const handle = newEntityId();
    const { session } = await this.store.ensureSessionByAlias({
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      sourceKind: 'collaboration',
      sourceId: handle,
      ownerType: 'human',
      ownerId: input.ownerId,
      title: input.title,
      now: this.now()
    });
    return {
      handle,
      sessionId: session.id,
      envelope: {
        collaborationId: handle,
        tenantId: session.tenantId,
        workspaceId: session.workspaceId,
        kind: NEUTRAL_KIND,
        purpose: NEUTRAL_PURPOSE,
        title: session.title,
        sessionId: session.id,
        version: session.revision,
        createdAt: session.createdAt.toISOString(),
        updatedAt: session.updatedAt.toISOString()
      }
    };
  }

  /**
   * The legacy envelope for a resolved handle: session facts where the
   * handle translated, the verbatim row where it did not. Historical rows
   * enrich translated envelopes (their stored kind/purpose/title win) so
   * legacy list/filter views keep their pre-retirement fidelity.
   */
  envelope(resolved: LegacyCollaborationHandle): LegacyCollaborationEnvelope {
    if (resolved.disposition === 'readonly') {
      const row = resolved.historical;
      return {
        collaborationId: row.id,
        tenantId: row.tenantId,
        workspaceId: row.workspaceId,
        kind: row.kind,
        purpose: row.purpose,
        title: row.title,
        sessionId: row.sessionId,
        version: row.version,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString()
      };
    }
    const row = resolved.historical;
    const session = resolved.session;
    return {
      collaborationId: resolved.handle,
      tenantId: row?.tenantId ?? session.tenantId,
      workspaceId: row?.workspaceId ?? session.workspaceId,
      kind: row?.kind ?? NEUTRAL_KIND,
      purpose: row?.purpose ?? NEUTRAL_PURPOSE,
      title: row?.title ?? session.title,
      sessionId: resolved.sessionId,
      version: row?.version ?? session.revision,
      createdAt: row?.createdAt.toISOString() ?? session.createdAt.toISOString(),
      updatedAt: row?.updatedAt.toISOString() ?? session.updatedAt.toISOString()
    };
  }

  /**
   * The legacy list: every addressable handle for the tenant — translated
   * sessions enumerated through their kind='collaboration' aliases (the
   * alias source id is the handle the client bookmarks), plus readonly
   * historical rows (any row without a live alias, including bound rows that
   * lost theirs — the same fail-closed rule as resolve). Keyset-ordered by
   * (updatedAt desc, id) like the legacy list contract; the merge happens in
   * memory over the two bounded source queries.
   */
  async list(
    tenantId: string,
    options: {
      readonly limit: number;
      readonly workspaceId?: string;
      readonly memberId?: string;
      readonly afterUpdatedAt?: Date;
      readonly afterId?: string;
    } = { limit: 50 }
  ): Promise<LegacyCollaborationListEntry[]> {
    const limit = Math.min(Math.max(options.limit, 1), 200);
    const aliases = await this.pool.query<{ source_id: string }>(
      `SELECT source_id FROM session_aliases WHERE tenant_id = $1 AND source_kind = 'collaboration'`,
      [tenantId]
    );
    const rows = await this.pool.query<HistoricalRow>(
      `SELECT id, tenant_id, workspace_id, kind, purpose, title, session_id, version, created_at, updated_at
       FROM collaborations WHERE tenant_id = $1`,
      [tenantId]
    );
    const byId = new Map(rows.rows.map((row) => [row.id, toLegacyRow(row)]));
    const entries: { entry: LegacyCollaborationListEntry; resolved: LegacyCollaborationHandle }[] =
      [];
    for (const alias of aliases.rows) {
      // resolve() is the one authority on disposition; N bounded indexed
      // lookups (the legacy list was membership-N+1 itself).
      const resolved = await this.resolve(tenantId, alias.source_id);
      if (!resolved) continue;
      if (resolved.disposition === 'translated' && options.workspaceId) {
        if (resolved.session.workspaceId !== options.workspaceId) continue;
      }
      entries.push({
        entry: {
          handle: alias.source_id,
          disposition: resolved.disposition,
          envelope: this.envelope(resolved)
        },
        resolved
      });
    }
    for (const row of byId.values()) {
      const translated = aliases.rows.some((alias) => alias.source_id === row.id);
      if (translated) continue;
      if (options.workspaceId && row.workspaceId !== options.workspaceId) continue;
      const resolved: LegacyCollaborationHandle = {
        disposition: 'readonly',
        handle: row.id,
        historical: row
      };
      entries.push({
        entry: { handle: row.id, disposition: 'readonly', envelope: this.envelope(resolved) },
        resolved
      });
    }
    const boundary = options.afterUpdatedAt?.getTime();
    const membership = await Promise.all(
      entries.map(({ resolved }) =>
        options.memberId ? this.isMember(resolved, options.memberId) : true
      )
    );
    return entries
      .filter((_, index) => membership[index])
      .filter(({ entry }) => {
        if (boundary === undefined || !options.afterId) return true;
        const time = Date.parse(entry.envelope.updatedAt);
        // Legacy keyset: strictly-older rows than the (afterUpdatedAt, afterId) pair.
        return time < boundary || (time === boundary && entry.handle < options.afterId);
      })
      .sort((a, b) => {
        const at = Date.parse(a.entry.envelope.updatedAt);
        const bt = Date.parse(b.entry.envelope.updatedAt);
        return bt - at || (a.entry.handle < b.entry.handle ? 1 : -1);
      })
      .slice(0, limit)
      .map(({ entry }) => entry);
  }

  /** True when the human holds an active membership (either surface). */
  private async isMember(resolved: LegacyCollaborationHandle, humanId: string): Promise<boolean> {
    const member = await this.membershipOf(resolved, 'human', humanId);
    return member?.status === 'active';
  }

  /** Read-only historical lookup; never writes, never instantiates a store. */
  async historicalRow(
    tenantId: string,
    collaborationId: string
  ): Promise<LegacyCollaborationRow | null> {
    const result = await this.pool.query<HistoricalRow>(
      `SELECT id, tenant_id, workspace_id, kind, purpose, title, session_id, version, created_at, updated_at
       FROM collaborations WHERE id = $1 AND tenant_id = $2`,
      [collaborationId, tenantId]
    );
    const row = result.rows[0];
    return row ? toLegacyRow(row) : null;
  }

  /**
   * The legacy membership gate. Translated handles read the session roster
   * (any non-removed membership counts, mirroring the legacy membership()
   * contract); readonly handles read the legacy participant rows. The role
   * comes back in the LEGACY vocabulary (the US08 inverse map — editor folds
   * to 'contributor') so route-level role gates keep their semantics.
   * `policyRevision`/`updatedAt` feed the WS membership-change stamp (the
   * collaboration twin keyed on membershipVersion/updatedAt; readonly rows
   * are frozen, so their zero revision is stable by retirement).
   */
  async membershipOf(
    resolved: LegacyCollaborationHandle,
    principalType: 'human' | 'agent' | 'service',
    principalId: string
  ): Promise<{
    role: 'owner' | 'coordinator' | 'contributor' | 'reviewer' | 'observer';
    status: 'active' | 'invited' | 'removed';
    addedBy: string | null;
    membershipId: string;
    policyRevision: number;
    updatedAt: number;
  } | null> {
    if (resolved.disposition === 'readonly') {
      const row = await this.pool.query<{
        id: string;
        role: string;
        status: string;
        added_by: string;
        updated_at: Date;
      }>(
        `SELECT id, role, status, added_by, updated_at FROM collaboration_participants
         WHERE collaboration_id = $1 AND principal_type = $2 AND principal_id = $3
         ORDER BY created_at DESC LIMIT 1`,
        [resolved.historical.id, principalType, principalId]
      );
      const found = row.rows[0];
      if (!found || found.status === 'removed') return null;
      return {
        role: found.role as 'owner' | 'coordinator' | 'contributor' | 'reviewer' | 'observer',
        status: found.status as 'active' | 'invited',
        addedBy: found.added_by,
        membershipId: found.id,
        policyRevision: 0,
        updatedAt: new Date(found.updated_at).getTime()
      };
    }
    const memberships = await this.store.listMemberships(
      { tenantId: resolved.session.tenantId },
      resolved.sessionId
    );
    const membership = memberships.find(
      (m) => m.principalType === principalType && m.principalId === principalId
    );
    if (!membership || membership.status === 'removed') return null;
    return {
      role:
        membership.role === 'owner'
          ? 'owner'
          : membership.role === 'editor'
            ? 'contributor'
            : membership.role === 'reviewer'
              ? 'reviewer'
              : 'observer',
      status: membership.status,
      addedBy: resolved.session.ownerId,
      membershipId: membership.id,
      policyRevision: membership.policyRevision,
      updatedAt: membership.updatedAt.getTime()
    };
  }

  /**
   * The legacy event log page. Translated handles project the session's
   * event log verbatim (seq is the session's per-session monotonic seq —
   * for a translated handle the session IS the collaboration, so the cursor
   * contract holds); the event TYPE vocabulary differs and passes through
   * untranslated (residual fidelity note — legacy renderers show generic
   * activity for unknown types). Readonly handles filter payload.audience
   * before pagination; missing/unknown metadata requires the creation owner.
   */
  private async visibleEvents(
    resolved: Extract<LegacyCollaborationHandle, { disposition: 'translated' }>,
    readerId: string | undefined,
    afterSeq: number,
    limit: number
  ) {
    if (!readerId) return [];
    const scope = { tenantId: resolved.session.tenantId };
    const session = await this.store.getSession(scope, resolved.sessionId);
    if (!session) return [];
    const members = await this.store.listMemberships(scope, resolved.sessionId);
    const access = readingPositionOf(session, members, 'human', readerId);
    if (!access) return [];
    return new SessionEventReader({ store: this.store }).rows(scope, session.id, access, {
      afterSeq,
      limit
    });
  }

  /** Frozen historical ACL: missing/unknown audiences require the immutable
   * creation event's owner identity, never a current or promoted owner role. */
  private async historicalAccess(
    resolved: Extract<LegacyCollaborationHandle, { disposition: 'readonly' }>,
    readerId: string | undefined
  ): Promise<{ rank: number; originalOwner: boolean } | null> {
    if (!readerId) return null;
    const member = await this.membershipOf(resolved, 'human', readerId);
    if (member?.status !== 'active') return null;
    const original = await this.pool.query<{ payload: { ownerId?: unknown } | null }>(
      `SELECT payload FROM collaboration_events
       WHERE collaboration_id=$1 AND type='collaboration.created' ORDER BY seq LIMIT 1`,
      [resolved.historical.id]
    );
    const ownerId = original.rows[0]?.payload?.ownerId;
    return {
      rank:
        member.role === 'owner'
          ? 2
          : member.role === 'coordinator' || member.role === 'contributor'
            ? 1
            : 0,
      originalOwner: typeof ownerId === 'string' && ownerId.length > 0 && ownerId === readerId
    };
  }

  /** Run snapshots have no historical audience metadata. */
  async canReadHistoricalSnapshot(
    resolved: LegacyCollaborationHandle,
    readerId: string | undefined
  ): Promise<boolean> {
    return (
      resolved.disposition !== 'readonly' ||
      (await this.historicalAccess(resolved, readerId))?.originalOwner === true
    );
  }

  async events(
    resolved: LegacyCollaborationHandle,
    options: { after?: number; limit?: number; readerId?: string | undefined } = {}
  ): Promise<{ events: LegacyCollaborationEvent[]; head: number }> {
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
    if (resolved.disposition === 'readonly') {
      const access = await this.historicalAccess(resolved, options.readerId);
      if (!access) return { events: [], head: 0 };
      const visible = `(CASE payload->>'audience'
        WHEN 'members' THEN true WHEN 'editors' THEN $4::int >= 1
        WHEN 'owner' THEN $4::int >= 2 ELSE $5::boolean END)`;
      const rows = await this.pool.query<{
        seq: string;
        type: string;
        payload: Record<string, unknown>;
        occurred_at: Date;
      }>(
        `SELECT seq, type, payload, occurred_at FROM collaboration_events
         WHERE collaboration_id = $1 AND seq > $2 AND ${visible} ORDER BY seq ASC LIMIT $3`,
        [resolved.historical.id, options.after ?? 0, limit, access.rank, access.originalOwner]
      );
      const head = await this.pool.query<{ max: string | null }>(
        `SELECT max(seq) AS max FROM collaboration_events WHERE collaboration_id = $1
         AND (CASE payload->>'audience' WHEN 'members' THEN true WHEN 'editors' THEN $2::int >= 1
           WHEN 'owner' THEN $2::int >= 2 ELSE $3::boolean END)`,
        [resolved.historical.id, access.rank, access.originalOwner]
      );
      return {
        events: rows.rows.map((row) => ({
          collaborationId: resolved.historical.id,
          seq: Number(row.seq),
          type: row.type,
          occurredAt: new Date(row.occurred_at),
          payload: row.payload ?? {},
          // The legacy table kept no actor column; old views derived it from
          // the payload where writers recorded one, else attributed the system.
          actor: payloadActor(row.payload) ?? { type: 'service', id: 'keeco' }
        })),
        head: Number(head.rows[0]?.max ?? 0)
      };
    }
    // Translated sessions number events from 0; the legacy wire numbers from
    // 1 (the frozen schema's seq is positive). The events projection therefore
    // renumbers +1 onto the wire — the messages projection's established
    // convention — and a legacy cursor maps back -1 (a fresh cursor of 0
    // widens to "from the beginning", the WS lane's tailStart rule).
    const afterSeq = (options.after ?? 0) <= 0 ? -1 : options.after! - 1;
    const events = await this.visibleEvents(resolved, options.readerId, afterSeq, limit);
    const head = await this.store.eventHead(
      { tenantId: resolved.session.tenantId },
      resolved.sessionId
    );
    return {
      events: events.map((event) => ({
        collaborationId: resolved.handle,
        seq: event.seq + 1,
        type: event.type,
        occurredAt: event.occurredAt,
        payload:
          typeof event.payload === 'object' && event.payload !== null
            ? (event.payload as Record<string, unknown>)
            : {},
        actor: { type: event.actor.type, id: event.actor.id }
      })),
      // Wire-space head too, so cursor ≤ head holds on the same ruler (an
      // empty session's raw head of -1 lands at the legacy 0).
      head: head + 1
    };
  }

  /**
   * The legacy rename (CAS). Translated handles rename the SESSION through
   * the store's revision CAS — the legacy `version` IS the session revision
   * on translated handles, so a stale expectedVersion is an honest conflict.
   * Readonly handles refuse: historical rows never gain writes (the residual
   * rename-on-historical capability retires with the aggregate).
   */
  async rename(
    resolved: LegacyCollaborationHandle,
    input: { readonly title: string; readonly expectedVersion: number }
  ): Promise<
    | { readonly outcome: 'renamed'; readonly envelope: LegacyCollaborationEnvelope }
    | { readonly outcome: 'version-mismatch'; readonly envelope: LegacyCollaborationEnvelope }
    | { readonly outcome: 'retired' }
  > {
    if (resolved.disposition === 'readonly') return { outcome: 'retired' };
    const scope = { tenantId: resolved.session.tenantId };
    const renamed = await this.store.renameSession(
      scope,
      resolved.sessionId,
      input.title,
      input.expectedVersion,
      this.now()
    );
    if (renamed.outcome !== 'renamed') {
      return {
        outcome: 'version-mismatch',
        envelope: this.envelope({
          ...resolved,
          session: renamed.session
        })
      };
    }
    return {
      outcome: 'renamed',
      envelope: this.envelope({ ...resolved, session: renamed.session })
    };
  }

  /**
   * The legacy participant write. Translated handles add a SESSION
   * membership through the US08 forward role map (the one roster write
   * authority); the membership's default reading boundary is the smallest
   * grant (historyGrant false, boundary at the session's next input seq),
   * matching SessionParticipants' invite discipline. Readonly handles
   * refuse — historical rosters are frozen.
   */
  async addParticipant(
    resolved: LegacyCollaborationHandle,
    input: {
      readonly principalType: 'human' | 'agent' | 'service';
      readonly principalId: string;
      readonly role: 'owner' | 'coordinator' | 'contributor' | 'reviewer' | 'observer';
      readonly actorId?: string | undefined;
    }
  ): Promise<
    | { readonly outcome: 'added' | 'duplicate'; readonly membershipId: string }
    | { readonly outcome: 'retired' }
    | { readonly outcome: 'refused'; readonly code: string }
  > {
    if (resolved.disposition === 'readonly') return { outcome: 'retired' };
    // US08 discipline: ownership is minted at creation only — a legacy
    // owner-add refuses instead of minting a second owner membership.
    if (input.role === 'owner') return { outcome: 'refused', code: 'owner_not_addable' };
    // US08's canonical role map (observer lands on the session's viewer —
    // 'observer' itself is not a session role).
    const legacyRole = participantRoleToSessionRole(input.role);
    if (!input.actorId || input.principalType === 'service')
      return { outcome: 'refused', code: 'permission_denied' };
    const added = await new SessionParticipants({ store: this.store, now: this.now }).invite(
      { tenantId: resolved.session.tenantId },
      { type: 'human', id: input.actorId },
      resolved.sessionId,
      { principalType: input.principalType, principalId: input.principalId, role: legacyRole }
    );
    if (added.outcome === 'refused') return { outcome: 'refused', code: added.code };
    return {
      outcome: added.outcome === 'invited' ? 'added' : 'duplicate',
      membershipId: added.membership.id
    };
  }

  /** The legacy participant removal, translated to membership revoke. */
  async removeParticipant(
    resolved: LegacyCollaborationHandle,
    input: {
      readonly principalType: 'human' | 'agent' | 'service';
      readonly principalId: string;
      readonly actorId?: string | undefined;
    }
  ): Promise<
    | { readonly outcome: 'removed' | 'member_not_found' | 'last_owner' }
    | { readonly outcome: 'refused'; readonly code: string }
    | { readonly outcome: 'retired' }
  > {
    if (resolved.disposition === 'readonly') return { outcome: 'retired' };
    if (!input.actorId) return { outcome: 'refused', code: 'permission_denied' };
    const removed = await new SessionParticipants({ store: this.store, now: this.now }).revoke(
      { tenantId: resolved.session.tenantId },
      { type: 'human', id: input.actorId },
      resolved.sessionId,
      input
    );
    return removed;
  }

  /**
   * The legacy participant roster. Translated handles project the session's
   * membership facts (the ONE roster authority since US08); readonly handles
   * serve the legacy rows verbatim. Role translation is the inverse of US08's
   * `participantRoleToSessionRole` and deliberately lossy: the forward map
   * collapsed coordinator+contributor onto editor, so envelopes report
   * editor as 'contributor'. `addedBy` derives to the session owner — the
   * membership record does not carry the inviting actor (residual-list
   * fidelity note); `scope` is always 'collaboration' (memberships are
   * session-wide; the finer legacy scopes retired with the aggregate).
   */
  async participants(resolved: LegacyCollaborationHandle): Promise<ParticipantPublic[]> {
    if (resolved.disposition === 'readonly') {
      const rows = await this.pool.query<{
        id: string;
        principal_type: string;
        principal_id: string;
        role: string;
        participant_scope: string;
        status: string;
        added_by: string;
        reason: string | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT id, principal_type, principal_id, role, participant_scope, status, added_by,
                reason, created_at, updated_at
         FROM collaboration_participants WHERE collaboration_id = $1 ORDER BY created_at, id`,
        [resolved.historical.id]
      );
      return rows.rows.map((row) => ({
        participantId: row.id,
        collaborationId: resolved.historical.id,
        principalType: row.principal_type as ParticipantPublic['principalType'],
        principalId: row.principal_id,
        role: row.role as ParticipantPublic['role'],
        scope: row.participant_scope as ParticipantPublic['scope'],
        status: row.status as ParticipantPublic['status'],
        addedBy: row.added_by,
        reason: row.reason,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString()
      }));
    }
    const memberships = await this.store.listMemberships(
      { tenantId: resolved.session.tenantId },
      resolved.sessionId
    );
    return memberships.map((membership) => this.participantOf(membership, resolved));
  }

  /**
   * The legacy message feed. The legacy schema never had a threads TABLE —
   * threads were implicit through messages.thread_id — so the translation
   * projects the session's event log onto ONE virtual 'main' thread, which
   * is exactly the shape the legacy reader consumed. Readonly handles serve
   * collaboration_messages filtered by their message.posted event audiences.
   * Missing provenance remains with the original owner. Event-type → message-type mapping is
   * conservative (question.asked → 'question', input.accepted → 'text',
   * anything else → 'system_notice'); content prefers the input excerpt the
   * admission surface records (US10) and degrades to the event type.
   */
  async messages(
    resolved: LegacyCollaborationHandle,
    options: { afterSeq?: number; limit?: number; readerId?: string | undefined } = {}
  ): Promise<MessagePublic[]> {
    if (resolved.disposition === 'readonly') {
      const access = await this.historicalAccess(resolved, options.readerId);
      if (!access) return [];
      const rows = await this.pool.query<{
        id: string;
        thread_id: string;
        seq: string;
        type: string;
        author_type: string;
        author_id: string;
        reply_to: string | null;
        content: string;
        withdrawn_at: Date | null;
        created_at: Date;
      }>(
        `SELECT id, thread_id, seq, type, author_type, author_id, reply_to, content, withdrawn_at, created_at
         FROM collaboration_messages m WHERE collaboration_id = $1 AND seq > $3
           AND COALESCE((SELECT bool_and(CASE e.payload->>'audience'
             WHEN 'members' THEN true WHEN 'editors' THEN $4::int >= 1
             WHEN 'owner' THEN $4::int >= 2 ELSE $5::boolean END)
             FROM collaboration_events e WHERE e.collaboration_id=m.collaboration_id
               AND e.type='message.posted' AND e.payload->>'messageId'=m.id), $5::boolean)
         ORDER BY seq, thread_id LIMIT $2`,
        [
          resolved.historical.id,
          Math.min(Math.max(options.limit ?? 200, 1), 1000),
          options.afterSeq ?? 0,
          access.rank,
          access.originalOwner
        ]
      );
      return rows.rows.map((row) => ({
        messageId: row.id,
        collaborationId: resolved.historical.id,
        threadId: row.thread_id,
        seq: Number(row.seq),
        type: row.type as MessagePublic['type'],
        authorType: row.author_type as MessagePublic['authorType'],
        authorId: row.author_id,
        replyTo: row.reply_to,
        content: row.content,
        withdrawnAt: row.withdrawn_at ? row.withdrawn_at.toISOString() : null,
        createdAt: row.created_at.toISOString()
      }));
    }
    const events = await this.visibleEvents(
      resolved,
      options.readerId,
      (options.afterSeq ?? 0) - 1,
      Math.min(Math.max(options.limit ?? 200, 1), 1000)
    );
    return events.map((event) => ({
      messageId: event.source.eventId,
      collaborationId: resolved.handle,
      threadId: 'main',
      seq: event.seq + 1,
      type: messageTypeOf(event.type),
      authorType: event.actor.type,
      authorId: event.actor.id,
      replyTo: null,
      content: excerptOf(event.payload, event.type),
      withdrawnAt: null,
      createdAt: event.occurredAt.toISOString()
    }));
  }

  /**
   * US11 slice (d): the retired `postMessage` write path's replacement for
   * skills-admin notices. A translated handle receives ONE session fact
   * (`skill.notice`, service actor, members audience) — the messages
   * projection renders it as a legacy system_notice through the same
   * excerpt path. Readonly and unknown handles return 'skipped': notice
   * delivery is best-effort bookkeeping around already-completed work, so
   * it must never fail or fabricate rows for retired surfaces (same
   * discipline as the US09 mirror-fire-and-forget).
   */
  async systemNotice(
    tenantId: string,
    handle: string,
    content: string
  ): Promise<'delivered' | 'skipped'> {
    if (typeof content !== 'string' || content.length === 0 || content.length > 65536)
      return 'skipped';
    const resolved = await this.resolve(tenantId, handle);
    if (!resolved || resolved.disposition !== 'translated') return 'skipped';
    await this.store.appendEvents({ tenantId }, resolved.sessionId, [
      {
        eventId: newEntityId(),
        type: 'skill.notice',
        source: { kind: 'skill-admin', id: handle, eventId: newEntityId() },
        actor: { type: 'service', id: 'skills-admin' },
        audience: 'members',
        payload: { content },
        occurredAt: this.now()
      }
    ]);
    return 'delivered';
  }

  /**
   * The legacy run list. Translated handles project the REAL run ledger
   * (agent_runs by session — the one execution authority); the retired outer
   * state machine contributes no facts, so attempt fields are the honest
   * single-shot constants and continuation/branch structure is null (the
   * unified surface expresses continuation as run lineage, not as an outer
   * retry ladder). Readonly handles serve the legacy outer rows verbatim.
   */
  async runs(resolved: LegacyCollaborationHandle): Promise<OuterRunPublic[]> {
    if (resolved.disposition === 'readonly') {
      const rows = await this.pool.query<{
        id: string;
        status: string;
        attempt_count: number;
        max_attempts: number;
        prompt: string;
        inner_run_id: string | null;
        continuation_run_id: string | null;
        branches: { agentId?: unknown; innerRunId?: unknown; status?: unknown }[] | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT id, status, attempt_count, max_attempts, prompt, inner_run_id, continuation_run_id, branches, created_at, updated_at
         FROM collaboration_runs WHERE collaboration_id = $1 ORDER BY created_at, id`,
        [resolved.historical.id]
      );
      return rows.rows.map((row) => ({
        runId: row.id,
        collaborationId: resolved.historical.id,
        status: row.status as OuterRunPublic['status'],
        attemptCount: row.attempt_count,
        maxAttempts: row.max_attempts,
        prompt: row.prompt,
        innerRunId: row.inner_run_id,
        continuationRunId: row.continuation_run_id,
        branches: Array.isArray(row.branches)
          ? row.branches.map((branch) => ({
              agentId: typeof branch.agentId === 'string' ? branch.agentId : '',
              innerRunId: typeof branch.innerRunId === 'string' ? branch.innerRunId : null,
              status: (['queued', 'running', 'succeeded', 'failed', 'cancelled'].includes(
                String(branch.status)
              )
                ? branch.status
                : 'queued') as NonNullable<OuterRunPublic['branches']>[number]['status']
            }))
          : null,
        failure: null,
        waiting: null,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString()
      }));
    }
    const rows = await this.pool.query<{
      id: string;
      status: string;
      input: unknown;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, status, input, created_at, updated_at FROM agent_runs
       WHERE tenant_id = $1 AND session_id = $2 ORDER BY created_at, id`,
      [resolved.session.tenantId, resolved.sessionId]
    );
    return rows.rows.map((row) => ({
      runId: row.id,
      collaborationId: resolved.handle,
      status: outerStatusOf(row.status),
      attemptCount: 1,
      maxAttempts: 1,
      prompt: promptOf(row.input),
      innerRunId: row.id,
      continuationRunId: null,
      branches: null,
      failure: null,
      waiting: null,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString()
    }));
  }

  /**
   * Full record-shaped run rows for the legacy run VIEWS (the WS read-model
   * projection consumes these alongside its pure view builder). Readonly
   * handles serve the legacy outer rows verbatim (branch structure is not a
   * column — it degrades to null, residual fidelity note). Translated handles
   * synthesize the record from the ledger with honest nulls: the retired outer
   * state machine contributes no waiting/branch facts, and the unified
   * surface surfaces approvals through session_interactions (slice (b)
   * translation), not through this shape.
   */
  async runRecords(resolved: LegacyCollaborationHandle): Promise<
    Array<{
      id: string;
      collaborationId: string;
      status: string;
      attemptCount: number;
      maxAttempts: number;
      prompt: string;
      innerRunId: string | null;
      continuationRunId: string | null;
      branches: unknown;
      failure: { code: string; message: string } | null;
      waiting: unknown;
      version: number;
      createdAt: Date;
      updatedAt: Date;
      model?: OuterRunRecord['model'];
    }>
  > {
    if (resolved.disposition === 'readonly') {
      const rows = await this.pool.query<{
        id: string;
        status: string;
        attempt_count: string;
        max_attempts: string;
        prompt: string;
        inner_run_id: string | null;
        continuation_run_id: string | null;
        failure_code: string | null;
        failure_message: string | null;
        waiting: unknown;
        version: string;
        branches: unknown;
        model_selection: OuterRunRecord['model'] | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT id, status, attempt_count, max_attempts, prompt, inner_run_id, continuation_run_id,
                failure_code, failure_message, waiting, version, branches, model_selection,
                created_at, updated_at
         FROM collaboration_runs WHERE collaboration_id = $1 ORDER BY created_at, id`,
        [resolved.historical.id]
      );
      return rows.rows.map((row) => ({
        id: row.id,
        collaborationId: resolved.historical.id,
        status: row.status,
        attemptCount: Number(row.attempt_count),
        maxAttempts: Number(row.max_attempts),
        prompt: row.prompt,
        innerRunId: row.inner_run_id,
        continuationRunId: row.continuation_run_id,
        branches: row.branches ?? null,
        failure:
          row.failure_code !== null
            ? { code: row.failure_code, message: row.failure_message ?? '' }
            : null,
        waiting: row.waiting ?? null,
        version: Number(row.version),
        createdAt: new Date(row.created_at),
        updatedAt: new Date(row.updated_at),
        // The sealed model selection is a durable column of the historical
        // outer row (identifier, resolved parameters, profile revision) —
        // served verbatim, exactly what the legacy run view projected.
        ...(row.model_selection ? { model: row.model_selection } : {})
      }));
    }
    const rows = await this.pool.query<{
      id: string;
      status: string;
      input: unknown;
      failure: { code?: string; message?: string } | null;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, status, input, failure, created_at, updated_at FROM agent_runs
       WHERE tenant_id = $1 AND session_id = $2 ORDER BY created_at, id`,
      [resolved.session.tenantId, resolved.sessionId]
    );
    return rows.rows.map((row) => ({
      id: row.id,
      collaborationId: resolved.handle,
      status: outerStatusOf(row.status),
      attemptCount: 1,
      maxAttempts: 1,
      prompt: promptOf(row.input),
      innerRunId: row.id,
      continuationRunId: null,
      branches: null,
      failure:
        row.failure && typeof row.failure.code === 'string'
          ? { code: row.failure.code, message: row.failure.message ?? '' }
          : null,
      waiting: null,
      version: 1,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
      // The unified surface carries the same facts in the ledger run's
      // RunSubmit input; normalize to the selection shape the view projects.
      ...modelOfRunInput(row.input)
    }));
  }

  /**
   * The durable answer of a terminal run — the legacy outcome projection
   * (CollaborationService.projectChannelOutcome twin) over pool reads only:
   * branch outputs join with blank lines, else the inner ledger run's
   * `agent_runs.output`. Empty string when nothing durable exists, the same
   * contract the legacy projection served.
   */
  async answerOfRun(
    resolved: LegacyCollaborationHandle,
    runId: string
  ): Promise<{ answer: string }> {
    if (resolved.disposition === 'readonly') {
      const rows = await this.pool.query<{
        status: string;
        inner_run_id: string | null;
        continuation_run_id: string | null;
        branches: { output?: unknown; innerRunId?: unknown }[] | null;
      }>(
        `SELECT status, inner_run_id, continuation_run_id, branches
         FROM collaboration_runs WHERE id = $1 AND collaboration_id = $2`,
        [runId, resolved.historical.id]
      );
      const row = rows.rows[0];
      if (!row || (row.status !== 'succeeded' && row.status !== 'partial')) return { answer: '' };
      if (Array.isArray(row.branches) && row.branches.length > 0) {
        const parts: string[] = [];
        for (const branch of row.branches) {
          const inline = typeof branch.output === 'string' ? branch.output.trim() : '';
          const ledger =
            inline === '' && typeof branch.innerRunId === 'string'
              ? await this.ledgerOutput(branch.innerRunId)
              : '';
          if (ledger !== '') parts.push(ledger);
          else if (inline !== '') parts.push(inline);
        }
        return { answer: parts.join('\n\n') };
      }
      const innerId = row.continuation_run_id ?? row.inner_run_id;
      return { answer: innerId ? await this.ledgerOutput(innerId) : '' };
    }
    const output = await this.pool.query<{ output: string | null }>(
      `SELECT output FROM agent_runs WHERE id = $1 AND tenant_id = $2 AND session_id = $3`,
      [runId, resolved.session.tenantId, resolved.sessionId]
    );
    return { answer: output.rows[0]?.output ?? '' };
  }

  /** The inner ledger run's durable output, empty when the run is unknown. */
  private async ledgerOutput(innerRunId: string): Promise<string> {
    const rows = await this.pool.query<{ output: string | null }>(
      `SELECT output FROM agent_runs WHERE id = $1`,
      [innerRunId]
    );
    return rows.rows[0]?.output ?? '';
  }

  /**
   * The legacy run-submit write, translated. Translated handles submit ONE
   * unified advance input under the deterministic token
   * `collab-legacy:{handle}:{requestKey}` (US11 item 1 independent
   * namespace) — the run ledger stays the only execution authority. Readonly
   * handles refuse honestly: the outer aggregate is retired and historical
   * rows never gain new writes. Returns the honest outcomes for the route
   * layer to map; never fabricates a run id.
   */
  async submitRun(
    resolved: LegacyCollaborationHandle,
    input: {
      readonly requestKey: string;
      readonly prompt: string;
      readonly actorId: string;
      /** Input semantics; run.start/message.send advance, queue appends queue. */
      readonly kind?: 'advance' | 'queue';
    }
  ): Promise<
    | { readonly outcome: 'submitted'; readonly inputId: string }
    | { readonly outcome: 'replayed'; readonly inputId: string }
    | { readonly outcome: 'refused'; readonly code: string }
    | { readonly outcome: 'retired' }
  > {
    if (resolved.disposition === 'readonly') return { outcome: 'retired' };
    if (!this.sessions) return { outcome: 'refused', code: 'session_surface_unavailable' };
    // The legacy face is the submitting actor: a service principal naming the
    // translated handle (the channel lane's precedent — a deterministic token
    // dedups through the submission row, and service actors carry no draft
    // credential to consume). The human remains the session owner and roster
    // member; the event log attributes the input to the translating lane,
    // which is the honest provenance for a machine-mediated submission.
    const legacyActor = {
      type: 'service' as const,
      id: `collab-legacy:${resolved.handle}`,
      authorityCeiling: {
        tenantId: resolved.session.tenantId,
        workspaceId: resolved.session.workspaceId,
        // Execution runs as the signed-in user the lane translates for
        // (machine-mediated submission, automation provenance); the lane id
        // stays the event-log attribution above.
        onBehalfOf: { userId: input.actorId, source: 'automation' as const }
      }
    };
    const submitted = await this.sessions.submit(
      { tenantId: resolved.session.tenantId, workspaceId: resolved.session.workspaceId },
      legacyActor,
      {
        submissionToken: `collab-legacy:${resolved.handle}:${input.requestKey}`,
        sessionId: resolved.sessionId,
        kind: input.kind ?? 'advance',
        text: input.prompt
      }
    );
    if (!submitted.ok) return { outcome: 'refused', code: submitted.code };
    return { outcome: submitted.replayed ? 'replayed' : 'submitted', inputId: submitted.inputId };
  }

  /**
   * The legacy run-command write, translated onto the session control surface
   * (T3). cancel/interrupt/pause converge to the unified STOP semantics — one
   * stop settles the live run through the ledger, exactly what the outer
   * cancel ladder accomplished; resume/continue map 1:1. retry REFUSES: the
   * outer retry ladder retired with the aggregate, and the unified equivalent
   * is a fresh advance (the route tells the client so). Readonly handles
   * refuse everything — historical rows never gain writes.
   */
  async command(
    resolved: LegacyCollaborationHandle,
    input: {
      readonly runId: string;
      readonly command: 'cancel' | 'interrupt' | 'resume' | 'retry' | 'pause' | 'continue';
      readonly actorId: string;
    }
  ): Promise<
    | { readonly outcome: 'accepted'; readonly controlRevision: number; readonly stopEpoch: number }
    | { readonly outcome: 'refused'; readonly code: string }
    | { readonly outcome: 'retired' }
  > {
    if (resolved.disposition === 'readonly') return { outcome: 'retired' };
    if (input.command === 'retry') return { outcome: 'refused', code: 'retry_retired' };
    if (!this.sessions) return { outcome: 'refused', code: 'session_surface_unavailable' };
    const action = input.command === 'resume' || input.command === 'continue' ? 'continue' : 'stop';
    const result = await this.sessions.control(
      { tenantId: resolved.session.tenantId },
      { type: 'human', id: input.actorId },
      resolved.sessionId,
      {
        controlToken: `collab-legacy-ctl:${resolved.handle}:${input.runId}:${input.command}`,
        action
      }
    );
    if (!result.ok) return { outcome: 'refused', code: result.code };
    return {
      outcome: 'accepted',
      controlRevision: result.controlRevision,
      stopEpoch: result.stopEpoch
    };
  }

  /**
   * The WS first-turn implicit mint (legacy ensureImplicitCollaboration twin):
   * ONE unified Session under the DETERMINISTIC legacy alias
   * `colb_{sha256(identity:requestKey)[:24]}` — the exact idempotency shape the
   * retired implicit-collaboration dedup keyed, so a replayed first turn
   * converges on the same session instead of minting a second one. No
   * collaborations row is ever written; `purpose` is not carried (sessions
   * hold no outer-coordination facts). The caller bounds the title.
   */
  async mintImplicit(input: {
    readonly tenantId: string;
    readonly workspaceId: string;
    readonly ownerId: string;
    readonly identityKey: string;
    readonly requestKey: string;
    readonly title: string;
  }): Promise<{ readonly handle: string; readonly sessionId: string; readonly created: boolean }> {
    const digest = createHash('sha256')
      .update(`${input.identityKey}:${input.requestKey}`)
      .digest('hex');
    const handle = `colb_${digest.slice(0, 24)}`;
    const { session, created } = await this.store.ensureSessionByAlias({
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      sourceKind: 'collaboration',
      sourceId: handle,
      ownerType: 'human',
      ownerId: input.ownerId,
      title: input.title,
      now: this.now()
    });
    return { handle, sessionId: session.id, created };
  }

  /**
   * The single legacy run record for a handle-resolved run id. Readonly rows
   * read collaboration_runs verbatim; translated handles read the one
   * agent_runs row bound to the session (same mapping as runRecords, one-row
   * form). Null when the id belongs to no run this handle can serve.
   */
  async runRecord(
    resolved: LegacyCollaborationHandle,
    runId: string
  ): Promise<Awaited<ReturnType<CollaborationCompat['runRecords']>>[number] | null> {
    if (resolved.disposition === 'readonly') {
      const rows = await this.pool.query<{
        id: string;
        status: string;
        attempt_count: string;
        max_attempts: string;
        prompt: string;
        inner_run_id: string | null;
        continuation_run_id: string | null;
        failure_code: string | null;
        failure_message: string | null;
        waiting: unknown;
        version: string;
        branches: unknown;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT id, status, attempt_count, max_attempts, prompt, inner_run_id, continuation_run_id,
                failure_code, failure_message, waiting, version, branches, created_at, updated_at
         FROM collaboration_runs WHERE id = $1 AND collaboration_id = $2`,
        [runId, resolved.historical.id]
      );
      const row = rows.rows[0];
      if (!row) return null;
      return {
        id: row.id,
        collaborationId: resolved.historical.id,
        status: row.status as OuterRunPublic['status'],
        attemptCount: Number(row.attempt_count),
        maxAttempts: Number(row.max_attempts),
        prompt: row.prompt,
        innerRunId: row.inner_run_id,
        continuationRunId: row.continuation_run_id,
        branches: row.branches ?? null,
        failure:
          row.failure_code !== null
            ? { code: row.failure_code, message: row.failure_message ?? '' }
            : null,
        waiting: row.waiting ?? null,
        version: Number(row.version),
        createdAt: new Date(row.created_at),
        updatedAt: new Date(row.updated_at)
      };
    }
    const rows = await this.pool.query<{
      id: string;
      status: string;
      input: unknown;
      failure: { code?: string; message?: string } | null;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, status, input, failure, created_at, updated_at FROM agent_runs
       WHERE id = $1 AND tenant_id = $2 AND session_id = $3`,
      [runId, resolved.session.tenantId, resolved.sessionId]
    );
    const row = rows.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      collaborationId: resolved.handle,
      status: outerStatusOf(row.status),
      attemptCount: 1,
      maxAttempts: 1,
      prompt: promptOf(row.input),
      innerRunId: row.id,
      continuationRunId: null,
      branches: null,
      failure:
        row.failure && typeof row.failure.code === 'string'
          ? { code: row.failure.code, message: row.failure.message ?? '' }
          : null,
      waiting: null,
      version: 1,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at)
    };
  }

  /**
   * The legacy run VIEW (the pure shared projection) for one run of a
   * resolved handle. Readonly rows project the observations view when the
   * port is wired; translated handles project the lean ledger record plus
   * the durable answer — exactly the /api/self/v1 read-model discipline.
   */
  async runView(
    resolved: LegacyCollaborationHandle,
    runId: string
  ): Promise<Record<string, unknown> | null> {
    const record = await this.runRecord(resolved, runId);
    if (!record) return null;
    const [observation, answer] = await Promise.all([
      resolved.disposition === 'readonly' && this.observations
        ? this.observations.runView(runId)
        : Promise.resolve(null),
      record.status === 'succeeded' || record.status === 'partial'
        ? this.answerOfRun(resolved, runId)
        : Promise.resolve({ answer: '' })
    ]);
    return toLegacyRunView(
      record as Parameters<typeof toLegacyRunView>[0],
      observation as Parameters<typeof toLegacyRunView>[1],
      answer.answer
    );
  }

  /**
   * Live event tail over the same translation events() serves — the WS
   * subscription twin of the retired store.subscribeEvents, WITHOUT the
   * store: bounded poll bursts advance a cursor through events(); the
   * listener sees ordered pages exactly like the legacy tail. Readonly rows
   * are frozen by retirement (no writer exists), so their polls replay at
   * most what landed before the switch and then stay quiet — kept uniform so
   * one detach discipline covers both dispositions. The returned closure
   * stops the timer; in-flight bursts check `closed` between pages.
   */
  subscribe(
    resolved: LegacyCollaborationHandle,
    afterSeq: number,
    listener: (events: LegacyCollaborationEvent[]) => void,
    options: { pollIntervalMs?: number; readerId?: string | undefined } = {}
  ): () => void {
    let cursor = afterSeq;
    let closed = false;
    let polling = false;
    let pending = false;
    const poll = (): void => {
      if (closed) return;
      if (polling) {
        pending = true;
        return;
      }
      polling = true;
      void (async () => {
        try {
          do {
            pending = false;
            // Drain at most a bounded burst of full pages per wake; the rest
            // follows on the next tick, preserving order via the cursor.
            for (let round = 0; round < 10; round += 1) {
              const page = await this.events(resolved, {
                after: cursor,
                limit: 100,
                readerId: options.readerId
              });
              if (closed) return;
              if (!page.events.length) break;
              cursor = page.events.at(-1)!.seq;
              listener(page.events);
              if (page.events.length < 100) break;
            }
          } while (pending && !closed);
        } catch {
          // Transient database errors retry on the next tick.
        } finally {
          polling = false;
        }
      })();
    };
    const timer = setInterval(poll, Math.max(options.pollIntervalMs ?? 1000, 100));
    timer.unref();
    poll();
    return () => {
      closed = true;
      clearInterval(timer);
    };
  }

  private participantOf(
    membership: SessionMembershipRecord,
    resolved: Extract<LegacyCollaborationHandle, { disposition: 'translated' }>
  ): ParticipantPublic {
    const role =
      membership.role === 'owner'
        ? 'owner'
        : membership.role === 'reviewer'
          ? 'reviewer'
          : membership.role === 'viewer'
            ? 'observer'
            : 'contributor';
    return {
      participantId: membership.id,
      collaborationId: resolved.handle,
      principalType: membership.principalType,
      principalId: membership.principalId,
      role,
      scope: 'collaboration',
      status: membership.status,
      addedBy: resolved.session.ownerId,
      reason: null,
      createdAt: membership.createdAt.toISOString(),
      updatedAt: membership.updatedAt.toISOString()
    };
  }
}
