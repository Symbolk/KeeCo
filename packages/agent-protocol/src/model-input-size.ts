import { utf8ByteLength } from '@keeco/contracts/utf8';
import type { DriverTranscriptEntry } from './messages.js';
import type { ModelToolSpec } from './model.js';

export interface ModelInputSizeRequest {
  readonly transcript: readonly DriverTranscriptEntry[];
  readonly instructions?: readonly string[];
  readonly tools?: readonly ModelToolSpec[];
}

/** Size of the neutral runtime view, not tokens, billing or provider wire bytes. */
export interface ModelInputSize {
  version: 'runtime-model-input-size-v1';
  scope: 'runtime-model-input';
  unit: 'utf8-json-bytes';
  totalBytes: number;
  /** Disjoint partitions whose sum is totalBytes. Text includes JSON escaping,
   * but its surrounding quotes belong to serializationAndMetadata. */
  components: {
    userContent: number;
    assistantContent: number;
    toolArguments: number;
    toolResults: number;
    instructions: number;
    toolDefinitions: number;
    serializationAndMetadata: number;
  };
  /** Subdivision of components.toolResults, not additional input bytes. */
  toolResultsByTool: { tool: string | null; entries: number; contentBytes: number }[];
}

const jsonBytes = (value: unknown): number => utf8ByteLength(JSON.stringify(value));
const textBytes = (value: string): number => jsonBytes(value) - 2;

/** Deterministic and read-only. Measure after runtime instructions are added.
 * Unknown provenance stays in its message role; never infer memory from text. */
export function measureModelInputSize(input: ModelInputSizeRequest): ModelInputSize {
  const normalized = {
    transcript: input.transcript,
    instructions: input.instructions ?? [],
    tools: input.tools ?? []
  };
  const totalBytes = jsonBytes(normalized);
  const components: ModelInputSize['components'] = {
    userContent: 0,
    assistantContent: 0,
    toolArguments: 0,
    toolResults: 0,
    instructions: jsonBytes(normalized.instructions),
    toolDefinitions: jsonBytes(normalized.tools),
    serializationAndMetadata: 0
  };
  const byTool = new Map<string | null, ModelInputSize['toolResultsByTool'][number]>();
  for (const entry of input.transcript) {
    const bytes = textBytes(entry.content);
    if (entry.role === 'user') components.userContent += bytes;
    else if (entry.role === 'assistant') {
      components.assistantContent += bytes;
      if (entry.reasoning !== undefined) components.assistantContent += textBytes(entry.reasoning);
    } else if (entry.role === 'tool') {
      components.toolResults += bytes;
      const tool = entry.toolName ?? null;
      const group = byTool.get(tool) ?? { tool, entries: 0, contentBytes: 0 };
      group.entries += 1;
      group.contentBytes += bytes;
      byTool.set(tool, group);
    }
    for (const call of entry.toolCalls ?? []) components.toolArguments += textBytes(call.arguments);
  }
  components.serializationAndMetadata =
    totalBytes - Object.values(components).reduce((sum, bytes) => sum + bytes, 0);
  return {
    version: 'runtime-model-input-size-v1',
    scope: 'runtime-model-input',
    unit: 'utf8-json-bytes',
    totalBytes,
    components,
    // Preserve first occurrence order, independent of locale and ICU version.
    toolResultsByTool: [...byTool.values()]
  };
}
