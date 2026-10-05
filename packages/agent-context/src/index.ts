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

export const AGENT_CONTEXT_STRATEGY_VERSION = 'bounded-transcript-v1';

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

/** Keep an assistant tool request and its following tool receipts in one replay unit. */
function replayGroups(entries: readonly DriverTranscriptEntry[]): DriverTranscriptEntry[][] {
  const groups: DriverTranscriptEntry[][] = [];
  for (const source of entries) {
    const entry = cloneEntry(source);
    const previous = groups.at(-1);
    const head = previous?.[0];
    const isToolContinuation =
      entry.role === 'tool' &&
      head?.role === 'assistant' &&
      (Boolean(head.toolCalls?.length) || Boolean(head.toolName));
    if (isToolContinuation) previous!.push(entry);
    else groups.push([entry]);
  }
  return groups;
}

function isReplaySafe(group: readonly DriverTranscriptEntry[]): boolean {
  const head = group[0];
  if (!head || head.role === 'tool') return false;
  const receipts = group.slice(1);
  if (receipts.some((entry) => entry.role !== 'tool')) return false;
  if (head.role !== 'assistant') return receipts.length === 0;
  if (head.toolCalls?.length) {
    if (receipts.length !== head.toolCalls.length) return false;
    const expected = new Set(head.toolCalls.map((call) => call.id));
    return receipts.every(
      (entry) => entry.toolCallId !== undefined && expected.delete(entry.toolCallId)
    );
  }
  return receipts.length === 0 || Boolean(head.toolName);
}

function summaryHeader(count: number): string {
  return `<compacted_context strategy="${AGENT_CONTEXT_STRATEGY_VERSION}" source_entries="${count}">`;
}

function entrySummary(entry: DriverTranscriptEntry, index: number): string {
  const text = entry.content.replace(/\s+/g, ' ').trim();
  const tools = entry.toolCalls?.map((call) => call.name).join(',') ?? entry.toolName;
  const label = tools ? `${entry.role}[${tools}]` : entry.role;
  return `${index + 1}. ${label}: ${JSON.stringify(text.slice(0, 320))}`;
}

function buildSummary(entries: readonly DriverTranscriptEntry[], limit: number): string {
  const header = summaryHeader(entries.length);
  const footer = '</compacted_context>';
  let content = `${header}\n`;
  for (let index = 0; index < entries.length; index++) {
    const line = `${entrySummary(entries[index]!, index)}\n`;
    const available = limit - content.length - footer.length;
    if (available <= 0) break;
    if (line.length > available) {
      content += `${line.slice(0, Math.max(0, available - 1))}…`;
      break;
    }
    content += line;
  }
  if (content.length + footer.length > limit)
    return `${header.slice(0, Math.max(0, limit - footer.length))}${footer}`;
  return `${content}${footer}`;
}

function fitSummary(
  omitted: readonly DriverTranscriptEntry[],
  retained: readonly DriverTranscriptEntry[],
  config: AgentContextConfig
): DriverTranscriptEntry {
  const header = summaryHeader(omitted.length);
  let content = buildSummary(omitted, config.summaryCharacters);
  const size = () => transcriptCharacters([{ role: 'user', content }, ...retained]);
  while (size() > config.maxCharacters && content.length > header.length) {
    const overflow = size() - config.maxCharacters;
    content = content.slice(0, Math.max(header.length, content.length - Math.max(1, overflow)));
  }
  return { role: 'user', content };
}

export function compactAgentContext(
  request: AgentContextAssemblyRequest,
  config: AgentContextConfig
): AgentContextAssembly {
  const source = request.transcript.map(cloneEntry);
  const sourceCharacterCount = transcriptCharacters(source);
  // Sealed skill instructions pass through VERBATIM (E01 round-5): compaction
  // bounds the transcript, never the verified instruction content.
  const instructions = (request.skills ?? []).map((skill) => skill.text);
  if (sourceCharacterCount <= config.maxCharacters)
    return {
      transcript: source,
      instructions,
      sourceEntryCount: source.length,
      compactedEntryCount: 0,
      sourceCharacterCount,
      assembledCharacterCount: sourceCharacterCount,
      strategyVersion: AGENT_CONTEXT_STRATEGY_VERSION
    };

  const groups = replayGroups(source);
  let retained: DriverTranscriptEntry[] = [];
  for (let index = groups.length - 1; index >= 0; index--) {
    const group = groups[index]!;
    if (!isReplaySafe(group)) break;
    const candidate = [...group, ...retained];
    const omittedCount = source.length - candidate.length;
    const placeholder: DriverTranscriptEntry = {
      role: 'user',
      content: summaryHeader(omittedCount)
    };
    if (transcriptCharacters([placeholder, ...candidate]) > config.maxCharacters) break;
    retained = candidate;
  }

  const compactedEntryCount = source.length - retained.length;
  const omitted = source.slice(0, compactedEntryCount);
  const summary = fitSummary(omitted, retained, config);
  const transcript = [summary, ...retained];
  return {
    transcript,
    instructions,
    sourceEntryCount: source.length,
    compactedEntryCount,
    sourceCharacterCount,
    assembledCharacterCount: transcriptCharacters(transcript),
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
        if (material.length > this.config.maxCharacters)
          throw new Error(`Context contribution exceeds budget: ${contributor.id}`);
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
      let result = compactAgentContext(extended, this.config);
      const count = () =>
        estimateContextTokens({
          transcript: result.transcript,
          instructions: result.instructions,
          tools: request.tools ?? []
        });
      const maximum = this.config.maxInputTokens;
      if (maximum !== undefined) {
        const available = maximum - this.config.reservedOutputTokens;
        let budget = this.config.maxCharacters;
        while (count() > available && budget > 256) {
          budget = Math.max(256, Math.floor(budget * 0.7));
          result = compactAgentContext(extended, {
            ...this.config,
            maxCharacters: budget,
            summaryCharacters: Math.min(this.config.summaryCharacters, Math.floor(budget / 2))
          });
        }
        if (count() > available)
          throw new Error('Context instructions/tools exceed the input token budget');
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
