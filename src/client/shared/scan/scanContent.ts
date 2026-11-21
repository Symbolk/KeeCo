import { readAgentCardLink, readConnectionCode, type ConnectionCode } from '@keeco/contracts';

/** System dispatch only. Each destination retains its own preview and authorization. */
export type ScanAction =
  | { kind: 'connection'; connection: ConnectionCode }
  | { kind: 'agent-card'; origin: string; agentId: string };

export function resolveScanContent(value: string): ScanAction {
  try {
    const card = readAgentCardLink(value.trim());
    if (card) return { kind: 'agent-card', ...card };
    return { kind: 'connection', connection: readConnectionCode(value) };
  } catch {
    throw new Error('暂不支持此二维码');
  }
}
