// This module is materialized by the desktop only after checking every executable asset.
import { readFile } from 'node:fs/promises';
import { HandoffRuntime } from './runtime.mjs';
import { PlaneHandoffWorkflow } from './plane-handoff-workflow.mjs';
import { PlaneHandoffAdapter, stageProperties } from './adapters/plane-handoff.mjs';

const stageBoundary = Symbol('next approved Session operation');
class SessionWorkflow extends PlaneHandoffWorkflow {
  async complete() {
    try {
      return await super.complete();
    } catch (error) {
      if (error === stageBoundary) return this.view();
      throw error;
    }
  }
}

export async function openPlaneWorkflow(page, evidenceDir, query, initialCheck) {
  const origin = new URL(page.url()).origin;
  const adapter = new PlaneHandoffAdapter();
  const runtime = new HandoffRuntime({
    evidenceDir,
    adapter,
    operationTimeout: adapter.operationTimeout
  });
  const listeners = [];
  let check = initialCheck;
  let command;
  let closed = false;
  let workflow;
  // Track this workflow's listeners independently of KeeCo and the site's own listeners.
  const track = (emitter, event, listener) => {
    emitter.on(event, listener);
    listeners.push(() => emitter.off(event, listener));
  };
  const context = page.context();
  const trackedPage = new Proxy(page, {
    get(target, key) {
      if (key === 'on') return (event, listener) => track(page, event, listener);
      if (key === 'context')
        return () =>
          new Proxy(context, {
            get(ctx, name) {
              if (name === 'newCDPSession') return () => ctx.newCDPSession(page);
              if (name === 'browser')
                return () => ({ on: (event, listener) => track(ctx.browser(), event, listener) });
              const value = ctx[name];
              return typeof value === 'function' ? value.bind(ctx) : value;
            }
          });
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
  const dispose = async () => {
    if (closed) return;
    closed = true;
    for (const remove of listeners.splice(0)) remove();
    await page
      .evaluate((id) => {
        if (globalThis.__runtimeOwner?.session !== id) return;
        globalThis.__externalControl?.({ human: true, automation: false, state: 'RELEASED' });
        delete globalThis.__runtimeOwner;
      }, runtime.sessionId)
      .catch(() => {});
    runtime.store.close();
  };
  try {
    if (runtime.savedState?.run) throw Error('plane_workflow_interrupted_verify_saved_records');
    await check();
    const url = new URL(page.url());
    if (!/^\/[a-zA-Z0-9_-]+\/projects\/?$/.test(url.pathname)) {
      const slugs = await page.evaluate(async () => {
        const r = await globalThis.fetch('/api/users/me/workspaces/', {
          credentials: 'same-origin',
          redirect: 'error'
        });
        if (!r.ok) return [];
        const data = await r.json();
        return Array.isArray(data) ? data.map((w) => w.slug) : [];
      });
      let slug = url.pathname.split('/')[1];
      if (!slugs.includes(slug)) slug = slugs.length === 1 ? slugs[0] : null;
      if (!slug || !/^[a-zA-Z0-9_-]+$/.test(slug))
        throw Error('请在原网页登录并打开目标工作区的项目列表。');
      await check();
      await page.goto(new URL('/' + slug + '/projects/', origin).href, {
        waitUntil: 'domcontentloaded'
      });
    }
    // Plane's project list renders asynchronously. Its native launcher waits for hydration.
    const name = page.locator('[role=dialog] [name=identifier]');
    if (!(await name.isVisible())) {
      const launcher = page
        .getByRole('button', { name: /^(Add project|新建项目|添加项目)$/i })
        .first();
      await launcher.waitFor({ timeout: 30000 });
      await check();
      await launcher.click();
    }
    await name.waitFor({ timeout: 15000 });
    runtime.adapterName = 'plane_handoff';
    runtime.targetUrl = page.url();
    // Native Plane stages navigate within one document. Do not install scripts in future documents.
    runtime.installScripts = async (paths) => {
      const content = await Promise.all(
        paths.map((path) => readFile(new URL(path, import.meta.url), 'utf8'))
      );
      await check();
      const prefix =
        'window.__runtimeDocumentId ??= crypto.randomUUID();globalThis.__runtimeOwner=' +
        JSON.stringify({ session: runtime.sessionId, pid: process.pid }) +
        ';';
      await page.evaluate(
        'if(location.origin===' +
          JSON.stringify(origin) +
          '){' +
          prefix +
          content.join('\n') +
          '\n}'
      );
    };
    await runtime.connect(trackedPage, origin);
    await adapter.attach();
    const port = {
      call: async (name, args) => {
        await check();
        return runtime.callTool(name, args);
      }
    };
    const agent = {
      provider: 'keeco-session',
      model: 'session-tool-call',
      async decide(context) {
        await check();
        const current = context.current;
        if (current.stage !== command.stage) throw stageBoundary;
        let tool, input;
        if (!current.prepared) {
          tool = current.stage + '.prepare';
          const fields = command.fields ?? {};
          input = {
            fields,
            sources: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, String(v)]))
          };
        } else if (current.missing.length || (command.manual && !current.human_confirmed)) {
          tool = 'request_user';
          input = { question: '请在原网页补全或确认当前表单，然后交还给智能体。' };
        } else {
          tool = current.stage + '.submit';
          input = current.fields;
        }
        return {
          decision: {
            run_id: context.run_id,
            resume_revision: context.resume_revision,
            context_revision: context.context_revision,
            tool,
            arguments_json: JSON.stringify(input)
          },
          evidence: { provider: 'keeco-session', callId: command.callId }
        };
      }
    };
    workflow = new SessionWorkflow(runtime, port, { query }, agent);
    runtime.workflow = workflow;
  } catch (error) {
    await dispose();
    throw error;
  }
  const snapshot = () => {
    const { steps, records, information_gaps } = workflow.data;
    const next = steps.find((s) => !['completed', 'completed_by_user'].includes(s.status));
    return {
      status:
        runtime.state === 'COMPLETED'
          ? 'completed'
          : runtime.state === 'HUMAN_ACTIVE'
            ? 'waiting_user'
            : runtime.state === 'RUNNING'
              ? 'running'
              : 'needs_review',
      steps: globalThis.structuredClone(steps),
      records: Object.fromEntries(
        Object.entries(records).map(([key, r]) => [
          key,
          { id: r.id, name: r.values.name, parentId: r.parent_id }
        ])
      ),
      ...(next ? { next: next.id } : {}),
      gaps: information_gaps
    };
  };
  return {
    dispose,
    snapshot,
    async advance(args, guard) {
      check = guard;
      command = args;
      await check();
      // Validate a model's proposed edits before the upstream workflow can mutate its state.
      if (args.stage !== 'resume' && args.fields) {
        const allowed = Object.keys(stageProperties[args.stage]);
        const invalid = Object.entries(args.fields).some(
          ([key, value]) => !allowed.includes(key) || !query.includes(String(value))
        );
        if (invalid)
          return {
            ...snapshot(),
            status: 'invalid_input',
            next: args.stage,
            allowedFields: allowed,
            message:
              '请只传该阶段在原始要求中提供的字段。任务和迭代沿用已核对的项目，省略项目标识和未知字段，然后重试本阶段。'
          };
      }
      if (runtime.state === 'PREFLIGHT') await workflow.start();
      else if (runtime.state === 'HUMAN_ACTIVE' && args.stage === 'resume') {
        command = { ...args, stage: snapshot().next };
        await workflow.handBack(runtime.handoff.id, runtime.stateVersion);
      } else if (runtime.state === 'RUNNING') {
        if (!adapter.receipts[args.stage]) await workflow.complete();
      }
      if (runtime.state === 'WAITING_USER') await runtime.accept(runtime.handoff.id);
      return snapshot();
    }
  };
}
