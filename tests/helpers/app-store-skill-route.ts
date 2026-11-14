import { expect } from 'vitest';
import type { FastifyInstance } from 'fastify';
export async function publishSkillThroughRoot(
  app: FastifyInstance,
  headers: Record<string, string>,
  enterpriseId?: string,
  name = 'Published Skill'
) {
  const target = enterpriseId ? `?enterpriseId=${enterpriseId}` : '';
  const create = await app.inject({
    method: 'POST',
    url: `/api/v1/skill${target}`,
    headers,
    payload: { name, instruction: 'Review the supplied text.' }
  });
  expect(create.statusCode, create.body).toBe(201);
  const skill = create.json();
  const url = `/api/v1/skill/revisions/${skill.latestRevisionId}/plugin-publications${target}`;
  const payload = { idempotencyKey: 'initial-store-publication' };
  const result = await app.inject({ method: 'POST', url, headers, payload });
  expect(result.statusCode, result.body).toBe(200);
  return { receipt: result.json(), url, payload, skill };
}
