import { assertHistoryAdoption, type AgentHistoryAdoption } from './context-history.js';
import { requireDefaultAgentProtocolHash } from './platform-facilities.js';
import type { InvocationContext } from './invocation.js';
import { projectReferenceAssembly, type AgentReferenceAssembly } from './context-references.js';
import {
  measureModelInputSize,
  type ModelInputSizeRequest,
  type ModelInputSize
} from './model-input-size.js';

/** Portable adoption evidence; a saved manifest is never a grant to resend its sources. */
export interface ContextPackManifest {
  readonly inputValidators?: readonly import('./context-input.js').AgentInputValidatorIdentity[];
  readonly version: 'context-pack-v1';
  readonly strategyVersion: string;
  readonly inputDigest: string;
  readonly measurement: ModelInputSize;
  readonly coverage: {
    readonly transcriptEntries: number;
    readonly instructions: number;
    readonly tools: number;
  };
  readonly references?: AgentReferenceAssembly;
  readonly historyAdoption?: AgentHistoryAdoption;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, entry]) => [key, canonical(entry)])
    );
  return value;
}

export function assertContextPackInvocation(
  manifest: ContextPackManifest,
  invocation: InvocationContext
): void {
  for (const reference of [manifest.references?.request, manifest.historyAdoption?.request]) {
    if (!reference) continue;
    const principal = reference.principal;
    if (
      reference.runId !== invocation.runId ||
      (reference.scope &&
        (reference.scope.tenantId !== invocation.principal.tenantId ||
          reference.scope.workspaceId !== invocation.principal.workspaceId)) ||
      (principal &&
        (principal.tenantId !== invocation.principal.tenantId ||
          principal.workspaceId !== invocation.principal.workspaceId ||
          principal.subject.id !== invocation.principal.subjectId ||
          principal.subject.kind !== invocation.principal.subjectKind ||
          principal.source !== invocation.principal.source))
    )
      throw new Error('context_pack_invocation_mismatch');
  }
}
export function contextInputDigest(input: ModelInputSizeRequest): string {
  return `sha256:${requireDefaultAgentProtocolHash().sha256Hex(
    JSON.stringify(
      canonical({
        transcript: input.transcript,
        instructions: input.instructions ?? [],
        tools: input.tools ?? []
      })
    )
  )}`;
}

export function createContextPackManifest(
  input: ModelInputSizeRequest,
  options: {
    strategyVersion: string;
    inputValidators?: readonly import('./context-input.js').AgentInputValidatorIdentity[];
    references?: AgentReferenceAssembly;
    historyAdoption?: AgentHistoryAdoption;
  }
): ContextPackManifest {
  const manifest: ContextPackManifest = {
    version: 'context-pack-v1',
    ...(options.inputValidators?.length
      ? { inputValidators: structuredClone(options.inputValidators) }
      : {}),
    strategyVersion: options.strategyVersion,
    inputDigest: contextInputDigest(input),
    measurement: measureModelInputSize(input),
    coverage: {
      transcriptEntries: input.transcript.length,
      instructions: input.instructions?.length ?? 0,
      tools: input.tools?.length ?? 0
    },
    ...(options.historyAdoption
      ? { historyAdoption: structuredClone(options.historyAdoption) }
      : {}),
    ...(options.references ? { references: structuredClone(options.references) } : {})
  };
  assertContextPackInput(input, manifest);
  return manifest;
}

export function assertContextPackInput(
  input: ModelInputSizeRequest,
  manifest: ContextPackManifest
): void {
  if (
    !manifest ||
    manifest.version !== 'context-pack-v1' ||
    manifest.inputDigest !== contextInputDigest(input)
  )
    throw new Error('context_pack_input_mismatch');
  if (manifest.historyAdoption) {
    if (manifest.strategyVersion !== manifest.historyAdoption.strategy.version)
      throw new Error('context_history_strategy_mismatch');
    assertHistoryAdoption(
      manifest.historyAdoption.request,
      manifest.historyAdoption,
      input.transcript,
      input.tools
    );
  }
  if (manifest.references) {
    const projected = projectReferenceAssembly(manifest.references.request, manifest.references);
    for (const reference of projected.transcript)
      if (
        !input.transcript.some(
          (entry) => entry.role === 'user' && entry.content.includes(reference.content)
        )
      )
        throw new Error('context_pack_reference_missing');
  }
}
