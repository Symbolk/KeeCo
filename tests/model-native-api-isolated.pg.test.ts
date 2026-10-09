import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { loadConfig, configSchema } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { isEntityId } from '@keeco/ids';
import { buildApp } from '../apps/api/src/app.js';

const describePg = existsSync('.local/test-database.yaml') ? describe : describe.skip;
describePg('native gateway in the actual API assembly (isolated DB/files/cookie)', () => {
  it('supports personal registration, native image requests and dedicated embeddings with real authorization and metering', async () => {
    const loaded = await loadConfig('.local/test-database.yaml');
    if (!loaded.database) throw Error('Test database required');
    const schema = `gateway_media_${randomBytes(8).toString('hex')}`;
    const directory = mkdtempSync(resolve(tmpdir(), 'keeco-gateway-media-'));
    const database = { ...loaded.database, schema };
    const pool = createPool(database, () => {});
    const received: Record<string, unknown>[] = [];
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString());
        received.push(body);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify(
            req.url?.endsWith('/embeddings')
              ? {
                  model: 'embedding-upstream',
                  data: [{ index: 0, embedding: [1, 2] }],
                  usage: { prompt_tokens: 2, total_tokens: 2 }
                }
              : {
                  id: 'external-response-id',
                  object: 'response',
                  output: [
                    {
                      type: 'message',
                      role: 'assistant',
                      content: [{ type: 'output_text', text: 'Image received' }]
                    }
                  ],
                  usage: { input_tokens: 4, output_tokens: 2, total_tokens: 6 }
                }
          )
        );
      });
    });
    let api: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      await migrate(pool, resolve('migrations'), schema);
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw Error('Socket required');
      api = await buildApp(
        configSchema.parse({
          database,
          artifacts: { directory },
          identity: { cookieName: `keeco_${schema}` },
          logging: { level: 'silent' },
          secrets: { masterKey: randomBytes(32).toString('base64') }
        })
      );
      const registered = await api.app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email: 'multimodal@example.test', password: 'Multimodal-isolated-123' }
      });
      expect(registered.statusCode, registered.body).toBe(201);
      const cookieHeader = registered.headers['set-cookie'];
      const cookie = (Array.isArray(cookieHeader) ? cookieHeader[0] : cookieHeader)!.split(';')[0]!;
      const headers = { cookie };
      expect(cookie.startsWith(`keeco_${schema}=`)).toBe(true);
      const provider = await api.app.inject({
        method: 'POST',
        url: '/api/v1/model-providers?scope=own',
        headers,
        payload: {
          providerKey: 'fixture',
          name: 'Fixture',
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          apiKey: 'test-only-secret'
        }
      });
      expect(provider.statusCode, provider.body).toBe(201);
      for (const [name, protocol] of [
        ['vision', 'openai.responses'],
        ['embedding', 'openai.embeddings']
      ]) {
        const created = await api.app.inject({
          method: 'POST',
          url: '/api/v1/models?scope=own',
          headers,
          payload: {
            providerId: provider.json().data.id,
            modelId: name,
            upstreamModelId: `${name}-upstream`,
            displayName: name,
            protocol
          }
        });
        expect(created.statusCode, created.body).toBe(201);
      }
      const key = await api.app.inject({
        method: 'POST',
        url: '/api/self/v1/gateway/api-keys',
        headers,
        payload: { name: 'isolated-key' }
      });
      expect(key.statusCode, key.body).toBe(201);
      const input = [
        {
          role: 'user',
          content: [
            { type: 'input_text', text: 'Describe' },
            {
              type: 'input_image',
              image_url: `data:image/png;base64,${Buffer.alloc(80_000, 1).toString('base64')}`
            }
          ]
        }
      ];
      const response = await api.app.inject({
        method: 'POST',
        url: '/api/gateway/v1/responses',
        headers: { authorization: `Bearer ${key.json().token}` },
        payload: { model: 'vision', input }
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(received[0]).toEqual({ model: 'vision-upstream', input });
      const embedded = await api.app.inject({
        method: 'POST',
        url: '/api/self/v1/gateway/embeddings',
        headers,
        payload: { model: 'embedding', input: 'hello', dimensions: 2 }
      });
      expect(embedded.statusCode, embedded.body).toBe(200);
      expect(embedded.json().data).toEqual([{ index: 0, embedding: [1, 2] }]);
      const wrongOperation = await api.app.inject({
        method: 'POST',
        url: '/api/self/v1/gateway/chat/completions',
        headers,
        payload: { model: 'embedding', messages: [{ role: 'user', content: 'wrong route' }] }
      });
      expect(wrongOperation.statusCode).toBe(503);
      expect(received).toHaveLength(2);
      const available = await api.app.inject({
        url: '/api/self/v1/models?view=execution',
        headers
      });
      expect(JSON.stringify(available.json())).not.toContain('embedding-upstream');
      const form = new FormData();
      form.append(
        'file',
        new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' }),
        'source.png'
      );
      const formRequest = new Request('http://fixture.invalid', { method: 'POST', body: form });
      const uploaded = await api.app.inject({
        method: 'POST',
        url: '/api/self/v1/agent-attachments',
        headers: { ...headers, 'content-type': formRequest.headers.get('content-type')! },
        payload: Buffer.from(await formRequest.arrayBuffer())
      });
      expect(uploaded.statusCode, uploaded.body).toBe(201);
      expect(isEntityId(uploaded.json().id)).toBe(true);
      expect(uploaded.json()).toMatchObject({
        nativeInputReady: true,
        status: 'ready',
        textExtractionStatus: 'not_required'
      });
      const trace = await pool.query(
        "SELECT request_snapshot->>'protocol' AS protocol, status, operation, prompt_tokens, completion_tokens FROM request_traces"
      );
      expect(trace.rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ protocol: 'openai.responses', status: 'succeeded' }),
          expect.objectContaining({
            protocol: 'openai.embeddings',
            status: 'succeeded',
            operation: 'embeddings',
            prompt_tokens: 2,
            completion_tokens: 0
          })
        ])
      );
    } finally {
      try {
        await api?.app.close();
      } finally {
        server.closeAllConnections();
        await new Promise<void>((done) => server.close(() => done()));
        try {
          await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        } finally {
          await pool.end();
          rmSync(directory, { recursive: true, force: true });
        }
      }
    }
  }, 30_000);
});
