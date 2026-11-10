import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { createLocalAuthoringBrowser } from '../apps/api/src/local-authoring-browser.js';
import { createLocalAuthoringComputer } from '../apps/api/src/local-authoring-computer.js';
import { createAuthoringCodingExecution } from '../packages/execution-plane/src/authoring-coding.js';
import type { AuthoringToolSession } from '../packages/execution-plane/src/authoring-execution.js';
import type { BusinessWorkflowView } from '@keeco/contracts';

// Explicit integration run: real containers/headless browser/native window,
// temporary in-memory stores and fixture directories, no daily business DB.
const actor = { tenantId: newEntityId(), userId: newEntityId(), sessionId: newEntityId() };
const subjectId = newEntityId();
const options = { authorize: async () => {}, subjectId: async () => subjectId };
const enabled = process.env.KEECO_AUTHORING_REAL_TESTS === '1';
describe.runIf(enabled)('real local authoring executors', () => {
  it('compiles actual page/source evidence, repairs goal verification, and reuses the exported workflow', async () => {
    const port = createLocalAuthoringBrowser(options);
    const signal = AbortSignal.timeout(60000);
    const session = await port.open({
      actor,
      signal,
      policy: {
        tools: [
          'browser.open',
          'browser.observe',
          'browser.act',
          'business_web_workflow',
          'business_web_execute'
        ],
        maxToolCalls: 40,
        browserFixture: {
          html: '<!doctype html><html><body><input aria-label="客户"><button onclick="document.querySelector(\'[role=status]\').textContent=document.querySelector(\'input\').value || \'无结果\'">查询</button><output role="status" aria-label="查询结果">未查询</output></body></html>'
        }
      }
    });
    let calls = 0;
    const call = (request: { operation: string; [key: string]: unknown }) =>
      session.invoke(
        request.operation === 'advance' ? 'business_web_execute' : 'business_web_workflow',
        request,
        `workflow-${++calls}`,
        signal
      ) as Promise<{ workflow: BusinessWorkflowView; executionId?: string; instruction?: string }>;
    try {
      await session.invoke('browser.open', {}, 'open', signal);
      const created = await call({
        operation: 'create',
        name: '客户查询',
        goal: '读取实际客户结果',
        entryUrl: 'https://business.example/'
      });
      const id = created.workflow.id;
      const analysis = await call({ operation: 'inspect', id, paths: ['fixture.html'] });
      expect(analysis.workflow.analyses[0]?.sources[0]?.facts.length).toBeGreaterThan(0);
      const target = { role: 'textbox', name: '客户' };
      const result = { role: 'status', name: '查询结果' };
      const contract = {
        schema: 'keeco.business-web/v1',
        name: '客户查询',
        goal: '读取实际客户结果',
        entryUrl: 'https://business.example/',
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
            title: '查询客户',
            kind: 'click',
            target: { role: 'button', name: '查询' },
            after: [{ target: result }]
          }
        ]
      };
      const compile = (expectedVersion: number, expected: object) =>
        call({
          operation: 'compile',
          id,
          expectedVersion,
          contract,
          evidenceIds: [analysis.workflow.analyses[0]!.id],
          criteria: [
            { title: '客户与实际查询结果一致', assertion: { target: result, value: expected } }
          ]
        });
      await compile(analysis.workflow.version, { source: 'literal', text: '错误预期' });
      const execute = async (revision: number, customer: string) => {
        const start = await call({ operation: 'start', id, revision, inputs: { customer } });
        for (let stepIndex = 0; stepIndex < 2; stepIndex++) {
          const step = await call({
            operation: 'advance',
            id,
            executionId: start.executionId,
            stepIndex
          });
          expect(step.workflow.executions.at(-1)?.cursor).toBe(stepIndex + 1);
        }
        return call({ operation: 'verify', id, executionId: start.executionId });
      };
      const failed = await execute(1, '甲');
      expect(failed.workflow.executions.at(-1)?.status).toBe('failed');
      await compile(failed.workflow.version, { source: 'parameter', name: 'customer' });
      for (const customer of ['甲', '乙']) {
        const checked = await execute(2, customer);
        expect(checked.workflow.executions.at(-1)?.status).toBe('passed');
        expect(checked.workflow.executions.at(-1)?.verification?.observationId).toBeTruthy();
      }
      const exported = await call({ operation: 'export', id, revision: 2 });
      expect(exported).toMatchObject({
        validationScope: 'isolated_fixture',
        publication: 'not_published'
      });
      expect(exported.instruction).toContain('business_web_workflow');
      expect(exported.instruction).not.toContain('错误预期');
    } finally {
      await session.close();
    }
  }, 65000);
  it('tests business contracts on a disposable fixture with explicit evidence scope', async () => {
    const port = createLocalAuthoringBrowser(options);
    const signal = AbortSignal.timeout(45000);
    const session = await port.open({
      actor,
      signal,
      policy: {
        tools: ['browser.open', 'browser.observe', 'browser.act', 'business_web_step'],
        maxToolCalls: 4,
        browserFixture: {
          html: '<!doctype html><input aria-label="客户"><input type="password" aria-label="密码" value="never-expose"><input type="hidden" value="hidden-secret">'
        }
      }
    });
    try {
      const opened = await session.invoke('browser.open', {}, 'open', signal);
      expect(JSON.stringify(opened)).not.toContain('never-expose');
      expect(JSON.stringify(opened)).not.toContain('hidden-secret');
      const result = await session.invoke(
        'business_web_step',
        {
          contract: {
            schema: 'keeco.business-web/v1',
            name: '客户查询',
            goal: '填写客户',
            entryUrl: 'https://business.example/',
            parameters: [{ name: 'customer', description: '客户名称' }],
            steps: [
              {
                key: 'fill',
                title: '填写客户',
                kind: 'fill',
                target: { role: 'textbox', name: '客户' },
                value: { source: 'parameter', name: 'customer' },
                after: [
                  {
                    target: { role: 'textbox', name: '客户' },
                    value: { source: 'parameter', name: 'customer' }
                  }
                ]
              }
            ]
          },
          inputs: { customer: '隔离用例' },
          step: 'fill'
        },
        'step',
        signal
      );
      expect(result).toMatchObject({
        status: 'verified',
        validationScope: 'isolated_fixture',
        sourceOrigin: 'https://business.example'
      });
    } finally {
      await session.close();
    }
  }, 50000);
  it('executes Coding in the installed container and returns actual stdout', async () => {
    const port = createAuthoringCodingExecution(options);
    const signal = AbortSignal.timeout(60_000);
    const session = await port.open({
      actor,
      policy: { tools: ['project.files.write', 'project.process.run'], maxToolCalls: 3 },
      signal
    });
    try {
      await session.invoke(
        'project.files.write',
        { path: 'main.js', text: 'console.log(6 * 7)' },
        'write',
        signal
      );
      const result = (await session.invoke(
        'project.process.run',
        { command: ['node', 'main.js'] },
        'run',
        signal
      )) as { exitCode: number; stdout: { text: string } };
      expect(result.exitCode).toBe(0);
      expect(JSON.stringify(result.stdout)).toContain('42');
    } finally {
      await session.close();
    }
  }, 65_000);

  it('edits a disposable Browser fixture through real observed references', async () => {
    const port = createLocalAuthoringBrowser(options),
      signal = AbortSignal.timeout(45_000);
    const session = await port.open({
      actor,
      policy: {
        tools: ['browser.open', 'browser.act', 'browser.observe'],
        maxToolCalls: 4,
        browserFixture: { html: '<!doctype html><label>Name<input aria-label="Name"></label>' }
      },
      signal
    });
    try {
      const opened = (await session.invoke('browser.open', {}, 'open', signal)) as {
        opened: boolean;
        observation: Observation;
      };
      expect(opened.opened).toBe(true);
      await edit(session, 'browser', opened.observation, signal);
      const observed = await session.invoke('browser.observe', {}, 'observe', signal);
      expect(JSON.stringify(observed)).toContain('authoring-verified');
    } finally {
      await session.close();
    }
  }, 50_000);

  it.runIf(process.env.KEECO_AUTHORING_NATIVE_TESTS === '1')(
    'uses an owned window on this Mac and refuses desktop takeover or global keys',
    async () => {
      const port = createLocalAuthoringComputer(options),
        signal = AbortSignal.timeout(90_000);
      const session = await port.open({
        actor,
        policy: {
          tools: ['computer.open', 'computer.act', 'computer.observe'],
          maxToolCalls: 4,
          computerFixture: { text: 'temporary fixture' }
        },
        signal
      });
      try {
        await expect(
          session.invoke('computer.open', { appRef: 'com.apple.finder' }, 'wrong-app', signal)
        ).rejects.toThrow('host_context');
        const opened = (await session.invoke('computer.open', {}, 'open', signal)) as {
          opened: boolean;
          observation: Observation;
        };
        if (!opened.opened) process.stderr.write(JSON.stringify(opened));
        expect(opened.opened, JSON.stringify(opened)).toBe(true);
        expect(JSON.stringify(opened.observation)).not.toContain('AXMenu');
        await expect(
          session.invoke(
            'computer.act',
            {
              action: {
                kind: 'activate',
                target: {
                  observationId: opened.observation.observationId,
                  revision: opened.observation.revision,
                  targetRef: 'outside-window'
                }
              }
            },
            'outside-target',
            signal
          )
        ).rejects.toThrow('out_of_scope');
        await expect(
          session.invoke(
            'computer.act',
            { action: { kind: 'key', keys: ['cmd+q'] } },
            'global-key',
            signal
          )
        ).rejects.toThrow('action_unavailable');
        await edit(session, 'computer', opened.observation, signal);
        const observed = await session.invoke('computer.observe', {}, 'observe', signal);
        expect(JSON.stringify(observed)).toContain('authoring-verified');
      } finally {
        await session.close();
      }
    },
    95_000
  );
});

type Observation = {
  observationId: string;
  revision: number;
  parts: {
    nodes?: {
      ref: string;
      role?: string;
      axRole?: string;
      name?: string;
      value?: string;
      children?: unknown[];
    }[];
  }[];
};
async function edit(
  session: AuthoringToolSession,
  family: 'browser' | 'computer',
  observation: Observation,
  signal: AbortSignal
) {
  const nodes = observation.parts.flatMap((part) => part.nodes ?? []);
  const target = nodes.find((node) =>
    /text(box|area)|AXTextArea/i.test(node.role ?? node.axRole ?? '')
  );
  expect(target, JSON.stringify(nodes)).toBeDefined();
  const result = (await session.invoke(
    `${family}.act`,
    {
      action: {
        kind: 'set_text',
        mode: 'replace',
        text: 'authoring-verified',
        target: {
          observationId: observation.observationId,
          revision: observation.revision,
          targetRef: target!.ref
        }
      }
    },
    'act',
    signal
  )) as { receipt: { execution: string; effect: string }; error?: unknown };
  expect(result.error).toBeUndefined();
  expect(result.receipt.execution).toBe('completed');
}
