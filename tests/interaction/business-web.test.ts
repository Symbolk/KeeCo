import { describe, expect, it, vi } from 'vitest';
import type { RunRecord } from '@keeco/agent-runtime';
import {
  parseBusinessContract,
  serializeBusinessSkill,
  type BusinessContract
} from '@keeco/browser-use';
import { businessWebTools } from '@keeco/plugins/builtin/browser';
import { newEntityId } from '@keeco/ids';

const target = { role: 'textbox', name: '客户' };
const contract: BusinessContract = {
  schema: 'keeco.business-web/v1',
  name: '查询客户',
  goal: '读取指定客户',
  entryUrl: 'https://example.test/customers',
  parameters: [{ name: 'customer', description: '客户名称' }],
  steps: [
    {
      key: 'customer',
      title: '填写客户',
      kind: 'fill',
      target,
      value: { source: 'parameter', name: 'customer' },
      before: [],
      after: [{ target, value: { source: 'parameter', name: 'customer' } }]
    }
  ]
};
const resourceId = newEntityId();
const run = { id: newEntityId() } as RunRecord;
const dispatch = { callId: 'harness-call-1' };
const observation = (valuePreview = '', overrides: Record<string, unknown> = {}) => ({
  resourceId,
  observationId: newEntityId(),
  revision: 1,
  truncated: false,
  parts: [
    {
      mode: 'dom',
      origin: 'https://example.test',
      truncated: false,
      nodes: [{ ref: 'fresh-target', ...target, valuePreview, actionable: true }]
    }
  ],
  ...overrides
});
function fixture(options: { before?: unknown; after?: unknown; receipt?: unknown } = {}) {
  let acted = false;
  const invoke = vi.fn(async (id: string) => {
    if (id === 'browser.observe')
      return acted ? (options.after ?? observation('甲')) : (options.before ?? observation());
    acted = true;
    return options.receipt ?? { receipt: { execution: 'completed', effect: 'confirmed' } };
  });
  const record = vi.fn(async () => {});
  const tool = businessWebTools(invoke, record).find((tool) => tool.id === 'business_web_step')!;
  const execute = () =>
    tool.run({ contract, inputs: { customer: '甲' }, step: 'customer' }, run, undefined, dispatch);
  return { invoke, record, execute, tool };
}

describe('business webpage contracts', () => {
  it('serializes only reusable business parameters and operations', () => {
    expect(parseBusinessContract(contract)).toEqual(contract);
    expect(
      parseBusinessContract({ ...contract, entryUrl: 'https://example.test/#/orders' }).entryUrl
    ).toBe('https://example.test/#/orders');
    expect(serializeBusinessSkill(contract)).toContain('business-web-contract');
    expect(() => parseBusinessContract({ ...contract, script: 'fetch()' })).toThrow();
    expect(() =>
      parseBusinessContract({ ...contract, entryUrl: 'https://user:secret@example.test/' })
    ).toThrow();
    expect(() =>
      parseBusinessContract({ ...contract, entryUrl: 'https://example.test/?token=secret' })
    ).toThrow();
    expect(() =>
      parseBusinessContract({ ...contract, steps: [contract.steps[0], contract.steps[0]] })
    ).toThrow('business_duplicate_step');
    expect(() => parseBusinessContract({ ...contract, parameters: [] })).toThrow(
      'business_unknown_parameter'
    );
    expect(() =>
      parseBusinessContract({
        ...contract,
        parameters: [{ name: 'password', description: '凭据' }]
      })
    ).toThrow('human_takeover');
  });

  it('uses fresh targets and the existing dispatch identity; verifies with a new observation', async () => {
    const f = fixture();
    expect(await f.execute()).toMatchObject({
      status: 'verified',
      verification: 'contract_postconditions'
    });
    expect(f.invoke.mock.calls.map(([id]) => id)).toEqual([
      'browser.observe',
      'browser.act',
      'browser.observe'
    ]);
    expect(f.invoke).toHaveBeenCalledWith(
      'browser.act',
      expect.objectContaining({
        action: expect.objectContaining({
          kind: 'set_text',
          text: '甲',
          target: expect.objectContaining({ targetRef: 'fresh-target' })
        })
      }),
      run,
      undefined,
      dispatch
    );
    expect(f.record).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'verified', resourceId })
    );
  });

  it('refuses incomplete inputs before touching the browser', async () => {
    const f = fixture();
    await expect(
      f.tool.run({ contract, inputs: {}, step: 'customer' }, run, undefined, dispatch)
    ).rejects.toThrow('business_required_input');
    expect(f.invoke).not.toHaveBeenCalled();
  });

  it.each([
    ['truncated', observation('', { truncated: true })],
    [
      'foreign origin',
      observation('', {
        parts: [{ mode: 'dom', origin: 'https://other.test', truncated: false, nodes: [] }]
      })
    ],
    [
      'ambiguous',
      observation('', {
        parts: [
          {
            mode: 'dom',
            origin: 'https://example.test',
            truncated: false,
            nodes: [0, 1].map((n) => ({ ...target, ref: `target-${n}`, actionable: true }))
          }
        ]
      })
    ],
    [
      'sensitive',
      observation('', {
        parts: [
          {
            mode: 'dom',
            origin: 'https://example.test',
            truncated: false,
            nodes: [{ ...target, ref: 'secret', actionable: true, sensitive: true }]
          }
        ]
      })
    ]
  ])('blocks %s without dispatching an action', async (_name, before) => {
    const f = fixture({ before });
    expect(await f.execute()).toMatchObject({ status: 'blocked', retryAction: false });
    expect(f.invoke.mock.calls.every(([id]) => id === 'browser.observe')).toBe(true);
  });

  it('never replays an unknown action and never claims verification', async () => {
    const f = fixture({ receipt: { receipt: { execution: 'unknown', effect: 'possible' } } });
    expect(await f.execute()).toMatchObject({ status: 'unknown', retryAction: false });
    expect(f.invoke.mock.calls.filter(([id]) => id === 'browser.act')).toHaveLength(1);
  });

  it('distinguishes completed action from a failing business postcondition', async () => {
    const f = fixture({ after: observation('未更新') });
    expect(await f.execute()).toMatchObject({
      status: 'unverified',
      receipt: { execution: 'completed' },
      retryAction: false
    });
    expect(f.invoke.mock.calls.filter(([id]) => id === 'browser.act')).toHaveLength(1);
  });

  it('refuses to certify a different resource even with matching content', async () => {
    const f = fixture({ after: observation('甲', { resourceId: newEntityId() }) });
    expect(await f.execute()).toMatchObject({
      status: 'unknown',
      reason: 'business_browser_resource_changed'
    });
  });

  it('retains the actual execution result when the history append fails', async () => {
    const f = fixture();
    f.record.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('disk unavailable'));
    expect(await f.execute()).toMatchObject({ status: 'verified', historyRecorded: false });
  });
});
