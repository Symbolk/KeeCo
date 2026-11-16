import type { FastifyInstance } from 'fastify';
import { expect } from 'vitest';
export const externalPackage = (body = 'Summarize the supplied text.') => ({
  idempotencyKey: 'isolated-publication-one',
  files: Object.entries({
    'plugin.json': JSON.stringify({
      $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
      name: 'summary',
      version: '1.0.0'
    }),
    'skills/summary/SKILL.md': `---\nname: summary\ndescription: Summarize text\n---\n${body}\n`
  }).map(([path, content]) => ({ path, base64: Buffer.from(content).toString('base64') })),
  components: [
    {
      entryPath: 'skills/summary/SKILL.md',
      name: 'Summary',
      summary: '',
      publisherName: 'Unverified label',
      label: '1.0.0'
    }
  ]
});
export async function externalStatus(
  app: FastifyInstance,
  headers: Record<string, string>,
  id: string,
  query = ''
) {
  for (let i = 0; i < 400; i++) {
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/plugin-resources/external-publications/${id}${query}`,
      headers
    });
    expect(response.statusCode, response.body).toBe(200);
    const result = response.json();
    if (!['queued', 'scanning', 'publishing'].includes(result.status)) return result;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('External publication did not finish');
}
