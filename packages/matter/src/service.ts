/**
 * P16 batches 6/7: MatterService, a port of the legacy Go
 * `orchestration/service/matter.go` + `matter_query.go` + `matter_workspace.go`
 * (memory/complete/events) + `matter_workspace_fields.go` + `matter_capture.go`
 * + `matter_collaboration_entry.go`.
 *
 * Deferred to later batches (see docs/verification/P16.md): Goal binding
 * commands (batch 6/7c, need the Goal checkpoint authority), fact/evidence
 * commands (6/7b), run-context resolution and document reader (run authority).
 */
import { createHash } from 'node:crypto';

import type {
  MatterCaptureStore,
  MatterCollaborationEntryStore,
  MatterEvidenceStore,
  MatterFactStore,
  MatterStore,
  MatterWorkspaceFieldStore,
  MatterWorkspaceStore
} from './store.js';
import {
  applyMatterFactEvent,
  effectiveMatterFacts,
  nextMatterFactRevision,
  type MatterEvidenceObservation,
  type MatterFact,
  type MatterFactEventType,
  type MatterImpact,
  type ObserveMatterEvidenceCommand,
  type RecordMatterFactCommand
} from './facts.js';
import {
  MATTER_UNAVAILABLE,
  MatterError,
  matterConflict,
  matterInvalid,
  matterMemberRoleValid,
  matterPurposeReadiness,
  matterStateTransitionAllowed,
  matterUnavailable,
  matterWorkspaceFieldsValid,
  validateCollaborationMatterBinding,
  validateMatter,
  type BusinessPrincipal,
  type CapturedMatter,
  type CaptureMatterCommand,
  type CollaborationMatterBinding,
  type CollaborationMatterContext,
  type CompleteMatterRequest,
  type CreateMatterRequest,
  type Matter,
  type MatterActor,
  type MatterCollaborationEntry,
  type MatterEvent,
  type MatterListPage,
  type MatterListRequest,
  type MatterMemberRecord,
  type MatterMemberRole,
  type MatterMemorySnapshot,
  type MatterMemoryView,
  type MatterQueryPosition,
  type MatterStage,
  type MatterStats,
  type MatterSummary,
  type MatterWorkspaceFields,
  type MatterWorkspaceUpdateRequest,
  type UpdateMatterMemoryRequest,
  type UpdateMatterRequest
} from './types.js';

export const DEFAULT_MATTER_KIND = 'general';
export const DEFAULT_MATTER_CLOSURE_POLICY = 'closure:manual-review';
const MAX_MATTER_MEMORY_RUNES = 16384;

/** Legacy ids.NewID: the prefix was descriptive only; ids are UUIDs. */
export type MatterIdGenerator = (prefix: string) => string;
export type MatterClock = () => Date;

export interface MatterServiceOptions {
  store: MatterStore & Partial<MatterWorkspaceStore> & Partial<MatterWorkspaceFieldStore>;
  ids: MatterIdGenerator;
  now: MatterClock;
  /** Runtime workspace scope used when a Matter entry creates a Collaboration. */
  workspaceId: string;
}

function validActor(actor: MatterActor): MatterActor {
  const tenantId = actor.tenantId.trim();
  const userId = actor.userId.trim();
  if (tenantId === '' || userId === '') throw matterInvalid();
  return { tenantId, userId };
}

/** Legacy service.normalizedMatterRefs. */
export function normalizedMatterRefs(values: string[]): string[] {
  if (values.length > 64) throw matterInvalid();
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const value = raw.trim();
    const key = value.toLowerCase();
    if (value === '') throw matterInvalid();
    if (seen.has(key)) throw matterInvalid();
    seen.add(key);
    result.push(value);
  }
  return result;
}

function cloneMatter(item: Matter): Matter {
  return {
    ...item,
    businessObjectRefs: [...item.businessObjectRefs],
    policyRefs: [...item.policyRefs]
  };
}

/** Legacy utf8 validity + NUL guards applied to user text. */
function validUserText(value: string, maxRunes: number, allowEmpty: boolean): boolean {
  // JS strings may hold lone surrogates, which JSON/PG reject like invalid UTF-8.
  if (!wellFormed(value)) return false;
  if (value.includes('\u0000')) return false;
  const runes = Array.from(value).length;
  if (runes > maxRunes) return false;
  return allowEmpty || value !== '';
}

function wellFormed(value: string): boolean {
  // String.prototype.isWellFormed (ES2024); fall back to encodeURIComponent probe.
  const candidate = value as string & { isWellFormed?: () => boolean };
  if (typeof candidate.isWellFormed === 'function') return candidate.isWellFormed();
  try {
    encodeURIComponent(value);
    return true;
  } catch {
    return false;
  }
}

export class MatterService {
  private readonly store: MatterStore &
    Partial<MatterWorkspaceStore> &
    Partial<MatterWorkspaceFieldStore>;
  private readonly ids: MatterIdGenerator;
  private readonly clock: MatterClock;
  private readonly workspaceId: string;

  constructor(options: MatterServiceOptions) {
    if (!options.store || !options.ids || !options.now) throw matterUnavailable();
    this.store = options.store;
    this.ids = options.ids;
    this.clock = options.now;
    this.workspaceId = options.workspaceId;
  }

  /** Transaction-bound shallow copy used inside capture/entry callbacks. */
  private withStore(
    store: MatterStore & Partial<MatterWorkspaceStore> & Partial<MatterWorkspaceFieldStore>
  ): MatterService {
    return new MatterService({
      store,
      ids: this.ids,
      now: this.clock,
      workspaceId: this.workspaceId
    });
  }

  private newEvent(
    matterId: string,
    eventType: string,
    actor: BusinessPrincipal,
    payload: Record<string, unknown>,
    at: Date
  ): MatterEvent {
    const id = this.ids('matter-event').trim();
    if (id === '') throw matterUnavailable();
    return {
      id,
      matterId,
      type: eventType,
      sequence: 0,
      actor,
      payload: JSON.stringify(payload),
      createdAt: at
    };
  }

  /** Legacy MatterService.Create. */
  async create(actor: MatterActor, request: CreateMatterRequest): Promise<Matter> {
    actor = validActor(actor);
    const kind = request.kind.trim() || DEFAULT_MATTER_KIND;
    const title = request.title.trim();
    const description = request.description.trim();
    const closurePolicyRef = request.closurePolicyRef.trim() || DEFAULT_MATTER_CLOSURE_POLICY;
    const state = request.state === '' ? 'active' : request.state;
    if (state !== 'draft' && state !== 'active') throw matterInvalid();
    const businessObjectRefs = normalizedMatterRefs(request.businessObjectRefs);
    const policyRefs = normalizedMatterRefs(request.policyRefs);
    const now = this.clock();
    const owner: BusinessPrincipal = { type: 'human', id: actor.userId };
    const item: Matter = {
      id: this.ids('matter').trim(),
      tenantId: actor.tenantId,
      kind,
      title,
      description,
      factRevision: 1,
      accountableOwner: owner,
      businessObjectRefs,
      policyRefs,
      closurePolicyRef,
      state,
      createdAt: now,
      updatedAt: now,
      rowVersion: 1
    };
    if (!validateMatter(item)) throw matterInvalid();
    const event = this.newEvent(
      item.id,
      'matter.created',
      owner,
      {
        kind: item.kind,
        title: item.title,
        state: item.state,
        factRevision: item.factRevision,
        rowVersion: item.rowVersion
      },
      now
    );
    event.sequence = 1;
    const member: MatterMemberRecord = {
      matterId: item.id,
      principal: owner,
      role: 'owner',
      status: 'active',
      addedBy: owner,
      joinedAt: now,
      leftAt: null,
      rowVersion: 1
    };
    return this.store.create(actor, cloneMatter(item), member, event);
  }

  /** Legacy MatterService.List. */
  async list(actor: MatterActor, limit: number): Promise<Matter[]> {
    actor = validActor(actor);
    if (limit < 1) limit = 50;
    if (limit > 100) throw matterInvalid();
    const items = await this.store.listAccessible(actor, limit);
    return items.map(cloneMatter);
  }

  /** Legacy MatterService.Get. */
  async get(actor: MatterActor, matterId: string): Promise<Matter> {
    actor = validActor(actor);
    matterId = matterId.trim();
    if (matterId === '') throw matterInvalid();
    return cloneMatter(await this.store.getAccessible(actor, matterId));
  }

  /** Legacy MatterService.Update. */
  async update(actor: MatterActor, request: UpdateMatterRequest): Promise<Matter> {
    actor = validActor(actor);
    const matterId = request.matterId.trim();
    if (matterId === '') throw matterInvalid();
    const current = await this.store.getOwned(actor, matterId);
    if (current.state === 'completed' || current.state === 'cancelled') throw matterConflict();
    const updated = cloneMatter(current);
    let factsChanged = false;
    if (request.kind !== undefined) {
      const value = request.kind.trim();
      factsChanged = factsChanged || value !== updated.kind;
      updated.kind = value;
    }
    if (request.title !== undefined) {
      const value = request.title.trim();
      factsChanged = factsChanged || value !== updated.title;
      updated.title = value;
    }
    if (request.description !== undefined) {
      const value = request.description.trim();
      factsChanged = factsChanged || value !== updated.description;
      updated.description = value;
    }
    if (request.businessObjectRefs !== undefined) {
      const value = normalizedMatterRefs(request.businessObjectRefs);
      factsChanged = factsChanged || !arraysEqual(value, updated.businessObjectRefs);
      updated.businessObjectRefs = value;
    }
    if (request.policyRefs !== undefined) {
      const value = normalizedMatterRefs(request.policyRefs);
      factsChanged = factsChanged || !arraysEqual(value, updated.policyRefs);
      updated.policyRefs = value;
    }
    if (request.closurePolicyRef !== undefined) {
      const value = request.closurePolicyRef.trim();
      factsChanged = factsChanged || value !== updated.closurePolicyRef;
      updated.closurePolicyRef = value;
    }
    if (request.state !== undefined) {
      if (!matterStateTransitionAllowed(updated.state, request.state)) throw matterInvalid();
      updated.state = request.state;
    }
    if (!factsChanged && updated.state === current.state) return cloneMatter(current);
    if (factsChanged) updated.factRevision += 1;
    updated.rowVersion += 1;
    updated.updatedAt = this.clock();
    if (!validateMatter(updated)) throw matterInvalid();
    const event = this.newEvent(
      updated.id,
      'matter.updated',
      updated.accountableOwner,
      {
        factRevision: updated.factRevision,
        state: updated.state,
        rowVersion: updated.rowVersion
      },
      updated.updatedAt
    );
    const item = await this.store.updateOwned(
      actor,
      cloneMatter(updated),
      current.rowVersion,
      event
    );
    return cloneMatter(item);
  }

  /** Legacy MatterService.Members. */
  async members(actor: MatterActor, matterId: string): Promise<MatterMemberRecord[]> {
    actor = validActor(actor);
    matterId = matterId.trim();
    if (matterId === '') throw matterInvalid();
    return this.store.listMembers(actor, matterId);
  }

  /** Legacy MatterService.AddMember. */
  async addMember(
    actor: MatterActor,
    request: { matterId: string; principalId: string; role: MatterMemberRole }
  ): Promise<MatterMemberRecord> {
    actor = validActor(actor);
    const matterId = request.matterId.trim();
    const principalId = request.principalId.trim();
    if (
      matterId === '' ||
      principalId === '' ||
      principalId === actor.userId ||
      !matterMemberRoleValid(request.role) ||
      request.role === 'owner'
    ) {
      throw matterInvalid();
    }
    const now = this.clock();
    const principal: BusinessPrincipal = { type: 'human', id: principalId };
    const addedBy: BusinessPrincipal = { type: 'human', id: actor.userId };
    const record: MatterMemberRecord = {
      matterId,
      principal,
      role: request.role,
      status: 'active',
      addedBy,
      joinedAt: now,
      leftAt: null,
      rowVersion: 1
    };
    const event = this.newEvent(
      matterId,
      'matter.member_added',
      addedBy,
      { principalType: principal.type, principalId: principal.id, role: record.role },
      now
    );
    return this.store.addMember(actor, record, event);
  }

  /** Legacy MatterService.RemoveMember. */
  async removeMember(
    actor: MatterActor,
    request: { matterId: string; principalId: string }
  ): Promise<MatterMemberRecord> {
    actor = validActor(actor);
    const matterId = request.matterId.trim();
    const principalId = request.principalId.trim();
    if (matterId === '' || principalId === '' || principalId === actor.userId) {
      throw matterInvalid();
    }
    const now = this.clock();
    const removedBy: BusinessPrincipal = { type: 'human', id: actor.userId };
    const record: MatterMemberRecord = {
      matterId,
      principal: { type: 'human', id: principalId },
      role: 'observer',
      status: 'removed',
      addedBy: removedBy,
      joinedAt: now,
      leftAt: now,
      rowVersion: 0
    };
    const event = this.newEvent(
      matterId,
      'matter.member_removed',
      removedBy,
      { principalType: record.principal.type, principalId: record.principal.id },
      now
    );
    return this.store.removeMember(actor, record, event);
  }

  /** Legacy MatterService.BindCollaboration. */
  async bindCollaboration(
    actor: MatterActor,
    request: { collaborationId: string; matterId: string }
  ): Promise<CollaborationMatterBinding> {
    actor = validActor(actor);
    const collaborationId = request.collaborationId.trim();
    const matterId = request.matterId.trim();
    if (collaborationId === '' || matterId === '') throw matterInvalid();
    const now = this.clock();
    const principal: BusinessPrincipal = { type: 'human', id: actor.userId };
    const binding: CollaborationMatterBinding = {
      id: this.ids('collaboration-matter-binding').trim(),
      tenantId: actor.tenantId,
      collaborationId,
      matterId,
      createdBy: principal,
      createdAt: now
    };
    if (!validateCollaborationMatterBinding(binding)) throw matterInvalid();
    const event = this.newEvent(
      matterId,
      'matter.collaboration_bound',
      principal,
      { bindingId: binding.id, collaborationId: binding.collaborationId },
      now
    );
    return this.store.bindCollaboration(actor, binding, event);
  }

  /** Legacy MatterService.UnbindCollaboration. */
  async unbindCollaboration(
    actor: MatterActor,
    request: { collaborationId: string; matterId: string }
  ): Promise<CollaborationMatterBinding> {
    actor = validActor(actor);
    const collaborationId = request.collaborationId.trim();
    const matterId = request.matterId.trim();
    if (collaborationId === '' || matterId === '') throw matterInvalid();
    const now = this.clock();
    const principal: BusinessPrincipal = { type: 'human', id: actor.userId };
    const event = this.newEvent(
      matterId,
      'matter.collaboration_unbound',
      principal,
      { collaborationId },
      now
    );
    return this.store.unbindCollaboration(actor, collaborationId, matterId, now, event);
  }

  /** Legacy MatterService.CollaborationContext. */
  async collaborationContext(
    actor: MatterActor,
    collaborationId: string
  ): Promise<CollaborationMatterContext> {
    actor = validActor(actor);
    collaborationId = collaborationId.trim();
    if (collaborationId === '') throw matterInvalid();
    const records = await this.store.collaborationContext(actor, collaborationId);
    const result: CollaborationMatterContext = {
      collaborationId,
      mode: 'free',
      matters: records.map((record) => ({
        matter: cloneMatter(record.matter),
        binding: record.binding,
        purposeReadiness: matterPurposeReadiness(record.matter, record.activeGoalBindings),
        ownerDisplayName: record.ownerDisplayName,
        workspace: record.workspace,
        aggregates: record.aggregates
      }))
    };
    if (result.matters.length === 1) result.mode = 'matter_selected';
    else if (result.matters.length > 1) result.mode = 'multiple_matters';
    return result;
  }

  // -------------------------------------------------------------------------
  // Query / summary (legacy service/matter_query.go)
  // -------------------------------------------------------------------------

  /** Legacy MatterService.Query. */
  async query(actor: MatterActor, request: MatterListRequest): Promise<MatterListPage> {
    actor = validActor(actor);
    if (request.limit === 0) request.limit = 50;
    const relationship = request.relationship.trim() || 'all';
    const keyword = request.keyword.trim();
    if (
      request.limit < 1 ||
      request.limit > 100 ||
      !wellFormed(keyword) ||
      Array.from(keyword).length > 200 ||
      (relationship !== 'all' && relationship !== 'owned' && relationship !== 'participating') ||
      (request.state !== '' &&
        !['draft', 'active', 'blocked', 'completed', 'cancelled'].includes(request.state))
    ) {
      throw matterInvalid();
    }
    const filter = {
      limit: request.limit + 1,
      relationship,
      state: request.state,
      keyword,
      after: null as MatterQueryPosition | null
    };
    const scope = matterQueryScope(actor, relationship, request.state, keyword);
    if (request.cursor !== '') {
      filter.after = decodeMatterListCursor(request.cursor, scope);
    }
    let items = await this.store.queryAccessible(actor, filter);
    const page: MatterListPage = { items: [], nextCursor: '' };
    if (items.length > request.limit) {
      items = items.slice(0, request.limit);
      const last = items[items.length - 1]!.matter;
      const payload = JSON.stringify({
        Version: 1,
        UpdatedAt: last.updatedAt.toISOString(),
        ID: last.id,
        Scope: scope
      });
      page.nextCursor = base64UrlEncode(payload);
    }
    page.items = items.map((item) => ({ ...item, matter: cloneMatter(item.matter) }));
    return page;
  }

  /** Legacy MatterService.GetSummary. */
  async getSummary(actor: MatterActor, matterId: string): Promise<MatterSummary> {
    actor = validActor(actor);
    matterId = matterId.trim();
    if (matterId === '') throw matterInvalid();
    const item = await this.store.getAccessibleSummary(actor, matterId);
    return { ...item, matter: cloneMatter(item.matter) };
  }

  // -------------------------------------------------------------------------
  // Memory / complete / events (legacy service/matter_workspace.go)
  // -------------------------------------------------------------------------

  private workspaceStore(): MatterWorkspaceStore {
    const store = this.store;
    if (
      typeof store.readMemory !== 'function' ||
      typeof store.saveMemory !== 'function' ||
      typeof store.complete !== 'function' ||
      typeof store.events !== 'function'
    ) {
      throw matterUnavailable();
    }
    return store as MatterWorkspaceStore;
  }

  /** Legacy MatterService.Memory. */
  async memory(actor: MatterActor, matterId: string): Promise<MatterMemoryView> {
    actor = validActor(actor);
    matterId = matterId.trim();
    if (matterId === '') throw matterInvalid();
    return this.workspaceStore().readMemory(actor, matterId);
  }

  /** Legacy MatterService.UpdateMemory. */
  async updateMemory(
    actor: MatterActor,
    request: UpdateMatterMemoryRequest
  ): Promise<MatterMemoryView> {
    actor = validActor(actor);
    const matterId = request.matterId.trim();
    if (
      matterId === '' ||
      request.expectedRevision < 0 ||
      !validUserText(request.text, MAX_MATTER_MEMORY_RUNES, true)
    ) {
      throw matterInvalid();
    }
    const workspace = this.workspaceStore();
    const now = this.clock();
    const memory: MatterMemorySnapshot = {
      matterId,
      text: request.text,
      revision: request.expectedRevision + 1,
      updatedBy: actor.userId,
      updatedAt: now
    };
    const event = this.newEvent(
      matterId,
      'matter.memory_updated',
      { type: 'human', id: actor.userId },
      { revision: memory.revision },
      now
    );
    return workspace.saveMemory(actor, memory, request.expectedRevision, event);
  }

  /** Legacy MatterService.Complete. */
  async complete(actor: MatterActor, request: CompleteMatterRequest): Promise<Matter> {
    actor = validActor(actor);
    const matterId = request.matterId.trim();
    const summary = request.summary.trim();
    const refs = normalizedMatterRefs(request.evidenceRefs);
    if (matterId === '' || !validUserText(summary, 4096, false)) throw matterInvalid();
    const workspace = this.workspaceStore();
    const current = await this.store.getOwned(actor, matterId);
    const now = this.clock();
    const event = this.newEvent(
      matterId,
      'matter.completed',
      { type: 'human', id: actor.userId },
      {
        summary,
        evidenceRefs: refs,
        decision: 'accepted',
        rowVersion: current.rowVersion + 1
      },
      now
    );
    return workspace.complete(actor, matterId, current.rowVersion, event);
  }

  /** Legacy MatterService.Events. */
  async events(
    actor: MatterActor,
    matterId: string,
    after: number,
    limit: number
  ): Promise<MatterEvent[]> {
    actor = validActor(actor);
    matterId = matterId.trim();
    if (matterId === '' || after < 0 || limit < 1 || limit > 200) throw matterInvalid();
    return this.workspaceStore().events(actor, matterId, after, limit);
  }

  // -------------------------------------------------------------------------
  // Workspace fields + stats (legacy service/matter_workspace_fields.go)
  // -------------------------------------------------------------------------

  private workspaceFieldStore(): MatterWorkspaceFieldStore {
    const store = this.store;
    if (
      typeof store.readWorkspace !== 'function' ||
      typeof store.updateWorkspace !== 'function' ||
      typeof store.matterStats !== 'function'
    ) {
      throw matterUnavailable();
    }
    return store as MatterWorkspaceFieldStore;
  }

  /** Legacy MatterService.UpdateWorkspace. */
  async updateWorkspace(
    actor: MatterActor,
    request: MatterWorkspaceUpdateRequest
  ): Promise<{ fields: MatterWorkspaceFields; rowVersion: number }> {
    actor = validActor(actor);
    const matterId = request.matterId.trim();
    if (matterId === '' || request.expectedRowVersion < 0) throw matterInvalid();
    const store = this.workspaceFieldStore();
    const current = await store.readWorkspace(actor, matterId);
    if (current.state === 'completed' || current.state === 'cancelled') throw matterConflict();
    const merged = mergeMatterWorkspaceFields(current.fields, request);
    if (!matterWorkspaceFieldsValid(merged)) throw matterInvalid();
    if (
      arraysEqual(current.fields.tags, merged.tags) &&
      current.fields.priority === merged.priority &&
      current.fields.external === merged.external &&
      current.fields.stageKey === merged.stageKey &&
      optionalTimeEqual(current.fields.dueAt, merged.dueAt) &&
      stagesEqual(current.fields.stages, merged.stages)
    ) {
      return { fields: current.fields, rowVersion: current.rowVersion };
    }
    const now = this.clock();
    const event = this.newEvent(
      matterId,
      'matter.workspace_updated',
      { type: 'human', id: actor.userId },
      matterWorkspaceEventPayload(merged),
      now
    );
    const expected =
      request.expectedRowVersion === 0 ? current.rowVersion : request.expectedRowVersion;
    return store.updateWorkspace(actor, matterId, expected, merged, event);
  }

  /** Legacy MatterService.Stats. */
  async stats(actor: MatterActor): Promise<MatterStats> {
    actor = validActor(actor);
    return this.workspaceFieldStore().matterStats(actor);
  }

  /**
   * Legacy MatterService.Documents. The verified-document reader belongs to
   * the run authority (P13/P02 lineage); until it is bound the surface returns
   * an honest empty projection, exactly like the legacy service without a
   * bound reader.
   */
  async documents(
    actor: MatterActor,
    matterId: string
  ): Promise<{ readerUserId: string; matterFactRevision: number; matterRowVersion: number }> {
    actor = validActor(actor);
    matterId = matterId.trim();
    if (matterId === '') throw matterInvalid();
    const item = await this.store.getAccessible(actor, matterId);
    return {
      readerUserId: actor.userId,
      matterFactRevision: item.factRevision,
      matterRowVersion: item.rowVersion
    };
  }

  // -------------------------------------------------------------------------
  // Capture (legacy service/matter_capture.go)
  // -------------------------------------------------------------------------

  /** Legacy MatterService.Capture. */
  async capture(actor: MatterActor, request: CaptureMatterCommand): Promise<CapturedMatter> {
    actor = validActor(actor);
    const requestKey = request.requestKey.trim();
    const collaborationId = request.collaborationId.trim();
    const sourceRunId = request.sourceRunId.trim();
    const title = request.title.trim();
    const description = request.description.trim();
    const memory = request.memory.trim();
    if (
      requestKey === '' ||
      requestKey.length > 200 ||
      collaborationId === '' ||
      !validUserText(memory, MAX_MATTER_MEMORY_RUNES, true)
    ) {
      throw matterInvalid();
    }
    for (const value of [requestKey, collaborationId, sourceRunId]) {
      if (!wellFormed(value) || value.includes('\u0000') || value.length > 256)
        throw matterInvalid();
    }
    let sourceMatter = request.sourceMatter;
    if (sourceMatter !== null) {
      const source = {
        matterId: sourceMatter.matterId.trim(),
        rowVersion: sourceMatter.rowVersion,
        factRevision: sourceMatter.factRevision
      };
      if (
        source.matterId === '' ||
        source.matterId.length > 256 ||
        !wellFormed(source.matterId) ||
        source.matterId.includes('\u0000') ||
        source.rowVersion < 1 ||
        source.factRevision < 1
      ) {
        throw matterInvalid();
      }
      sourceMatter = source;
    }
    const goal = request.goal;
    if (goal !== null) {
      const trimmed = {
        goalId: goal.goalId.trim(),
        runId: goal.runId.trim(),
        checkpointVersion: goal.checkpointVersion
      };
      if (trimmed.goalId === '' || trimmed.runId === '' || trimmed.checkpointVersion < 1) {
        throw matterInvalid();
      }
      // Goal binding needs the Goal checkpoint authority (batch 6/7c / P02);
      // until it is installed the composed command degrades honestly.
      throw new MatterError(MATTER_UNAVAILABLE, 'Matter service is unavailable.');
    }
    const store = this.store;
    if (typeof (store as Partial<MatterCaptureStore>).capture !== 'function') {
      throw matterUnavailable();
    }
    // Exclude the key from the content digest; tenant/user scope is supplied by
    // the authenticated actor and is part of the repository's unique identity.
    // Field order matches the legacy Go struct marshal order byte-for-byte.
    const content = {
      Actor: { TenantID: '', UserID: '', TeamID: '', Permissions: null },
      RequestKey: '',
      CollaborationID: collaborationId,
      SourceRunID: sourceRunId,
      SourceMatter: sourceMatter
        ? {
            MatterID: sourceMatter.matterId,
            RowVersion: sourceMatter.rowVersion,
            FactRevision: sourceMatter.factRevision
          }
        : null,
      Title: title,
      Description: description,
      Memory: memory,
      Goal: goal
    };
    const digest = `sha256:${createHash('sha256').update(JSON.stringify(content)).digest('hex')}`;
    return (store as unknown as MatterCaptureStore).capture(
      actor,
      requestKey,
      digest,
      collaborationId,
      sourceRunId,
      sourceMatter,
      async (tx) => {
        const txService = this.withStore(tx);
        const refs = [`collaboration:${collaborationId}`];
        if (sourceMatter !== null) refs.push(`matter:${sourceMatter.matterId}`);
        if (sourceRunId !== '') refs.push(`run:${sourceRunId}`);
        const item = await txService.create(actor, {
          kind: '',
          title,
          description,
          businessObjectRefs: refs,
          policyRefs: [],
          closurePolicyRef: '',
          state: 'draft'
        });
        await txService.bindCollaboration(actor, { collaborationId, matterId: item.id });
        if (memory !== '') {
          await txService.updateMemory(actor, {
            matterId: item.id,
            text: memory,
            expectedRevision: 0
          });
        }
        const refreshed = await txService.get(actor, item.id);
        return { matter: refreshed, goalOutcome: 'pending' };
      }
    );
  }

  // -------------------------------------------------------------------------
  // Matter collaboration entry (legacy service/matter_collaboration_entry.go)
  // -------------------------------------------------------------------------

  /** Legacy MatterService.OpenCollaboration. */
  async openCollaboration(actor: MatterActor, matterId: string): Promise<MatterCollaborationEntry> {
    actor = validActor(actor);
    matterId = matterId.trim();
    if (
      matterId === '' ||
      matterId.length > 256 ||
      !wellFormed(matterId) ||
      matterId.includes('\u0000')
    ) {
      throw matterInvalid();
    }
    const store = this.store;
    if (
      typeof (store as Partial<MatterCollaborationEntryStore>).openMatterCollaboration !==
      'function'
    ) {
      throw matterUnavailable();
    }
    return (store as unknown as MatterCollaborationEntryStore).openMatterCollaboration(
      actor,
      matterId,
      async (tx, matter) => {
        const collaborationId = this.ids('colb').trim();
        if (typeof tx.insertEntryCollaboration !== 'function') throw matterUnavailable();
        await tx.insertEntryCollaboration({
          id: collaborationId,
          tenantId: actor.tenantId,
          workspaceId: this.workspaceId,
          kind: 'personal',
          purpose: 'general',
          title: matter.title,
          ownerId: actor.userId,
          now: this.clock()
        });
        await this.withStore(tx).bindCollaboration(actor, { collaborationId, matterId: matter.id });
        return collaborationId;
      }
    );
  }

  // -------------------------------------------------------------------------
  // Structured facts + evidence (legacy service/matter_state.go +
  // matter_evidence_observation.go)
  // -------------------------------------------------------------------------

  private factStore(): MatterFactStore {
    const store = this.store;
    if (
      typeof (store as Partial<MatterFactStore>).loadMatterFacts !== 'function' ||
      typeof (store as Partial<MatterFactStore>).applyMatterFacts !== 'function'
    ) {
      throw matterUnavailable();
    }
    return store as unknown as MatterFactStore;
  }

  /**
   * Legacy MatterService.RecordMatterFact: fold one proposal or confirmed
   * decision into the matter's fact history. The reducer owns validity
   * transitions; this method only validates access, assigns identity, and
   * persists.
   */
  async recordMatterFact(
    actor: MatterActor,
    request: RecordMatterFactCommand
  ): Promise<MatterFact[]> {
    actor = validActor(actor);
    // Legacy quirk kept byte-faithful: a blank matter id degrades to
    // matter_unavailable, not matter_invalid.
    const store =
      typeof (this.store as Partial<MatterFactStore>).applyMatterFacts === 'function'
        ? this.factStore()
        : null;
    const matterId = request.matterId.trim();
    if (store === null || matterId === '') throw matterUnavailable();
    await this.store.getAccessible(actor, matterId);
    const now = this.clock();
    const occurredAt = request.occurredAt ?? now;
    // The fold runs inside the store transaction: the revision is assigned
    // against the locked current state, so concurrent writers serialize and a
    // late older event is rejected by the reducer, not by arrival order.
    return store.applyMatterFacts(actor, matterId, (current) => {
      const nextRevision = nextMatterFactRevision(current, request.key);
      const eventType: MatterFactEventType = request.confirm ? 'confirmed' : 'proposed';
      const fact: MatterFact = {
        id: this.ids('matter-fact').trim(),
        tenantId: actor.tenantId,
        matterId,
        kind: request.kind,
        key: request.key,
        value: request.value,
        summary: request.summary.trim(),
        sourceRef: request.sourceRef,
        occurredAt,
        recordedAt: now,
        revision: nextRevision,
        validity: request.confirm ? 'effective' : 'candidate',
        supersedes: request.supersedes.trim(),
        recordedBy: { type: 'human', id: actor.userId }
      };
      const next = applyMatterFactEvent(current, { type: eventType, fact, affectedKeys: [] });
      return {
        facts: next,
        factId: fact.id,
        eventType,
        sourceRef: fact.sourceRef,
        occurredAt: fact.occurredAt,
        recordedAt: now,
        affectedKeys: [],
        evidenceEventId: '',
        sourceMatterId: ''
      };
    });
  }

  /**
   * Legacy MatterService.MatterFacts: effective-only projection omits
   * proposals and history; the full list keeps sourced history.
   */
  async matterFacts(
    actor: MatterActor,
    matterId: string,
    effectiveOnly: boolean
  ): Promise<MatterFact[]> {
    actor = validActor(actor);
    matterId = matterId.trim();
    const store = this.factStore();
    if (matterId === '') throw matterUnavailable();
    await this.store.getAccessible(actor, matterId);
    const facts = await store.loadMatterFacts(actor, matterId);
    return effectiveOnly ? effectiveMatterFacts(facts) : facts;
  }

  /**
   * Legacy MatterService.ObserveMatterEvidence: apply source evidence and its
   * dependency impacts atomically. It only marks current facts for
   * verification; it never confirms candidates, executes work, or grants
   * approval.
   */
  async observeMatterEvidence(
    actor: MatterActor,
    request: ObserveMatterEvidenceCommand
  ): Promise<MatterFact[]> {
    actor = validActor(actor);
    const store = this.store;
    if (typeof (store as Partial<MatterEvidenceStore>).applyMatterEvidence !== 'function') {
      throw matterUnavailable();
    }
    const matterId = request.matterId.trim();
    const eventId = request.eventId.trim();
    const sourceRef = request.sourceRef.trim();
    if (
      matterId === '' ||
      eventId === '' ||
      eventId.length > 256 ||
      sourceRef === '' ||
      sourceRef.length > 2048 ||
      !wellFormed(eventId + sourceRef) ||
      (eventId + sourceRef).includes('\u0000') ||
      request.affectedKeys.length === 0 ||
      request.affectedKeys.length > 128
    ) {
      throw matterInvalid();
    }
    const affectedKeys: string[] = [];
    for (const raw of request.affectedKeys) {
      const key = raw.trim();
      if (key === '' || key.length > 128 || !wellFormed(key) || key.includes('\u0000')) {
        throw matterInvalid();
      }
      if (!affectedKeys.includes(key)) affectedKeys.push(key);
    }
    affectedKeys.sort();
    await this.store.getAccessible(actor, matterId);
    const identity = JSON.stringify([actor.tenantId, matterId, eventId]);
    // Legacy fingerprint: [userId, sourceRef, affectedKeys, occurredAt UTC].
    // The digest excludes server-assigned time, so an omitted occurrence time
    // stays retryable. Timestamps use Go's RFC3339Nano rendering
    // (zero time "0001-01-01T00:00:00Z") for digest parity.
    const occurredStamp = request.occurredAt ? rfc3339Nano(request.occurredAt) : GO_ZERO_TIME;
    const fingerprint = JSON.stringify([actor.userId, sourceRef, affectedKeys, occurredStamp]);
    const journalId = `matter-evidence-${createHash('sha256').update(identity).digest('hex')}`;
    const observation: MatterEvidenceObservation = {
      eventId,
      journalId,
      requestDigest: createHash('sha256').update(fingerprint).digest('hex'),
      sourceRef,
      affectedKeys,
      occurredAt: request.occurredAt ?? this.clock(),
      recordedAt: this.clock()
    };
    return (store as unknown as MatterEvidenceStore).applyMatterEvidence(
      actor,
      matterId,
      observation,
      (targetMatterId, current, impact) => {
        const keys = impact !== null ? matterEvidenceAffectedKeys(current, impact) : affectedKeys;
        const factHash = createHash('sha256')
          .update(`${observation.journalId}\x00${targetMatterId}`)
          .digest('hex');
        const evidence: MatterFact = {
          id: `matter-evidence-fact-${factHash}`,
          tenantId: actor.tenantId,
          matterId: targetMatterId,
          kind: 'text',
          key: 'evidence',
          value: undefined,
          summary: '新证据待核验',
          // The reducer's evidence references the durable local receipt. The
          // original URL or external reference remains in the audit
          // application.
          sourceRef: observation.journalId,
          occurredAt: observation.occurredAt,
          recordedAt: observation.recordedAt,
          revision: 0,
          validity: 'candidate',
          supersedes: '',
          recordedBy: { type: 'human', id: actor.userId }
        };
        let next = current;
        if (keys.length > 0) {
          next = applyMatterFactEvent(current, {
            type: 'evidence_observed',
            fact: evidence,
            affectedKeys: keys
          });
        }
        return {
          facts: next,
          factId: evidence.id,
          eventType: 'evidence_observed' as MatterFactEventType,
          sourceRef: observation.sourceRef,
          occurredAt: observation.occurredAt,
          recordedAt: observation.recordedAt,
          affectedKeys: [...keys],
          evidenceEventId: observation.eventId,
          sourceMatterId: matterId
        };
      }
    );
  }
}

// ---------------------------------------------------------------------------
// Cursor + workspace helpers (legacy service/matter_query.go +
// matter_workspace_fields.go)
// ---------------------------------------------------------------------------

function arraysEqual(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function stagesEqual(left: MatterStage[], right: MatterStage[]): boolean {
  return (
    left.length === right.length &&
    left.every(
      (stage, index) =>
        stage.key === right[index]!.key &&
        stage.label === right[index]!.label &&
        stage.state === right[index]!.state
    )
  );
}

function optionalTimeEqual(left: Date | null, right: Date | null): boolean {
  if (left === null || right === null) return left === null && right === null;
  return left.getTime() === right.getTime();
}

/** Legacy matterQueryScope. */
function matterQueryScope(
  actor: MatterActor,
  relationship: string,
  state: string,
  keyword: string
): string {
  return createHash('sha256')
    .update([actor.tenantId, actor.userId, relationship, state, keyword].join('\u0000'))
    .digest('hex');
}

/**
 * Go's zero time rendered by time.Time.MarshalJSON. The legacy evidence digest
 * fingerprints an omitted occurrence time with this literal, so retries and
 * reconfirmations hash identically across systems.
 */
const GO_ZERO_TIME = '0001-01-01T00:00:00Z';

/**
 * Go RFC3339Nano rendering of a Date. JavaScript Dates carry millisecond
 * precision only; Go drops trailing zeros in the fractional second (and the
 * fraction entirely for whole seconds), so replicate that here for digest
 * parity with the legacy evidence fingerprint.
 */
function rfc3339Nano(date: Date): string {
  const iso = date.toISOString();
  const dot = iso.indexOf('.');
  if (dot < 0) return iso;
  const fraction = iso.slice(dot + 1, -1).replace(/0+$/, '');
  return fraction === '' ? `${iso.slice(0, dot)}Z` : `${iso.slice(0, dot)}.${fraction}Z`;
}

/**
 * Legacy service.matterEvidenceAffectedKeys: a dependency has no per-fact
 * mapping yet. Prefer matching current keys; otherwise require re-verification
 * of its own effective decisions/constraints. Candidate or historical keys
 * must not mask the fallback for current facts.
 */
function matterEvidenceAffectedKeys(facts: MatterFact[], impact: MatterImpact): string[] {
  const keys: string[] = [];
  for (const fact of facts) {
    if (
      fact.matterId !== impact.matterId ||
      (fact.validity !== 'effective' && fact.validity !== 'pending_verification')
    ) {
      continue;
    }
    for (const reason of impact.reasons) {
      if (reason.affectedKey === fact.key) {
        keys.push(fact.key);
        break;
      }
    }
  }
  if (keys.length === 0) {
    for (const fact of facts) {
      if (
        fact.matterId === impact.matterId &&
        fact.validity === 'effective' &&
        (fact.kind === 'decision' || fact.kind === 'constraint')
      ) {
        keys.push(fact.key);
      }
    }
  }
  keys.sort();
  return [...new Set(keys)];
}

interface MatterListCursorPayload {
  Version: number;
  UpdatedAt: string;
  ID: string;
  Scope: string;
}

function base64UrlEncode(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

/** Legacy decodeMatterListCursor (strict JSON, unknown fields rejected). */
function decodeMatterListCursor(value: string, scope: string): MatterQueryPosition {
  if (value.length > 2048) throw matterInvalid();
  let data: Buffer;
  try {
    data = Buffer.from(value, 'base64url');
  } catch {
    throw matterInvalid();
  }
  let cursor: MatterListCursorPayload;
  try {
    const text = data.toString('utf8');
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
      throw new Error('bad');
    const keys = Object.keys(parsed).sort();
    if (keys.join(',') !== 'ID,Scope,UpdatedAt,Version') throw new Error('bad');
    cursor = parsed as MatterListCursorPayload;
  } catch {
    throw matterInvalid();
  }
  const updatedAt = new Date(cursor.UpdatedAt);
  if (
    cursor.Version !== 1 ||
    cursor.Scope !== scope ||
    Number.isNaN(updatedAt.getTime()) ||
    typeof cursor.ID !== 'string' ||
    cursor.ID.trim() === '' ||
    cursor.ID.length > 256
  ) {
    throw matterInvalid();
  }
  return { updatedAt, id: cursor.ID };
}

/** Legacy mergeMatterWorkspaceFields. */
function mergeMatterWorkspaceFields(
  current: MatterWorkspaceFields,
  request: MatterWorkspaceUpdateRequest
): MatterWorkspaceFields {
  const merged: MatterWorkspaceFields = {
    priority: current.priority || 'normal',
    external: current.external,
    tags: current.tags,
    dueAt: current.dueAt,
    stages: current.stages,
    stageKey: current.stageKey
  };
  if (request.priority !== undefined) merged.priority = request.priority;
  if (request.external !== undefined) merged.external = request.external;
  if (request.tags !== undefined) merged.tags = normalizedMatterTags(request.tags);
  if (request.clearDueAt) {
    merged.dueAt = null;
  } else if (request.dueAt !== undefined) {
    merged.dueAt = request.dueAt;
  }
  if (request.stages !== undefined) merged.stages = normalizedMatterStages(request.stages);
  if (request.stageKey !== undefined) merged.stageKey = request.stageKey.trim();
  // Clearing the ladder must not leave a pinned key pointing at nothing.
  if (merged.stageKey !== '' && !merged.stages.some((stage) => stage.key === merged.stageKey)) {
    merged.stageKey = '';
  }
  return merged;
}

/** Legacy normalizedMatterTags. */
function normalizedMatterTags(values: string[]): string[] {
  if (values.length > 16) throw matterInvalid();
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const value = raw.trim();
    const key = value.toLowerCase();
    if (value === '') throw matterInvalid();
    if (seen.has(key)) throw matterInvalid();
    seen.add(key);
    result.push(value);
  }
  return result;
}

/** Legacy normalizedMatterStages. */
function normalizedMatterStages(values: MatterStage[]): MatterStage[] {
  if (values.length > 32) throw matterInvalid();
  const result: MatterStage[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const stage = { key: raw.key.trim(), label: raw.label.trim(), state: raw.state };
    if (stage.key === '' || stage.label === '') throw matterInvalid();
    if (seen.has(stage.key)) throw matterInvalid();
    seen.add(stage.key);
    result.push(stage);
  }
  return result;
}

/** Legacy matterWorkspaceEventPayload. */
function matterWorkspaceEventPayload(fields: MatterWorkspaceFields): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    priority: fields.priority,
    external: fields.external,
    dueAt: null as unknown,
    stageKey: fields.stageKey
  };
  if (fields.dueAt !== null) payload['dueAt'] = fields.dueAt.toISOString();
  if (fields.tags.length > 0) payload['tags'] = fields.tags;
  return payload;
}
