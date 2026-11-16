// Exercise the four shipped Session plugins with an existing loopback inference server.
// Usage: node scripts/acceptance/authoring-plugins-local.mjs <private-model-config.json> [plugin...]
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { configSchema } from '@keeco/config';
import { createGovernedAdHocModelCall } from '@keeco/execution-plane';
import { newEntityId } from '@keeco/ids';
import { PersonalLocalModelAccessPolicy, ProviderCredentialResolver } from '@keeco/model-gateway';
import { localModelGovernance } from '../../apps/api/dist/local-data-models.js';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

assert(process.argv[2], 'Pass a private loopback model configuration file');
const requested = new Set(process.argv.slice(3));
for (const plugin of requested)
  assert(/^(agent|skill)-(creator|optimizer)$/.test(plugin), 'Unknown authoring plugin: ' + plugin);
const file = await open(process.argv[2], 'r');
const model = await (async () => {
  try {
    assert(((await file.stat()).mode & 0o077) === 0, 'Model config must be private');
    return JSON.parse(await file.readFile('utf8'));
  } finally {
    await file.close();
  }
})();
const url = new URL(model.baseUrl);
assert(
  url.protocol === 'http:' &&
    url.hostname === '127.0.0.1' &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash,
  'Expected a local inference endpoint'
);
assert(model.modelId && model.apiKey && model.contextLength > 0 && model.maxOutputTokens > 0);
const root = await mkdtemp(join(tmpdir(), 'keeco-authoring-plugins-'));
const key = randomBytes(32);
const origin = 'http://127.0.0.1';
let host;
try {
  const config = configSchema.parse({
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    identity: {
      mode: 'local-default',
      localOrigin: origin,
      cookieName: 'authoring_' + randomBytes(8).toString('hex')
    },
    logging: { level: 'silent' }
  });
  host = await startPersonalLocal(config, {
    admissionRuns: true,
    userTerminalHome: root,
    hostKey: {
      id: 'authoring-debug',
      state: async () => 'available',
      current: async () => ({ keyId: 'authoring-debug', key }),
      historical: async () => null,
      close: async () => {}
    }
  });
  const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated-authoring' });
  const headers = {
    host: '127.0.0.1',
    origin,
    cookie: config.identity.cookieName + '=' + boot.token
  };
  const api = async (path, payload) => {
    const response = await host.app.inject({
      method: payload === undefined ? 'GET' : 'POST',
      url: path,
      headers,
      ...(payload === undefined ? {} : { payload })
    });
    assert(
      response.statusCode < 300,
      path + ': ' + response.statusCode + ' ' + (response.json().error?.code ?? '')
    );
    return response.json();
  };
  const provider = (
    await api('/api/v1/model-providers?scope=own', {
      providerKey: 'local-authoring',
      name: 'Local inference',
      baseUrl: model.baseUrl,
      apiKey: model.apiKey
    })
  ).data;
  const entry = (
    await api('/api/v1/models?scope=own', {
      providerId: provider.id,
      modelId: model.modelId,
      name: model.modelId,
      upstreamModelId: model.modelId,
      protocol: 'openai.chat'
    })
  ).data;
  await api('/api/v1/models/update?scope=own&id=' + entry.id, {
    contextLength: model.contextLength,
    maxOutputTokens: model.maxOutputTokens
  });
  await api('/api/self/v1/models/default', { defaultModelId: entry.id });
  const commands = (await api('/api/v1/session-commands')).commands;
  const { items } = await api('/api/v1/session-plugins');
  const capabilities = (await api('/api/v1/account/capability-authorizations')).capabilities;
  const db = host.runtime.context.sqliteDatabase;
  const store = host.runtime.context.personalLocalModelCatalog.catalog;
  const generate = createGovernedAdHocModelCall({
    ...(await localModelGovernance(db)),
    store,
    policy: new PersonalLocalModelAccessPolicy(store, async (principal) => [principal]),
    credentials: new ProviderCredentialResolver(await host.secrets.box())
  });
  for (const kind of ['skill', 'agent']) {
    for (const action of ['creator', 'optimizer']) {
      const plugin = kind + '-' + action;
      if (requested.size && !requested.has(plugin)) continue;
      const command = action === 'creator' ? plugin : kind + '-optimize';
      const prefix = command.replaceAll('-', '_');
      const catalog = prefix + '_catalog';
      const operation = action === 'creator' ? prefix + '_create' : catalog;
      const operations = [...new Set([catalog, operation])];
      const selection = items.find((row) => row.packageKey === plugin)?.selection;
      assert(
        commands.some((row) => row.command === '/' + command),
        'Command unavailable: ' + command
      );
      assert(
        operations.every((op) => selection?.operations.includes(op)),
        'Session plugin unavailable: ' + plugin
      );
      const allowed = capabilities.filter(
        (c) => [...operations, 'agent.capabilities'].includes(c.id) && !c.defaultAllowed
      );
      if (allowed.length)
        await api('/api/v1/account/capability-settings/batch', {
          enabled: true,
          items: allowed.map((c) => ({
            capability: c.id,
            revision: c.settingsRevision,
            definitionDigest: c.definitionDigest
          }))
        });
      // Restrict the Session to the operations in this scenario.
      const plugins = [{ ...selection, operations }];
      await api('/api/v1/session-plugins/compose', { plugins });
      const draft = await api('/api/v1/session-drafts', {});
      const turn = await api('/api/v1/session-inputs', {
        submissionToken: draft.submissionToken,
        kind: 'advance',
        modelId: entry.id,
        plugins,
        executionOptions: {
          approvalMode: 'full_access',
          taskMode: action === 'creator' ? 'execute' : 'ask'
        },
        text:
          action === 'creator'
            ? '使用选中的插件创建一个私有' +
              (kind === 'skill' ? '技能' : '智能体') +
              '草稿，不测试、不发布。名称：原文回显；描述：原样回复输入；指令：只原样回复输入，不增删字符。样例输入：苹果；期望：苹果。使用本会话默认模型和默认本机运行；无需关联技能、插件或沙箱。读取目录一次后，只调用一次 ' +
              operation +
              ' 保存这一个草稿，requestKey 为 echo-draft。收到回执后回复保存结果。'
            : '我想查看已选择插件的可用资源。请调用 ' +
              operation +
              ' 读取当前目录；读取成功后只回复“已查看目录”。'
      });
      const deadline = Date.now() + 240000;
      let run;
      while (Date.now() < deadline) {
        const row = (
          await db.query(
            'SELECT id FROM agent_runs WHERE session_id=? ORDER BY created_at LIMIT 1',
            [turn.sessionId]
          )
        ).rows[0];
        if (row) run = await host.runs.store.getRun(String(row.id));
        if (run && ['succeeded', 'failed', 'canceled'].includes(run.status)) break;
        await delay(250);
      }
      assert.equal(
        run?.status,
        'succeeded',
        plugin + ': ' + JSON.stringify(run?.failure ?? run?.status)
      );
      assert(
        run.binding.pluginComposition.some((row) => row.entry.id === 'keeco-' + plugin),
        'Missing sealed module: ' + plugin
      );
      const calls = (
        await db.query(
          'SELECT kind,provider_or_tool,receipt FROM agent_call_correlations WHERE run_id=? AND receipt IS NOT NULL',
          [run.id]
        )
      ).rows;
      const tools = calls
        .filter((r) => r.kind === 'tool')
        .map((r) => ({ id: r.provider_or_tool, receipt: JSON.parse(r.receipt) }));
      assert(
        tools.some(
          (t) =>
            t.id === operation && t.receipt.outcome === 'succeeded' && !t.receipt.result?.isError
        ),
        plugin +
          ': missing successful tool receipt; tools=' +
          tools.map((t) => t.id + ':' + t.receipt.outcome).join(',')
      );
      const models = calls.filter(
        (r) => r.kind === 'model' && JSON.parse(r.receipt).outcome === 'succeeded'
      );
      assert(models.length > 0, 'Missing model receipt: ' + plugin);
      if (action === 'creator') {
        const { creations } = await api('/api/v1/sessions/' + turn.sessionId + '/creations');
        assert(
          creations.some(
            (job) =>
              job.state === 'draft' && job.artifacts.some((a) => a.kind === kind && !a.publication)
          ),
          'Private draft missing: ' + plugin
        );
      }
      let proposalTokens;
      if (action === 'optimizer') {
        const strategy = host.runtime.context.optimizationRegistry.registry.resolve(kind);
        assert(strategy.pin.code, 'Expected a retained optimizer');
        const proposal = await strategy.propose(
          {
            instruction: '给输入加一个标签。',
            development: [
              {
                id: 'd1',
                prompt: '我很开心。',
                checks: ['输出格式是单个标签'],
                critical: true,
                weight: 1
              }
            ],
            failures: ['输出了一段解释，标签不明确。'],
            iteration: 0
          },
          async (system, data) => {
            const response = await generate({
              tenantId: boot.owner.tenantId,
              userId: boot.owner.userId,
              modelIdentifier: entry.id,
              generate: {
                instructions: [system],
                transcript: [{ role: 'user', content: data }],
                tools: [],
                stream: false,
                signal: AbortSignal.timeout(100000),
                responseFormat: 'json_object',
                auditRequestId: newEntityId(),
                callBudget: {
                  maxInputTokens: model.contextLength,
                  inputAccounting: 'capacity-reservation',
                  maxOutputTokens: Math.min(1024, model.maxOutputTokens),
                  outputReservationTokens: model.maxOutputTokens
                }
              }
            });
            proposalTokens = response.usage.totalTokens;
            assert(proposalTokens > 0);
            return response.content;
          }
        );
        assert(
          proposal.instruction.trim() && proposal.hypothesis.trim(),
          'Incomplete proposed revision'
        );
      }
      console.log(
        JSON.stringify({
          plugin,
          command,
          operation,
          model: model.modelId,
          sessionModelCalls: models.length,
          ...(action === 'creator' ? { draft: kind } : {}),
          ...(proposalTokens ? { proposalTokens, adopted: false } : {}),
          status: run.status
        })
      );
    }
  }
} finally {
  try {
    await host?.close();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
