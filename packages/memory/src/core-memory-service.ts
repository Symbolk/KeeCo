/**
 * Core-memory service (P16 batch 2), ported from the legacy Go
 * `orchestration/service/core_memory.go`: self and collaboration-scoped core
 * memory snapshots with their permission matrix, CAS update/write flows, and
 * the planning-time recall composer. ConsolidatePlanningContext (context
 * compaction digest chain) is deferred to the Matter batches where its only
 * caller lives; the collaboration store port already ships here.
 */
import { CallGate } from './admission.js';
import {
  CORE_MEMORY_MAX_TEXT_RUNES,
  CORE_MEMORY_REFERENCE_USER_PRIVATE,
  coreMemoryReferencePath,
  type CoreMemoryAgentStore,
  type CoreMemoryDocument,
  type CoreMemoryEntityType,
  type CoreMemoryGuide,
  type CoreMemoryIdentityStore,
  type CoreMemorySection,
  type CoreMemoryUpdateRequest
} from './corememory.js';
import type { CoreMemoryActor } from './core-memory-pg.js';
import { MemoryError } from './types.js';

const MAX_CORE_MEMORY_CONTEXT_RUNES = 96 * 1024;

/** Legacy Collaborator subset the memory layer reads. */
export interface CoreMemoryCollaborator {
  readonly principalType: string;
  readonly principalId: string;
  readonly role: string;
  readonly status: string;
}

/**
 * Narrow port over the collaboration module (legacy CollaborationStore
 * GetForPrincipal + ListCollaborators). requireMembership must throw
 * MemoryError collaboration_not_found / collaboration_membership_required.
 */
export interface CoreMemoryCollaborationAccess {
  requireMembership(actor: CoreMemoryActor, collaborationId: string): Promise<void>;
  listCollaborators(
    actor: CoreMemoryActor,
    collaborationId: string
  ): Promise<readonly CoreMemoryCollaborator[]>;
}

/** Legacy CollaborationMemoryStore port. */
export interface CoreMemoryCollaborationMemoryStore {
  getCollaborationMemory(
    actor: CoreMemoryActor,
    collaborationId: string
  ): Promise<CoreMemoryDocument>;
  updateCollaborationMemory(
    actor: CoreMemoryActor,
    request: CoreMemoryUpdateRequest
  ): Promise<CoreMemoryDocument>;
}

/** Legacy service.CoreMemoryDocumentView. */
export interface CoreMemoryDocumentView {
  readonly document: CoreMemoryDocument;
  readonly layer: CoreMemoryEntityType;
  readonly canEditText: boolean;
  readonly canViewPrivate: boolean;
  readonly canEditPrivate: boolean;
  readonly privateAvailableToAgents: boolean;
}

/** Legacy service.CoreMemoryContribution. */
export interface CoreMemoryContribution {
  readonly layer: CoreMemoryEntityType;
  readonly label: string;
  readonly characters: number;
  readonly percent: number;
}

/** Legacy service.CollaborationCoreMemorySnapshot. */
export interface CollaborationCoreMemorySnapshot {
  readonly collaborationId: string;
  readonly documents: readonly CoreMemoryDocumentView[];
  readonly contributions: readonly CoreMemoryContribution[];
  readonly privateMemoryAvailableToAgents: boolean;
}

/** Legacy service.SelfCoreMemorySnapshot. */
export interface SelfCoreMemorySnapshot {
  readonly user: CoreMemoryDocumentView;
  readonly teams: readonly CoreMemoryDocumentView[];
  readonly tenant: CoreMemoryDocumentView;
}

/** Legacy service.UpdateCoreMemoryRequest. */
export interface UpdateCoreMemoryInput {
  readonly actor: CoreMemoryActor;
  readonly collaborationId: string;
  readonly entityType: CoreMemoryEntityType;
  readonly entityId: string;
  readonly section: CoreMemorySection;
  readonly text: string;
  readonly expectedRevision: number;
}

/** Legacy service.UpdateSelfCoreMemoryRequest. */
export interface UpdateSelfCoreMemoryInput {
  readonly actor: CoreMemoryActor;
  readonly section: CoreMemorySection;
  readonly text: string;
  readonly expectedRevision: number;
}

export interface CoreMemoryServiceOptions {
  readonly collaborations: CoreMemoryCollaborationAccess;
  readonly memory: CoreMemoryCollaborationMemoryStore;
  readonly identities: CoreMemoryIdentityStore;
  readonly agents: CoreMemoryAgentStore;
  readonly guide: CoreMemoryGuide;
  readonly now?: () => Date;
}

const runeLength = (value: string): number => [...value].length;

function appendUniqueString(values: string[], value: string): string[] {
  const trimmed = value.trim();
  if (trimmed === '' || values.includes(trimmed)) return values;
  return [...values, trimmed];
}

/** Legacy coreMemoryLayerLabel. */
export function coreMemoryLayerLabel(layer: string): string {
  switch (layer) {
    case 'tenant':
      return '全局记忆';
    case 'team':
      return '团队记忆';
    case 'user':
      return '协作用户记忆';
    case 'agent':
      return '智能体记忆';
    case 'collaboration':
      return '协作记忆';
    default:
      return '记忆';
  }
}

/** Legacy findCoreMemoryDocument. */
function findCoreMemoryDocument(
  documents: readonly CoreMemoryDocumentView[],
  entityType: string,
  entityId: string
): CoreMemoryDocumentView | null {
  return (
    documents.find(
      (view) => view.document.entityType === entityType && view.document.entityId === entityId
    ) ?? null
  );
}

/** Legacy coreMemoryContributions. */
function coreMemoryContributions(
  documents: readonly CoreMemoryDocumentView[]
): CoreMemoryContribution[] {
  const layers: {
    layer: CoreMemoryEntityType;
    label: string;
    characters: number;
    percent: number;
  }[] = [
    { layer: 'tenant', label: '全局', characters: 0, percent: 0 },
    { layer: 'team', label: '团队', characters: 0, percent: 0 },
    { layer: 'user', label: '协作用户', characters: 0, percent: 0 },
    { layer: 'agent', label: '智能体', characters: 0, percent: 0 },
    { layer: 'collaboration', label: '协作记忆', characters: 0, percent: 0 }
  ];
  let total = 0;
  for (const view of documents) {
    let characters = runeLength(view.document.memory.text.trim());
    if (view.canViewPrivate) characters += runeLength(view.document.memory.private.trim());
    const bucket = layers.find((layer) => layer.layer === view.layer);
    if (!bucket) continue;
    bucket.characters += characters;
    total += characters;
  }
  if (total > 0) {
    for (const bucket of layers) {
      bucket.percent = Math.floor((bucket.characters * 100 + Math.floor(total / 2)) / total);
    }
  }
  return layers;
}

/** Legacy appendCoreMemoryContext. */
class ContextBuilder {
  private parts: string[] = [];
  private runes = 0;

  append(remaining: number, value: string): number {
    if (remaining <= 0) return 0;
    const prefixed = this.runes > 0 ? '\n\n' + value : value;
    const runes = [...prefixed];
    const taken = runes.length > remaining ? runes.slice(0, remaining) : runes;
    this.parts.push(taken.join(''));
    this.runes += taken.length;
    return remaining - taken.length;
  }

  result(): string {
    return this.parts.join('').trim();
  }
}

function selfCoreMemoryDocumentView(document: CoreMemoryDocument): CoreMemoryDocumentView {
  return {
    document,
    layer: 'user',
    canEditText: true,
    canViewPrivate: true,
    canEditPrivate: true,
    privateAvailableToAgents: false
  };
}

function coreMemoryShutDown(): MemoryError {
  return new MemoryError('core_memory_unavailable', 'Core memory service has been shut down.');
}

/** Legacy service.CoreMemoryService port. */
export class CoreMemoryService {
  private readonly collaborations: CoreMemoryCollaborationAccess;
  private readonly memory: CoreMemoryCollaborationMemoryStore;
  private readonly identities: CoreMemoryIdentityStore;
  private readonly agents: CoreMemoryAgentStore;
  private readonly guide: CoreMemoryGuide;
  private readonly now: () => Date;
  private readonly gate = new CallGate();

  constructor(options: CoreMemoryServiceOptions) {
    if (
      !options.collaborations ||
      !options.memory ||
      !options.identities ||
      !options.agents ||
      !options.guide?.valid()
    ) {
      throw new MemoryError('core_memory_unavailable', 'Core memory is unavailable.');
    }
    this.collaborations = options.collaborations;
    this.memory = options.memory;
    this.identities = options.identities;
    this.agents = options.agents;
    this.guide = options.guide;
    this.now = options.now ?? (() => new Date());
  }

  /** Stop accepting work. Calls already admitted still converge; drain() waits for them. */
  close(): void {
    this.gate.close();
  }

  drain(): Promise<void> {
    return this.gate.drain();
  }

  get closed(): boolean {
    return this.gate.closed;
  }

  private admit<T>(work: () => Promise<T>): Promise<T> {
    return this.gate.run(coreMemoryShutDown, work);
  }

  /** Legacy CoreMemoryService.SelfMemory. */
  selfMemory(actor: CoreMemoryActor): Promise<SelfCoreMemorySnapshot> {
    return this.admit(async () => this.readSelfMemory(actor));
  }

  private async readSelfMemory(actor: CoreMemoryActor): Promise<SelfCoreMemorySnapshot> {
    const tenantId = actor.tenantId.trim();
    const userId = actor.userId.trim();
    if (tenantId === '' || userId === '') {
      throw new MemoryError('core_memory_self_invalid', 'Self core memory is invalid.');
    }
    const snapshot = await this.identities.snapshot(tenantId, userId, [userId]);
    const teams = snapshot.teams.map((document) => ({
      document,
      layer: 'team' as const,
      canEditText: false,
      canViewPrivate: false,
      canEditPrivate: false,
      privateAvailableToAgents: false
    }));
    for (const document of snapshot.users) {
      if (document.entityType === 'user' && document.entityId === userId) {
        return {
          user: selfCoreMemoryDocumentView(document),
          teams,
          tenant: {
            document: snapshot.tenant,
            layer: 'tenant',
            canEditText: false,
            canViewPrivate: false,
            canEditPrivate: false,
            privateAvailableToAgents: false
          }
        };
      }
    }
    throw new MemoryError('core_memory_self_not_found', 'Self core memory was not found.');
  }

  /** Legacy CoreMemoryService.UpdateSelfMemory. */
  updateSelfMemory(input: UpdateSelfCoreMemoryInput): Promise<CoreMemoryDocumentView> {
    return this.admit(async () => this.writeSelfMemory(input));
  }

  private async writeSelfMemory(input: UpdateSelfCoreMemoryInput): Promise<CoreMemoryDocumentView> {
    const update: CoreMemoryUpdateRequest = {
      tenantId: input.actor.tenantId.trim(),
      entityType: 'user',
      entityId: input.actor.userId.trim(),
      section: input.section,
      text: input.text,
      expectedRevision: input.expectedRevision,
      updatedBy: input.actor.userId.trim(),
      updatedAt: this.now()
    };
    if (
      update.tenantId === '' ||
      update.entityId === '' ||
      (update.section !== 'text' && update.section !== 'private') ||
      update.expectedRevision < 1 ||
      runeLength(update.text) > CORE_MEMORY_MAX_TEXT_RUNES
    ) {
      throw new MemoryError('core_memory_update_invalid', 'Core memory update is invalid.');
    }
    const document = await this.identities.update(update);
    return selfCoreMemoryDocumentView(document);
  }

  /** Legacy CoreMemoryService.Snapshot (collaboration-scoped). */
  snapshot(
    actor: CoreMemoryActor,
    collaborationId: string,
    requestedAgentIds: readonly string[] = []
  ): Promise<CollaborationCoreMemorySnapshot> {
    return this.admit(async () => this.readSnapshot(actor, collaborationId, requestedAgentIds));
  }

  private async readSnapshot(
    actor: CoreMemoryActor,
    collaborationId: string,
    requestedAgentIds: readonly string[] = []
  ): Promise<CollaborationCoreMemorySnapshot> {
    const tenantId = actor.tenantId.trim();
    const userId = actor.userId.trim();
    const trimmedCollaborationId = collaborationId.trim();
    if (tenantId === '' || userId === '' || trimmedCollaborationId === '') {
      throw new MemoryError('core_memory_unavailable', 'Core memory is unavailable.');
    }
    const scopedActor: CoreMemoryActor = { tenantId, userId };
    await this.collaborations.requireMembership(scopedActor, trimmedCollaborationId);
    const collaborators = await this.collaborations.listCollaborators(
      scopedActor,
      trimmedCollaborationId
    );
    let humanIds: string[] = [];
    let agentPrincipalIds = [...requestedAgentIds];
    let actingRole = '';
    for (const collaborator of collaborators) {
      if (collaborator.status !== 'active') continue;
      if (collaborator.principalType === 'human') {
        humanIds = appendUniqueString(humanIds, collaborator.principalId);
        if (collaborator.principalId === userId) actingRole = collaborator.role;
      } else if (collaborator.principalType === 'agent') {
        agentPrincipalIds = appendUniqueString(agentPrincipalIds, collaborator.principalId);
      }
    }
    const privateAvailableToAgents = humanIds.length === 1 && humanIds[0] === userId;
    const identitySnapshot = await this.identities.snapshot(tenantId, userId, humanIds);
    const agentDocuments = await this.agents.snapshot(tenantId, agentPrincipalIds);
    const collaborationDocument = await this.memory.getCollaborationMemory(
      scopedActor,
      trimmedCollaborationId
    );
    const documents: CoreMemoryDocumentView[] = [];
    documents.push({
      document: identitySnapshot.tenant,
      layer: 'tenant',
      canEditText: false,
      canViewPrivate: false,
      canEditPrivate: false,
      privateAvailableToAgents: false
    });
    for (const document of identitySnapshot.teams) {
      documents.push({
        document,
        layer: 'team',
        canEditText: false,
        canViewPrivate: false,
        canEditPrivate: false,
        privateAvailableToAgents: false
      });
    }
    for (const document of identitySnapshot.users) {
      if (document.entityId === userId) {
        documents.push({
          document,
          layer: 'user',
          canEditText: actingRole !== '',
          canViewPrivate: true,
          canEditPrivate: true,
          privateAvailableToAgents
        });
      } else {
        // Private sections of other members never leave the service layer.
        documents.push({
          document: { ...document, memory: { ...document.memory, private: '' } },
          layer: 'user',
          canEditText: false,
          canViewPrivate: false,
          canEditPrivate: false,
          privateAvailableToAgents: false
        });
      }
    }
    for (const document of agentDocuments) {
      documents.push({
        document,
        layer: 'agent',
        canEditText: false,
        canViewPrivate: false,
        canEditPrivate: false,
        privateAvailableToAgents: false
      });
    }
    documents.push({
      document: collaborationDocument,
      layer: 'collaboration',
      canEditText:
        actingRole === 'owner' || actingRole === 'coordinator' || actingRole === 'contributor',
      canViewPrivate: false,
      canEditPrivate: false,
      privateAvailableToAgents: false
    });
    return {
      collaborationId: trimmedCollaborationId,
      documents,
      contributions: coreMemoryContributions(documents),
      privateMemoryAvailableToAgents: privateAvailableToAgents
    };
  }

  /** Legacy CoreMemoryService.Update. */
  update(input: UpdateCoreMemoryInput): Promise<CoreMemoryDocumentView> {
    return this.admit(async () => {
      const { current, request } = await this.coreMemoryForWrite(input);
      return this.updateCoreMemory(request, current);
    });
  }

  /**
   * Legacy CoreMemoryService.Write: initializes one empty section; unlike
   * Update, the creation-shaped operation cannot replace an existing value.
   */
  write(input: UpdateCoreMemoryInput): Promise<CoreMemoryDocumentView> {
    return this.admit(async () => this.writeSection(input));
  }

  private async writeSection(input: UpdateCoreMemoryInput): Promise<CoreMemoryDocumentView> {
    if (input.text.trim() === '') {
      throw new MemoryError('core_memory_write_empty', 'Core memory write content is required.');
    }
    const { current, request } = await this.coreMemoryForWrite(input);
    const currentText =
      request.section === 'private'
        ? current.document.memory.private
        : current.document.memory.text;
    if (currentText.trim() !== '') {
      throw new MemoryError(
        'core_memory_already_initialized',
        'Core memory already has content; use update with its current revision.'
      );
    }
    return this.updateCoreMemory(request, current);
  }

  /** Legacy coreMemoryForWrite. */
  private async coreMemoryForWrite(
    input: UpdateCoreMemoryInput
  ): Promise<{ current: CoreMemoryDocumentView; request: UpdateCoreMemoryInput }> {
    const request: UpdateCoreMemoryInput = {
      ...input,
      collaborationId: input.collaborationId.trim(),
      entityType: input.entityType,
      entityId: input.entityId.trim(),
      section: input.section
    };
    if (
      request.collaborationId === '' ||
      request.entityId === '' ||
      (request.section !== 'text' && request.section !== 'private') ||
      request.expectedRevision < 1 ||
      runeLength(request.text) > CORE_MEMORY_MAX_TEXT_RUNES
    ) {
      throw new MemoryError('core_memory_update_invalid', 'Core memory update is invalid.');
    }
    const snapshot = await this.readSnapshot(input.actor, request.collaborationId);
    const current = findCoreMemoryDocument(
      snapshot.documents,
      request.entityType,
      request.entityId
    );
    if (!current) {
      throw new MemoryError('core_memory_not_found', 'Core memory document was not found.');
    }
    const allowed = request.section === 'text' ? current.canEditText : current.canEditPrivate;
    if (!allowed) {
      throw new MemoryError(
        'core_memory_edit_forbidden',
        'Core memory cannot be edited by this collaborator.'
      );
    }
    return { current, request };
  }

  /** Legacy updateCoreMemory. */
  private async updateCoreMemory(
    request: UpdateCoreMemoryInput,
    current: CoreMemoryDocumentView
  ): Promise<CoreMemoryDocumentView> {
    const update: CoreMemoryUpdateRequest = {
      tenantId: request.actor.tenantId,
      entityType: request.entityType,
      entityId: request.entityId,
      section: request.section,
      text: request.text,
      expectedRevision: request.expectedRevision,
      updatedBy: request.actor.userId,
      updatedAt: this.now()
    };
    let updated: CoreMemoryDocument;
    switch (request.entityType) {
      case 'tenant':
      case 'team':
      case 'user':
        updated = await this.identities.update(update);
        break;
      case 'agent':
        updated = await this.agents.update(update);
        break;
      case 'collaboration':
        updated = await this.memory.updateCollaborationMemory(request.actor, update);
        break;
      default:
        throw new MemoryError('core_memory_target_invalid', 'Core memory target is invalid.');
    }
    return { ...current, document: updated };
  }

  /** Legacy CoreMemoryService.RecallCoreMemory. */
  recallCoreMemory(
    actor: CoreMemoryActor,
    collaborationId: string,
    requestedAgentIds: readonly string[] = []
  ): Promise<string> {
    return this.admit(async () => this.composeRecall(actor, collaborationId, requestedAgentIds));
  }

  private async composeRecall(
    actor: CoreMemoryActor,
    collaborationId: string,
    requestedAgentIds: readonly string[] = []
  ): Promise<string> {
    const snapshot = await this.readSnapshot(actor, collaborationId, requestedAgentIds);
    const sections: string[] = [];
    let referencePaths: string[] = [];
    for (const item of snapshot.documents) {
      const text = item.document.memory.text.trim();
      if (text !== '') {
        const referencePath = coreMemoryReferencePath(item.layer, 'text');
        if (referencePath !== null)
          referencePaths = appendUniqueString(referencePaths, referencePath);
        sections.push(`[${coreMemoryLayerLabel(item.layer)} · ${item.document.label}]\n${text}`);
      }
      if (item.privateAvailableToAgents) {
        const privateText = item.document.memory.private.trim();
        if (privateText !== '') {
          referencePaths = appendUniqueString(referencePaths, CORE_MEMORY_REFERENCE_USER_PRIVATE);
          sections.push(`[用户私有 · ${item.document.label}]\n${privateText}`);
        }
      }
    }
    if (sections.length === 0) return '';
    const guideContext = this.guide.compose(...referencePaths);
    const builder = new ContextBuilder();
    let remaining = builder.append(MAX_CORE_MEMORY_CONTEXT_RUNES, guideContext);
    for (const section of sections) {
      remaining = builder.append(remaining, section);
      if (remaining === 0) break;
    }
    return builder.result();
  }
}
