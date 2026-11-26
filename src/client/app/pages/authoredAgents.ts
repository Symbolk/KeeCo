import type { Agent } from '@keeco/shared/api/types/agentLifecycle';
import { apiGet } from '@keeco/shared/api/client';
import { interfaceCopy as copy } from '@keeco/shared/interfaceCopy';

/** Every agent the signed-in user created, in pages of one hundred. */
export async function loadAuthoredAgents(signal: AbortSignal) {
  const rows: Agent[] = [];
  let beforeId: string | undefined;
  for (;;) {
    const cursor = beforeId;
    const page: Agent[] = await apiGet('/api/v1/agents', {
      signal,
      query: { mine: 'true', beforeId: cursor }
    });
    if (cursor && page.some((agent) => agent.id >= cursor))
      throw new Error(copy('无法读取我创建的智能体'));
    rows.push(...page);
    if (page.length < 100) return rows;
    beforeId = page.at(-1)!.id;
  }
}
