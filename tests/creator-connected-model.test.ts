import { acceptancePath } from '../scripts/acceptance/acceptance-location.mjs';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { SqliteAccountConnections, SqliteDeviceTrustStore } from '@keeco/identity';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { SecretsAccessOutboundSealer } from '../apps/api/src/outbound-enrollment.js';
import { connectedAuthoringModels } from '../apps/api/src/local-authoring-models.js';
import { LocalConnectedModels } from '../apps/api/src/local-connected-models.js';

it(
  'discovers and tests a Skill with the conversation connection, an empty local catalog and restart recovery',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-creator-connected-'));
    const key = randomBytes(32);
    const remoteAccount = newEntityId(),
      remoteTenant = newEntityId(),
      resourceId = newEntityId();
    const cookieName = 'creator_' + randomBytes(6).toString('hex');
    let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
    let real:
      | Awaited<
          ReturnType<
            (typeof import('../scripts/acceptance/connected-coding-model.ts'))['openConnectedCodingModel']
          >
        >
      | undefined;
    let phase: 'create' | 'test' = 'create';
    let testReference: { jobId: string; expectedVersion: number } | undefined;
    let catalogReceipt: Record<string, unknown> | undefined;
    let capacity = 32768;
    let candidateCalls = 0;
    const turns: unknown[] = [];
    const report = {
      passed: false,
      cleaned: false,
      model: '',
      candidateCalls: 0,
      providerCalls: [] as unknown[],
      results: [] as unknown[]
    };
    const config = configSchema.parse({
      identity: { mode: 'local-default', localOrigin: 'http://127.0.0.1', cookieName },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' }
    });
    const fetchImpl: typeof fetch = async (url, init) => {
      expect(new URL(String(url)).origin).toBe('https://creator.example');
      if (String(url).endsWith('/catalog'))
        return Response.json({
          accountId: remoteAccount,
          models: [
            {
              id: resourceId,
              modelId: real?.model.modelId ?? 'fixture-model',
              name: real?.model.name ?? 'Conversation model',
              providerName: 'Authorized connection',
              preferred: true,
              contextLength: capacity,
              maxOutputTokens: 4096,
              inferenceBudgetProtocol: 'single-inference-v1',
              source: { id: remoteTenant, name: 'Isolated resource owner', kind: 'organization' }
            }
          ]
        });
      expect(String(url)).toMatch(/\/conversation$/);
      const body = JSON.parse(String(init?.body));
      expect(body.resourceId).toBe(resourceId);
      if (!body.tools?.length) {
        if (
          !JSON.stringify(body.instructions).match(
            /tool-free Skill instruction test|严格包含 passed/
          )
        )
          return Response.json({
            response: {
              content: '隔离技能',
              toolCalls: [],
              usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }
            }
          });
        candidateCalls++;
        if (real) {
          const result = await fetch(real.baseUrl + '/chat/completions', {
            method: 'POST',
            ...(init?.signal ? { signal: init.signal } : {}),
            headers: { 'content-type': 'application/json', authorization: `Bearer ${real.apiKey}` },
            body: JSON.stringify({
              model: real.model.modelId,
              stream: false,
              messages: [
                ...(body.instructions ?? []).map((content: string) => ({
                  role: 'system',
                  content
                })),
                ...body.transcript
              ]
            })
          });
          const output = await result.json();
          expect(result.status, output.error?.code ?? 'connected provider response').toBe(200);
          return Response.json({
            response: {
              content: output.choices[0].message.content,
              toolCalls: [],
              usage: {
                promptTokens: output.usage.prompt_tokens,
                completionTokens: output.usage.completion_tokens,
                totalTokens: output.usage.total_tokens
              }
            }
          });
        }
        return Response.json({
          response: {
            content: JSON.stringify(body.instructions).includes('严格包含 passed')
              ? JSON.stringify({ passed: true, detail: 'Output matches the supplied text.' })
              : 'hello',
            toolCalls: [],
            usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 }
          }
        });
      }
      const receipts = body.transcript.filter(
        (message: { role: string }) => message.role === 'tool'
      );
      turns.push({
        phase,
        tail: receipts.slice(-3).map((r: { toolCallId?: string; content: string }) => ({
          id: r.toolCallId,
          content: r.content.slice(0, 300)
        })),
        tools: body.tools.map((item: { id: string }) => item.id)
      });
      if (turns.length > 50) throw new Error('isolated_creator_turn_budget_exceeded');
      const catalog = receipts.find(
        (message: { toolCallId?: string }) => message.toolCallId === 'creator-catalog'
      );
      if (catalog && !catalogReceipt) catalogReceipt = JSON.parse(catalog.content);
      const done = receipts.some(
        (message: { toolCallId?: string }) => message.toolCallId === 'creator-' + phase
      );
      const tool = done
        ? null
        : phase === 'create' && !catalog
          ? 'skill_creator_catalog'
          : 'skill_creator_' + phase;
      const available = body.tools.some((item: { id: string }) => item.id === tool);
      const args =
        tool === 'skill_creator_catalog'
          ? {}
          : phase === 'test'
            ? testReference
            : {
                requestKey: 'isolated-connected-skill',
                input: {
                  key: 'repeat',
                  name: '隔离复述技能',
                  description: '按输入复述',
                  instruction: 'Return the supplied text exactly. Do not add any other text.',
                  examples: [{ input: 'hello', expectation: 'The output is exactly hello.' }]
                }
              };
      return Response.json({
        response: {
          content: done ? 'Done' : null,
          toolCalls: tool
            ? [
                {
                  id: available
                    ? tool === 'skill_creator_catalog'
                      ? 'creator-catalog'
                      : 'creator-' + phase
                    : 'discover-' + tool,
                  name: available ? tool : 'agent.capabilities',
                  arguments: JSON.stringify(available ? args : { names: [tool] })
                }
              ]
            : [],
          usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 }
        }
      });
    };
    const options = {
      admissionRuns: true,
      hostKey: {
        id: 'isolated',
        state: async () => 'available' as const,
        current: async () => ({ keyId: 'isolated', key }),
        historical: async () => null,
        close: async () => {}
      },
      outboundEnrollment: { fetchImpl }
    };
    try {
      if (process.env.KEECO_CREATOR_REAL_MODEL) {
        const { openConnectedCodingModel } =
          await import('../scripts/acceptance/connected-coding-model.js');
        real = await openConnectedCodingModel(
          acceptancePath(),
          process.env.KEECO_CREATOR_REAL_MODEL
        );
        report.model = real.model.name;
      }
      host = await startPersonalLocal(config, options);
      const login = await host.owners.bootstrap({
        ip: '127.0.0.1',
        userAgent: 'isolated-creator'
      });
      const headers = {
        host: '127.0.0.1',
        origin: 'http://127.0.0.1',
        cookie: `${cookieName}=${login.token}`
      };
      const call = async (method: 'GET' | 'POST', url: string, payload?: object, status = 200) => {
        const response = await host!.app.inject({
          method,
          url,
          headers,
          ...(payload ? { payload } : {})
        });
        expect(response.statusCode, response.body).toBe(status);
        return response.json();
      };
      const owner = login.owner;
      const db = host.runtime.context.sqliteDatabase;
      const sealer = new SecretsAccessOutboundSealer(host.secrets!);
      const links = new SqliteAccountConnections(db, sealer);
      const connection = await links.begin({
        ownerId: owner.ownerId,
        accountId: remoteAccount,
        deviceId: newEntityId(),
        baseUrl: 'https://creator.example',
        targetScope: `cloud:${remoteTenant}`
      });
      await links.suspend(connection, 'isolated-device-key');
      await links.activate(connection);
      const trust = await SqliteDeviceTrustStore.open(db, { outboundSealer: sealer });
      await trust.recordOutboundCredential({
        targetScope: connection.targetScope,
        deviceKey: 'isolated-device-key',
        generation: 1,
        baseUrl: connection.baseUrl,
        targetTenantId: remoteTenant
      });
      const identifier =
        'connected/' +
        [connection.id, connection.deviceId!, remoteTenant, resourceId]
          .map(encodeURIComponent)
          .join('/');
      await call('POST', '/api/self/v1/models/default', { defaultModelId: identifier });
      const capabilities = (await call('GET', '/api/v1/account/capability-authorizations'))
        .capabilities;
      const required = ['skill_creator_catalog', 'skill_creator_create', 'skill_creator_test'];
      const enabled = capabilities.filter((item: { id: string }) => required.includes(item.id));
      expect(enabled).toHaveLength(required.length);
      await call('POST', '/api/v1/account/capability-settings/batch', {
        enabled: true,
        items: enabled.map(
          (item: { id: string; settingsRevision: number; definitionDigest: string }) => ({
            capability: item.id,
            revision: item.settingsRevision,
            definitionDigest: item.definitionDigest
          })
        )
      });
      const draft = await call('POST', '/api/v1/session-drafts', {}, 201);
      const turn = await call(
        'POST',
        '/api/v1/session-inputs',
        {
          submissionToken: draft.submissionToken,
          kind: 'advance',
          text: '/skill-creator Create a private skill that repeats supplied text.'
        },
        202
      );
      await expect
        .poll(
          async () =>
            (await call('GET', `/api/v1/sessions/${turn.sessionId}/creations`)).creations.length,
          { timeout: 20000 }
        )
        .toBe(1);
      await expect
        .poll(
          async () => {
            const rows = (
              await db.query('SELECT status FROM agent_runs WHERE session_id=?', [turn.sessionId])
            ).rows;
            return rows.map((row) => row.status);
          },
          { timeout: 20000 }
        )
        .toEqual(['succeeded'])
        .catch((error) => {
          throw new Error(String(error) + JSON.stringify(turns.slice(-2)));
        });
      const saved = (await call('GET', `/api/v1/sessions/${turn.sessionId}/creations`))
        .creations[0];
      expect(JSON.stringify(catalogReceipt)).toContain(identifier);
      expect(
        await host.runtime.context.personalLocalModelCatalog.catalog.listModels(owner.tenantId)
      ).toEqual([]);
      expect(candidateCalls).toBe(0);
      await host.close();
      host = await startPersonalLocal(config, options);
      phase = 'test';
      testReference = { jobId: saved.id, expectedVersion: saved.version };
      const testDraft = await call('POST', '/api/v1/session-drafts', {}, 201);
      await call(
        'POST',
        '/api/v1/session-inputs',
        {
          sessionId: turn.sessionId,
          submissionToken: testDraft.submissionToken,
          kind: 'advance',
          text: 'Test the saved skill with the conversation model.'
        },
        202
      );
      await expect
        .poll(
          async () => {
            const current = (await call('GET', `/api/v1/sessions/${turn.sessionId}/creations`))
              .creations[0];
            return ['tested', 'test_failed'].includes(current.state);
          },
          { timeout: real ? 180000 : 30000 }
        )
        .toBe(true);
      const tested = (await call('GET', `/api/v1/sessions/${turn.sessionId}/creations`))
        .creations[0];
      report.results = tested.artifacts[0].examples;
      expect(tested.state, tested.failure).toBe('tested');
      expect(tested.id).toBe(saved.id);
      expect(tested.artifacts[0].entityId).toBe(saved.artifacts[0].entityId);
      expect(candidateCalls).toBe(2);
      report.candidateCalls = candidateCalls;
      // Recheck drift, account ownership and revocation through the same connection port.
      const currentDb = host.runtime.context.sqliteDatabase;
      const currentSealer = new SecretsAccessOutboundSealer(host.secrets!);
      const currentLinks = new SqliteAccountConnections(currentDb, currentSealer);
      const connected = new LocalConnectedModels({
        links: currentLinks,
        credentials: await SqliteDeviceTrustStore.open(currentDb, {
          outboundSealer: currentSealer
        }),
        actor: async () => ({
          tenantId: owner.tenantId,
          userId: owner.userId,
          ownerId: owner.ownerId
        }),
        fetchImpl
      });
      const adapter = connectedAuthoringModels(connected, undefined);
      const actor = { tenantId: owner.tenantId, userId: owner.userId, sessionId: turn.sessionId };
      const pin = await adapter.models.capture(actor, identifier);
      capacity++;
      await expect(adapter.models.resolve(actor, identifier, pin.revisionDigest)).rejects.toThrow(
        'creator_model_changed'
      );
      capacity--;
      await expect(
        adapter.models.capture({ ...actor, userId: newEntityId() }, identifier)
      ).rejects.toThrow();
      await currentLinks.finish(connection);
      await expect(adapter.models.resolve(actor, identifier, pin.revisionDigest)).rejects.toThrow();
      expect(candidateCalls).toBe(2);
      report.passed = true;
    } finally {
      report.candidateCalls = candidateCalls;
      report.providerCalls = real?.calls ?? [];
      await host?.close();
      await real?.close();
      await rm(root, { recursive: true, force: true });
      report.cleaned = true;
      if (process.env.KEECO_CREATOR_REAL_MODEL) {
        const evidence = resolve('.local/creator-connected-model');
        await mkdir(evidence, { recursive: true });
        await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2), {
          mode: 0o600
        });
      }
    }
  },
  process.env.KEECO_CREATOR_REAL_MODEL ? 240000 : 90000
);
