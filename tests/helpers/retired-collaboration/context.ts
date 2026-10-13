import { createHash } from 'node:crypto';
import { newEntityId } from '@keeco/ids';
import type { DriverTranscriptEntry, RunContextReader } from '@keeco/agent-runtime';
import type { CollaborationStore } from './store.js';
import type { OfficeRunReview } from './domain.js';

export interface CollaborationContextItem {
  key: string;
  kind: 'conversation' | 'observation';
  role: 'user' | 'assistant';
  content: string;
}
export interface CollaborationContextSnapshot {
  policy?: 'smart' | 'isolated' | 'explicit';
  digest: string;
  items: CollaborationContextItem[];
  /** Immutable admission authority, excluded from model-facing transcript. */
  officeReviews?: OfficeRunReview[];
}
export interface CollaborationContextProjection {
  excerptLimit: number;
  id: string;
  collaborationId: string;
  sourceDigest: string;
  replacements: { key: string; digest: string; content: string }[];
  sourceCharacters: number;
  projectedCharacters: number;
  dropped: { conversationTurns: number; observations: number };
  createdAt: string;
}

export function contextItemDigest(item: CollaborationContextItem): string {
  return createHash('sha256')
    .update(JSON.stringify([item.key, item.kind, item.role, item.content]))
    .digest('hex');
}

function stableJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableJsonValue);
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, stableJsonValue(item)])
    );
  return value;
}

export function contextSnapshot(
  items: CollaborationContextItem[],
  policy?: CollaborationContextSnapshot['policy'],
  officeReviews?: readonly OfficeRunReview[]
): CollaborationContextSnapshot {
  const digests = items.map(contextItemDigest);
  const hasReviews = !!officeReviews?.length;
  const basis = policy ? { policy, items: digests } : digests;
  return {
    ...(policy ? { policy } : {}),
    items,
    ...(hasReviews ? { officeReviews: [...officeReviews!] } : {}),
    digest: createHash('sha256')
      .update(
        JSON.stringify(
          hasReviews ? { context: basis, officeReviews: stableJsonValue(officeReviews) } : basis
        )
      )
      .digest('hex')
  };
}
function excerpt(content: string, limit: number): string {
  return `[Excerpt of ${content.length} characters; original retained]\n${content.slice(0, Math.floor(limit * 0.75))}\n…\n${content.slice(-Math.floor(limit * 0.25))}`;
}
function verifyExcerpt(item: CollaborationContextItem, content: string, limit: number): void {
  if (
    !Number.isInteger(limit) ||
    limit < 64 ||
    limit > 256 ||
    content !== excerpt(item.content, limit)
  )
    throw new Error('Context projection integrity mismatch');
}

export interface ContextSourceRow {
  seq: string | number;
  type: string;
  payload: Record<string, unknown>;
  message_content: string | null;
  author_type: string | null;
  prompt: string | null;
}
/** Public collaboration facts only. Private native transcripts and instructions
 * are deliberately absent; no member inherits another member's private Run. */
export function contextItemsOf(rows: ContextSourceRow[]): CollaborationContextItem[] {
  if (rows.length > 10_000) throw new Error('Collaboration context source exceeds bounded read');
  return rows.flatMap((row): CollaborationContextItem[] => {
    if (row.type === 'message.posted' && row.message_content !== null)
      return [
        {
          key: `message:${String(row.payload['messageId'])}`,
          kind: 'conversation',
          role: row.author_type === 'agent' ? 'assistant' : 'user',
          content: row.message_content
        }
      ];
    if (row.type === 'run.received') {
      const prompt = typeof row.payload['prompt'] === 'string' ? row.payload['prompt'] : row.prompt;
      return prompt === null
        ? []
        : [
            {
              key: `run:${String(row.payload['runId'])}:input`,
              kind: 'conversation',
              role: 'user',
              content: prompt
            }
          ];
    }
    if (row.type !== 'run.succeeded' && row.type !== 'run.partial') return [];
    const output = row.payload['output'];
    const join = row.payload['join'];
    const content =
      typeof output === 'string'
        ? output
        : Array.isArray(join)
          ? join
              .flatMap((entry: unknown) => {
                if (!entry || typeof entry !== 'object') return [];
                const item = entry as Record<string, unknown>;
                return typeof item['output'] === 'string'
                  ? [`${String(item['agentId'] ?? '')}: ${item['output']}`]
                  : [];
              })
              .join('\n\n')
          : '';
    return content
      ? [{ key: `event:${row.seq}:result`, kind: 'observation', role: 'assistant', content }]
      : [];
  });
}

/**
 * US08 audience cross-check port (structural — the composition root wires
 * the session policy). For a session-BOUND collaboration, a principal whose
 * mirrored session membership has NO reading position must not assemble
 * model inputs even if the collaboration rows still say active: the session
 * is the root authority and its revocation wins (契约 §6 — 同一判定).
 */
export interface SessionReadingPositionProbe {
  readingPosition(input: {
    tenantId: string;
    workspaceId: string;
    sessionId: string;
    principalType: 'human' | 'agent' | 'service';
    principalId: string;
  }): Promise<{ audience: string; historyFromInputSeq: number } | null>;
}

/** Borrowed store, no background work or resource ownership. The application
 * composes this reader in both API and worker beside the context plugin. */
export class CollaborationContextService implements RunContextReader {
  constructor(
    private readonly store: CollaborationStore,
    private readonly options: {
      allowTrustedLocal?: boolean;
      sessionProbe?: SessionReadingPositionProbe;
    } = {}
  ) {}

  async load(input: Parameters<RunContextReader['load']>[0]) {
    if (input.reference.kind !== 'collaboration') throw new Error('Invalid context source');
    const run = await this.store.getOuterRun(input.reference.id);
    const snapshot = await this.store.getRunContext(input.reference.id);
    if (
      !run ||
      !snapshot ||
      run.tenantId !== input.scope.tenantId ||
      run.workspaceId !== input.scope.workspaceId ||
      snapshot.digest !== input.reference.digest ||
      contextSnapshot(snapshot.items, snapshot.policy, snapshot.officeReviews).digest !==
        snapshot.digest ||
      (snapshot.policy !== undefined &&
        !['smart', 'isolated', 'explicit'].includes(snapshot.policy)) ||
      (snapshot.policy === 'isolated' && snapshot.items.length > 0)
    )
      throw new Error('Context scope or digest mismatch');
    if (input.principal) {
      if (
        input.principal.tenantId !== run.tenantId ||
        input.principal.workspaceId !== run.workspaceId ||
        input.principal.subject.kind !== run.principal?.subjectKind ||
        input.principal.subject.id !== run.principal.subjectId
      )
        throw new Error('Context owner mismatch');
      const type = input.principal.subject.kind === 'user' ? 'human' : 'service';
      const member = (await this.store.listParticipants(run.collaborationId)).find(
        (value) =>
          value.principalType === type &&
          value.principalId === input.principal!.subject.id &&
          value.status === 'active'
      );
      if (!member) throw new Error('Context membership revoked');
      // US08: for a session-bound collaboration the session is the root
      // authority — a mirrored membership revoked on the session side wins
      // over lagging collaboration rows. Unbound collaborations and runs
      // without the probe keep today's exact behavior.
      if (this.options.sessionProbe) {
        const bound = await this.store.getCollaboration(run.collaborationId);
        if (bound?.sessionId) {
          const position = await this.options.sessionProbe.readingPosition({
            tenantId: run.tenantId,
            workspaceId: run.workspaceId,
            sessionId: bound.sessionId,
            principalType: type,
            principalId: input.principal.subject.id
          });
          if (!position) throw new Error('Context membership revoked');
        }
      }
    } else if (!this.options.allowTrustedLocal || run.principal)
      throw new Error('Context principal required');
    if (snapshot.items.length === 0) return { transcript: [], projectionId: null };
    const current = await this.store.readContextItems(run.collaborationId);
    const live = new Map(current.map((item) => [item.key, contextItemDigest(item)]));
    if (snapshot.items.some((item) => live.get(item.key) !== contextItemDigest(item)))
      throw new Error('Context source withdrawn or changed');
    const projection = await this.store.getContextProjection(run.collaborationId);
    const replacements = new Map(projection?.replacements.map((item) => [item.key, item]) ?? []);
    let applied = false;
    const transcript: DriverTranscriptEntry[] = snapshot.items.map((item) => {
      const replacement = replacements.get(item.key);
      if (replacement?.digest === contextItemDigest(item)) {
        verifyExcerpt(item, replacement.content, projection!.excerptLimit);
        applied = true;
        return { role: item.role, content: replacement.content };
      }
      return { role: item.role, content: item.content };
    });
    return { transcript, projectionId: applied ? projection!.id : null };
  }

  async compact(collaborationId: string, now: Date) {
    if (!(await this.store.getCollaboration(collaborationId))) return null;
    const source = contextSnapshot(await this.store.readContextItems(collaborationId));
    const previous = await this.store.getContextProjection(collaborationId);
    const prior = new Map(previous?.replacements.map((item) => [item.key, item]) ?? []);
    const before = source.items.map((item) => {
      const replacement = prior.get(item.key);
      if (replacement?.digest !== contextItemDigest(item)) return item;
      verifyExcerpt(item, replacement.content, previous!.excerptLimit);
      return { ...item, content: replacement.content };
    });
    if (previous?.sourceDigest === source.digest) return { projection: previous, created: false };
    const replacements: CollaborationContextProjection['replacements'] = [];
    const dropped = { conversationTurns: 0, observations: 0 };
    const excerptLimit = Math.max(
      64,
      Math.min(previous?.excerptLimit ?? 256, Math.floor(4096 / Math.max(1, source.items.length)))
    );
    const projected = source.items.map((item, index) => {
      if (item.content.length <= excerptLimit + 64) return item;
      const content = excerpt(item.content, excerptLimit);
      replacements.push({ key: item.key, digest: contextItemDigest(item), content });
      if (content.length < before[index]!.content.length) {
        if (item.kind === 'conversation') dropped.conversationTurns++;
        else dropped.observations++;
      }
      return { ...item, content };
    });
    const projection: CollaborationContextProjection = {
      excerptLimit,
      id: newEntityId(),
      collaborationId,
      sourceDigest: source.digest,
      replacements,
      sourceCharacters: JSON.stringify(before).length,
      projectedCharacters: JSON.stringify(projected).length,
      dropped,
      createdAt: now.toISOString()
    };
    return this.store.saveContextProjection(projection);
  }
}
