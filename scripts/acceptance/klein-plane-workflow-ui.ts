import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Page } from 'playwright';
import { newEntityId } from '@keeco/ids';
import type { Observation, SemanticAction } from '@keeco/interaction-contracts';
import type { startPersonalLocal } from '../../apps/api/src/local-entry.js';

type Host = Awaited<ReturnType<typeof startPersonalLocal>>;
type Api = <T>(url: string, payload?: object, expected?: number) => Promise<T>;

async function waitFor<T>(read: () => Promise<T | undefined>, description: string) {
  const until = Date.now() + 900000;
  while (Date.now() < until) {
    const result = await read();
    if (result !== undefined) return result;
    await delay(800);
  }
  throw Error('Timed out waiting for ' + description);
}

// Submit every business instruction through the real mention picker and Session composer.
// The fixture only provides a fresh website login; the installed Bundle performs all business writes.
export async function runPlaneWorkflowUi(input: {
  host: Host;
  api: Api;
  origin: string;
  site: string;
  projectId: string;
  cookie: string;
  state: { email: string; password: string; workspaceSlug: string };
  evidence: string;
}) {
  const { host, api, origin, site, projectId, cookie, state, evidence } = input;
  const browser = await chromium.launch({ headless: false });
  try {
    const ctx = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1500, height: 980 }
    });
    await ctx.addCookies([{ name: 'isolated_klein', value: cookie, url: origin }]);
    const page = await ctx.newPage();
    const editor = page
      .getByRole('textbox', { name: '消息输入', exact: true })
      .filter({ visible: true })
      .first();
    const select = async (name: string) => {
      await editor.fill('@' + name);
      await page.getByRole('option', { name: new RegExp('^' + name + '(?: |$)', 'i') }).click();
    };
    const send = async (message: string) => {
      await editor.focus();
      await editor.press('End');
      await editor.press('Space');
      await page.keyboard.insertText(message);
      await editor.press('Enter');
    };
    const session = async (title: string, project?: string) =>
      (
        await api<{ sessionId: string }>(
          '/api/v1/sessions',
          { title, projectId: project, commandKey: newEntityId() },
          201
        )
      ).sessionId;
    const author = await session('制作 Plane 插件', projectId);
    await api(
      '/api/v1/interactions/resources',
      { kind: 'browser', sessionId: author, url: site },
      201
    );
    await page.goto(origin + '/session/' + author);
    await select('Klein');
    await send(
      '把当前项目编译为 Plane 插件，支持在原网页创建项目、任务和迭代，中途可以人工接管和交还。安装并绑定本会话当前打开的网站，供我在新会话使用。'
    );
    const plugin = await waitFor(async () => {
      const { items } = await api<{
        items: {
          packageKey: string;
          browserStartUrl?: string;
          selection: { installationId: string };
        }[];
      }>('/api/v1/session-plugins');
      return items.find(
        (x) =>
          x.packageKey === 'plane' &&
          x.browserStartUrl &&
          new URL(x.browserStartUrl).origin === site
      );
    }, 'a bound Plane installation');
    const consumer = await session('用 Plane 创建项目和迭代');
    assert.notEqual(author, consumer);
    await page.goto(origin + '/session/' + consumer);
    await select('Plane');
    const resource = await waitFor(async () => {
      const { resources } = await api<{ resources: { resourceId: string; url?: string }[] }>(
        '/api/v1/interactions/resources?sessionId=' + consumer
      );
      assert(resources.length <= 1);
      return resources.find((r) => r.url && new URL(r.url).origin === site)?.resourceId;
    }, 'the tab opened by the mention');
    const route = '/api/v1/interactions/' + resource;
    if ((await api<{ controlMode: string }>(route + '/state')).controlMode === 'human')
      await api(route + '/resume', {});
    const owner = await host.owners.current();
    assert(owner);
    const tabs = host.runtime.context.browserUse.plugin;
    const access = {
      subjectId: owner.ownerId,
      resourceId: resource,
      readOnly: false,
      runId: newEntityId()
    };
    await tabs.service.withApplicationRunLease(access, async (leaseId) => {
      const a = await tabs.service.applicationResourceAdmission({
        ...access,
        expectedLeaseId: leaseId
      });
      await tabs.provider.borrowApplicationPage(a.binding, a.assertCurrent, async (supplied) => {
        const tab = supplied as Page;
        assert.equal(new URL(tab.url()).origin, site);
        const request = tab.context().request;
        const csrf = await (await request.get(site + '/auth/get-csrf-token/')).json();
        const login = await request.post(site + '/auth/sign-in/', {
          form: {
            email: state.email,
            password: state.password,
            csrfmiddlewaretoken: csrf.csrf_token
          },
          headers: { Origin: site, Referer: site + '/' },
          maxRedirects: 0
        });
        assert.equal(login.status(), 302);
        await tab.goto(site + '/' + state.workspaceSlug + '/projects/', {
          waitUntil: 'domcontentloaded'
        });
      });
    });
    const identifier = 'K' + randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase();
    await send(
      '创建名为「验收' +
        identifier +
        '」的项目，标识为 ' +
        identifier +
        '。在项目里创建任务和迭代。任务标题由我在原网页填写和保存，交还后核对任务，再创建名为「第一轮验收」的迭代。完成后在对话里告诉我三条记录的名称。'
    );
    type State = {
      status: string;
      steps: { id: string; status: string }[];
      records: Record<string, { id: string; name: string; parentId: string | null }>;
      resourceId: string;
    };
    const snapshot = (status: string) =>
      waitFor(async () => {
        const { session } = await api<{ session: { mainRunId?: string } }>(
          '/api/v1/sessions/' + consumer
        );
        if (!session.mainRunId) return;
        const calls = await host.runs!.store.listNativeToolResults!(session.mainRunId, [
          'plugin.native-' + plugin.selection.installationId
        ]);
        assert(
          !calls.some((c) => (c.value as State)?.status === 'needs_review'),
          'Workflow was interrupted; inspect the isolated run receipts.'
        );
        if (status === 'completed')
          return calls.find((c) => {
            const args = c.arguments.arguments as { stage?: string } | undefined;
            return args?.stage === 'cycle' && (c.value as State)?.status === 'completed';
          })?.value as State | undefined;
        return calls
          .map((c) => c.value as State)
          .find((x) => x?.status === status && x.resourceId === resource);
      }, status);
    const waiting = await snapshot('waiting_user');
    assert.equal(waiting.steps.find((x) => x.status === 'waiting_user')?.id, 'issue');
    await page.screenshot({ path: join(evidence, 'waiting.png') });
    if (process.env.KLEIN_PLANE_AUTOMATE_HANDOFF === '1') {
      await page.getByRole('button', { name: '接管', exact: true }).click();
      await page.getByRole('button', { name: '交还给智能体', exact: true }).waitFor();
      const { controllerToken } = await api<{ controllerToken: string }>(
        route + '/controller-token',
        {}
      );
      const observe = () => api<Observation>(route + '/observe?modes=dom');
      const nodes = (observation: Observation) =>
        observation.parts.flatMap((p) => (p.mode === 'dom' ? p.nodes : []));
      const target = async (role: string, name: string) => {
        const observation = await observe();
        const matches = nodes(observation).filter(
          (n) => n.actionable && n.role === role && n.name === name
        );
        assert.equal(matches.length, 1);
        return {
          observationId: observation.observationId,
          revision: observation.revision,
          targetRef: matches[0]!.ref
        };
      };
      const act = async (action: SemanticAction) => {
        const result = await api<{ receipt?: { execution: string } }>(route + '/action', {
          controllerToken,
          action
        });
        assert.equal(result.receipt?.execution, 'completed');
      };
      const title = '核对原网页交还 ' + identifier;
      await act({
        kind: 'set_text',
        mode: 'replace',
        target: await target('textbox', 'Title'),
        text: title
      });
      assert(nodes(await observe()).some((n) => n.valuePreview === title));
      await act({ kind: 'activate', target: await target('button', 'Save') });
      await page.getByRole('button', { name: '交还给智能体', exact: true }).click();
    } else
      console.log(
        'Plane 已打开任务表单。请在 KeeCo 接管，填写任务标题并保存，然后点击交还。',
        page.url()
      );
    const final = await snapshot('completed');
    assert.deepEqual(
      final.steps.map((s) => s.status),
      ['completed', 'completed_by_user', 'completed']
    );
    assert.equal(final.records.issue?.parentId, final.records.project?.id);
    assert.equal(final.records.cycle?.parentId, final.records.project?.id);
    assert.equal(final.records.cycle?.name, '第一轮验收');
    const finalRun = await waitFor(async () => {
      const { session } = await api<{ session: { mainRunId: string } }>(
        '/api/v1/sessions/' + consumer
      );
      const run = await host.runs!.store.getRun(session.mainRunId);
      assert(
        !['failed', 'cancelled', 'exhausted'].includes(run?.status ?? ''),
        'The final chat turn did not complete'
      );
      return run?.status === 'succeeded' ? run.id : undefined;
    }, 'the final model reply');
    const transcript = await api<{ items: { kind: string; payload: { text?: string } }[] }>(
      '/api/v1/sessions/' + consumer + '/items?limit=100'
    );
    const answer = transcript.items
      .filter((i) => i.kind === 'agent_message')
      .map((i) => i.payload.text)
      .findLast(Boolean);
    assert(
      answer?.includes(final.records.issue!.name) && answer.includes(final.records.cycle!.name),
      'Final chat reply must identify the verified task and cycle'
    );
    const authorRun = (await api<{ session: { mainRunId: string } }>('/api/v1/sessions/' + author))
      .session.mainRunId;
    const [compile] = await host.runs!.store.listNativeToolResults!(authorRun, ['klein.compile']);
    const compiled = compile?.value as
      { pluginDirectory?: string; artifactDigest?: string } | undefined;
    assert(compiled?.pluginDirectory && compiled.artifactDigest);
    const artifact = join(evidence, 'Plane-' + compiled.artifactDigest.slice(7, 19));
    await cp(compiled.pluginDirectory, artifact, {
      recursive: true,
      force: false,
      errorOnExist: true
    });
    await page.screenshot({ path: join(evidence, 'completed.png') });
    return {
      author,
      consumer,
      resource,
      finalRun,
      answer,
      installationId: plugin.selection.installationId,
      artifact,
      artifactDigest: compiled.artifactDigest,
      records: final.records,
      steps: final.steps
    };
  } finally {
    await browser.close();
  }
}
