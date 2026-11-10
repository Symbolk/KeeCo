// Actual installed MCP tool + shared workflow editor. No model provider or model substitute.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { MCP_SCHEMA, PLUGIN_SCHEMA } from '@keeco/imports';
import { fileDigestMcp } from '../../tests/helpers/file-digest-mcp.ts';
import { fileDigestStdioPackage } from '../../tests/helpers/file-digest-stdio.ts';
import {
  baseNode,
  definition,
  edge,
  start,
  end,
  literal,
  ref
} from '../../tests/helpers/graph-driver-fixtures.ts';

export async function checkWorkflowPluginUi({
  root,
  evidence,
  host,
  page,
  api,
  origin,
  report,
  cleanup,
  transport = 'streamable-http'
}) {
  const bytes = randomBytes(3109);
  await writeFile(join(root, 'material.bin'), bytes);
  const peer = transport === 'streamable-http' ? await fileDigestMcp(root) : undefined;
  if (peer) cleanup.push(peer.close);
  const stdio = transport === 'stdio' ? await fileDigestStdioPackage(root, bytes) : undefined;
  const approval = stdio?.approval ?? {
    url: peer.url,
    addresses: ['127.0.0.1'],
    allowPrivateNetwork: true,
    headers: {}
  };
  const actor = await api('/api/v1/me');
  const imported = await api('/api/v1/standard-plugins/imports', {
    idempotencyKey: 'ui-digest-import',
    files: [
      {
        path: 'plugin.json',
        contentBase64: Buffer.from(
          JSON.stringify({ $schema: PLUGIN_SCHEMA, name: 'workflow-digest-ui', version: '1.0.0' })
        ).toString('base64')
      },
      {
        path: 'mcp.json',
        contentBase64: Buffer.from(
          JSON.stringify({
            $schema: MCP_SCHEMA,
            mcpServers: { files: stdio?.config ?? { type: 'streamable-http', url: peer.url } }
          })
        ).toString('base64')
      },
      ...(stdio?.files ?? [])
    ]
  });
  const installed = await api('/api/v1/standard-plugins/installations', {
    packageId: imported.revision.packageId,
    idempotencyKey: 'ui-digest-install',
    scopeKind: 'user',
    scopeId: actor.id
  });
  await api('/api/v1/mcp/approvals', {
    installationId: installed.id,
    componentId: 'mcp:files',
    packageDigest: imported.revision.digest,
    expectedRevision: null,
    ...approval,
    tools: ['file_digest'],
    headers: {}
  });
  await api(`/api/v1/standard-plugins/installations/${installed.id}/enable`, {
    expectedControlVersion: installed.controlVersion
  });
  const alternative = await api('/api/v1/standard-plugins/installations', {
    packageId: imported.revision.packageId,
    idempotencyKey: 'ui-digest-install-tenant',
    scopeKind: 'tenant'
  });
  await api('/api/v1/mcp/approvals', {
    installationId: alternative.id,
    componentId: 'mcp:files',
    packageDigest: imported.revision.digest,
    expectedRevision: null,
    ...approval,
    tools: ['file_digest'],
    headers: {}
  });
  await api(`/api/v1/standard-plugins/installations/${alternative.id}/enable`, {
    expectedControlVersion: alternative.controlVersion
  });
  const plugin = (await api('/api/v1/agents/mcp-tools?scope=own')).data.find(
    (tool) => tool.installationHandle === installed.id
  );
  assert(plugin);
  const bindingId = `plugin-${plugin.pluginKey}`;
  const spec = definition(
    [
      start(),
      {
        ...baseNode('digest'),
        kind: 'PluginCall',
        config: { pluginCall: { pluginBindingId: bindingId, operation: 'file_digest' } },
        inputs: [
          { name: 'name', schemaRef: '#/schemas/text', expression: literal('material.bin') },
          { name: 'operation', schemaRef: '#/schemas/text', expression: literal('sha256') }
        ]
      },
      end(ref('start.value'))
    ],
    [edge('start', 'digest'), edge('digest', 'end')]
  );
  spec.pluginBindings = [
    {
      id: bindingId,
      pluginDependencyId: plugin.pluginKey,
      operations: ['file_digest'],
      packageSource: { installationHandle: alternative.id, componentKey: plugin.componentKey }
    }
  ];
  spec.dependencyRequirements = [
    { id: plugin.pluginKey, kind: 'plugin', revisionDigest: plugin.definitionRevisionDigest }
  ];
  const workflow = await api('/api/v1/workflows', { name: '文件摘要流程', spec });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(origin + '/market/workflows/detail?id=' + workflow.id);
  await page.getByRole('button', { name: '打开编排', exact: true }).click();
  const node = page.locator('[data-flowgram-node-form="PluginCall"]');
  await node.getByRole('button', { name: /^展开.*节点$/ }).click();
  const picker = node.getByRole('combobox', { name: '插件', exact: true });
  await picker.click();
  await picker.press('ArrowDown');
  await page.screenshot({
    path: join(evidence, 'mcp-installation-choices.png'),
    animations: 'disabled'
  });
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes('/api/v1/workflows/draft/save') && response.status() === 200
    ),
    page
      .getByText(
        `${plugin.displayName} · ${plugin.componentKey} · 个人 · ${plugin.packageVersion} · 插件`,
        { exact: true }
      )
      .last()
      .click()
  ]);
  const savedDraft = await api(`/api/v1/workflows/draft?workflowId=${workflow.id}`);
  assert.deepEqual(savedDraft.spec.pluginBindings[0].packageSource, {
    installationHandle: installed.id,
    componentKey: plugin.componentKey
  });
  await page.reload();
  await node.waitFor();
  if ((await node.getAttribute('data-flowgram-node-expanded')) !== 'true') {
    await node.getByRole('button', { name: /^展开.*节点$/ }).click();
  }
  await picker.waitFor();
  assert((await node.innerText()).includes('个人 · 1.0.0'));
  await picker.focus();
  await picker.press('ArrowDown');
  await page.screenshot({
    path: join(evidence, 'mcp-installation-picker-desktop.png'),
    animations: 'disabled'
  });
  await picker.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await picker.focus();
  await picker.press('ArrowDown');
  const popup = page.locator('.ant-select-dropdown:visible').last();
  await popup.waitFor();
  // Check actual alignment after the popup motion, including a partly off-screen anchor.
  let bounds;
  for (let attempt = 0; attempt < 20; attempt++) {
    bounds = await popup.boundingBox();
    if (bounds && bounds.x >= -1 && bounds.x + bounds.width <= 391) break;
    await delay(50);
  }
  assert(bounds && bounds.x >= -1 && bounds.x + bounds.width <= 391, JSON.stringify(bounds));
  await page.screenshot({
    path: join(evidence, 'mcp-installation-picker-390.png'),
    animations: 'disabled'
  });
  await picker.press('Escape');
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.getByRole('button', { name: '试运行', exact: true }).click();
  const input = page.getByRole('textbox', { name: '调试消息', exact: true });
  await input.fill('文件摘要已核对');
  await input.press('Enter');
  await page.waitForURL((url) => url.searchParams.has('execution'));
  const executionId = new URL(page.url()).searchParams.get('execution');
  assert(executionId);
  let detail;
  for (let attempt = 0; attempt < 100; attempt++) {
    detail = await api(`/api/runtime/v1/executions/detail?executionID=${executionId}`);
    if (detail.sessionId || ['failed', 'cancelled'].includes(detail.status)) break;
    await delay(100);
  }
  assert(detail.sessionId, JSON.stringify(detail));
  const session = await host.runtime.context.personalLocalSessions.store.getSession(
    { tenantId: actor.tenantId },
    detail.sessionId
  );
  assert(session?.mainRunId);
  const run = await host.runs.store.getRun(session.mainRunId);
  assert.equal(
    run.binding.tools.find((tool) => tool.capability === `plugin.${plugin.pluginKey}`).plugin
      .provider.sourceId,
    installed.id
  );
  const approved = new Set();
  let observation;
  for (let attempt = 0; attempt < 100; attempt++) {
    const calls = await host.runs.store.listCalls(session.mainRunId);
    for (const call of calls)
      if (call.approval?.status === 'pending' && !approved.has(call.id)) {
        assert.equal(call.capabilityId, `plugin.${plugin.pluginKey}`);
        assert.deepEqual(call.input.arguments, { name: 'material.bin', operation: 'sha256' });
        await api(`/api/v1/runs/${session.mainRunId}/approvals/${call.id}`, {
          requestDigest: call.approval.requestDigest,
          decision: 'approved'
        });
        approved.add(call.id);
      }
    observation = await api(`/api/runtime/v1/executions/observation?executionID=${executionId}`);
    if (['succeeded', 'failed', 'cancelled'].includes(observation.execution.status)) break;
    await delay(250);
  }
  assert.equal(observation.execution.status, 'succeeded', JSON.stringify(observation));
  const calls = await host.runs.store.listCalls(session.mainRunId);
  assert.equal(calls.filter((call) => call.kind === 'model').length, 0);
  assert.equal(
    calls.filter((call) => call.kind === 'tool' && call.status === 'succeeded').length,
    1
  );
  assert(
    JSON.stringify(calls[0].result).includes(createHash('sha256').update(bytes).digest('hex'))
  );
  assert.equal(peer ? peer.received.length : (await stdio.calls()).length, 1);
  await page.reload();
  await page.getByText('文件摘要已核对', { exact: true }).last().waitFor();
  assert.equal(new URL(page.url()).searchParams.get('execution'), executionId);
  await page.screenshot({
    path: join(evidence, 'mcp-workflow-result-desktop.png'),
    animations: 'disabled'
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: join(evidence, 'mcp-workflow-result-390.png'),
    animations: 'disabled'
  });
  await page.setViewportSize({ width: 1600, height: 1000 });
  report.checks.push(
    'two actual installations: editor switches from tenant installation to personal installation, saves exact packageSource, refresh restores selection; keyboard opens and dismisses picker; actual Run binding pins the chosen installation',
    `installed ${transport} MCP: shared workflow detail/editor debug prepares real candidate pins, approved tool reads temporary file, actual digest in call ledger, no model calls, refresh restores the same completed execution; tool approval used the existing HTTP decision endpoint`
  );
}
