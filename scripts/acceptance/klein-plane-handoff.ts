// Protocol acceptance bridge, run only against an explicitly supplied, disposable Plane.
// The fixture supplies Runtime decisions and a run ID for the temporary browser lease.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Page } from 'playwright';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import type { Observation, ObservedTarget, SemanticAction } from '@keeco/interaction-contracts';
import { startPersonalLocal } from '../../apps/api/src/local-entry.js';
import { isolatedHostKey } from '../../tests/helpers/isolated-host-key.js';

type Host = Awaited<ReturnType<typeof startPersonalLocal>>;
function requests(host: Host, headers: Record<string, string>) {
  return async (url: string, payload?: object, expected = 200) => {
    const response = await host.app.inject({
      url,
      headers,
      ...(payload ? { method: 'POST', payload } : {})
    });
    assert.equal(response.statusCode, expected, `${url}: ${response.body}`);
    return response.json();
  };
}

export async function verifyPlaneHandoff(input: {
  host: Host;
  headers: Record<string, string>;
  sessionId: string;
  resourceId: string;
  runtimeRoot: string;
  stateFile: string;
  evidence: string;
}) {
  const { host, headers, sessionId, resourceId, runtimeRoot, stateFile, evidence } = input;
  await mkdir(evidence, { recursive: true, mode: 0o700 });
  const api = requests(host, headers);
  const owner = await host.owners.current();
  assert(owner);
  const lock = JSON.parse(
    await readFile(
      new URL('../../packages/plugins/bundles/klein/compiler/upstream.lock.json', import.meta.url),
      'utf8'
    )
  );
  assert.equal(
    execFileSync('git', ['-C', runtimeRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    lock.runtime.commit
  );
  execFileSync('git', ['-C', runtimeRoot, 'diff', '--quiet', 'HEAD', '--', 'demo/runtime']);
  const checks: Record<string, unknown> = {
    runtimeRevision: lock.runtime.commit,
    isolated: true,
    productionPlugin: false
  };
  try {
    const route = '/api/v1/interactions/' + resourceId;
    const browser = host.runtime.context.browserUse.plugin;
    const access = { subjectId: owner.ownerId, resourceId, readOnly: false, runId: newEntityId() };
    const resume = () => api(route + '/resume', {});
    const current = await api(route + '/state');
    const initial = current.controlMode === 'human' ? await resume() : current;
    assert.equal(initial.controlMode, 'agent');
    Object.assign(checks, { sessionId, resourceId, initialFence: initial.fence });
    const withAgentPage = async <T>(work: (page: Page) => Promise<T>) => {
      const { resources } = await api('/api/v1/interactions/resources?sessionId=' + sessionId);
      assert.deepEqual(
        resources.map((item: { resourceId: string }) => item.resourceId),
        [resourceId]
      );
      return browser.service.withApplicationRunLease(access, async (leaseId) => {
        const admission = await browser.service.applicationResourceAdmission({
          ...access,
          expectedLeaseId: leaseId
        });
        assert.equal(admission.binding.resourceId, resourceId);
        return browser.provider.borrowApplicationPage(
          admission.binding,
          admission.assertCurrent,
          (page) => work(page as Page)
        );
      });
    };
    const observe = async (): Promise<Observation> => api(route + '/observe?modes=dom');
    let controllerToken: string;
    const action = async (input: SemanticAction) => {
      const result = await api(route + '/action', { controllerToken, action: input });
      assert.equal(result.receipt?.execution, 'completed', JSON.stringify(result));
    };
    let lastTarget: ObservedTarget;
    const observedTarget = async (role: string, name: string) => {
      const observation = await observe();
      const nodes = observation.parts.flatMap((part) => (part.mode === 'dom' ? part.nodes : []));
      const matches = nodes.filter(
        (node) => node.role === role && node.name === name && node.actionable
      );
      assert.equal(matches.length, 1, `Expected one visible ${role} named ${name}`);
      return {
        observationId: observation.observationId,
        revision: observation.revision,
        targetRef: matches[0]!.ref
      };
    };
    const { exercisePlaneHandoff } = await import(
      new URL('../../tests/helpers/klein-plane-handoff.mjs', import.meta.url).href
    );
    const result = await exercisePlaneHandoff({
      stateFile,
      runtimeRoot: resolve(runtimeRoot),
      evidence,
      withAgentPage,
      async takeover() {
        const taken = await api(route + '/takeover', {});
        assert.equal(taken.controlMode, 'human');
        controllerToken = (await api(route + '/controller-token', {})).controllerToken;
        assert(controllerToken);
        await assert.rejects(
          withAgentPage(async () => {}),
          /resource_busy/
        );
        checks.keecoBlockedAgent = true;
      },
      async humanSave(name: string) {
        await action({
          kind: 'set_text',
          mode: 'replace',
          target: await observedTarget('textbox', 'Title'),
          text: name
        });
        const filled = await observe();
        const nodes = filled.parts.flatMap((part) => (part.mode === 'dom' ? part.nodes : []));
        assert(
          nodes.some((n) => n.role === 'textbox' && n.valuePreview === name),
          'The public DOM observation must read back the entered title'
        );
        lastTarget = await observedTarget('button', 'Create cycle');
        await action({ kind: 'activate', target: lastTarget });
      },
      async beforeReturn() {
        const restored = await resume();
        assert.equal(restored.controlMode, 'agent');
        assert(restored.fence > initial.fence && restored.observationId);
        const stale = await api(route + '/action', {
          controllerToken,
          action: { kind: 'key', target: lastTarget, keys: ['Escape'] }
        });
        assert(stale.refused && !stale.receipt, JSON.stringify(stale));
        Object.assign(checks, {
          finalFence: restored.fence,
          handbackObservationId: restored.observationId,
          staleControllerRefused: stale.refused
        });
      }
    });
    Object.assign(checks, { passed: true, workflow: result });
    return result as { projectId: string; identifier: string; cycleId: string };
  } catch (error) {
    checks.passed = false;
    checks.error = String(error);
    throw error;
  } finally {
    await writeFile(join(evidence, 'handoff.json'), JSON.stringify(checks, null, 2), {
      mode: 0o600
    });
  }
}

async function main() {
  const stateFile = process.env.KLEIN_PLANE_STATE;
  const runtimeRoot = process.env.KLEIN_RUNTIME_ROOT;
  assert(
    stateFile && runtimeRoot,
    'Set KLEIN_PLANE_STATE and KLEIN_RUNTIME_ROOT to isolated test inputs.'
  );
  const plane = JSON.parse(await readFile(stateFile, 'utf8'));
  const root = await mkdtemp(join(tmpdir(), 'keeco-handoff-'));
  const evidence = resolve(process.argv[2] ?? '.local/klein-plane-handoff-' + Date.now());
  const origin = 'http://127.0.0.1:' + plane.ports.proxy;
  const config = configSchema.parse({
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    browserUse: {
      launchRoot: join(root, 'browser'),
      headless: true,
      devServices: [{ host: '127.0.0.1', port: plane.ports.proxy, label: 'isolated Plane' }]
    },
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_handoff'
    },
    logging: { level: 'error' }
  });
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  try {
    host = await startPersonalLocal(config, {
      admissionRuns: true,
      hostKey: isolatedHostKey(),
      userTerminalHome: join(root, 'home')
    });
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated-handoff' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: 'isolated_handoff=' + boot.token
    };
    const api = requests(host, headers);
    const { sessionId } = await api(
      '/api/v1/sessions',
      { title: 'Plane browser handoff', commandKey: 'handoff-test' },
      201
    );
    const { resourceId } = await api(
      '/api/v1/interactions/resources',
      { sessionId, kind: 'browser', url: origin },
      201
    );
    await verifyPlaneHandoff({
      host,
      headers,
      sessionId,
      resourceId,
      stateFile,
      runtimeRoot,
      evidence
    });
    console.log('PASS Plane handoff through the KeeCo browser resource. Evidence', evidence);
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  await main();
