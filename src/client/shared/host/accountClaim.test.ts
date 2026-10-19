import { describe, expect, it } from 'vitest';
import type {
  AccountClaimPlanDto,
  AccountClaimPlanRequestDto,
  AccountClaimReceiptDto,
  ClaimControlDto
} from '@keeco/contracts';

import {
  CLAIM_SURVIVOR_OPTIONS,
  buildAccountClaimExecuteRequest,
  buildAccountClaimPlanRequest,
  describeClaimPlan,
  describeClaimRead,
  describeClaimReceipt,
  describeClaimRefusal,
  describeClaimRun,
  describeSurvivor,
  parseClaimPlanResponse,
  parseClaimReadResponse,
  parseClaimRunResponse
} from './accountClaim';

const plan = (overrides: Partial<AccountClaimPlanDto> = {}): AccountClaimPlanDto => ({
  planId: 'account-claim:abcdef',
  tenantId: 'tenant-1',
  from: { principal: { type: 'user', id: 'user-local' }, accountId: 'acc-local' },
  to: { principal: { type: 'user', id: 'user-remote' }, accountId: 'acc-remote' },
  createdAt: '2026-10-18T00:00:00.000Z',
  steps: [
    {
      stepId: 'drop-checkpoint:session:s1:cp1',
      action: 'drop-checkpoint',
      ref: 'cp1',
      resourceKind: 'session',
      resourceId: 's1',
      detail: 'Cursor binding is principal-scoped'
    }
  ],
  digest: 'sha256:abc',
  ...overrides
});

const receipt = (overrides: Partial<AccountClaimReceiptDto> = {}): AccountClaimReceiptDto => ({
  planId: 'account-claim:abcdef',
  stepId: 'drop-checkpoint:session:s1:cp1',
  action: 'drop-checkpoint',
  ref: 'cp1',
  status: 'applied',
  recordedAt: '2026-10-18T00:01:00.000Z',
  ...overrides
});

describe('claim survivor is an explicit human choice', () => {
  it('offers both sides with no default and no preference-derived option', () => {
    expect(CLAIM_SURVIVOR_OPTIONS.map((option) => option.value)).toEqual(['local', 'remote']);
    expect(CLAIM_SURVIVOR_OPTIONS.every((option) => option.label.length > 0)).toBe(true);
  });

  it('describes the consequence of each choice, never readable as "claimed"', () => {
    const local = describeSurvivor('local');
    expect(local.label).toBe('保留本机账号');
    expect(local.detail).toContain('外部账号退役');
    expect(describeSurvivor('remote').detail).toContain('本机默认登录改为外部账号');
    expect(local.detail).toContain('人工决定');
  });
});

describe('plan response boundary', () => {
  it('accepts a refusal and a planned answer', () => {
    expect(
      parseClaimPlanResponse({
        status: 'refused',
        reason: 'proven required',
        blockers: ['unproven-identity']
      })
    ).toMatchObject({ status: 'refused' });
    expect(parseClaimPlanResponse({ status: 'planned', plan: plan() })).toMatchObject({
      status: 'planned'
    });
  });

  it('accepts the server-derived planner refusals verbatim', () => {
    for (const reason of [
      'open_intents_not_composed',
      'open_intents_overflow',
      'open_checkpoints_overflow'
    ]) {
      expect(
        parseClaimPlanResponse({ status: 'refused', reason, blockers: [reason] })
      ).toMatchObject({ status: 'refused', reason });
    }
  });

  it('rejects an answer that is neither union arm', () => {
    expect(() => parseClaimPlanResponse({ status: 'pending' })).toThrow(
      'account_claim_plan_invalid'
    );
    expect(() => parseClaimPlanResponse({ status: 'planned', plan: { planId: 'x' } })).toThrow(
      'account_claim_plan_invalid'
    );
  });

  it('shows the refusal reason and blockers verbatim', () => {
    const view = describeClaimRefusal({ reason: '不满足条件', blockers: ['unproven-identity'] });
    expect(view.summary.label).toBe('认领被拒绝');
    expect(view.summary.detail).toContain('不满足条件');
    expect(view.summary.detail).toContain('unproven-identity');
  });
});

describe('plan description', () => {
  it('maps each step action and keeps the plan identity facts', () => {
    const view = describeClaimPlan(plan());
    expect(view.planId).toBe('account-claim:abcdef');
    expect(view.digest).toBe('sha256:abc');
    expect(view.fromAccountId).toBe('acc-local');
    expect(view.steps[0]).toMatchObject({ label: '删除同步游标', action: 'drop-checkpoint' });
    expect(view.summary.detail).toContain('只迁移同步引用');
  });

  it('says an empty plan migrates nothing without inventing an ownership change', () => {
    const view = describeClaimPlan(plan({ steps: [] }));
    expect(view.summary.label).toBe('没有需要迁移的引用');
    expect(view.summary.detail).toContain('仍以人工决定为准');
  });

  it('labels every action in the frozen enum', () => {
    const view = describeClaimPlan(
      plan({
        steps: (
          [
            'drop-checkpoint',
            'supersede-intent',
            'move-preference',
            'keep-target-preference'
          ] as const
        ).map((action) => ({
          stepId: `${action}:x`,
          action,
          ref: 'x',
          resourceKind: 'session' as const,
          resourceId: 's1',
          detail: ''
        }))
      })
    );
    expect(view.steps.map((step) => step.label)).toEqual([
      '删除同步游标',
      '作废旧身份的待提交改动',
      '迁移个人模型偏好',
      '保留目标偏好'
    ]);
  });
});

describe('run response boundary and receipts', () => {
  it('accepts only completed/partial with receipts', () => {
    expect(
      parseClaimRunResponse({ planId: 'p', status: 'completed', receipts: [receipt()] })
    ).toMatchObject({ status: 'completed' });
    expect(() => parseClaimRunResponse({ planId: 'p', status: 'done', receipts: [] })).toThrow(
      'account_claim_run_invalid'
    );
  });

  it('renders skipped as not-applied and failed as failed', () => {
    expect(describeClaimReceipt(receipt({ status: 'skipped' }))).toMatchObject({
      label: '删除同步游标 · 已跳过',
      tone: 'pending'
    });
    expect(describeClaimReceipt(receipt({ status: 'failed' }))).toMatchObject({
      label: '删除同步游标 · 失败',
      tone: 'offline'
    });
  });

  it('a partial run reports the failing step count and never claims completion', () => {
    const view = describeClaimRun({
      planId: 'account-claim:abcdef',
      status: 'partial',
      receipts: [receipt(), receipt({ stepId: 's2', status: 'failed' })]
    });
    expect(view.summary.label).toBe('部分完成（1 步失败）');
    expect(view.summary.tone).toBe('warning');
  });

  it('a completed run still attributes the identity merge to the identity side', () => {
    const view = describeClaimRun({
      planId: 'account-claim:abcdef',
      status: 'completed',
      receipts: [receipt()]
    });
    expect(view.summary.detail).toContain('身份侧单独回执');
  });
});

describe('read response boundary', () => {
  it('rejects a drifted read payload whole', () => {
    expect(() => parseClaimReadResponse({ plan: plan() })).toThrow('account_claim_read_invalid');
  });

  it('renders no run when there are no receipts yet', () => {
    const view = describeClaimRead({ plan: plan(), receipts: [] });
    expect(view.run).toBeNull();
    expect(view.plan.planId).toBe('account-claim:abcdef');
  });

  it('calls the run completed only when every planned step is settled', () => {
    // The read face has no run status; a single applied receipt covers the
    // only planned step, so the re-read must not say "部分完成（0 步失败）".
    expect(describeClaimRead({ plan: plan(), receipts: [receipt()] }).run?.summary.label).toBe(
      '引用迁移完成（1 步）'
    );
    // A missing or failed receipt keeps it partial.
    expect(
      describeClaimRead({ plan: plan(), receipts: [receipt({ status: 'failed' })] }).run?.summary
        .label
    ).toBe('部分完成（1 步失败）');
    // A step with no receipt at all is "not executed yet" — distinct from a
    // step whose receipt failed.
    const twoSteps = plan({
      steps: [
        ...plan().steps,
        {
          stepId: 'supersede-intent:r1',
          action: 'supersede-intent' as const,
          ref: 'r1',
          resourceKind: 'session' as const,
          resourceId: 's1',
          detail: ''
        }
      ]
    });
    expect(describeClaimRead({ plan: twoSteps, receipts: [receipt()] }).run).toMatchObject({
      status: 'partial',
      summary: { label: '部分完成（1 步未执行）' }
    });
  });
});

describe('request validation', () => {
  const attestation = (): NonNullable<AccountClaimPlanRequestDto['remote']> => ({
    accountId: 'acc-remote',
    attestedBy: 'host-device',
    attestation: 'attested-blob'
  });
  const request = (
    overrides: Partial<AccountClaimPlanRequestDto> = {}
  ): AccountClaimPlanRequestDto => ({
    tenantId: 'tenant-1',
    from: { principal: { type: 'user', id: 'u1' }, accountId: 'acc-local' },
    to: { principal: { type: 'user', id: 'u2' }, accountId: 'acc-remote' },
    provenSameHuman: false,
    fromPreference: null,
    toPreference: null,
    createdAt: '2026-10-18T00:00:00.000Z',
    ...overrides
  });

  it('stamps the protocol version and keeps strict fields', () => {
    expect(buildAccountClaimPlanRequest(request())).toMatchObject({
      protocolVersion: 1,
      tenantId: 'tenant-1'
    });
  });

  it('carries only client-ownable facts — the planner enumerations are server-derived', () => {
    const body = buildAccountClaimPlanRequest(request({ remote: attestation() }));
    expect(Object.keys(body).sort()).toEqual([
      'createdAt',
      'from',
      'fromPreference',
      'protocolVersion',
      'provenSameHuman',
      'remote',
      'tenantId',
      'to',
      'toPreference'
    ]);
  });

  it('refuses the retired client-supplied planner enumerations', () => {
    expect(() =>
      buildAccountClaimPlanRequest({
        ...request(),
        checkpoints: [],
        openIntents: []
      } as unknown as AccountClaimPlanRequestDto)
    ).toThrow('account_claim_request_invalid');
  });

  it('rejects a body with an unknown field instead of silently forwarding it', () => {
    expect(() =>
      buildAccountClaimPlanRequest({
        ...request(),
        survivor: 'local'
      } as AccountClaimPlanRequestDto)
    ).toThrow('account_claim_request_invalid');
  });
});

describe('execute body requires the human decision', () => {
  const control = (): ClaimControlDto => ({
    localToken: 'local-token',
    remoteToken: 'remote-token',
    remote: { accountId: 'acc-remote', attestedBy: 'host-device', attestation: 'attested-blob' },
    survivor: 'remote'
  });

  it('carries the survivor choice and both control proofs', () => {
    const body = buildAccountClaimExecuteRequest({ plan: plan(), claimControl: control() });
    expect(body).toMatchObject({
      protocolVersion: 1,
      claimControl: { survivor: 'remote', localToken: 'local-token' }
    });
  });

  it('refuses to build an execute without the control block', () => {
    expect(() =>
      buildAccountClaimExecuteRequest({
        plan: plan(),
        claimControl: {} as ClaimControlDto
      })
    ).toThrow('account_claim_execute_invalid');
  });

  it('has no "auto" survivor and no default', () => {
    expect(() =>
      buildAccountClaimExecuteRequest({
        plan: plan(),
        claimControl: { ...control(), survivor: 'auto' as 'local' }
      })
    ).toThrow('account_claim_execute_invalid');
  });
});
