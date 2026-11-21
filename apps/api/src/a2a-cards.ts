import type { FastifyInstance } from 'fastify';
import { AgentCard, type A2AInboundService } from '@keeco/protocol-a2a';
import { isEntityId } from '@keeco/ids';
import { acceptsHtml } from './ui.js';

export function registerPublicAgentCards(app: FastifyInstance, inbound: A2AInboundService) {
  app.get<{ Params: { agentId: string } }>(
    '/api/public/v1/agent-cards/:agentId/card.json',
    async (request, reply) => {
      reply.header('cache-control', 'no-store');
      reply.header('vary', 'Accept, Sec-Fetch-Mode');
      const { agentId } = request.params;
      const card = isEntityId(agentId) && (await inbound.cardFor(agentId, null, true));
      if (!card || !card.ok) return reply.code(404).send({ error: 'card_unavailable' });
      if (request.headers['sec-fetch-mode'] === 'navigate' && acceptsHtml(request.headers.accept))
        return reply.redirect('/agent-cards/' + agentId);
      return reply.send(AgentCard.toJSON(card.card));
    }
  );
}
