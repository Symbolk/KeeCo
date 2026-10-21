import {
  historyEvidenceDigest,
  historyContentDigest,
  renderHistoricalToolFact,
  isolatedHistoricalPairIndex
} from '@keeco/agent-runtime';
import type { AgentContextStrategy } from '@keeco/agent-context';
import type { RunStore, RunHistorySource, SessionToolEvidence } from '@keeco/agent-runtime';
import type { DocumentStore } from '@keeco/document';
import type { Pool } from 'pg';
import { isDeepStrictEqual } from 'node:util';
import { authorizeSessionOffice } from './collaboration-office.js';
import type { SessionEvidenceReader } from './session-evidence.js';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function officeReceipt(
  evidence: Pick<SessionToolEvidence, 'tool' | 'content' | 'arguments'>
) {
  if (evidence.tool !== 'session.office') return null;
  try {
    const body: unknown = JSON.parse(evidence.content);
    const invocation: unknown = JSON.parse(evidence.arguments);
    if (
      !record(body) ||
      body.outcome !== 'succeeded' ||
      !record(body.result) ||
      !record(invocation) ||
      !record(invocation.arguments)
    )
      return null;
    if ('isError' in body.result && body.result.isError !== false) return null;
    // Native Session traces persist the ledger result envelope. Retain that
    // envelope in projections; only the domain receipt inside value is interpreted.
    const resultWrapper =
      !('documentId' in body.result) && 'value' in body.result ? body.result : null;
    const result = resultWrapper ? resultWrapper.value : body.result;
    if (!record(result)) return null;
    if (
      typeof result.documentId !== 'string' ||
      !['create', 'inspect', 'transact', 'compose'].includes(String(invocation.operation)) ||
      (invocation.operation !== 'create' &&
        result.documentId !== invocation.arguments.documentId) ||
      !Number.isSafeInteger(result.version) ||
      Number(result.version) < 1 ||
      typeof result.digest !== 'string' ||
      !/^[a-f0-9]{64}$/.test(result.digest) ||
      'proposalId' in result ||
      'candidate' in result ||
      'reviewScopes' in result ||
      'status' in result
    )
      return null;
    return { body, result, invocation, resultWrapper };
  } catch {
    return null;
  }
}

function replaceOfficeResult(
  parsed: NonNullable<ReturnType<typeof officeReceipt>>,
  value: Record<string, unknown>
) {
  return parsed.resultWrapper ? { ...parsed.resultWrapper, value } : value;
}

/** First version supports owned, unscoped Document revisions only. */
export function officeEvidenceAuthorizer(
  pool: Pool | null,
  documents: Pick<DocumentStore, 'readRevisionMetadata' | 'readRevisionMetadataMany'>,
  authorize: (
    invocation: Parameters<typeof authorizeSessionOffice>[1]
  ) => ReturnType<typeof authorizeSessionOffice> = (invocation) => {
    if (!pool) throw new Error('office_history_authority_unavailable');
    return authorizeSessionOffice(pool, invocation);
  }
) {
  return async (
    run: RunHistorySource,
    evidence: readonly Pick<SessionToolEvidence, 'tool' | 'arguments' | 'content'>[]
  ): Promise<readonly (boolean | 'unsupported')[]> => {
    const principal = run.input.principal;
    if (
      principal?.subject.kind !== 'user' ||
      !run.binding?.tools.some((tool) => tool.capability === 'session.office')
    )
      return evidence.map(() => 'unsupported');
    const scopes = await authorize({
      runId: run.id,
      principal: {
        subjectKind: 'user',
        subjectId: principal.subject.id,
        tenantId: run.tenantId,
        workspaceId: run.workspaceId
      }
    });
    if (!scopes) return evidence.map(() => false);
    if (scopes.length > 0) return evidence.map(() => 'unsupported');
    const selected = evidence.map((entry) => officeReceipt(entry));
    const actor = { tenantId: run.tenantId, userId: principal.subject.id };
    const references = selected.flatMap((parsed) =>
      parsed
        ? [{ documentId: String(parsed.result.documentId), version: Number(parsed.result.version) }]
        : []
    );
    const metadata = documents.readRevisionMetadataMany
      ? await documents.readRevisionMetadataMany(actor, references)
      : await Promise.all(
          references.map((entry) =>
            documents.readRevisionMetadata(actor, entry.documentId, entry.version)
          )
        );
    if (metadata.length !== references.length)
      throw new Error('office_history_metadata_incomplete');
    let index = 0;
    const results = selected.map((parsed) => {
      if (!parsed) return 'unsupported' as const;
      const source = metadata[index++]!;
      return (
        source.actor.tenantId === actor.tenantId &&
        source.actor.userId === actor.userId &&
        source.documentId === parsed.result.documentId &&
        source.version === parsed.result.version &&
        source.digest === parsed.result.digest
      );
    });
    // Selection/membership may change while revision metadata is being read.
    const finalScopes = await authorize({
      runId: run.id,
      principal: {
        subjectKind: 'user',
        subjectId: principal.subject.id,
        tenantId: run.tenantId,
        workspaceId: run.workspaceId
      }
    });
    return finalScopes && finalScopes.length === 0 ? results : evidence.map(() => false);
  };
}

/** Omit only duplicate document views, retaining all other facts and exact call arguments. */
export function officeHistoryView(evidence: SessionToolEvidence): string | null {
  const parsed = officeReceipt(evidence);
  if (
    !parsed ||
    !['transact', 'compose'].includes(String(parsed.invocation.operation)) ||
    !record(parsed.result.metadata)
  )
    return null;
  const metadata = { ...parsed.result.metadata };
  const omitted: string[] = [];
  for (const key of ['inspect', 'text']) {
    if (
      (key === 'text' && typeof metadata[key] === 'string') ||
      (key === 'inspect' && record(metadata[key]))
    ) {
      delete metadata[key];
      omitted.push(`result.${parsed.resultWrapper ? 'value.' : ''}metadata.${key}`);
    }
  }
  if (!omitted.length) return null;
  const view = JSON.stringify({
    ...parsed.body,
    result: replaceOfficeResult(parsed, { ...parsed.result, metadata }),
    historicalEvidence: {
      version: 'office-history-v1',
      omitted,
      read: {
        tool: 'session.evidence.read',
        reference: evidence.reference,
        digest: evidence.digest
      },
      note: 'Historical committed revision, not current document state. Read this evidence for the exact original receipt; inspect the current document before editing.'
    }
  });
  return view.length < evidence.content.length ? view : null;
}

/** Historical reads retain their exact query, revision and coverage, not duplicate bodies. */
export function officeHistoryInspectionView(evidence: SessionToolEvidence): string | null {
  const parsed = officeReceipt(evidence);
  if (!parsed || parsed.invocation.operation !== 'inspect' || !record(parsed.result.metadata))
    return null;
  const metadata = { ...parsed.result.metadata };
  const prefix = `result.${parsed.resultWrapper ? 'value.' : ''}metadata`;
  const omitted: { path: string; jsonDigest: string; items?: number }[] = [];
  const omit = (object: Record<string, unknown>, field: string, path: string) => {
    const value = object[field];
    omitted.push({
      path,
      jsonDigest: historyContentDigest(JSON.stringify(value)),
      ...(Array.isArray(value) ? { items: value.length } : {})
    });
    delete object[field];
  };
  if (
    ['text', 'code', 'markdown', 'docx'].includes(String(parsed.result.format)) &&
    typeof metadata.text === 'string'
  )
    omit(metadata, 'text', `${prefix}.text`);
  if (
    parsed.result.format === 'pptx' &&
    metadata.protocolVersion === 'office.commands.v1' &&
    metadata.sourceDigest === parsed.result.digest &&
    Array.isArray(metadata.slides) &&
    metadata.slides.every(
      (slide) =>
        record(slide) &&
        typeof slide.slideId === 'string' &&
        slide.slideId.length > 0 &&
        Array.isArray(slide.elements) &&
        (slide.notes === undefined || typeof slide.notes === 'string')
    )
  )
    metadata.slides = metadata.slides.map((slide: Record<string, unknown>, index: number) => {
      const retained = { ...slide };
      omit(retained, 'elements', `${prefix}.slides[${index}].elements`);
      if (typeof retained.notes === 'string')
        omit(retained, 'notes', `${prefix}.slides[${index}].notes`);
      return retained;
    });
  if (!omitted.length) return null;
  const view = JSON.stringify({
    ...parsed.body,
    result: replaceOfficeResult(parsed, { ...parsed.result, metadata }),
    historicalEvidence: {
      version: 'office-history-v3',
      omitted,
      read: {
        tool: 'session.evidence.read',
        reference: evidence.reference,
        digest: evidence.digest
      },
      note: 'Historical inspection of the recorded revision and exact original query. Omitted fields are references, not inspected content supplied to this model. Coverage, partial/search markers and continuation fields remain authoritative; this does not prove the whole document was read. Read the original receipt for exact text or structure, and inspect the current document before editing.'
    }
  });
  return Buffer.byteLength(JSON.stringify(view)) <
    Buffer.byteLength(JSON.stringify(evidence.content))
    ? view
    : null;
}

/** A readback-linked historical fact. Omitted payloads are never presented as executed arguments. */
export function officeHistoryFact(evidence: SessionToolEvidence): string | null {
  const parsed = officeReceipt(evidence);
  if (
    !parsed ||
    Object.keys(parsed.invocation).some((key) => !['operation', 'arguments'].includes(key))
  )
    return null;
  const operation = parsed.invocation.operation;
  const parameters = { ...(parsed.invocation.arguments as Record<string, unknown>) };
  const field = operation === 'transact' ? 'commands' : operation === 'compose' ? 'plan' : null;
  if (!field) return null;
  const payload = parameters[field];
  if (
    field === 'commands' &&
    (!Array.isArray(payload) ||
      !payload.length ||
      payload.some((command) => !record(command) || typeof command.type !== 'string'))
  )
    return null;
  if (field === 'plan' && !record(payload)) return null;
  delete parameters[field];
  const metadata = record(parsed.result.metadata)
    ? { ...parsed.result.metadata }
    : parsed.result.metadata;
  const omittedReceiptFields: string[] = [];
  if (record(metadata))
    for (const key of ['text', 'inspect']) {
      if (
        (key === 'text' && typeof metadata[key] === 'string') ||
        (key === 'inspect' && record(metadata[key]))
      ) {
        delete metadata[key];
        omittedReceiptFields.push(`result.${parsed.resultWrapper ? 'value.' : ''}metadata.${key}`);
      }
    }
  const read = {
    tool: 'session.evidence.read',
    reference: evidence.reference,
    digest: evidence.digest
  };
  return JSON.stringify({
    version: 'office-history-v2',
    tool: evidence.tool,
    invocationSummary: {
      operation,
      retainedParameters: parameters,
      omittedParameter: {
        path: `arguments.${field}`,
        digest: historyContentDigest(JSON.stringify(payload)),
        ...(field === 'commands'
          ? { commandTypes: (payload as Record<string, unknown>[]).map((command) => command.type) }
          : {})
      },
      readOriginalArguments: {
        ...read,
        part: 'arguments',
        contentDigest: historyContentDigest(evidence.arguments)
      }
    },
    receipt: {
      ...parsed.body,
      result: replaceOfficeResult(parsed, {
        ...parsed.result,
        ...(metadata !== undefined ? { metadata } : {})
      })
    },
    omittedReceiptFields,
    readOriginalReceipt: { ...read, part: 'receipt', contentDigest: evidence.digest },
    note: 'Historical successful execution at this recorded revision, not current document state or an executable call. Invocation summary omits the payload; read original arguments and receipt for exact content or action details. Inspect the current document before editing. Do not repeat this historical write just to recover its content.'
  });
}

export function officeHistoryStrategy(
  runs: Pick<RunStore, 'getRun' | 'getHistorySource'>,
  evidenceReader: SessionEvidenceReader
): AgentContextStrategy {
  return createOfficeHistoryStrategy(runs, evidenceReader, 'office-history-v1');
}

export function officeHistoryFactsStrategy(
  runs: Pick<RunStore, 'getRun' | 'getHistorySource'>,
  evidenceReader: SessionEvidenceReader
): AgentContextStrategy {
  return createOfficeHistoryStrategy(runs, evidenceReader, 'office-history-v2');
}

export function officeHistoryInspectionStrategy(
  runs: Pick<RunStore, 'getRun' | 'getHistorySource'>,
  evidenceReader: SessionEvidenceReader
): AgentContextStrategy {
  return createOfficeHistoryStrategy(runs, evidenceReader, 'office-history-v3');
}

function createOfficeHistoryStrategy(
  runs: Pick<RunStore, 'getRun' | 'getHistorySource'>,
  evidenceReader: SessionEvidenceReader,
  version: 'office-history-v1' | 'office-history-v2' | 'office-history-v3'
): AgentContextStrategy {
  const receiptView = (evidence: SessionToolEvidence) =>
    (version === 'office-history-v3' ? officeHistoryInspectionView(evidence) : null) ??
    officeHistoryView(evidence);
  return {
    id: version,
    version,
    requiredTools: ['session.evidence.read'],
    async validate(request, adoption) {
      const run = await (runs.getHistorySource
        ? runs.getHistorySource(request.runId)
        : runs.getRun(request.runId));
      if (
        !run ||
        run.id !== request.runId ||
        request.scope?.tenantId !== run.tenantId ||
        request.scope.workspaceId !== run.workspaceId ||
        !isDeepStrictEqual(request.principal, run.input.principal) ||
        request.sessionId !== run.input.sessionContext?.sessionId
      )
        throw new Error('office_history_context_mismatch');
      const originals = await evidenceReader.readMany(run, adoption.entries, request.signal);
      for (const [index, entry] of adoption.entries.entries()) {
        const original = originals[index];
        const content = original
          ? entry.projection === 'historical-fact'
            ? officeHistoryFact(original)
            : receiptView(original)
          : null;
        if (entry.projection === 'historical-fact' && version === 'office-history-v1')
          throw new Error('office_history_adoption_changed');
        const view =
          content !== null && entry.projection === 'historical-fact'
            ? renderHistoricalToolFact(entry.toolCallId, entry.reference, content)
            : content;
        if (
          !original ||
          original.toolCallId !== entry.toolCallId ||
          historyEvidenceDigest(original) !== entry.sourceDigest ||
          view === null ||
          historyContentDigest(view) !== entry.projectedDigest
        )
          throw new Error('office_history_adoption_changed');
      }
    },
    async project(request) {
      if (!request.tools?.some((tool) => tool.id === 'session.evidence.read' && tool.inputSchema))
        return [];
      const readSchema = request.tools?.find(
        (tool) => tool.id === 'session.evidence.read'
      )?.inputSchema;
      const properties =
        record(readSchema) && record(readSchema.properties) ? readSchema.properties : null;
      const part = properties && record(properties.part) ? properties.part : null;
      const canReadArguments = part && Array.isArray(part.enum) && part.enum.includes('arguments');
      const candidates: {
        evidence: SessionToolEvidence;
        content: string;
        projection?: 'historical-fact';
      }[] = [];
      for (const evidence of request.historicalEvidence ?? []) {
        const content = receiptView(evidence);
        const pairIndex = isolatedHistoricalPairIndex(request.transcript, evidence);
        const fact =
          version !== 'office-history-v1' && canReadArguments && pairIndex >= 0
            ? officeHistoryFact(evidence)
            : null;
        if (fact) {
          const entry = {
            role: 'assistant',
            content: renderHistoricalToolFact(evidence.toolCallId, evidence.reference, fact)
          };
          const pair = request.transcript
            .slice(pairIndex - 1, pairIndex + 1)
            .map((item) => ({ ...item }));
          if (content) pair[1]!.content = content;
          if (
            Buffer.byteLength(JSON.stringify([entry])) < Buffer.byteLength(JSON.stringify(pair))
          ) {
            candidates.push({ evidence, content: fact, projection: 'historical-fact' });
            continue;
          }
        }
        if (content) candidates.push({ evidence, content });
      }
      if (!candidates.length) return [];
      const run = await (runs.getHistorySource
        ? runs.getHistorySource(request.runId)
        : runs.getRun(request.runId));
      if (
        !run ||
        run.id !== request.runId ||
        request.scope?.tenantId !== run.tenantId ||
        request.scope.workspaceId !== run.workspaceId ||
        !isDeepStrictEqual(request.principal, run.input.principal) ||
        request.sessionId !== run.input.sessionContext?.sessionId
      )
        throw new Error('office_history_context_mismatch');
      const originals = await evidenceReader.readMany(
        run,
        candidates.map(({ evidence }) => evidence),
        request.signal
      );
      const replacements = [];
      for (const [index, { evidence, content, projection }] of candidates.entries()) {
        const original = originals[index];
        if (!original) continue;
        if (original.content !== evidence.content)
          throw new Error('office_history_evidence_mismatch');
        replacements.push({
          toolCallId: evidence.toolCallId,
          expectedContent: evidence.content,
          ...(projection ? { projection } : {}),
          content
        });
      }
      return replacements;
    }
  };
}
