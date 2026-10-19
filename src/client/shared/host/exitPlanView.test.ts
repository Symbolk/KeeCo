import { describe, expect, it } from 'vitest';

import type { CloudExitPlanResponseDto } from '@keeco/contracts';
import {
  buildExitPlanRequest,
  describeExitPlan,
  describeExitPlanFailure,
  parseExitPlanResponse
} from './exitPlanView';

const response = (
  overrides: Partial<CloudExitPlanResponseDto['plan']> = {},
  uncovered: CloudExitPlanResponseDto['uncovered'] = [],
  documentBoundary?: CloudExitPlanResponseDto['documentBoundary']
): CloudExitPlanResponseDto => ({
  plan: {
    planId: 'sha256:plan',
    tenantId: 'tenant-a',
    generatedAt: '2026-10-18T03:00:00.000Z',
    ready: true,
    resources: [],
    blockers: [],
    unsynced: [],
    deletion: [],
    totals: { export: 0, referenceOnly: 0, notExported: 0, bytes: 0 },
    ...overrides
  },
  uncovered,
  ...(documentBoundary === undefined ? {} : { documentBoundary })
});

describe('exit plan parsing', () => {
  it('refuses a response that does not declare what is uncovered', () => {
    const { uncovered: _omitted, ...legacy } = response();
    expect(() => parseExitPlanResponse(legacy)).toThrow(/exit_plan_view_invalid/u);
  });

  it('accepts the response shape and keeps the plan id verbatim', () => {
    const parsed = parseExitPlanResponse(response());
    expect(parsed.plan.planId).toBe('sha256:plan');
  });

  it('stamps the transport protocol version onto the request', () => {
    expect(buildExitPlanRequest('tenant-a')).toMatchObject({
      tenantId: 'tenant-a',
      protocolVersion: expect.any(Number)
    });
  });

  it('refuses an empty tenant instead of planning for nobody', () => {
    expect(() => buildExitPlanRequest('')).toThrow(/exit_plan_request_invalid/u);
  });
});

describe('exit plan summary', () => {
  it('never renders a ready plan as exited or safe to delete', () => {
    const view = describeExitPlan(response());
    expect(view.summary).toMatchObject({ tone: 'ready', label: '退出计划无阻断项' });
    expect(view.summary.detail).toMatch(/仅描述/u);
    expect(view.summary.label).not.toMatch(/已退出|可删除/u);
  });

  it('keeps running-work-unverified as an honest block, not a zero', () => {
    const view = describeExitPlan(
      response({
        ready: false,
        blockers: [
          {
            kind: 'running_work_unverified',
            resourceKind: null,
            resourceId: null,
            detail: '无法读取运行事实'
          }
        ]
      })
    );
    expect(view.summary).toMatchObject({ tone: 'warning', label: '退出计划被阻断' });
    expect(view.summary.detail).toContain('运行中工作无法核实');
    expect(view.summary.detail).not.toContain('0 项');
    expect(view.blockers[0]).toMatchObject({
      kind: 'running_work_unverified',
      scope: '整个租户',
      detail: '无法读取运行事实'
    });
  });

  it('scopes a resource blocker to that resource', () => {
    const view = describeExitPlan(
      response({
        ready: false,
        blockers: [
          { kind: 'handoff_incomplete', resourceKind: 'session', resourceId: 's1', detail: 'x' }
        ]
      })
    );
    expect(view.blockers[0]?.scope).toBe('session · s1');
  });

  it('shows uncovered domains as explicit non-coverage, not as a failure', () => {
    const view = describeExitPlan(
      response({}, [
        { domain: 'document', reason: 'not_enumerated_this_wave' },
        { domain: 'memory', reason: 'not_enumerated_this_wave' }
      ])
    );
    expect(view.uncovered.map((entry) => entry.domain)).toEqual(['document', 'memory']);
    expect(view.summary.detail).toContain('显式未覆盖');
    expect(view.summary.detail).toContain('不可当作完整清单');
    expect(view.summary.detail).not.toContain('失败');
    expect(view.summary.tone).toBe('ready');
  });

  it('reports pending writes as unsynced, never as synced', () => {
    const view = describeExitPlan(
      response({
        ready: false,
        unsynced: [{ requestKey: 'k1', resourceId: 's1', operation: 'upsert' }]
      })
    );
    expect(view.unsynced).toHaveLength(1);
    expect(view.unsynced[0]?.label).toContain('未同步');
    expect(view.unsynced[0]?.label).not.toContain('已同步');
  });
});

describe('exit plan resources and deletion', () => {
  it('keeps dispositions and reasons verbatim', () => {
    const view = describeExitPlan(
      response({
        resources: [
          {
            resourceKind: 'artifact',
            resourceId: 'a1',
            disposition: 'reference-only',
            requiresHandoff: true,
            reason: '大文件仅保留引用',
            sizeBytes: 10
          }
        ],
        totals: { export: 0, referenceOnly: 1, notExported: 0, bytes: 10 }
      })
    );
    expect(view.resources[0]).toMatchObject({
      disposition: 'reference-only',
      label: '仅保留引用 · artifact',
      requiresHandoff: true,
      sizeBytes: 10,
      reason: '大文件仅保留引用'
    });
    expect(view.totals).toEqual({ export: 0, referenceOnly: 1, notExported: 0, bytes: 10 });
  });

  it('marks delete-after-handoff as not yet executed', () => {
    const view = describeExitPlan(
      response({
        deletion: [{ resourceKind: 'session', resourceId: 's1', action: 'delete-after-handoff' }]
      })
    );
    expect(view.deletion[0]?.label).toContain('尚未执行');
    expect(view.deletion[0]?.reason).toBeNull();
  });

  it('keeps the retention reason for a retained server copy', () => {
    const view = describeExitPlan(
      response({
        deletion: [
          {
            resourceKind: 'document',
            resourceId: 'd1',
            action: 'retain-server-copy',
            reason: '存在协作方引用'
          }
        ]
      })
    );
    expect(view.deletion[0]).toMatchObject({
      action: 'retain-server-copy',
      label: '保留云端副本',
      reason: '存在协作方引用'
    });
  });
});

describe('exit plan document boundary', () => {
  const boundary = (count: number | null, detail: string) => ({
    domain: 'document' as const,
    enumerated: false as const,
    authority: 'cloud' as const,
    count,
    detail
  });

  it('renders a positive count as existing documents that stay off the deletion list', () => {
    const view = describeExitPlan(
      response({}, [], boundary(2, '这些文档保留在云端，不进入删除清单。'))
    );
    expect(view.documentBoundary).toMatchObject({
      count: 2,
      constrainsDeletion: true,
      detail: '这些文档保留在云端，不进入删除清单。'
    });
    expect(view.documentBoundary?.label).toContain('2 篇');
    expect(view.documentBoundary?.label).toContain('不进入删除清单');
    expect(view.summary.detail).toContain('文档域云端存在 2 篇');
  });

  it('renders an unreadable projection as unknown, never as zero', () => {
    const view = describeExitPlan(response({}, [], boundary(null, '宿主未提供文档投影。')));
    expect(view.documentBoundary).toMatchObject({
      count: null,
      constrainsDeletion: true,
      detail: '宿主未提供文档投影。'
    });
    expect(view.documentBoundary?.label).toContain('未知');
    expect(view.documentBoundary?.label).toContain('不得当作 0');
    expect(view.summary.detail).toContain('文档域云端数量未知');
    expect(view.summary.detail).not.toContain('文档域云端 0 篇');
  });

  it('lifts the constraint only on an explicit zero', () => {
    const view = describeExitPlan(response({}, [], boundary(0, '该租户没有云端文档。')));
    expect(view.documentBoundary).toMatchObject({
      count: 0,
      constrainsDeletion: false,
      detail: '该租户没有云端文档。'
    });
    expect(view.documentBoundary?.label).toBe('文档域云端 0 篇');
    expect(view.documentBoundary?.detail).not.toContain('不得批准删除');
  });

  it('keeps the boundary absent when an older server omits it', () => {
    const view = describeExitPlan(response());
    expect(view.documentBoundary).toBeNull();
    expect(view.summary.detail).not.toContain('文档域云端');
  });

  it('refuses a malformed boundary instead of re-deriving a count', () => {
    const { plan, uncovered } = response();
    for (const malformed of [
      { domain: 'document', enumerated: true, authority: 'cloud', count: 2, detail: 'x' },
      { domain: 'document', enumerated: false, authority: 'cloud', count: -1, detail: 'x' },
      { domain: 'document', enumerated: false, authority: 'cloud', count: 1.5, detail: 'x' },
      { domain: 'memory', enumerated: false, authority: 'cloud', count: 0, detail: 'x' },
      { domain: 'document', enumerated: false, authority: 'local', count: 0, detail: 'x' },
      { domain: 'document', enumerated: false, authority: 'cloud', count: 0, detail: '' },
      { domain: 'document', enumerated: false, authority: 'cloud', count: 0, detail: 'x', extra: 1 }
    ]) {
      expect(() => parseExitPlanResponse({ plan, uncovered, documentBoundary: malformed })).toThrow(
        /exit_plan_view_invalid/u
      );
    }
  });
});

describe('exit plan failure classification', () => {
  const apiError = (status: number, body: unknown = null) =>
    Object.assign(new Error('transport'), { status, body });

  it('names a missing route as a deployment fact, not a user error', () => {
    expect(describeExitPlanFailure(apiError(404))).toMatchObject({
      code: 'exit_plan_route_absent'
    });
  });

  it('names a tenant mismatch instead of retrying against another scope', () => {
    expect(
      describeExitPlanFailure(apiError(403, { error: { code: 'sync_scope_mismatch' } }))
    ).toMatchObject({ code: 'sync_scope_mismatch' });
  });

  it('keeps unreadable facts as a refusal, never a partial plan', () => {
    expect(
      describeExitPlanFailure(apiError(503, { error: { code: 'exit_facts_unreadable' } }))
    ).toMatchObject({ code: 'exit_facts_unreadable' });
  });

  it('explains a schema refusal as a refused response, not an empty plan', () => {
    const failure = describeExitPlanFailure(new Error('exit_plan_view_invalid'));
    expect(failure).toMatchObject({ code: 'exit_plan_view_invalid' });
    expect(failure.description).toMatch(/拒收/u);
  });

  it('falls back without inventing a plan', () => {
    expect(describeExitPlanFailure(new Error('boom'))).toMatchObject({
      code: 'exit_plan_unavailable',
      description: 'boom'
    });
  });
});
