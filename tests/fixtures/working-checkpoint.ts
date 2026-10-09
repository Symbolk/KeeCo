import type { RunWorkingSnapshot } from '@keeco/agent-runtime';

export function workingCheckpointFixture(runId = 'run', tenantId = 'tenant'): RunWorkingSnapshot {
  const principal = {
    tenantId,
    workspaceId: 'workspace',
    subject: { kind: 'user' as const, id: 'owner' },
    source: 'http-session' as const,
    delegatedBy: null
  };
  return {
    run: {
      id: runId,
      tenantId,
      workspaceId: 'workspace',
      status: 'running',
      executionKind: 'legacy',
      driverVersion: 1,
      leaseGeneration: 1,
      binding: { principal },
      input: { principal }
    },
    prompt: '完整目标 {{literal}} 😀',
    inputAdoption: {
      coverage: 'driver-recorded',
      adopted: [{ inputId: 'correction', text: '只修改第二页' }],
      pending: [{ inputId: 'pending', text: '尚未采纳' }]
    },
    calls: [
      {
        callId: 'effect',
        tool: 'write',
        status: 'unknown',
        generation: 1,
        recordedAt: new Date(0).toISOString()
      },
      {
        callId: 'plan',
        tool: 'agent.plan',
        status: 'succeeded',
        generation: 1,
        recordedAt: new Date(1).toISOString(),
        plan: [{ text: 'model reports done', status: 'completed' }]
      }
    ]
  };
}
