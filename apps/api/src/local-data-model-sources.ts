import { isDeepStrictEqual } from 'node:util';
import type { RunToolEvidence, RunStore } from '@keeco/agent-runtime';
import { legacyDataMessages } from './local-data-legacy-messages.js';
import {
  dataChatSchemas,
  versionRefSchema,
  type DataChatTool,
  type VersionRef
} from '@keeco/plugins/builtin/data';
import {
  dataMetadataOnly,
  dataMethodOwnerResult,
  dataSourceEvidenceSchema,
  validateDataDirectoryEvidence,
  type DataSourceEvidence
} from './local-data-source-evidence.js';

export interface DataModelSourcePorts<Run extends { id: string }> {
  readToolEvidence(runId: string, callId: string): Promise<RunToolEvidence | null>;
  consume(
    run: Run,
    tool: DataChatTool,
    args: Record<string, unknown>,
    sources: readonly VersionRef[],
    signal: AbortSignal | undefined,
    evidence: DataSourceEvidence | undefined,
    receipt: RunToolEvidence
  ): Promise<void>;
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const invalid = () => new Error('data_model_evidence_invalid');
const unavailable = () => new Error('data_model_source_provenance_unavailable');
function historicalSources(tool: DataChatTool, output: Record<string, unknown>): VersionRef[] {
  const result =
    record(output.result) && typeof output.readId === 'string' ? output.result : output;
  let candidates: unknown[];
  if (tool === 'data.query' || tool === 'data.graph.schema' || tool === 'data.graph.entities') {
    if (!Array.isArray(result.sources)) throw unavailable();
    candidates = result.sources.map((item) => (record(item) ? item.version : undefined));
  } else if (tool === 'data.sources' || tool === 'data.search') {
    if (!Array.isArray(result.items)) throw unavailable();
    candidates = result.items.map((item) => (record(item) ? item.version : undefined));
  } else if (['data.read', 'data.table.describe', 'data.table.rows'].includes(tool))
    candidates = [result.version];
  else throw unavailable();
  // Legacy empty arrays cannot attest that there were no omitted dependencies.
  if (!candidates.length) throw unavailable();
  return candidates.map((value) => {
    const parsed = versionRefSchema.safeParse(value);
    if (!parsed.success) throw unavailable();
    return parsed.data;
  });
}
/** Decode only an authenticated original receipt. Current and historical inputs
 * share these coverage rules; the returned sources still require owner authorization. */
export function recordedDataResultSources(
  toolName: string,
  args: Record<string, unknown>,
  output: Record<string, unknown>
) {
  if (!Object.hasOwn(dataChatSchemas, toolName)) throw unavailable();
  const tool = toolName as DataChatTool;
  if (Object.hasOwn(output, 'dataSourceEvidence')) {
    const parsed = dataSourceEvidenceSchema.safeParse(output.dataSourceEvidence);
    if (
      !parsed.success ||
      parsed.data.coverage === 'unsupported' ||
      (tool === 'data.directory.sync' && parsed.data.coverage !== 'directory') ||
      (parsed.data.coverage === 'directory' && tool !== 'data.directory.sync') ||
      (tool === 'data.workspace.restore' &&
        !(
          parsed.data.coverage === 'sources' &&
          parsed.data.sources.some(
            ({ source }) =>
              source.resource.kind === 'keeco' &&
              source.resource.owner === 'data-archive' &&
              source.resource.entityId === args.artifactId &&
              source.digest === args.digest &&
              source.revision === args.digest &&
              source.readMode === 'immutable' &&
              !source.extraction
          )
        )) ||
      (parsed.data.coverage === 'owner-result' && !dataMethodOwnerResult(tool)) ||
      (parsed.data.coverage === 'sources' && !parsed.data.sources.length) ||
      (parsed.data.coverage === 'metadata-only' &&
        (parsed.data.sources.length > 0 || !dataMetadataOnly(tool, output)))
    )
      throw unavailable();
    if (parsed.data.coverage === 'directory')
      validateDataDirectoryEvidence(parsed.data, args, output);
    return {
      tool,
      args,
      sources: parsed.data.sources.map((item) => item.source),
      evidence: parsed.data
    };
  } else return { tool, args, sources: historicalSources(tool, output), evidence: undefined };
}
/** Messages must come from a validated model-dispatch ledger proof. Tool
 * names are original ledger capability names,
 * never normalized provider-wire names or inferred from user prose. */
export function createLocalDataModelSourceValidator<Run extends { id: string }>(
  ports: DataModelSourcePorts<Run> &
    ({ format?: 'native' } | { format: 'legacy'; listCalls: RunStore['listCalls'] })
) {
  return async (run: Run, messages: readonly unknown[], signal?: AbortSignal): Promise<void> => {
    signal?.throwIfAborted();
    if (ports.format === 'legacy') {
      messages = legacyDataMessages(run.id, messages, await ports.listCalls(run.id));
      signal?.throwIfAborted();
    }
    const calls = new Map<string, { tool: string; args: string }>();
    for (const message of messages) {
      if (
        !record(message) ||
        message.role !== 'assistant' ||
        !record(message.source) ||
        message.source.kind !== 'model' ||
        !Array.isArray(message.content)
      )
        continue;
      for (const block of message.content) {
        if (
          !record(block) ||
          block.type !== 'tool-call' ||
          typeof block.id !== 'string' ||
          typeof block.name !== 'string' ||
          typeof block.arguments !== 'string'
        )
          continue;
        if (calls.has(block.id) && block.name.startsWith('data.')) throw invalid();
        calls.set(block.id, { tool: block.name, args: block.arguments });
      }
    }
    for (const message of messages) {
      if (!record(message) || message.role !== 'tool' || message.isError === true) continue;
      const callId = message.toolCallId;
      if (typeof callId !== 'string' || !callId) throw invalid();
      const declaration = calls.get(callId);
      // Ask the original run ledger even if a projected history omitted its call.
      const receipt = await ports.readToolEvidence(run.id, callId);
      // An unidentifiable successful tool result may contain data. Only the
      // original ledger can prove that it belongs to a different tool domain.
      if (!receipt || (receipt.callId !== callId && receipt.callId !== `tool:${callId}`))
        throw invalid();
      const toolName = receipt.tool;
      if (!toolName.startsWith('data.')) continue;
      if (!Object.hasOwn(dataChatSchemas, toolName)) throw unavailable();
      if (
        !declaration ||
        declaration.tool !== toolName ||
        !receipt?.arguments ||
        !record(message.source) ||
        message.source.kind !== 'tool' ||
        message.source.callId !== callId ||
        (receipt.callId !== callId && receipt.callId !== `tool:${callId}`) ||
        !Array.isArray(message.content) ||
        message.content.some(
          (block) => !record(block) || block.type !== 'text' || typeof block.text !== 'string'
        )
      )
        throw invalid();
      const text = message.content.map((block) => (block as { text: string }).text).join('');
      let args: Record<string, unknown>, output: Record<string, unknown>;
      try {
        const requestedArgs: unknown = JSON.parse(declaration.args),
          recordedArgs: unknown = JSON.parse(receipt.arguments.content);
        if (!record(requestedArgs) || !isDeepStrictEqual(requestedArgs, recordedArgs))
          throw invalid();
        if (
          receipt.arguments.encoding === 'recorded-json' &&
          declaration.args !== receipt.arguments.content
        )
          throw invalid();
        const value: unknown = JSON.parse(text),
          original: unknown = JSON.parse(receipt.result.content);
        if (
          !record(value) ||
          !isDeepStrictEqual(value, original) ||
          (receipt.result.encoding === 'text' && text !== receipt.result.content)
        )
          throw invalid();
        args = requestedArgs;
        output = value;
      } catch {
        throw invalid();
      }
      signal?.throwIfAborted();
      const material = recordedDataResultSources(toolName, args, output);
      await ports.consume(
        run,
        material.tool,
        args,
        material.sources,
        signal,
        material.evidence,
        receipt
      );
      signal?.throwIfAborted();
    }
  };
}
