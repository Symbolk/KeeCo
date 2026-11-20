import { z } from 'zod';

export function agentCardPath(agentId: string): string {
  return `/api/public/v1/agent-cards/${z.uuidv7().lowercase().parse(agentId)}/card.json`;
}

export function readAgentCardLink(input: string): { origin: string; agentId: string } | null {
  if (input.length > 2048 || !input.startsWith('https://')) return null;
  try {
    const url = new URL(input);
    const agentId = url.pathname.split('/')[5] ?? '';
    return input === url.origin + agentCardPath(agentId) ? { origin: url.origin, agentId } : null;
  } catch {
    return null;
  }
}
