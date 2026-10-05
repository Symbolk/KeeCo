import type { DriverTranscriptEntry } from './domain/driver.js';
import type { ExecutionPrincipal } from './execution/binding.js';
import type { ModelToolSpec } from './execution/model.js';

/** Authorized, immutable Session history captured before Run admission. */
export interface RunSessionContext {
  sessionId: string;
  policyRevision: number;
  digest: string;
  sourceInputSeq: number;
  sections: readonly {
    role: 'input' | 'agent' | 'summary' | 'notice';
    text: string;
    inputId: string | null;
  }[];
}

/** Server-issued public context identity; never accepted from RunSubmit wire. */
export interface RunContextReference {
  kind: 'collaboration';
  id: string;
  digest: string;
}

export interface RunContextReader {
  load(input: {
    reference: RunContextReference;
    principal: ExecutionPrincipal | null;
    scope: { tenantId: string; workspaceId: string };
  }): Promise<{ transcript: DriverTranscriptEntry[]; projectionId: string | null }>;
}

/** A verified skill instruction pinned by the run's execution binding. */
export interface AgentSkillInstruction {
  /** The pinned revision (SkillAuthority identity, matching the binding pin). */
  revisionId: string;
  /** Verified entry document bytes as UTF-8 text (verbatim, digest-proven). */
  text: string;
}

export interface AgentContextAssemblyRequest {
  runId: string;
  iteration: number;
  /** Authoritative transcript from the run ledger. Implementations must not mutate it. */
  transcript: readonly DriverTranscriptEntry[];
  /**
   * Verified skill instructions for the run's sealed pins (E01 round-5),
   * loaded by the run service through the binding authority — the composer
   * shapes them, it never invents or fetches content itself.
   */
  skills?: readonly AgentSkillInstruction[];
  /** Server-owned facts for authorized context contributors; never model arguments. */
  principal?: ExecutionPrincipal | null;
  scope?: { readonly tenantId: string; readonly workspaceId: string };
  reference?: RunContextReference;
  tools?: readonly ModelToolSpec[];
  signal?: AbortSignal;
}

export interface AgentContextAssembly {
  /** Derived model view. The authoritative transcript remains in the run ledger. */
  transcript: DriverTranscriptEntry[];
  /**
   * Model-facing instruction documents derived from `request.skills`; the
   * passthrough default keeps them verbatim. Empty when no skills are pinned.
   */
  instructions: string[];
  sourceEntryCount: number;
  compactedEntryCount: number;
  sourceCharacterCount: number;
  assembledCharacterCount: number;
  strategyVersion: string;
  contributions?: readonly { id: string; version: string; digest: string; characters: number }[];
  /** Conservative estimate, not provider-reported usage. */
  estimatedInputTokens?: number;
}

/**
 * Port consumed by Agent execution. Context policy lives in an upper plugin,
 * keeping the persistent driver independent from Cordis and memory providers.
 */
export interface AgentContextComposer {
  assemble(request: AgentContextAssemblyRequest): Promise<AgentContextAssembly>;
}

function cloneEntry(entry: DriverTranscriptEntry): DriverTranscriptEntry {
  return {
    ...entry,
    ...(entry.toolCalls ? { toolCalls: entry.toolCalls.map((call) => ({ ...call })) } : {})
  };
}

export const passthroughAgentContextComposer: AgentContextComposer = {
  async assemble(request) {
    const transcript = request.transcript.map(cloneEntry);
    const characters = JSON.stringify(transcript).length;
    return {
      transcript,
      // Verbatim by default: skill content is digest-verified upstream, so
      // the passthrough composer's job is to NOT alter it.
      instructions: (request.skills ?? []).map((skill) => skill.text),
      sourceEntryCount: transcript.length,
      compactedEntryCount: 0,
      sourceCharacterCount: characters,
      assembledCharacterCount: characters,
      strategyVersion: 'passthrough-v1'
    };
  }
};
