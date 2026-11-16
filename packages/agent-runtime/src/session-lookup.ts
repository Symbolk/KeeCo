const routineLookups = new Set([
  'agent.capabilities',
  'agent.result',
  'office.listthemes',
  'office.listtemplates'
]);

export function canIssueRoutineLookup(name: string): boolean {
  return routineLookups.has(name) || name === 'session.office';
}

export function isOfficeCatalog(name: string, args?: string): boolean {
  if (name !== 'session.office')
    return name === 'office.listthemes' || name === 'office.listtemplates';
  try {
    const operation = JSON.parse(args ?? '{}')?.operation;
    return operation === 'listthemes' || operation === 'listtemplates';
  } catch {
    return false;
  }
}

export function isRoutineLookup(value: unknown): boolean {
  if (!value || typeof value !== 'object' || !('name' in value) || typeof value.name !== 'string')
    return false;
  return (
    routineLookups.has(value.name) ||
    isOfficeCatalog(
      value.name,
      'arguments' in value && typeof value.arguments === 'string' ? value.arguments : undefined
    )
  );
}

// Provider text often precedes the tool-call delta. Keep a short introduction
// provisional; release ordinary answer paragraphs together, in their original order.
export class SessionLookupPreview {
  private pending = '';
  private streaming = false;

  constructor(private readonly lookupTurn: boolean) {}

  text(delta: string): string {
    if (this.lookupTurn) return '';
    if (this.streaming) return delta;
    this.pending += delta;
    if (this.pending.length < 64) return '';
    this.streaming = true;
    const paragraph = this.pending;
    this.pending = '';
    return paragraph;
  }
}

/** Explicit lookup requests and their immediate follow-up use receipt publication.
 * Only inspect the latest user input and subsequent tool messages. */
export function lookupPreviewTurn(messages: readonly { role: string; content?: unknown }[]) {
  const index = messages.findLastIndex((m) => m.role === 'user');
  if (index < 0) return false;
  if (messages.slice(index + 1).some((m) => m.role === 'tool')) return true;
  const content = messages[index]?.content;
  const text = Array.isArray(content)
    ? content
        .filter((block) => block?.type === 'text')
        .map((block) => block.text)
        .join('')
    : content;
  return (
    typeof text === 'string' &&
    /搜索|检索|查询|回读|查找|\b(?:search|lookup|look up|agent\.capabilities|agent\.result)\b/i.test(
      text
    )
  );
}
