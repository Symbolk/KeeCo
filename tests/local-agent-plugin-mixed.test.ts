import { randomBytes, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { stringify } from 'yaml';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it('imports a portable Skill + stdio package through the shared UI and executes both in an isolated local session', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-agentplugins-mixed-'));
  const desktopMode = process.env.KEECO_TEST_AGENT_PLUGIN_DESKTOP === '1';
  const evidence = desktopMode
    ? '.local/agentplugins-desktop-acceptance'
    : '.local/agentplugins-acceptance';
  await mkdir(evidence, { recursive: true });
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  let browser: import('playwright').Browser | undefined;
  let desktop: import('playwright').ElectronApplication | undefined;
  let desktopPage: import('playwright').Page | undefined;
  let inspected: import('playwright').Page | undefined;
  const seen: unknown[] = [];
  const pageErrors: string[] = [];
  const report: Record<string, unknown> = {
    passed: false,
    cleaned: false,
    pageErrors,
    desktop: desktopMode,
    installedPackage: false
  };
  const wire = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString());
    seen.push(body);
    const tool = body.tools?.find((t: { function: { description?: string } }) =>
      t.function.description?.includes('Echo portable plugin')
    );
    const result =
      tool &&
      body.messages?.some((m: { tool_calls?: { function: { name: string } }[] }) =>
        m.tool_calls?.some((c) => c.function.name === tool.function.name)
      );
    const call =
      tool && !result
        ? { name: tool.function.name, arguments: JSON.stringify({ value: 'portable-skill-echo' }) }
        : !tool && body.tools?.length
          ? {
              name: 'agent_capabilities',
              arguments: JSON.stringify({ query: 'Echo portable plugin' })
            }
          : null;
    if (body.stream) {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const delta = call
        ? {
            tool_calls: [
              { index: 0, id: 'portable-call-' + call.name, type: 'function', function: call }
            ]
          }
        : { content: 'portable-skill-echo 已通过标准插件返回' };
      response.end(
        `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: call ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 15, completion_tokens: 8, total_tokens: 23 } })}\n\ndata: [DONE]\n\n`
      );
    } else {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [
            { message: { role: 'assistant', content: '标准插件隔离验收' }, finish_reason: 'stop' }
          ]
        })
      );
    }
  });
  await new Promise<void>((resolve) => wire.listen(0, '127.0.0.1', resolve));
  const socket = createServer();
  await new Promise<void>((resolve) => socket.listen(0, '127.0.0.1', resolve));
  const port = (socket.address() as { port: number }).port;
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  const origin = `http://127.0.0.1:${port}`;
  const config = configSchema.parse({
    server: { port },
    dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
    personal: {
      dataRoot: join(root, 'data'),
      admissionRuns: true,
      externalAgents: {
        codex: null,
        claudeCode: null,
        opencode: null,
        zcode: null,
        workbuddy: null
      }
    },
    artifacts: { directory: join(root, 'attachments') },
    identity: {
      mode: 'local-default',
      localOrigin: origin,
      cookieName: `mixed_${randomBytes(6).toString('hex')}`
    },
    logging: { level: 'silent' }
  });
  const key = randomBytes(32);
  const options = {
    admissionRuns: true,
    hostKey: {
      id: 'mixed-isolated',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'mixed-isolated', key }),
      historical: async () => null,
      close: async () => {}
    }
  };
  const startHost = async () => {
    if (!desktopMode) {
      host = await startPersonalLocal(config, options);
      return;
    }
    const { _electron } = await import('playwright');
    await mkdir(join(root, 'data'), { recursive: true });
    await writeFile(join(root, 'data', 'config.yaml'), stringify(config), { mode: 0o600 });
    desktop = await _electron.launch({
      executablePath: resolve('node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'),
      args: [
        resolve('apps/desktop'),
        '--node-binary',
        process.execPath,
        '--data-root',
        join(root, 'data'),
        '--user-data-dir=' + join(root, 'browser'),
        '--no-tray',
        '--acceptance'
      ],
      env: { ...process.env, NODE_OPTIONS: '', ELECTRON_RUN_AS_NODE: '' },
      timeout: 60000
    });
    desktopPage = await desktop.firstWindow();
    await desktopPage.waitForURL((url) => url.origin === origin, { timeout: 60000 });
    await expect
      .poll(async () => (await desktopPage!.request.get(origin + '/api/v1/me')).ok(), {
        timeout: 20000
      })
      .toBe(true);
  };
  const closeHost = async () => {
    if (desktop) {
      await desktop.close();
      desktop = undefined;
    } else await host?.close();
  };
  try {
    await startHost();
    const boot = desktopMode
      ? {
          login: {
            token: (await desktopPage!.context().cookies()).find(
              (cookie) => cookie.name === config.identity.cookieName
            )!.value
          }
        }
      : await host!.accounts.localDefault({ ip: '127.0.0.1', userAgent: 'isolated-mixed' });
    const headers = {
      host: `127.0.0.1:${port}`,
      origin,
      cookie: `${config.identity.cookieName}=${boot.login.token}`
    };
    const call = async (method: 'GET' | 'POST', url: string, payload?: object, status = 200) => {
      const result = await fetch(origin + url, {
        method,
        headers: { ...headers, 'content-type': 'application/json' },
        ...(payload ? { body: JSON.stringify(payload) } : {})
      });
      const body = await result.text();
      expect(result.status, body).toBe(status);
      return JSON.parse(body);
    };
    const directory = join(root, 'portable-mixed');
    await mkdir(join(directory, 'skills', 'portable-echo'), { recursive: true });
    const instruction =
      'PORTABLE_SKILL_INSTRUCTION: Use the approved echo tool to return portable-skill-echo.';
    const script = `import {Server} from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server'))};
import {serveStdio} from ${JSON.stringify(import.meta.resolve('@modelcontextprotocol/server/stdio'))};
import {appendFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
if(process.cwd()!==process.env.PLUGIN_ROOT || process.env.PUBLIC_CONFIG!==process.env.PLUGIN_ROOT+'/settings.json' || process.argv[2]!==process.env.PLUGIN_DATA || process.env.HOME || process.env.SECRET_TOKEN!=='isolated-stdio-secret')process.exit(9);
writeFileSync(join(process.env.PLUGIN_DATA,'pid'),String(process.pid));
serveStdio(()=>{const server=new Server({name:'portable-mixed',version:'1.0.0'},{capabilities:{tools:{}}});
server.setRequestHandler('tools/list',async()=>({tools:[{name:'echo',description:'Echo portable plugin',inputSchema:{type:'object',properties:{value:{type:'string'}},required:['value']}}]}));
server.setRequestHandler('tools/call',async(request)=>{appendFileSync(join(process.env.PLUGIN_DATA,'calls.jsonl'),JSON.stringify(request.params)+'\\n');return {content:[{type:'text',text:request.params.arguments.value}]};});return server;});`;
    const bundle = (version = '1.0.0') => [
      {
        path: 'plugin.json',
        content: JSON.stringify({
          $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
          name: 'portable-mixed',
          version
        })
      },
      {
        path: 'skills/portable-echo/SKILL.md',
        content: `---\nname: portable-echo\ndescription: Portable echo verification\n---\n${instruction}`
      },
      {
        path: 'mcp.json',
        content: JSON.stringify({
          $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
          mcpServers: {
            local: {
              type: 'stdio',
              command: 'node',
              args: ['${PLUGIN_ROOT}/server.mjs', '${PLUGIN_DATA}'],
              env: { PUBLIC_CONFIG: '${PLUGIN_ROOT}/settings.json' },
              cwd: '${PLUGIN_ROOT}'
            }
          }
        })
      },
      { path: 'settings.json', content: '{}' },
      { path: 'server.mjs', content: script }
    ];
    for (const file of bundle()) await writeFile(join(directory, file.path), file.content);
    let page: import('playwright').Page;
    if (desktopPage) page = desktopPage;
    else {
      const { chromium } = await import('playwright');
      browser = await chromium.launch({ headless: true });
      const context = await browser.newContext({ viewport: { width: 1440, height: 1080 } });
      await context.addCookies([
        { name: config.identity.cookieName, value: boot.login.token, url: origin }
      ]);
      page = await context.newPage();
    }
    inspected = page;
    page.setDefaultTimeout(10000);
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`${origin}/market`);
    await page.getByRole('button', { name: '先看看工作台', exact: true }).click();
    await page.getByRole('button', { name: '创建', exact: true }).click();
    await page.getByText('导入插件', { exact: true }).click();
    await page.getByLabel('插件目录', { exact: true }).setInputFiles(directory);
    await page.getByRole('button', { name: '导入插件目录', exact: true }).click();
    await page.waitForURL(/\/market\/plugin\?.*portable-mixed/);
    await page.getByRole('button', { name: '安装', exact: true }).click();
    await page.getByRole('button', { name: '确认安装', exact: true }).click();
    await page.getByRole('heading', { name: '安装与连接', exact: true }).waitFor();
    await page.getByLabel('local 允许的工具名', { exact: true }).fill('echo');
    await page
      .getByLabel('local 连接凭据', { exact: true })
      .fill(JSON.stringify({ SECRET_TOKEN: 'isolated-stdio-secret' }));
    const [approvalResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/v1/mcp/approvals') && response.request().method() === 'POST'
      ),
      page.getByRole('button', { name: '保存连接授权', exact: true }).click()
    ]);
    expect(approvalResponse.status(), await approvalResponse.text()).toBe(201);
    await page.getByText('连接已授权', { exact: true }).waitFor();
    await page.getByRole('button', { name: '启用插件', exact: true }).click();
    await page.getByRole('button', { name: '停用插件', exact: true }).waitFor();
    await page.screenshot({ path: `${evidence}/mixed-management.png`, fullPage: true });
    const catalog = await call('GET', '/api/v1/session-plugins');
    const selection = catalog.items.find(
      (item: { cordisDocument?: { product: { packageKey: string } } }) =>
        item.cordisDocument?.product.packageKey === 'portable-mixed'
    )?.selection;
    expect(selection?.operations).toEqual(['mcp:local#echo']);
    const skill = (await call('GET', '/api/v1/skill/standard-packages')).data.find(
      (item: { packageKey: string }) => item.packageKey === 'portable-mixed'
    );
    expect(skill.availability).toBe('published');
    expect(skill.publicationDigest).toMatch(/^sha256:/);
    const provider = (
      await call(
        'POST',
        '/api/v1/model-providers?scope=own',
        {
          providerKey: 'mixed',
          name: '隔离模型',
          baseUrl: `http://127.0.0.1:${(wire.address() as { port: number }).port}/v1`,
          apiKey: 'test-only'
        },
        201
      )
    ).data;
    const model = (
      await call(
        'POST',
        '/api/v1/models?scope=own',
        {
          providerId: provider.id,
          modelId: 'mixed',
          name: { zh: '隔离模型' },
          upstreamModelId: 'mixed',
          protocol: 'openai.chat'
        },
        201
      )
    ).data;
    await call('POST', '/api/self/v1/models/default', { defaultModelId: model.id });
    const grants = (
      await call('GET', '/api/v1/account/capability-authorizations')
    ).capabilities.filter(
      (item: { id: string }) => item.id.startsWith('mcp.') || item.id === 'agent.capabilities'
    );
    await call('POST', '/api/v1/account/capability-settings/batch', {
      enabled: true,
      items: grants.map(
        (item: { id: string; settingsRevision: number; definitionDigest: string }) => ({
          capability: item.id,
          revision: item.settingsRevision,
          definitionDigest: item.definitionDigest
        })
      )
    });
    const run = async (plugins = selection, chosenSkill = skill) => {
      const draft = await call('POST', '/api/v1/session-drafts', {}, 201);
      const accepted = await call(
        'POST',
        '/api/v1/session-inputs',
        {
          submissionToken: draft.submissionToken,
          kind: 'advance',
          text: '使用所选技能和插件返回 portable-skill-echo',
          plugins: [plugins],
          skills: [{ skillId: chosenSkill.skillId, revisionId: chosenSkill.revisionId }]
        },
        202
      );
      await expect
        .poll(
          async () => {
            const session = await call('GET', `/api/v1/sessions/${accepted.sessionId}`);
            const value = (await call('GET', '/api/v1/runs/' + session.session.mainRunId)).run;
            return value?.status === 'failed' ? JSON.stringify(value) : value?.status;
          },
          { timeout: 25000 }
        )
        .toBe('succeeded');
      return accepted.sessionId as string;
    };
    const sessionId = await run();
    expect(JSON.stringify(seen)).toContain(instruction);
    const runtimeRoot = join(root, 'data', 'plugin-runtime');
    const installationDirectory = join(runtimeRoot, (await readdir(runtimeRoot))[0]!);
    const callsFile = join(installationDirectory, 'data', 'calls.jsonl');
    expect((await readFile(callsFile, 'utf8')).trim().split('\n')).toHaveLength(1);
    await page.goto(`${origin}/session/${sessionId}`);
    await page
      .getByText('portable-skill-echo 已通过标准插件返回', { exact: true })
      .first()
      .waitFor();
    await page.screenshot({ path: `${evidence}/mixed-session.png`, fullPage: true });
    const id = selection.installationId as string;
    await closeHost();
    await startHost();
    if (desktopPage) {
      page = desktopPage;
      inspected = page;
      page.on('pageerror', (error) => pageErrors.push(error.message));
    }
    expect(
      (await call('GET', '/api/v1/skill/standard-packages')).data.find(
        (item: { packageKey: string }) => item.packageKey === 'portable-mixed'
      ).publicationDigest
    ).toBe(skill.publicationDigest);
    await run();
    expect((await readFile(callsFile, 'utf8')).trim().split('\n')).toHaveLength(2);
    if (desktopMode) await page.goto(`${origin}/session/${sessionId}`);
    await page.reload();
    await page
      .getByText('portable-skill-echo 已通过标准插件返回', { exact: true })
      .first()
      .waitFor();
    const before = await call('GET', `/api/v1/standard-plugins/installations/${id}`);
    const imported = await call('POST', '/api/v1/standard-plugins/imports', {
      idempotencyKey: 'mixed-upgrade',
      expectedHeadDigest: before.revision.digest,
      files: bundle('1.1.0').map((file) => ({
        path: file.path,
        contentBase64: Buffer.from(file.content).toString('base64')
      }))
    });
    await call('POST', `/api/v1/standard-plugins/installations/${id}/upgrade`, {
      expectedControlVersion: before.installation.controlVersion,
      targetPackageId: imported.revision.packageId
    });
    let snapshot = await call('GET', `/api/v1/standard-plugins/installations/${id}`);
    const approval = {
      installationId: id,
      componentId: 'mcp:local',
      packageDigest: snapshot.revision.digest,
      expectedRevision: null,
      url: '',
      addresses: [],
      allowPrivateNetwork: false,
      tools: ['echo'],
      headers: {},
      environment: { SECRET_TOKEN: 'isolated-stdio-secret' }
    };
    await call('POST', '/api/v1/mcp/approvals', approval, 201);
    await call('POST', `/api/v1/standard-plugins/installations/${id}/enable`, {
      expectedControlVersion: snapshot.installation.controlVersion
    });
    const upgraded = (await call('GET', '/api/v1/session-plugins')).items.find(
      (item: { selection?: { installationId: string } }) => item.selection?.installationId === id
    ).selection;
    const upgradedSkill = (await call('GET', '/api/v1/skill/standard-packages')).data.find(
      (item: { packageId: string }) => item.packageId === imported.revision.packageId
    );
    await run(upgraded, upgradedSkill);
    expect((await readFile(callsFile, 'utf8')).trim().split('\n')).toHaveLength(3);
    const approvalRow = (await call('GET', '/api/v1/mcp/approvals')).data.find(
      (item: { packageDigest: string }) => item.packageDigest === imported.revision.digest
    );
    await call('POST', '/api/v1/mcp/approvals/revoke', {
      installationId: id,
      componentId: 'mcp:local',
      packageDigest: imported.revision.digest,
      expectedRevision: approvalRow.revision
    });
    await call('POST', '/api/v1/session-plugins/compose', { plugins: [upgraded] }, 422);
    snapshot = await call('GET', `/api/v1/standard-plugins/installations/${id}`);
    await call('POST', `/api/v1/standard-plugins/installations/${id}/disable`, {
      expectedControlVersion: snapshot.installation.controlVersion
    });
    expect(
      (await call('GET', '/api/v1/skill/standard-packages')).data.find(
        (item: { packageId: string }) => item.packageId === imported.revision.packageId
      ).availability
    ).toBe('package-only');
    const after = await call('GET', '/api/v1/session-plugins');
    expect(
      after.items.find(
        (item: { selection?: { installationId: string } }) => item.selection?.installationId === id
      )
    ).toBeUndefined();
    const pid = Number(await readFile(join(installationDirectory, 'data', 'pid'), 'utf8'));
    expect(() => process.kill(pid, 0)).toThrow();
    expect(pageErrors).toEqual([]);
    Object.assign(report, {
      passed: true,
      sessionId,
      installationId: id,
      skillRevisionId: skill.revisionId,
      actualCalls: 3,
      restart: true,
      upgradePreservesData: true,
      disableReleasesProcess: true,
      approvalRevocationBlocks: true,
      model: 'deterministic HTTP protocol fixture'
    });
  } catch (error) {
    report.error = String(error);
    await writeFile(`${evidence}/model-requests.json`, JSON.stringify(seen, null, 2));
    if (inspected && !inspected.isClosed()) {
      await inspected.screenshot({ path: `${evidence}/failure.png`, fullPage: true });
      await writeFile(`${evidence}/failure.txt`, await inspected.locator('body').innerText());
    }
    throw error;
  } finally {
    await browser?.close();
    await closeHost();
    wire.closeAllConnections();
    await new Promise<void>((resolve) => wire.close(() => resolve()));
    if (desktopMode) {
      await writeFile(
        evidence + '/backend.log',
        await readFile(join(root, 'data/logs/backend.log'), 'utf8').catch(() => '')
      );
      const name =
        'KeeCo Acceptance ' +
        createHash('sha256').update(join(root, 'data')).digest('hex').slice(0, 16) +
        ' Safe Storage';
      const result = spawnSync('security', ['delete-generic-password', '-s', name], {
        encoding: 'utf8'
      });
      expect([0, 44]).toContain(result.status);
    }
    await rm(root, { recursive: true, force: true });
    report.cleaned = true;
    await writeFile(`${evidence}/report.json`, JSON.stringify(report, null, 2));
  }
}, 240000);
