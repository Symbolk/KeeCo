import { jsonDomainDeepEqual as isDeepStrictEqual } from '@keeco/contracts/json-domain';
import {
  validateAgentResultIndex,
  toolFailureReadbackSupported
} from '@keeco/plugins/builtin/sessions';
import {
  historyContentDigest,
  sessionToolEvidence,
  type RunHistorySource,
  type RunStore,
  type RunToolEvidence,
  type SessionToolEvidence
} from '@keeco/agent-runtime/portable';
import type { SessionEvidenceReader } from './session-evidence.js';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('memory_lineage_json_invalid');
  }
};

/** Interpret only verified success envelopes. Native rendered text cannot carry extra material. */
export function memoryHistoryValue(content: string): Record<string, unknown> {
  const body = parse(content);
  if (
    !record(body) ||
    body.outcome !== 'succeeded' ||
    !record(body.result) ||
    Object.keys(body).some((key) => !['outcome', 'result'].includes(key))
  )
    throw new Error('memory_history_envelope_unsupported');
  const result = body.result;
  if (!('value' in result)) return result;
  const block =
    Array.isArray(result.content) && result.content.length === 1 ? result.content[0] : null;
  const rendered: unknown =
    record(block) && typeof block.text === 'string' ? parse(block.text) : null;
  if (
    result.isError !== false ||
    !record(result.value) ||
    Object.keys(result).some((key) => !['isError', 'value', 'content'].includes(key)) ||
    !record(block) ||
    block.type !== 'text' ||
    Object.keys(block).some((key) => !['type', 'text'].includes(key)) ||
    JSON.stringify(rendered) !== block.text ||
    !isDeepStrictEqual(rendered, result.value)
  )
    throw new Error('memory_history_envelope_unsupported');
  return result.value;
}

export interface MemoryEvidenceLineagePorts {
  runs: Pick<RunStore, 'getHistorySource' | 'readToolEvidence' | 'readNativeToolFailure'>;
  reader(): Pick<SessionEvidenceReader, 'readDependency'> | undefined;
}

function range(parameters: Record<string, unknown>, original: string) {
  const offset = parameters.offset ?? 0;
  const maximum = parameters.maxCharacters;
  if (
    typeof offset !== 'number' ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    (maximum !== undefined &&
      (typeof maximum !== 'number' || !Number.isSafeInteger(maximum) || maximum < 1))
  )
    throw new Error('memory_lineage_range_invalid');
  const content = original.slice(
    offset,
    maximum === undefined ? undefined : offset + (maximum as number)
  );
  return {
    offset,
    content,
    totalCharacters: original.length,
    nextOffset: offset + content.length < original.length ? offset + content.length : null
  };
}

/** The same page proof applies to current and historical Session readback copies. */
export function validateMemorySessionCopy(
  parameters: Record<string, unknown>,
  value: unknown,
  source: SessionToolEvidence
): void {
  const part = parameters.part ?? 'receipt';
  const original =
    part === 'receipt' ? source.content : part === 'arguments' ? source.arguments : null;
  if (original === null) throw new Error('memory_lineage_part_unavailable');
  const digest = historyContentDigest(original);
  if (parameters.contentDigest !== undefined && parameters.contentDigest !== digest)
    throw new Error('memory_lineage_digest_mismatch');
  if (
    !isDeepStrictEqual(value, {
      reference: source.reference,
      digest: source.digest,
      part,
      contentDigest: digest,
      offsetUnit: 'utf16-code-units',
      ...range(parameters, original)
    })
  )
    throw new Error('memory_lineage_copy_mismatch');
}

function matchesLedger(entry: SessionToolEvidence, evidence: RunToolEvidence): boolean {
  if (evidence.callId !== entry.callId || evidence.tool !== entry.tool || !evidence.arguments)
    return false;
  if (
    !(evidence.arguments.encoding === 'recorded-json'
      ? evidence.arguments.content === entry.arguments
      : isDeepStrictEqual(parse(evidence.arguments.content), parse(entry.arguments)))
  )
    return false;
  const value = memoryHistoryValue(entry.content);
  return evidence.result.encoding === 'text'
    ? Object.keys(value).length === 1 && value.text === evidence.result.content
    : isDeepStrictEqual(value, parse(evidence.result.content));
}

/** A copy stays bound to the original Session item, exact ledger receipt and current domain owner. */
export async function authorizeMemoryCopy(
  run: RunHistorySource,
  copy: SessionToolEvidence,
  ports: MemoryEvidenceLineagePorts,
  signal?: AbortSignal,
  ancestry: readonly string[] = []
): Promise<boolean | 'unsupported'> {
  signal?.throwIfAborted();
  const key = JSON.stringify([
    run.tenantId,
    run.input.sessionContext?.sessionId,
    copy.runId,
    copy.callId
  ]);
  if (ancestry.includes(key)) throw new Error('memory_lineage_cycle');
  if (ancestry.length >= 8) throw new Error('memory_lineage_depth_exceeded');
  if (!ports.runs.getHistorySource || !ports.runs.readToolEvidence || !ports.reader())
    throw new Error('memory_lineage_owner_unavailable');
  const origin = await ports.runs.getHistorySource(copy.runId);
  if (
    !origin ||
    origin.id !== copy.runId ||
    origin.tenantId !== run.tenantId ||
    origin.workspaceId !== run.workspaceId ||
    !origin.input.sessionContext ||
    origin.input.sessionContext.sessionId !== run.input.sessionContext?.sessionId ||
    !isDeepStrictEqual(origin.input.principal, origin.binding?.principal) ||
    origin.input.principal?.tenantId !== origin.tenantId ||
    origin.input.principal?.workspaceId !== origin.workspaceId ||
    origin.input.principal?.subject.kind !== 'user' ||
    run.input.principal?.subject.kind !== 'user' ||
    origin.input.principal.subject.id !== run.input.principal.subject.id
  )
    throw new Error('memory_lineage_origin_denied');
  const expectedOrigin = structuredClone(origin);
  const copiedLedger = await ports.runs.readToolEvidence(origin.id, copy.callId);
  if (!copiedLedger || !matchesLedger(copy, copiedLedger))
    throw new Error('memory_lineage_copy_changed');
  const parameters = parse(copy.arguments);
  if (!record(parameters)) throw new Error('memory_lineage_arguments_invalid');
  const value = memoryHistoryValue(copy.content);
  if (copy.tool === 'agent.result' && parameters.part === 'index') {
    validateAgentResultIndex(parameters, value);
    signal?.throwIfAborted();
    if (
      !isDeepStrictEqual(await ports.runs.getHistorySource(origin.id), expectedOrigin) ||
      !isDeepStrictEqual(
        await ports.runs.readToolEvidence(origin.id, copiedLedger.callId),
        copiedLedger
      )
    )
      throw new Error('memory_lineage_changed');
    signal?.throwIfAborted();
    return true;
  }
  let source: SessionToolEvidence;
  let sourceLedger: RunToolEvidence | undefined;
  const reader = ports.reader();
  if (!reader) throw new Error('memory_lineage_owner_unavailable');
  if (copy.tool === 'agent.result') {
    if (typeof parameters.callId !== 'string' || typeof value.callId !== 'string')
      throw new Error('memory_lineage_arguments_invalid');
    const original =
      parameters.part === 'failure'
        ? await ports.runs.readNativeToolFailure?.(origin.id, value.callId)
        : await ports.runs.readToolEvidence(origin.id, value.callId);
    if (!original || original.callId !== value.callId)
      throw new Error('memory_lineage_source_unavailable');
    if (parameters.part === 'failure' && !toolFailureReadbackSupported(original.tool))
      throw new Error('memory_lineage_part_unavailable');
    if (original.tool !== 'memory.read') return 'unsupported';
    sourceLedger = original;
    const part = parameters.part ?? 'result';
    const material =
      part === 'result' ? original.result : part === 'arguments' ? original.arguments : null;
    if (!material) throw new Error('memory_lineage_part_unavailable');
    const digest = historyContentDigest(material.content);
    if (parameters.expectedDigest !== undefined && parameters.expectedDigest !== digest)
      throw new Error('memory_lineage_digest_mismatch');
    const expected = {
      callId: original.callId,
      tool: original.tool,
      part,
      contentDigest: digest,
      encoding: material.encoding,
      rangeUnit: 'utf16-code-units',
      ...range(parameters, material.content)
    };
    if (!isDeepStrictEqual(value, expected)) throw new Error('memory_lineage_copy_mismatch');
    source = await reader.readDependency(
      run,
      { runId: origin.id, callId: original.callId },
      signal,
      [...ancestry, key]
    );
    if (!matchesLedger(source, original)) throw new Error('memory_lineage_source_changed');
  } else if (copy.tool === 'session.evidence.read') {
    const matches = sessionToolEvidence(origin.input.sessionContext.sections).filter(
      (entry) => entry.reference === parameters.reference && entry.digest === parameters.digest
    );
    if (matches.length !== 1) throw new Error('memory_lineage_reference_unavailable');
    const expectedSource = matches[0]!;
    if (!['memory.read', 'agent.result', 'session.evidence.read'].includes(expectedSource.tool))
      return 'unsupported';
    source = await reader.readDependency(
      run,
      { runId: expectedSource.runId, callId: expectedSource.callId },
      signal,
      [...ancestry, key]
    );
    if (!isDeepStrictEqual(source, expectedSource))
      throw new Error('memory_lineage_source_changed');
    validateMemorySessionCopy(parameters, value, source);
  } else return 'unsupported';
  signal?.throwIfAborted();
  if (
    !isDeepStrictEqual(await ports.runs.getHistorySource(origin.id), expectedOrigin) ||
    !isDeepStrictEqual(
      await ports.runs.readToolEvidence(origin.id, copiedLedger.callId),
      copiedLedger
    ) ||
    (sourceLedger &&
      !isDeepStrictEqual(
        await ports.runs.readToolEvidence(origin.id, sourceLedger.callId),
        sourceLedger
      ))
  )
    throw new Error('memory_lineage_changed');
  signal?.throwIfAborted();
  return true;
}
