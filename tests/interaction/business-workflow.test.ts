import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import type { RunRecord } from '@keeco/agent-runtime';
import {
  BusinessWorkflowStore,
  businessWorkflowTool,
  analyzeBusinessSource
} from '@keeco/plugins/builtin/browser';
import type { BusinessWorkflowView } from '@keeco/contracts';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
});
const target = { role: 'textbox', name: '客户' };
const resultTarget = { role: 'status', name: '查询结果' };
const contract = {
  schema: 'keeco.business-web/v1',
  name: '客户查询',
  goal: '查询指定客户',
  entryUrl: 'https://example.test/',
  parameters: [{ name: 'customer', description: '客户名称' }],
  steps: [
    {
      key: 'fill',
      title: '填写客户',
      kind: 'fill',
      target,
      value: { source: 'parameter', name: 'customer' },
      after: [{ target, value: { source: 'parameter', name: 'customer' } }]
    }
  ]
};
const criteria = [
  {
    title: '实际结果属于指定客户',
    assertion: { target: resultTarget, value: { source: 'parameter', name: 'customer' } }
  }
];
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-workflow-test-'));
  let db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  cleanups.push(async () => {
    await db.close();
    await rm(root, { recursive: true, force: true });
  });
  const owner = { ownerId: newEntityId(), sessionId: newEntityId() };
  let store = new BusinessWorkflowStore(db, owner.ownerId);
  await store.initialize();
  const resourceId = newEntityId();
  const state = { value: '', result: '', unknown: false, allowed: true };
  const invoke = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === 'browser.observe')
      return {
        resourceId,
        observationId: newEntityId(),
        revision: 1,
        truncated: false,
        parts: [
          {
            mode: 'dom',
            origin: 'https://example.test',
            truncated: false,
            nodes: [
              { ...target, ref: 'input', valuePreview: state.value, actionable: true },
              { ...resultTarget, ref: 'result', valuePreview: state.result }
            ]
          }
        ]
      };
    state.value = (args.action as { text: string }).text;
    return { receipt: { execution: state.unknown ? 'unknown' : 'completed', effect: 'confirmed' } };
  });
  let sequence = 0;
  const run = { id: newEntityId() } as RunRecord;
  const tool = (execute: boolean) =>
    businessWorkflowTool(
      invoke,
      {
        store,
        authorize: async () => {
          if (!state.allowed) throw new Error('revoked');
          return owner;
        },
        readSource: async () => '<form><input name="customer" required></form>'
      },
      undefined,
      execute
    );
  const call = (request: Record<string, unknown>, callId = `call-${++sequence}`) => {
    const selected = tool(request.operation === 'advance');
    return selected.run(selected.schema.parse(request), run, undefined, { callId });
  };
  const created = await call({
    operation: 'create',
    name: '客户查询',
    goal: '查询指定客户',
    entryUrl: 'https://example.test/'
  });
  const id = (created.workflow as BusinessWorkflowView).id;
  const inspected = (await call({ operation: 'inspect', id, paths: ['index.html'] }))
    .workflow as BusinessWorkflowView;
  const compile = (value = contract, version = inspected.version, checks = criteria) =>
    call({
      operation: 'compile',
      id,
      expectedVersion: version,
      contract: value,
      evidenceIds: [inspected.analyses[0]!.id],
      criteria: checks
    });
  await compile();
  return {
    id,
    call,
    analysisCall: (request: Record<string, unknown>) =>
      tool(false).run(request, run, undefined, { callId: 'analysis-only' }),
    compile,
    state,
    invoke,
    owner,
    store: () => store,
    async restart() {
      await db.close();
      db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
      store = new BusinessWorkflowStore(db, owner.ownerId);
      await store.initialize();
      await store.recover();
    }
  };
}
describe('durable business compilation and execution', () => {
  it('continues past former local count limits while preserving verification and revocation', async () => {
    const f = await fixture();
    for (let index = 0; index < 16; index++) await f.call({ operation: 'inspect', id: f.id });
    for (let index = 0; index < 10; index++)
      await f.compile(contract, (await f.store().read(f.owner, f.id)).version);
    for (let index = 0; index < 21; index++) {
      const customer = `客户${index}`;
      const start = await f.call({
        operation: 'start',
        id: f.id,
        revision: 11,
        inputs: { customer }
      });
      await f.call({
        operation: 'advance',
        id: f.id,
        executionId: start.executionId,
        stepIndex: 0
      });
      f.state.result = customer;
      const result = await f.call({
        operation: 'verify',
        id: f.id,
        executionId: start.executionId
      });
      expect((result.workflow as BusinessWorkflowView).executions.at(-1)?.status).toBe('passed');
    }
    await f.restart();
    const saved = await f.store().read(f.owner, f.id);
    expect(saved.analyses).toHaveLength(17);
    expect(saved.revisions).toHaveLength(11);
    expect(saved.executions).toHaveLength(21);
    expect((await f.call({ operation: 'export', id: f.id, revision: 11 })).evidence).toHaveLength(
      21
    );
    f.state.allowed = false;
    await expect(f.call({ operation: 'inspect', id: f.id })).rejects.toThrow('revoked');
  });
  it('loads the packaged Skill through the same root argument schema used by native dispatch', async () => {
    const f = await fixture();
    const result = await f.call({ operation: 'guide' });
    expect(result.skill).toMatchObject({ name: 'business-system', version: '1.0.0' });
    expect((await f.store().read(f.owner, f.id)).executions).toHaveLength(0);
    await expect(f.call({ operation: 'guide', paths: ['unexpected.ts'] })).rejects.toThrow();
  });
  it('does not allow the analysis capability to dispatch browser actions', async () => {
    const f = await fixture();
    const start = await f.call({
      operation: 'start',
      id: f.id,
      revision: 1,
      inputs: { customer: '甲' }
    });
    f.invoke.mockClear();
    await expect(
      f.analysisCall({
        operation: 'advance',
        id: f.id,
        executionId: start.executionId,
        stepIndex: 0
      })
    ).rejects.toThrow();
    expect(f.invoke).not.toHaveBeenCalled();
    expect((await f.store().read(f.owner, f.id)).executions[0]!.cursor).toBe(0);
  });
  it('parses HTML, CSS and JS without evaluating scripts or retaining credential literals', () => {
    expect(
      analyzeBusinessSource(
        'ui.html',
        '<form><input name="customer" required><input name="password" value="hidden-secret"></form>'
      ).facts
    ).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'required', name: 'customer' })])
    );
    expect(
      JSON.stringify(
        analyzeBusinessSource('ui.html', '<input name="password" value="hidden-secret">')
      )
    ).not.toContain('hidden-secret');
    expect(analyzeBusinessSource('ui.css', '.off { display: none }').facts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'visibility-rule', name: 'display: none' })
      ])
    );
    expect(
      analyzeBusinessSource(
        'ui.ts',
        'function search() { fetch("/orders") }; const route = { path: "/orders" }; button.addEventListener("click", search)'
      ).facts.map((f) => f.kind)
    ).toEqual(expect.arrayContaining(['function', 'request', 'route', 'event']));
    expect(analyzeBusinessSource('broken.js', 'const = ;').diagnostics.length).toBeGreaterThan(0);
  });
  it('requires business verification, reuses a fixed plan with new parameters and invalidates new revisions', async () => {
    const f = await fixture();
    for (const customer of ['甲', '乙']) {
      const start = await f.call({
        operation: 'start',
        id: f.id,
        revision: 1,
        inputs: { customer }
      });
      const executionId = start.executionId;
      await expect(f.call({ operation: 'verify', id: f.id, executionId })).rejects.toThrow(
        'steps_incomplete'
      );
      const result = await f.call({ operation: 'advance', id: f.id, executionId, stepIndex: 0 });
      expect((result.workflow as BusinessWorkflowView).executions.at(-1)?.status).toBe(
        'awaiting_verification'
      );
      if (customer === '甲')
        await expect(f.call({ operation: 'export', id: f.id, revision: 1 })).rejects.toThrow(
          'verified_revision'
        );
      const fail = await f.call({ operation: 'verify', id: f.id, executionId });
      expect((fail.workflow as BusinessWorkflowView).executions.at(-1)?.status).toBe('failed');
      expect(fail.next).toMatchObject({ stage: 'inspect' });
      f.state.result = customer;
      const pass = await f.call({ operation: 'verify', id: f.id, executionId });
      expect((pass.workflow as BusinessWorkflowView).executions.at(-1)?.status).toBe('passed');
      expect(pass.next).toMatchObject({ stage: 'deliver' });
    }
    const exported = await f.call({ operation: 'export', id: f.id, revision: 1 });
    expect(exported.instruction).toContain('business_web_workflow');
    expect(exported.evidence).toHaveLength(2);
    const row = await f.store().read(f.owner, f.id);
    expect((await f.compile(contract, row.version)).next).toMatchObject({ stage: 'start' });
    await expect(f.call({ operation: 'export', id: f.id, revision: 2 })).rejects.toThrow(
      'verified_revision'
    );
    expect((await f.store().read(f.owner, f.id)).executions.every((e) => e.revision === 1)).toBe(
      true
    );
  });
  it('refuses duplicate/concurrent steps and cannot skip the cursor', async () => {
    const f = await fixture();
    const args = { operation: 'start', id: f.id, revision: 1, inputs: { customer: '甲' } };
    const start = await f.call(args, 'stable-start');
    expect((await f.call(args, 'stable-start')).executionId).toBe(start.executionId);
    const request = {
      operation: 'advance',
      id: f.id,
      executionId: start.executionId,
      stepIndex: 0
    };
    await expect(f.call({ ...request, stepIndex: 1 })).rejects.toThrow('step_not_ready');
    const values = await Promise.allSettled([f.call(request), f.call(request)]);
    expect(values.filter((v) => v.status === 'fulfilled')).toHaveLength(1);
    expect(f.invoke.mock.calls.filter(([name]) => name === 'browser.act')).toHaveLength(1);
    await expect(f.call(request)).rejects.toThrow('step_not_ready');
  });
  it('persists uncertain effects across restart and reconciles without replay', async () => {
    const f = await fixture();
    const start = await f.call({
      operation: 'start',
      id: f.id,
      revision: 1,
      inputs: { customer: '甲' }
    });
    f.state.unknown = true;
    await f.call({ operation: 'advance', id: f.id, executionId: start.executionId, stepIndex: 0 });
    await f.restart();
    const row = await f.store().read(f.owner, f.id);
    expect(row.executions[0]?.status).toBe('unknown');
    await expect(f.compile(contract, row.version)).rejects.toThrow('requires_reconciliation');
    await expect(
      f.call({ operation: 'stop', id: f.id, executionId: start.executionId })
    ).rejects.toThrow('requires_reconciliation');
    const result = await f.call({
      operation: 'reconcile',
      id: f.id,
      executionId: start.executionId
    });
    expect((result.workflow as BusinessWorkflowView).executions[0]?.status).toBe(
      'awaiting_verification'
    );
    expect(f.invoke.mock.calls.filter(([name]) => name === 'browser.act')).toHaveLength(1);
  });
  it('fences crashed running claims, checks ownership and refuses invented source targets', async () => {
    const f = await fixture();
    const start = await f.call({
      operation: 'start',
      id: f.id,
      revision: 1,
      inputs: { customer: '甲' }
    });
    await f.store().update(f.owner, f.id, (row) => {
      row.executions[0]!.status = 'running';
    });
    await f.restart();
    expect((await f.store().read(f.owner, f.id)).executions[0]?.status).toBe('unknown');
    await expect(
      f.call({ operation: 'advance', id: f.id, executionId: start.executionId, stepIndex: 0 })
    ).rejects.toThrow('step_not_ready');
    await expect(f.store().read({ ...f.owner, ownerId: newEntityId() }, f.id)).rejects.toThrow(
      'unavailable'
    );
    f.state.allowed = false;
    await expect(f.call({ operation: 'read', id: f.id })).rejects.toThrow('revoked');
    const other = await fixture();
    const row = await other.store().read(other.owner, other.id);
    await expect(
      other.compile(
        {
          ...contract,
          steps: [{ ...contract.steps[0]!, target: { role: 'textbox', name: '虚构字段' } }]
        },
        row.version
      )
    ).rejects.toThrow('needs_observation');
    await expect(
      other.compile(contract, row.version, [
        { title: '回显', assertion: { target, value: { source: 'parameter', name: 'customer' } } }
      ])
    ).rejects.toThrow('result_value_required');
  });
});
