import { Service, type Context, type Plugin } from '@keeco/cordis';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { agentContextSettingsSchema } from '@keeco/config';
import type {
  AgentContextAssembly,
  AgentContextAssemblyRequest,
  AgentContextComposer,
  DriverTranscriptEntry
} from '@keeco/agent-runtime';

declare module '@keeco/cordis' {
  interface Context {
    agentContext: AgentContextService;
  }
}

export const AGENT_CONTEXT_STRATEGY_VERSION = 'complete-transcript-v2';

export const agentContextConfigSchema = agentContextSettingsSchema;

export type AgentContextConfig = z.infer<typeof agentContextConfigSchema>;

export interface AgentContextContributor {
  readonly id: string;
  readonly version: string;
  readonly order?: number;
  /** Returns authorized reference material, never permissions or executable instructions. */
  contribute(request: AgentContextAssemblyRequest): Promise<string | null>;
}

/** Byte-based upper estimate with message framing allowance; no tokenizer identity is claimed. */
export function estimateContextTokens(request: {
  transcript: readonly DriverTranscriptEntry[];
  instructions?: readonly string[];
  tools?: AgentContextAssemblyRequest['tools'];
}): number {
  return Buffer.byteLength(JSON.stringify(request), 'utf8') + request.transcript.length * 8 + 32;
}

function cloneEntry(entry: DriverTranscriptEntry): DriverTranscriptEntry {
  return {
    ...entry,
    ...(entry.toolCalls ? { toolCalls: entry.toolCalls.map((call) => ({ ...call })) } : {})
  };
}

function transcriptCharacters(entries: readonly DriverTranscriptEntry[]): number {
  return JSON.stringify(entries).length;
}

/** Preserve every authorized entry; this compatibility export no longer compacts. */
export function compactAgentContext(
  request: AgentContextAssemblyRequest,
  _config: AgentContextConfig
): AgentContextAssembly {
  const transcript = request.transcript.map(cloneEntry);
  const characters = transcriptCharacters(transcript);
  return {
    transcript,
    instructions: (request.skills ?? []).map((skill) => skill.text),
    sourceEntryCount: transcript.length,
    compactedEntryCount: 0,
    sourceCharacterCount: characters,
    assembledCharacterCount: characters,
    strategyVersion: AGENT_CONTEXT_STRATEGY_VERSION
  };
}

export class AgentContextService extends Service implements AgentContextComposer {
  private active = true;
  private readonly contributors = new Map<string, AgentContextContributor>();
  private readonly assemblies = new Set<AbortController>();

  constructor(
    ctx: Context,
    private readonly config: AgentContextConfig
  ) {
    super(ctx, 'agentContext');
  }

  async assemble(request: AgentContextAssemblyRequest): Promise<AgentContextAssembly> {
    if (!this.active) throw new Error('Agent context service has been released');
    request.signal?.throwIfAborted();
    const controller = new AbortController();
    this.assemblies.add(controller);
    const abort = () => controller.abort(request.signal?.reason);
    request.signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(
      () => controller.abort(new Error('Context contribution timed out')),
      this.config.contributorTimeoutMs
    );
    timer.unref();
    const contributions: NonNullable<AgentContextAssembly['contributions']>[number][] = [];
    const entries: DriverTranscriptEntry[] = [];
    try {
      const contributors = [...this.contributors.values()].sort(
        (a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id)
      );
      for (const contributor of contributors) {
        const facts = { ...request };
        delete facts.signal;
        const material = await this.readContribution(contributor, {
          ...structuredClone(facts),
          signal: controller.signal
        });
        if (!material) continue;
        const digest = `sha256:${createHash('sha256').update(material).digest('hex')}`;
        contributions.push({
          id: contributor.id,
          version: contributor.version,
          digest,
          characters: material.length
        });
        entries.push({
          role: 'user',
          content: JSON.stringify({
            kind: 'reference',
            source: contributor.id,
            version: contributor.version,
            digest,
            content: material
          })
        });
      }
      controller.signal.throwIfAborted();
      const extended = { ...request, transcript: [...entries, ...request.transcript] };
      const result = compactAgentContext(extended, this.config);
      const count = () =>
        estimateContextTokens({
          transcript: result.transcript,
          instructions: result.instructions,
          tools: request.tools ?? []
        });
      const maximum = this.config.maxInputTokens;
      if (maximum !== undefined) {
        const available = maximum - this.config.reservedOutputTokens;
        if (count() > available)
          throw new Error(
            'Complete context exceeds the input token budget; no content was truncated'
          );
      }
      return { ...result, contributions, estimatedInputTokens: count() };
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', abort);
      this.assemblies.delete(controller);
    }
  }

  /** The calling Cordis plugin must register this disposer with ctx.effect(). */
  addContributor(contributor: AgentContextContributor): () => void {
    if (!this.active) throw new Error('Agent context service has been released');
    if (!contributor.id || !contributor.version || this.contributors.has(contributor.id))
      throw new Error(`Invalid or duplicate context contributor: ${contributor.id}`);
    this.contributors.set(contributor.id, contributor);
    return () => {
      if (this.contributors.get(contributor.id) === contributor)
        this.contributors.delete(contributor.id);
    };
  }

  private readContribution(
    contributor: AgentContextContributor,
    request: AgentContextAssemblyRequest
  ): Promise<string | null> {
    const signal = request.signal!;
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const aborted = () => reject(signal.reason);
      signal.addEventListener('abort', aborted, { once: true });
      void Promise.resolve()
        .then(() => contributor.contribute(request))
        .then(resolve, reject)
        .finally(() => signal.removeEventListener('abort', aborted));
    });
  }

  release(): void {
    this.active = false;
    this.contributors.clear();
    for (const controller of this.assemblies)
      controller.abort(new Error('Agent context service released'));
  }

  get released(): boolean {
    return !this.active;
  }
}

export const agentContextPlugin: Plugin.Object<z.input<typeof agentContextConfigSchema>> = {
  name: 'keeco-agent-context',
  Config: agentContextConfigSchema,
  apply(ctx, config) {
    const service = new AgentContextService(ctx, agentContextConfigSchema.parse(config));
    ctx.effect(() => {
      return () => {
        service.release();
      };
    }, 'keeco-agent-context-service');
  }
};
