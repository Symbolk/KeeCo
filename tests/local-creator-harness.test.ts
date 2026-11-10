import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import type { BusinessWorkflowView } from '@keeco/contracts';

it.each([
  { command: 'skill-creator', direct: false },
  { command: 'business-system', direct: false },
  { command: 'skill-creator', direct: true }
] as const)(
  'saves and recovers /$command through SQLite Harness (direct=$direct)',
  async ({ command, direct }) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-local-creator-harness-'));
    let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
    let requests = 0;
    const errors: string[] = [];
    let stage: 'create' | 'test' | 'optimize' | 'workflow' = 'create';
    const prefix = command.replaceAll('-', '_');
    let jobReference: { jobId: string; expectedVersion: number } | undefined;
    let workflowPhase = 0;
    let workflowState: BusinessWorkflowView | undefined;
    let workflowDelivery: { instruction: string; contract: unknown } | undefined;
    let workflowTrace: unknown;
    const workflowTools = [
      'business_web_workflow',
      'business_web_execute',
      'business_system_create',
      'browser.open',
      'browser.observe',
      'browser.act'
    ];
    const findWorkflow = (value: unknown): BusinessWorkflowView | undefined => {
      if (typeof value === 'string') {
        try {
          return findWorkflow(JSON.parse(value));
        } catch {
          return;
        }
      }
      if (!value || typeof value !== 'object') return;
      if (
        'workflow' in value &&
        value.workflow &&
        typeof value.workflow === 'object' &&
        'analyses' in value.workflow
      )
        return value.workflow as BusinessWorkflowView;
      for (const item of Object.values(value)) {
        const found = findWorkflow(item);
        if (found) return found;
      }
      return;
    };
    const findDelivery = (value: unknown): typeof workflowDelivery => {
      if (typeof value === 'string') {
        try {
          return findDelivery(JSON.parse(value));
        } catch {
          return;
        }
      }
      if (!value || typeof value !== 'object') return;
      if ('instruction' in value && typeof value.instruction === 'string' && 'contract' in value)
        return { instruction: value.instruction, contract: value.contract };
      for (const item of Object.values(value)) {
        const found = findDelivery(item);
        if (found) return found;
      }
      return;
    };
    const wire = createServer(async (req, res) => {
      if (req.method === 'GET' && req.url === '/fixture/') {
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.end(
          '<!doctype html><input aria-label="客户"><button onclick="document.querySelector(\'[role=status]\').textContent=document.querySelector(\'input\').value">查询</button><output role="status" aria-label="查询结果">未查询</output>'
        );
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      requests++;
      const tools = body.tools ?? [];
      if (stage === 'workflow')
        workflowTrace = {
          tools: tools.map((tool: { function: { name: string } }) => tool.function.name),
          tail: (body.messages ?? []).slice(-2),
          phase: workflowPhase
        };
      const noTools = tools.length === 0;
      if (stage === 'workflow') {
        const receipt = (body.messages ?? []).find(
          (message: { role: string; tool_call_id?: string }) =>
            message.role === 'tool' && message.tool_call_id === `fixture-workflow-${workflowPhase}`
        );
        if (receipt) {
          workflowState = findWorkflow(receipt) ?? workflowState;
          workflowDelivery = findDelivery(receipt) ?? workflowDelivery;
          workflowPhase++;
        }
      }
      const toolName =
        stage === 'workflow'
          ? workflowPhase === 1
            ? 'browser.open'
            : workflowPhase === 13
              ? 'business_system_create'
              : [5, 6, 9, 10].includes(workflowPhase)
                ? 'business_web_execute'
                : 'business_web_workflow'
          : stage === 'test'
            ? `${prefix}_test`
            : `${prefix}_create`;
      const chosen = tools.find(
        (t: { function: { name: string } }) =>
          t.function.name === toolName.replaceAll('.', '_') &&
          (stage !== 'workflow' ||
            workflowTools.every((name) =>
              tools.some(
                (item: { function: { name: string } }) =>
                  item.function.name === name.replaceAll('.', '_')
              )
            ))
      );
      const discovery = tools.find(
        (t: { function: { name: string } }) => t.function.name === 'agent_capabilities'
      );
      const completed = (body.messages ?? []).some(
        (m: { role: string; tool_call_id?: string; content?: string }) =>
          m.role === 'tool' && m.tool_call_id === `fixture-${stage}`
      );
      errors.push(
        ...(body.messages ?? [])
          .filter(
            (m: { role: string; content?: string }) =>
              m.role === 'tool' && m.content?.startsWith('Error:')
          )
          .map((m: { content: string }) => m.content)
      );
      let fn =
        noTools || stage === 'optimize' || completed
          ? null
          : chosen
            ? {
                name: chosen.function.name,
                arguments: JSON.stringify(
                  stage === 'workflow'
                    ? {
                        request: {
                          operation: 'create',
                          name: '自然语言能力草稿',
                          goal: '查询指定客户的订单',
                          entryUrl: 'https://example.test/'
                        }
                      }
                    : stage === 'test'
                      ? jobReference
                      : {
                          requestKey: 'isolated-creator-draft',
                          input:
                            command === 'business-system'
                              ? {
                                  contract: {
                                    schema: 'keeco.business-web/v1',
                                    name: '隔离业务技能',
                                    goal: '确认工作台标题',
                                    entryUrl: 'https://example.test/',
                                    parameters: [],
                                    steps: [
                                      {
                                        kind: 'check',
                                        key: 'ready',
                                        title: '检查标题',
                                        after: [{ target: { role: 'heading', name: '工作台' } }]
                                      }
                                    ]
                                  },
                                  examples: [
                                    {
                                      kind: 'normal',
                                      input: '查看工作台',
                                      expectation: '核验标题'
                                    },
                                    {
                                      kind: 'boundary',
                                      input: '登录过期',
                                      expectation: '请求用户接管'
                                    }
                                  ]
                                }
                              : {
                                  key: 'isolated-skill',
                                  name: '隔离技能',
                                  description: '仅用于隔离验收',
                                  instruction: 'Return the supplied text.',
                                  examples: [{ input: 'hello', expectation: 'hello' }]
                                }
                        }
                )
              }
            : discovery
              ? {
                  name: discovery.function.name,
                  arguments: JSON.stringify({
                    names: stage === 'workflow' ? workflowTools : [toolName]
                  })
                }
              : null;
      if (stage === 'workflow' && chosen) {
        const entryUrl = `http://127.0.0.1:${(wire.address() as { port: number }).port}/fixture/`;
        const target = { role: 'textbox', name: '客户' };
        const result = { role: 'status', name: '查询结果' };
        const contract = {
          schema: 'keeco.business-web/v1',
          name: '自然语言能力草稿',
          goal: '查询指定客户的订单',
          entryUrl,
          parameters: [{ name: 'customer', description: '客户' }],
          steps: [
            {
              key: 'fill',
              title: '填写客户',
              kind: 'fill',
              target,
              value: { source: 'parameter', name: 'customer' },
              after: [{ target, value: { source: 'parameter', name: 'customer' } }]
            },
            {
              key: 'search',
              title: '查询',
              kind: 'click',
              target: { role: 'button', name: '查询' },
              after: [{ target: result }]
            }
          ]
        };
        const id = workflowState?.id;
        const executionId = workflowState?.executions.at(-1)?.id;
        const request =
          workflowPhase === 0
            ? { operation: 'create', name: contract.name, goal: contract.goal, entryUrl }
            : workflowPhase === 2
              ? { operation: 'inspect', id }
              : workflowPhase === 3
                ? {
                    operation: 'compile',
                    id,
                    expectedVersion: workflowState!.version,
                    contract,
                    evidenceIds: [workflowState!.analyses[0]!.id],
                    criteria: [
                      {
                        title: '客户匹配实际结果',
                        assertion: {
                          target: result,
                          value: { source: 'parameter', name: 'customer' }
                        }
                      }
                    ]
                  }
                : [4, 8].includes(workflowPhase)
                  ? {
                      operation: 'start',
                      id,
                      revision: 1,
                      inputs: { customer: workflowPhase === 4 ? '甲' : '乙' }
                    }
                  : [5, 6, 9, 10].includes(workflowPhase)
                    ? {
                        operation: 'advance',
                        id,
                        executionId,
                        stepIndex: [5, 9].includes(workflowPhase) ? 0 : 1
                      }
                    : [7, 11].includes(workflowPhase)
                      ? { operation: 'verify', id, executionId }
                      : { operation: 'export', id, revision: 1 };
        fn =
          workflowPhase > 13
            ? null
            : {
                name: chosen.function.name,
                arguments: JSON.stringify(
                  workflowPhase === 1
                    ? { url: entryUrl }
                    : workflowPhase === 13
                      ? {
                          requestKey: 'verified-business-skill',
                          input: {
                            contract: workflowDelivery!.contract,
                            instruction: workflowDelivery!.instruction,
                            examples: [
                              {
                                kind: 'normal',
                                input: '查询甲客户',
                                expectation: '查询结果属于甲客户'
                              },
                              {
                                kind: 'boundary',
                                input: '查询无记录客户',
                                expectation: '明确显示无结果，不编造订单'
                              }
                            ]
                          }
                        }
                      : request
                )
              };
      }
      const content = noTools
        ? JSON.stringify(body.messages).includes('严格包含 passed')
          ? JSON.stringify({ passed: true, detail: '实际输出与输入一致' })
          : 'hello'
        : '私有技能任务已处理';
      if (!body.stream) {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 }
          })
        );
        return;
      }
      if (requests > 80) {
        res.writeHead(400);
        res.end('fixture sequence did not settle');
        return;
      }
      const delta = fn
        ? {
            tool_calls: [
              {
                index: 0,
                id: chosen
                  ? stage === 'workflow'
                    ? `fixture-workflow-${workflowPhase}`
                    : `fixture-${stage}`
                  : 'fixture-discover',
                type: 'function',
                function: fn
              }
            ]
          }
        : { content };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: fn ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } })}\n\ndata: [DONE]\n\n`
      );
    });
    await new Promise<void>((done) => wire.listen(0, '127.0.0.1', done));
    let uiPort: number | undefined;
    if (process.env.KEECO_BUSINESS_SESSION_UI === '1') {
      const socket = createServer();
      await new Promise<void>((done) => socket.listen(0, '127.0.0.1', done));
      uiPort = (socket.address() as { port: number }).port;
      await new Promise<void>((done) => socket.close(() => done()));
    }
    const config = configSchema.parse({
      ...(uiPort
        ? {
            dev: {
              ui: {
                upstream: `http://127.0.0.1:${uiPort}`,
                additionalOrigins: [`http://127.0.0.1:${uiPort}`]
              }
            }
          }
        : {}),
      personal: {
        dataRoot: root,
        externalAgents: {
          codex: null,
          claudeCode: null,
          opencode: null,
          zcode: null,
          workbuddy: null
        }
      },
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_creator_harness'
      },
      logging: { level: 'silent' },
      browserUse: {
        launchRoot: join(root, 'browser'),
        devServices: [
          {
            host: '127.0.0.1',
            port: (wire.address() as { port: number }).port,
            label: 'business-fixture'
          }
        ]
      }
    });
    const key = randomBytes(32);
    const options = {
      admissionRuns: true,
      hostKey: {
        id: 'isolated',
        state: async () => 'available' as const,
        current: async () => ({ keyId: 'isolated', key }),
        historical: async () => null,
        close: async () => {}
      }
    };
    try {
      host = await startPersonalLocal(config, options);
      const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
      const headers = {
        host: '127.0.0.1',
        origin: 'http://127.0.0.1',
        cookie: `${config.identity.cookieName}=${boot.token}`
      };
      const call = async (method: 'GET' | 'POST', url: string, payload?: object, status = 200) => {
        const r = await host!.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
        expect(r.statusCode, r.body).toBe(status);
        return r.json();
      };
      const me = await call('GET', '/api/v1/me');
      const commands = await call('GET', '/api/v1/session-commands');
      expect(commands.commands.map((c: { command: string }) => c.command)).toEqual(
        expect.arrayContaining(['/agent-creator', '/skill-creator', '/business-system'])
      );
      const provider = await call(
        'POST',
        '/api/v1/model-providers?scope=own',
        {
          providerKey: 'creator',
          name: 'Creator fixture',
          baseUrl: `http://127.0.0.1:${(wire.address() as { port: number }).port}/v1`,
          apiKey: 'fixture-only'
        },
        201
      );
      const model = await call(
        'POST',
        '/api/v1/models?scope=own',
        {
          providerId: provider.data.id,
          modelId: 'fixture',
          name: 'Fixture',
          upstreamModelId: 'fixture',
          protocol: 'openai.chat',
          contextLength: 32768,
          maxOutputTokens: 512
        },
        201
      );
      await call('POST', '/api/self/v1/models/default', { defaultModelId: model.data.id });
      const capabilities = (await call('GET', '/api/v1/account/capability-authorizations'))
        .capabilities;
      const required = [
        ...new Set([
          'agent.capabilities',
          `${prefix}_create`,
          `${prefix}_test`,
          ...(command === 'business-system' ? workflowTools : [])
        ])
      ];
      const selected = capabilities.filter((item: { id: string }) => required.includes(item.id));
      expect(selected).toHaveLength(required.length);
      await call('POST', '/api/v1/account/capability-settings/batch', {
        enabled: true,
        // Session bookkeeping is governed by the existing Session authority and
        // rejects account-setting writes; only resource operations need this grant.
        items: selected
          .filter((capability: { defaultAllowed: boolean }) => !capability.defaultAllowed)
          .map(
            (capability: { id: string; settingsRevision: number; definitionDigest: string }) => ({
              capability: capability.id,
              revision: capability.settingsRevision,
              definitionDigest: capability.definitionDigest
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
          text: direct ? 'Save a private skill.' : `/${command} Save a private skill.`
        },
        202
      );
      let run: Awaited<ReturnType<NonNullable<typeof host.runs>['store']['getRun']>> = null;
      for (let i = 0; i < 300; i++) {
        const row = (
          await host.runtime.context.sqliteDatabase.query(
            'SELECT id FROM agent_runs WHERE session_id=? LIMIT 1',
            [turn.sessionId]
          )
        ).rows[0];
        run = row ? await host.runs!.store.getRun(String(row.id)) : null;
        if (run && ['succeeded', 'failed', 'canceled'].includes(run.status)) break;
        await new Promise((done) => setTimeout(done, 30));
      }
      expect(
        run?.status,
        JSON.stringify({ failure: run?.failure, errors: errors.slice(0, 2) })
      ).toBe('succeeded');
      expect(errors).toEqual([]);
      const created = (await call('GET', `/api/v1/sessions/${turn.sessionId}/creations`)).creations;
      expect(created).toHaveLength(1);
      expect(created[0].artifacts).toHaveLength(1);
      const raw = (
        await host.runtime.context.sqliteDatabase.query('SELECT body FROM session_creations')
      ).rows;
      expect(raw).toHaveLength(1);
      const job = JSON.parse(String(raw[0]!.body));
      if (direct) expect(job.origin).toBeUndefined();
      else expect(job.origin.inputId).toBeTruthy();
      const owner = await host.owners.current();
      expect(job.creation).toMatchObject({
        creator: { kind: 'local-owner', id: owner!.ownerId },
        deviceId: owner!.deviceId,
        sessionId: turn.sessionId,
        source: direct
          ? {
              kind: 'native-tool',
              runId: run!.id,
              capabilityId: `${prefix}_create`
            }
          : {
              kind: 'session-input',
              inputId: job.origin.inputId,
              inputSeq: job.origin.inputSeq
            }
      });
      expect(job.modelOrigin).toMatchObject({
        runId: run!.id,
        sessionId: turn.sessionId,
        bindingDigest: run!.binding!.closureDigest,
        principal: { subjectId: me.scope.userId }
      });
      expect(job.pins['skill.create'].code.artifacts.length).toBeGreaterThan(1);
      const codeOwner = (
        await host.runtime.context.sqliteDatabase.query(
          'SELECT id FROM authoring_code_owner WHERE singleton=1'
        )
      ).rows[0]!.id;
      expect(codeOwner).not.toBe(me.scope.userId);
      for (const pin of job.pins['skill.create'].code.artifacts) {
        const row = (
          await host.runtime.context.sqliteDatabase.query(
            'SELECT created_by FROM artifacts WHERE id=?',
            [pin.artifactId]
          )
        ).rows[0];
        expect(row?.created_by).toBe(codeOwner);
      }
      expect(job.artifacts[0].draft.kind).toBe('skill');
      expect(job.artifacts[0].publication).toBeUndefined();
      if (command === 'business-system') {
        expect(job.input.contract.schema).toBe('keeco.business-web/v1');
        expect(job.artifacts[0].content.instruction).toContain('business-web-contract');
        stage = 'workflow';
        const naturalDraft = await call('POST', '/api/v1/session-drafts', {}, 201);
        const natural = await call(
          'POST',
          '/api/v1/session-inputs',
          {
            submissionToken: naturalDraft.submissionToken,
            kind: 'advance',
            text: '帮我把这个系统的客户订单查询做成可复用能力。'
          },
          202
        );
        let workflows: BusinessWorkflowView[] = [];
        for (let i = 0; i < 1000; i++) {
          workflows = (
            await call('GET', `/api/v1/sessions/${natural.sessionId}/business-workflows`)
          ).workflows;
          const activeRows = (
            await host.runtime.context.sqliteDatabase.query(
              'SELECT id FROM agent_runs WHERE session_id=?',
              [natural.sessionId]
            )
          ).rows;
          for (const row of activeRows)
            for (const pending of (await call('GET', `/api/v1/runs/${String(row.id)}/approvals`))
              .approvals) {
              if (pending.status === 'pending') {
                expect(workflowTools).toContain(pending.capabilityId);
                await call('POST', `/api/v1/runs/${String(row.id)}/approvals/${pending.callId}`, {
                  requestDigest: pending.requestDigest,
                  decision: 'approved'
                });
              }
            }
          if (
            workflowPhase > 13 &&
            workflows[0]?.executions.filter((e) => e.status === 'passed').length === 2
          )
            break;
          await new Promise((done) => setTimeout(done, 30));
        }
        const workflowRuns = (
          await host.runtime.context.sqliteDatabase.query(
            'SELECT id FROM agent_runs WHERE session_id=?',
            [natural.sessionId]
          )
        ).rows;
        const workflowRun = workflowRuns[0]
          ? await host.runs!.store.getRun(String(workflowRuns[0].id))
          : null;
        expect(
          workflows,
          JSON.stringify({
            errors,
            trace: workflowTrace,
            status: workflowRun?.status,
            failure: workflowRun?.failure,
            output: workflowRun?.output
          })
        ).toHaveLength(1);
        expect(
          workflows[0]!.executions.filter((e) => e.status === 'passed'),
          JSON.stringify({ phase: workflowPhase, errors, workflow: workflows[0] })
        ).toHaveLength(2);
        expect(workflows[0]).toMatchObject({
          sessionId: natural.sessionId,
          name: '自然语言能力草稿'
        });
        const generated = (await call('GET', `/api/v1/sessions/${natural.sessionId}/creations`))
          .creations;
        expect(generated).toHaveLength(1);
        expect(generated[0].artifacts[0].instruction).toBe(workflowDelivery!.instruction);
        expect(generated[0].artifacts[0].instruction).toContain('business_web_execute');
        if (process.env.KEECO_BUSINESS_SESSION_UI === '1') {
          const { verifyBusinessSessionUI } = await import('./helpers/business-session-ui.js');
          const address = host.app.server.address();
          await verifyBusinessSessionUI({
            root,
            uiPort: uiPort!,
            port: (address as { port: number }).port,
            cookieName: config.identity.cookieName,
            token: boot.token,
            sessionId: natural.sessionId,
            workflowId: workflows[0]!.id
          });
        }
        const detail = await call('GET', `/api/v1/business-workflows/${workflows[0]!.id}`);
        expect(detail.workflow.id).toBe(workflows[0]!.id);
        expect(
          (await call('GET', `/api/v1/sessions/${turn.sessionId}/business-workflows`)).workflows
        ).toHaveLength(0);
        const denied = await host.app.inject({
          method: 'GET',
          url: `/api/v1/business-workflows/${newEntityId()}`,
          headers
        });
        expect(denied.statusCode).toBe(404);
        await host.close();
        host = await startPersonalLocal(config, options);
        const recovered = await call('GET', `/api/v1/sessions/${turn.sessionId}/creations`);
        expect(recovered.creations[0].id).toBe(job.id);
        expect(recovered.creations[0].artifacts[0].entityId).toBe(job.artifacts[0].draft.entityId);
        expect(
          JSON.parse(
            String(
              (
                await host.runtime.context.sqliteDatabase.query(
                  'SELECT body FROM session_creations WHERE id=?',
                  [job.id]
                )
              ).rows[0]!.body
            )
          ).creation
        ).toEqual(job.creation);
        expect(
          (await call('GET', `/api/v1/business-workflows/${workflows[0]!.id}`)).workflow.id
        ).toBe(workflows[0]!.id);
        return;
      }
      const foreign = await host.app.inject({
        url: `/api/v1/sessions/${newEntityId()}/creations`,
        headers
      });
      expect(foreign.statusCode).toBe(404);
      stage = 'test';
      jobReference = { jobId: job.id, expectedVersion: created[0].version };
      const testDraft = await call('POST', '/api/v1/session-drafts', {}, 201);
      await call(
        'POST',
        '/api/v1/session-inputs',
        {
          sessionId: turn.sessionId,
          submissionToken: testDraft.submissionToken,
          kind: 'advance',
          text: 'Test the stored Skill using its saved example.'
        },
        202
      );
      let tested: { state: string; version: number } | undefined;
      for (let i = 0; i < 500; i++) {
        tested = (await call('GET', `/api/v1/sessions/${turn.sessionId}/creations`)).creations[0];
        if (tested?.state === 'tested') break;
        await new Promise((done) => setTimeout(done, 30));
      }
      expect(tested?.state, JSON.stringify({ tested, errors: errors.slice(-2) })).toBe('tested');
      // The artifact receipt precedes the enclosing conversation's final turn.
      // Wait before changing the protocol fixture phase or stopping its host.
      await expect
        .poll(
          async () => {
            const session = (await call('GET', `/api/v1/sessions/${turn.sessionId}`)).session;
            return (await host!.runs!.store.getRun(session.mainRunId))?.status;
          },
          { timeout: 15000 }
        )
        .toBe('succeeded');
      const prepared = (
        await call('POST', `/api/v1/sessions/${turn.sessionId}/creations/${job.id}/prepare`, {
          expectedVersion: tested!.version
        })
      ).creation;
      const published = (
        await call('POST', `/api/v1/sessions/${turn.sessionId}/creations/${job.id}/decision`, {
          confirmationId: prepared.confirmation.id,
          digest: prepared.confirmation.digest,
          decision: 'publish'
        })
      ).creation;
      expect(published.state).toBe('published');
      const skillId = job.artifacts[0].draft.entityId;
      const revisionId = published.artifacts[0].publication.revisionId;
      stage = 'optimize';
      const optDraft = await call('POST', '/api/v1/session-drafts', {}, 201);
      const optTurn = await call(
        'POST',
        '/api/v1/session-inputs',
        {
          submissionToken: optDraft.submissionToken,
          kind: 'advance',
          text: '/skill-optimize Verify the published private Skill.'
        },
        202
      );
      let opt: { id: string; state: string; version: number } | undefined;
      for (let i = 0; i < 240; i++) {
        opt = (await call('GET', `/api/v1/sessions/${optTurn.sessionId}/optimizations`))
          .optimizations[0];
        if (opt) break;
        await new Promise((done) => setTimeout(done, 30));
      }
      expect(opt?.state).toBe('collecting');
      await expect
        .poll(
          async () => {
            const session = (await call('GET', `/api/v1/sessions/${optTurn.sessionId}`)).session;
            return (await host!.runs!.store.getRun(session.mainRunId))?.status;
          },
          { timeout: 15000 }
        )
        .toBe('succeeded');
      const suite = await call(
        'POST',
        `/api/v1/sessions/${optTurn.sessionId}/optimizations/suites`,
        {
          name: 'Isolated quality suite',
          skillId,
          cases: [
            {
              id: 'dev',
              partition: 'train',
              prompt: 'hello',
              checks: [{ kind: 'exact', value: 'hello' }]
            },
            {
              id: 'holdout',
              partition: 'holdout',
              prompt: 'hidden-input',
              checks: [{ kind: 'exact', value: 'hello' }]
            }
          ]
        }
      );
      const ready = (
        await call(
          'POST',
          `/api/v1/sessions/${optTurn.sessionId}/optimizations/${opt!.id}/configure`,
          {
            expectedVersion: opt!.version,
            targetId: skillId,
            suiteId: suite.id,
            budget: { maxIterations: 1, maxModelCalls: 2, maxWallTimeMs: 60000 }
          }
        )
      ).optimization;
      expect(ready.state).toBe('ready');
      expect(JSON.stringify(ready)).not.toContain('hidden-input');
      await call(
        'POST',
        `/api/v1/sessions/${optTurn.sessionId}/optimizations/${opt!.id}/run`,
        { expectedVersion: ready.version },
        202
      );
      let settled: { state: string; usage: { calls: number } } | undefined;
      for (let i = 0; i < 500; i++) {
        settled = (await call('GET', `/api/v1/sessions/${optTurn.sessionId}/optimizations`))
          .optimizations[0];
        if (settled && settled.state !== 'running' && settled.state !== 'ready') break;
        await new Promise((done) => setTimeout(done, 30));
      }
      expect(settled?.state, JSON.stringify(settled)).toBe('no_improvement');
      expect(settled!.usage.calls).toBe(1);
      const retainedOrigin = JSON.parse(
        String(
          (
            await host.runtime.context.sqliteDatabase.query(
              'SELECT body FROM session_creations WHERE id=?',
              [job.id]
            )
          ).rows[0]!.body
        )
      ).modelOrigin;
      const before = requests;
      await host.close();
      host = await startPersonalLocal(config, options);
      expect(
        JSON.parse(
          String(
            (
              await host.runtime.context.sqliteDatabase.query(
                'SELECT body FROM session_creations WHERE id=?',
                [job.id]
              )
            ).rows[0]!.body
          )
        ).modelOrigin
      ).toEqual(retainedOrigin);
      const recovered = (await call('GET', `/api/v1/sessions/${turn.sessionId}/creations`))
        .creations;
      expect(recovered.map((j: { id: string }) => j.id)).toEqual([job.id]);
      expect(
        JSON.parse(
          String(
            (
              await host.runtime.context.sqliteDatabase.query(
                'SELECT body FROM session_creations WHERE id=?',
                [job.id]
              )
            ).rows[0]!.body
          )
        ).creation
      ).toEqual(job.creation);
      expect(recovered[0].artifacts[0].publication.revisionId).toBe(revisionId);
      const restoredOpt = (await call('GET', `/api/v1/sessions/${optTurn.sessionId}/optimizations`))
        .optimizations[0];
      expect(restoredOpt).toMatchObject({
        id: opt!.id,
        state: 'no_improvement',
        usage: { calls: 1 }
      });
      expect(
        (
          await call('GET', `/api/v1/sessions/${optTurn.sessionId}/optimizations/catalog`)
        ).suites.map((row: { id: string }) => row.id)
      ).toContain(suite.id);
      expect(requests).toBe(before);
      expect((await call('GET', '/api/v1/session-commands')).commands).toEqual(commands.commands);
    } finally {
      await host?.close();
      await new Promise<void>((done) => wire.close(() => done()));
      await rm(root, { recursive: true, force: true });
    }
  },
  process.env.KEECO_BUSINESS_SESSION_UI === '1' ? 180_000 : 60_000
);
