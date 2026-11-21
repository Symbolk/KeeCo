import { agentCardPath, readAgentCardLink } from '@keeco/contracts';
import { z } from 'zod';
import { entityIdSchema } from '@keeco/contracts/interaction/identity';

const cardSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  supportedInterfaces: z.array(
    z.object({
      protocolVersion: z.string(),
      protocolBinding: z.string(),
      url: z.string()
    })
  )
});

export async function loadAgentCard(agentId: string, signal: AbortSignal) {
  const path = agentCardPath(agentId);
  const response = await fetch(path, {
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal
  });
  if (!response.ok) throw new Error('card_unavailable');
  const card = cardSchema.parse(await response.json());
  const endpoint = card.supportedInterfaces.find(
    (entry) => entry.protocolVersion === '1.0' && entry.protocolBinding === 'JSONRPC'
  );
  if (!endpoint) throw new Error('card_interface_unavailable');
  const origin = new URL(endpoint.url).origin;
  const link = origin + path;
  if (!readAgentCardLink(link) || endpoint.url !== origin + '/a2a/' + agentId + '/jsonrpc')
    throw new Error('invalid_endpoint');
  return { name: card.name, description: card.description, link, origin };
}

export async function invokeAgentCard(agentId: string, prompt: string, messageId: string) {
  agentCardPath(agentId);
  const response = await fetch('/a2a/' + agentId + '/jsonrpc', {
    method: 'POST',
    credentials: 'same-origin',
    redirect: 'error',
    signal: AbortSignal.timeout(45000),
    headers: { 'content-type': 'application/json', 'A2A-Version': '1.0' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: messageId,
      method: 'SendMessage',
      params: {
        metadata: { 'keeco.openSession': true },
        message: { role: 'ROLE_USER', messageId, parts: [{ text: prompt }] },
        configuration: { returnImmediately: true }
      }
    })
  });
  if (response.status === 401 || response.status === 403) throw new Error(String(response.status));
  if (!response.ok) throw new Error('agent_unavailable');
  const envelope = z
    .object({
      id: z.literal(messageId),
      result: z.object({
        task: z.object({
          metadata: z.object({ 'keeco.sessionId': entityIdSchema })
        })
      })
    })
    .parse(await response.json());
  return envelope.result.task.metadata['keeco.sessionId'];
}
