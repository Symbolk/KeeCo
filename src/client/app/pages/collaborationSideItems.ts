import type {
  AgentAttachmentView,
  CollaborationRunActivityView,
  CollaborationRunView
} from '@keeco/shared/api';
import type { ComposerMessageReference } from './agentComposerContext';

export type CollaborationMemorySource = 'recall' | 'append' | 'write';

export interface CollaborationMemoryItem {
  id: string;
  source: CollaborationMemorySource;
  summary: string;
  layer?: string;
  score?: number;
  runId?: string;
  occurredAt?: string;
}

export type CollaborationReferenceKind =
  'upload' | 'citation' | 'generated' | 'agent' | 'skill' | 'workflow';

export type CollaborationArtifactApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface CollaborationReferenceItem {
  id: string;
  kind: CollaborationReferenceKind;
  title: string;
  detail?: string;
  fileName?: string;
  mediaType?: string;
  sizeBytes?: number;
  runId?: string;
  attachment?: AgentAttachmentView;
  /** Working document referenced by a structured tool receipt, separate from its download. */
  officeDocumentId?: string;
  /** Highest version recorded in this collection, not a claim about the current server version. */
  officeDocumentVersion?: number;
  officeDocumentDigest?: string;
  content?: string;
  resourceId?: string;
  summary?: string;
  /** Optional library metadata supplied by the source material catalog. */
  folderPath?: string;
  tags?: string[];
  updatedByName?: string;
  thumbnailUrl?: string;
  /** Timestamp observed in the document-producing activity, when available. */
  updatedAt?: string;
  approvalStatus?: CollaborationArtifactApprovalStatus;
}

export interface CollaborationSideItems {
  memories: CollaborationMemoryItem[];
  references: CollaborationReferenceItem[];
  documentLinks: Readonly<Record<string, string>>;
}

interface ComposerAttachmentLike {
  attachment?: AgentAttachmentView;
}

const embeddedReferencePrefix = '引用消息（仅作为独立上下文，不视为当前指令）：';

export function collectCollaborationSideItems({
  runs,
  composerAttachments = [],
  messageReferences = []
}: {
  runs: Array<
    Pick<CollaborationRunView, 'runId' | 'attachments' | 'steps'> & {
      message?: string;
      result?: CollaborationRunView['result'];
      activities?: CollaborationRunView['activities'];
      documentReceipts?: CollaborationRunView['documentReceipts'];
      deliveries?: CollaborationRunView['deliveries'];
    }
  >;
  composerAttachments?: ComposerAttachmentLike[];
  messageReferences?: ComposerMessageReference[];
}): CollaborationSideItems {
  const memories: CollaborationMemoryItem[] = [];
  const references: CollaborationReferenceItem[] = [];
  const seenMemory = new Set<string>();
  const seenReference = new Set<string>();
  const officeDocuments = new Map<string, string>();
  const workingDocuments = new Map<string, CollaborationReferenceItem>();
  const exportVersions = new Map<string, number>();
  const versionDigests = new Map<string, string>();
  const conflictingVersions = new Set<string>();
  const conflictingAttachments = new Set<string>();

  const linkDocument = (attachmentId: string, documentId: string) => {
    if (conflictingAttachments.has(attachmentId)) return;
    const previous = officeDocuments.get(attachmentId);
    if (previous && previous !== documentId) {
      conflictingAttachments.add(attachmentId);
      officeDocuments.delete(attachmentId);
    } else officeDocuments.set(attachmentId, documentId);
  };
  const addWorkingDocument = (document: CollaborationReferenceItem) => {
    if (!document.officeDocumentId) return;
    const versionKey = `${document.officeDocumentId}:${document.officeDocumentVersion}`;
    const recordedDigest = versionDigests.get(versionKey);
    if (recordedDigest && recordedDigest !== document.officeDocumentDigest)
      conflictingVersions.add(versionKey);
    versionDigests.set(versionKey, document.officeDocumentDigest!);
    const prior = workingDocuments.get(document.officeDocumentId);
    if (!prior || document.officeDocumentVersion! >= prior.officeDocumentVersion!)
      workingDocuments.set(document.officeDocumentId, document);
  };

  const addMemory = (item: CollaborationMemoryItem) => {
    if (seenMemory.has(item.id)) return;
    seenMemory.add(item.id);
    memories.push(item);
  };
  const addReference = (item: CollaborationReferenceItem) => {
    if (seenReference.has(item.id)) return;
    seenReference.add(item.id);
    references.push(item);
  };

  for (const run of runs) {
    const activities = latestActivityRevisions([...(run.activities ?? []), ...runActivities(run)]);
    for (const activity of activities) {
      // Complete document evidence in new snapshots survives trace compaction.
      // Hot activities are only the historical-server fallback.
      if (run.documentReceipts !== undefined) continue;
      if (activity.kind !== 'tool' || activity.status !== 'succeeded') continue;
      const envelope = asRecord(activity.output);
      const receipt = envelope.truncated === true ? asRecord(envelope.receipt) : envelope;
      const attachmentId = stringValue(receipt.attachmentId);
      const documentId = stringValue(receipt.documentId);
      if (
        attachmentId &&
        documentId &&
        documentId.length <= 128 &&
        ['docx', 'pptx', 'xlsx', 'pdf'].includes(String(receipt.format))
      ) {
        linkDocument(attachmentId, documentId);
        if (Number.isSafeInteger(receipt.version) && Number(receipt.version) > 0)
          exportVersions.set(attachmentId, Number(receipt.version));
      }
      const document = workingDocumentFromActivity(activity, run.runId);
      if (document) addWorkingDocument(document);
    }
    for (const attachment of run.attachments ?? []) {
      addReference(referenceFromAttachment(attachment, 'upload', run.runId));
    }
    if (run.message) {
      for (const reference of extractEmbeddedMessageReferences(run.message)) {
        addReference(referenceFromCitation(reference, run.runId));
      }
    }
    // Host-owned tools live on the run, not inside a delegated agent step.
    // Terminal attachment receipts also survive activity-window compaction.
    collectActivityReferences(
      { kind: 'artifact', status: 'succeeded', subject: '主持人交付', output: run.result },
      run.runId,
      addReference
    );
    for (const delivery of run.deliveries ?? []) {
      if (!run.steps.some((step) => step.id === delivery.stepId && step.status === 'succeeded'))
        continue;
      for (const attachment of delivery.attachments ?? []) {
        addReference({
          ...referenceFromAttachment(attachment, 'generated', run.runId),
          detail: `${delivery.agentName || '智能体'}的产出`
        });
      }
      collectActivityReferences(
        {
          kind: 'artifact',
          status: 'succeeded',
          subject: delivery.agentName,
          output: delivery.output
        },
        run.runId,
        addReference
      );
    }
    for (const activity of activities) {
      if (activity.status === 'succeeded')
        collectActivityReferences(activity, run.runId, addReference);
      collectActivityMemories(activity, run.runId, addMemory);
    }
    for (const receipt of Array.isArray(run.documentReceipts) ? run.documentReceipts : []) {
      const document = workingDocumentFromReceipt(asRecord(receipt), run.runId);
      const activity = activities.find((item) => item.activityId === receipt.activityId);
      if (document && activity) document.updatedAt = activity.completedAt || activity.startedAt;
      if (!document) continue;
      addWorkingDocument(document);
      if (!receipt.attachmentId || !/^[A-Za-z0-9_-]{1,128}$/.test(receipt.attachmentId)) continue;
      linkDocument(receipt.attachmentId, receipt.documentId);
      exportVersions.set(receipt.attachmentId, receipt.version);
      const candidate = fileCandidate({ ...receipt, mediaType: document.mediaType });
      const attachment = candidate && attachmentFromCandidate(candidate);
      if (attachment) addReference(referenceFromAttachment(attachment, 'generated', run.runId));
    }
  }

  for (const item of composerAttachments) {
    if (item.attachment) {
      addReference(referenceFromAttachment(item.attachment, 'upload'));
    }
  }
  for (const reference of messageReferences) {
    addReference(referenceFromCitation(reference));
  }

  for (const [id, document] of workingDocuments) {
    if (conflictingVersions.has(`${id}:${document.officeDocumentVersion}`))
      workingDocuments.delete(id);
  }
  const linkedReferences: CollaborationReferenceItem[] = [];
  for (const item of references) {
    const documentId = item.attachment && officeDocuments.get(item.attachment.id);
    const document = documentId && workingDocuments.get(documentId);
    if (document && item.attachment) {
      // Only the matching immutable export can download this recorded version.
      // Older exports remain in their original messages; they do not duplicate
      // or replace the working document in the collaboration's catalog.
      if (exportVersions.get(item.attachment.id) === document.officeDocumentVersion) {
        document.attachment = item.attachment;
        document.sizeBytes = item.sizeBytes;
      }
      continue;
    }
    linkedReferences.push(documentId ? { ...item, officeDocumentId: documentId } : item);
  }
  return {
    memories,
    references: [...linkedReferences, ...workingDocuments.values()],
    documentLinks: Object.fromEntries(officeDocuments)
  };
}

const officeDocumentMediaTypes: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf'
};

/** Recognizes the structured working-document receipt exposed by tools. This
 * reference grants no authority: opening reads the authenticated Office API.
 * Do not infer it from prose or an operation's display name. */
function workingDocumentFromActivity(
  activity: CollaborationRunActivityView,
  runId?: string
): CollaborationReferenceItem | undefined {
  if (activity.kind !== 'tool' || activity.status !== 'succeeded' || !activity.operation?.trim())
    return;
  const envelope = asRecord(activity.output);
  const receipt = envelope.truncated === true ? asRecord(envelope.receipt) : envelope;
  const document = workingDocumentFromReceipt(receipt, runId);
  return document
    ? { ...document, updatedAt: activity.completedAt || activity.startedAt }
    : undefined;
}

function workingDocumentFromReceipt(
  receipt: Record<string, unknown>,
  runId?: string
): CollaborationReferenceItem | undefined {
  const documentId = stringValue(receipt.documentId);
  const format = stringValue(receipt.format);
  const digest = stringValue(receipt.digest);
  const version = receipt.version;
  if (
    !documentId ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(documentId) ||
    !format ||
    !Object.hasOwn(officeDocumentMediaTypes, format) ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    !digest ||
    !/^(?:sha256:)?[a-f0-9]{64}$/i.test(digest)
  )
    return;
  const name =
    stringValue(receipt.name) ??
    stringValue(asRecord(receipt.result).title) ??
    stringValue(asRecord(receipt.generationRef).title) ??
    '未命名文档';
  const title = name.toLowerCase().endsWith(`.${format}`) ? name : `${name}.${format}`;
  return {
    id: `document:${documentId}`,
    kind: 'generated',
    title,
    detail: `已记录 v${version}`,
    mediaType: officeDocumentMediaTypes[format],
    officeDocumentId: documentId,
    officeDocumentVersion: version,
    officeDocumentDigest: `sha256:${digest.replace(/^sha256:/i, '').toLowerCase()}`,
    runId
  };
}

function latestActivityRevisions(activities: CollaborationRunActivityView[]) {
  const latest = new Map<string, CollaborationRunActivityView>();
  for (const [index, activity] of activities.entries()) {
    const key = activity.activityId || `anonymous:${index}`;
    const prior = latest.get(key);
    if (!prior || (activity.revision ?? 0) >= (prior.revision ?? 0)) latest.set(key, activity);
  }
  return [...latest.values()];
}

export function extractEmbeddedMessageReferences(content: string): ComposerMessageReference[] {
  const start = content.indexOf(embeddedReferencePrefix);
  if (start < 0) return [];
  const jsonStart = content.indexOf('[', start + embeddedReferencePrefix.length);
  const jsonEnd = content.indexOf('\n\n当前请求：', jsonStart);
  if (jsonStart < 0) return [];
  const raw = content.slice(jsonStart, jsonEnd < 0 ? undefined : jsonEnd);
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      if (!isRecord(item) || typeof item.id !== 'string' || typeof item.content !== 'string') {
        return [];
      }
      // Original embedded references are immutable history; normalize only
      // the display identity, without changing their stored text.
      const role = item.role === 'agent' || item.role === 'assistant' ? 'agent' : 'user';
      return [
        {
          id: item.id,
          role,
          author:
            typeof item.author === 'string' && item.author.trim()
              ? item.author
              : role === 'agent'
                ? '智能体'
                : '你',
          content: item.content
        }
      ];
    });
  } catch {
    return [];
  }
}

function runActivities(run: Pick<CollaborationRunView, 'steps'>): CollaborationRunActivityView[] {
  return (run.steps ?? []).flatMap(
    (step) => step.agentLoop?.turns.flatMap((turn) => turn.steps) ?? []
  );
}

function collectActivityMemories(
  activity: CollaborationRunActivityView,
  runId: string | undefined,
  add: (item: CollaborationMemoryItem) => void
) {
  const output = asRecord(activity.output);
  const blocks = Array.isArray(output.blocks) ? output.blocks : [];
  if (blocks.length) {
    for (const [index, block] of blocks.entries()) {
      const record = asRecord(block);
      const summary = stringValue(record.summary) ?? stringValue(record.content);
      if (!summary) continue;
      add({
        id:
          stringValue(record.memory_id) ??
          stringValue(record.memoryId) ??
          `${runId ?? 'run'}:${activity.operation ?? 'recall'}:${index}`,
        source: 'recall',
        summary,
        layer: stringValue(record.layer),
        score: numberValue(record.score),
        runId,
        occurredAt: activity.completedAt ?? activity.startedAt
      });
    }
    return;
  }
  if (!isMemoryActivity(activity)) return;
  const summary =
    stringValue(output.content) ??
    stringValue(output.summary) ??
    activity.operation ??
    activity.subject;
  if (!summary) return;
  add({
    id: `${runId ?? 'run'}:${activity.operation ?? activity.subject ?? 'memory'}:${activity.startedAt ?? summary}`,
    source: memorySource(activity, output),
    summary,
    runId,
    occurredAt: activity.completedAt ?? activity.startedAt
  });
}

function collectActivityReferences(
  activity: CollaborationRunActivityView,
  runId: string | undefined,
  add: (item: CollaborationReferenceItem) => void
) {
  const envelope = asRecord(activity.output);
  const output = envelope.truncated === true ? envelope.receipt : activity.output;
  if (workingDocumentFromActivity(activity, runId) && !stringValue(asRecord(output).attachmentId))
    return;
  const candidates = fileCandidates(output);
  candidates.forEach((candidate, index) => {
    const title = candidate.name ?? candidate.path;
    if (!title) return;
    const attachment = attachmentFromCandidate(candidate);
    add({
      id:
        candidate.id ??
        `${runId ?? 'run'}:${activity.operation ?? activity.kind}:${title}:${index}`,
      kind: 'generated',
      title,
      detail: [activity.subject, activity.operation].filter(Boolean).join(' · ') || '执行过程产生',
      mediaType: candidate.mediaType,
      sizeBytes: candidate.sizeBytes,
      runId,
      attachment,
      content: candidate.content ?? candidate.preview
    });
  });
  resourceCandidates(output).forEach((candidate, index) => {
    add({
      id:
        candidate.id ??
        `${runId ?? 'run'}:${activity.operation ?? activity.kind}:${candidate.kind}:${candidate.title}:${index}`,
      kind: candidate.kind,
      title: candidate.title,
      detail: [activity.subject, activity.operation].filter(Boolean).join(' · ') || '执行过程产生',
      runId,
      resourceId: candidate.resourceId,
      summary: candidate.summary,
      content: candidate.content,
      approvalStatus: candidate.approvalStatus
    });
  });
}

function referenceFromAttachment(
  attachment: AgentAttachmentView,
  kind: CollaborationReferenceKind,
  runId?: string
): CollaborationReferenceItem {
  const content =
    attachment.status === 'partial' && attachment.extractedCharacters === 0
      ? undefined
      : (attachment.preview ?? attachment.content);
  return {
    id: attachment.id,
    kind,
    title: attachment.name,
    detail: kind === 'upload' ? '用户上传' : '执行过程产生',
    mediaType: attachment.mediaType,
    sizeBytes: attachment.sizeBytes,
    runId,
    attachment,
    content
  };
}

function referenceFromCitation(
  reference: ComposerMessageReference,
  runId?: string
): CollaborationReferenceItem {
  return {
    id: `citation:${reference.id}`,
    kind: 'citation',
    title: `${reference.author}的消息`,
    detail: '请求引用',
    runId,
    content: reference.content
  };
}

function isMemoryActivity(activity: CollaborationRunActivityView): boolean {
  const haystack = `${activity.subject ?? ''} ${activity.operation ?? ''}`.toLocaleLowerCase();
  return haystack.includes('memory') || haystack.includes('recall') || haystack.includes('append');
}

function memorySource(
  activity: CollaborationRunActivityView,
  output: Record<string, unknown>
): CollaborationMemorySource {
  const haystack =
    `${activity.operation ?? ''} ${stringValue(output.role) ?? ''}`.toLocaleLowerCase();
  if (haystack.includes('append') || haystack.includes('write')) return 'append';
  if (haystack.includes('recall') || haystack.includes('read')) return 'recall';
  return 'write';
}

interface FileCandidate {
  id?: string;
  attachmentId?: string;
  name?: string;
  path?: string;
  mediaType?: string;
  sizeBytes?: number;
  content?: string;
  preview?: string;
}

function fileCandidates(value: unknown): FileCandidate[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => fileCandidates(item));
  }
  const record = asRecord(value);
  const nested = [
    ...(Array.isArray(record.files) ? record.files : []),
    ...(Array.isArray(record.attachments) ? record.attachments : []),
    ...(Array.isArray(record.assets) ? record.assets : [])
  ];
  const items = nested.flatMap((item) => fileCandidates(item));
  const self = fileCandidate(record);
  return self ? [self, ...items] : items;
}

function fileCandidate(record: Record<string, unknown>): FileCandidate | undefined {
  if (resourceKindOf(record)) return undefined;
  const name = stringValue(record.name) ?? stringValue(record.filename) ?? stringValue(record.path);
  const mediaType =
    stringValue(record.mediaType) ??
    stringValue(record.mimeType) ??
    stringValue(record.contentType);
  const sizeBytes =
    numberValue(record.sizeBytes) ?? numberValue(record.bytes) ?? numberValue(record.size);
  const content = stringValue(record.content) ?? stringValue(record.preview);
  if (!name) return undefined;
  if (
    !mediaType &&
    sizeBytes === undefined &&
    !content &&
    !stringValue(record.contentDigest) &&
    !stringValue(record.attachmentId)
  ) {
    return undefined;
  }
  return {
    id: stringValue(record.id) ?? stringValue(record.attachmentId),
    attachmentId: stringValue(record.attachmentId),
    name: stringValue(record.name) ?? stringValue(record.filename),
    path: stringValue(record.path),
    mediaType,
    sizeBytes,
    content,
    preview: stringValue(record.preview)
  };
}

interface ResourceCandidate {
  id?: string;
  kind: Extract<CollaborationReferenceKind, 'agent' | 'skill' | 'workflow'>;
  title: string;
  resourceId?: string;
  summary?: string;
  content?: string;
  approvalStatus?: CollaborationArtifactApprovalStatus;
}

function resourceCandidates(value: unknown): ResourceCandidate[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => resourceCandidates(item));
  }
  const record = asRecord(value);
  if (!Object.keys(record).length) return [];

  const nested = [
    ...(Array.isArray(record.resources) ? record.resources : []),
    ...(Array.isArray(record.artifacts) ? record.artifacts : []),
    ...(Array.isArray(record.products) ? record.products : []),
    ...(Array.isArray(record.created) ? record.created : []),
    ...(Array.isArray(record.proposals) ? record.proposals : [])
  ];
  const items = nested.flatMap((item) => resourceCandidates(item));
  for (const kind of ['agent', 'skill', 'workflow'] as const) {
    const child = asRecord(record[kind]);
    if (Object.keys(child).length) {
      items.push(...resourceCandidates({ ...child, kind: child.kind ?? kind }));
    }
  }
  const self = resourceCandidate(record);
  return self ? [self, ...items] : items;
}

function resourceCandidate(record: Record<string, unknown>): ResourceCandidate | undefined {
  const kind = resourceKindOf(record);
  if (!kind) return undefined;
  const title =
    stringValue(record.name) ?? stringValue(record.title) ?? stringValue(record.displayName);
  if (!title) return undefined;
  return {
    id: stringValue(record.id) ?? stringValue(record.resourceId),
    kind,
    title,
    resourceId: stringValue(record.resourceId) ?? stringValue(record.id),
    summary:
      stringValue(record.summary) ?? stringValue(record.description) ?? stringValue(record.detail),
    content:
      stringValue(record.spec) ??
      stringValue(record.manifest) ??
      stringValue(record.content) ??
      stringValue(record.preview),
    approvalStatus: approvalStatusOf(record)
  };
}

function resourceKindOf(
  record: Record<string, unknown>
): Extract<CollaborationReferenceKind, 'agent' | 'skill' | 'workflow'> | undefined {
  return (
    parseResourceKind(record.kind) ??
    parseResourceKind(record.type) ??
    parseResourceKind(record.resourceKind) ??
    parseResourceKind(record.assetKind)
  );
}

function parseResourceKind(
  value: unknown
): Extract<CollaborationReferenceKind, 'agent' | 'skill' | 'workflow'> | undefined {
  const raw = stringValue(value)?.toLocaleLowerCase();
  if (raw === 'agent' || raw === '智能体') return 'agent';
  if (raw === 'skill' || raw === '技能') return 'skill';
  if (raw === 'workflow' || raw === '工作流') return 'workflow';
  return undefined;
}

function approvalStatusOf(
  record: Record<string, unknown>
): CollaborationArtifactApprovalStatus | undefined {
  const raw = (
    stringValue(record.approvalStatus) ??
    stringValue(record.reviewStatus) ??
    stringValue(record.status)
  )?.toLocaleLowerCase();
  if (raw === 'approved' || raw === 'confirmed' || raw === 'accepted') return 'approved';
  if (raw === 'rejected' || raw === 'declined' || raw === 'denied') return 'rejected';
  if (raw === 'pending' || raw === 'review' || raw === 'proposed') return 'pending';
  if (record.approved === true) return 'approved';
  if (record.approved === false) return 'rejected';
  return undefined;
}

function attachmentFromCandidate(candidate: FileCandidate): AgentAttachmentView | undefined {
  if (
    !candidate.id ||
    !candidate.name ||
    (!candidate.attachmentId && (!candidate.mediaType || !candidate.sizeBytes))
  ) {
    return undefined;
  }
  return {
    id: candidate.id,
    name: candidate.name,
    mediaType: candidate.mediaType ?? 'application/octet-stream',
    sizeBytes: candidate.sizeBytes ?? 0,
    contentDigest: '',
    extractedCharacters: candidate.content?.length ?? 0,
    truncated: false,
    status: 'ready',
    preview: candidate.preview,
    content: candidate.content,
    createdAt: ''
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
