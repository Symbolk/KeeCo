import { Service, type Context, type Plugin } from 'cordis';
import { z } from 'zod';
import type {
  AgentContextAssembly,
  AgentContextAssemblyRequest,
  AgentContextComposer,
  DriverTranscriptEntry
} from '@keeco/agent-runtime';

declare module 'cordis' {
  interface Context {
    agentContext: AgentContextService;
  }
}

export const AGENT_CONTEXT_STRATEGY_VERSION = 'bounded-transcript-v1';

export const agentContextConfigSchema = z
  .strictObject({
    maxCharacters: z.number().int().min(256).max(2_000_000).default(65_536),
    summaryCharacters: z.number().int().min(64).max(32_768).default(4_096)
  })
  .refine((value) => value.summaryCharacters < value.maxCharacters, {
    message: 'summaryCharacters must be smaller than maxCharacters',
    path: ['summaryCharacters']
  });

export type AgentContextConfig = z.infer<typeof agentContextConfigSchema>;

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

  constructor(
    ctx: Context,
    private readonly config: AgentContextConfig
  ) {
    super(ctx, 'agentContext');
  }

  async assemble(request: AgentContextAssemblyRequest): Promise<AgentContextAssembly> {
    if (!this.active) throw new Error('Agent context service has been released');
    return compactAgentContext(request, this.config);
  }

  release(): void {
    this.active = false;
  }

  get released(): boolean {
    return !this.active;
  }
}

export const agentContextPlugin: Plugin.Object<AgentContextConfig> = {
  name: 'keeco-agent-context',
  Config: agentContextConfigSchema,
  apply(ctx, config) {
    const service = new AgentContextService(ctx, config);
    ctx.effect(() => {
      return () => {
        service.release();
      };
    }, 'keeco-agent-context-service');
  }
};
