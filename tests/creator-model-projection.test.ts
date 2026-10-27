import { expect, it } from 'vitest';
import type { CreatorJob } from '@keeco/creator-runtime';
import { creatorModelJob, creatorModelReceipt } from '@keeco/plugins/builtin/authoring';

it.each(['agent_creator_test', 'business_system_test'])(
  'replays %s repair receipts that only retained verdict metadata',
  (tool) => {
    const job = {
      id: 'job',
      pins: {},
      repairs: [
        {
          baseline: { id: 'old-evidence', passed: false },
          evidence: { id: 'new-evidence', passed: true }
        }
      ],
      artifacts: [{ draft: { name: 'agent' }, evidence: { id: 'artifact-evidence', passed: true } }]
    } as unknown as CreatorJob;
    const first = creatorModelReceipt(tool, { creation: job });
    expect(creatorModelReceipt(tool, first)).toEqual(first);
    expect(JSON.stringify(first)).toContain('old-evidence');
    expect(JSON.stringify(first)).not.toContain('results');
  }
);

it('keeps current authoring content and real evidence without repeating host snapshots', () => {
  const pin = {
    plugin: 'creator',
    version: '1',
    digest: 'digest',
    configDigest: 'config',
    code: { artifacts: ['host-only-archive'] }
  };
  const draft = {
    entityId: 'agent',
    kind: 'agent',
    name: '研究',
    version: 2,
    digest: 'draft',
    summary: '摘要',
    authoring: { spec: 'large host graph snapshot' }
  };
  const evidence = {
    passed: true,
    results: [{ output: 'actual model output', detail: 'actual evaluation' }]
  };
  const job = {
    id: 'job',
    version: 8,
    input: { instruction: 'original' },
    pins: { create: pin },
    optimizationPins: { agent: pin },
    artifacts: [
      {
        draft,
        content: { instruction: 'current repaired instruction' },
        evidence,
        candidate: { id: 'candidate', digest: 'frozen', draft, snapshot: { executable: true } }
      }
    ]
  } as unknown as CreatorJob;
  const projected = creatorModelJob(job);
  expect(projected.artifacts[0]?.content).toEqual({ instruction: 'current repaired instruction' });
  expect(projected.artifacts[0]?.evidence).toEqual({
    passed: true,
    results: [{ detail: 'actual evaluation' }]
  });
  expect(projected).not.toHaveProperty('input');
  expect(creatorModelJob(job, true).artifacts[0]?.evidence).toEqual(evidence);
  expect(creatorModelJob(job, true).input).toEqual(job.input);
  expect(projected.artifacts[0]?.candidate).toEqual({ id: 'candidate', digest: 'frozen' });
  expect(JSON.stringify(projected)).not.toMatch(
    /host-only-archive|large host graph snapshot|executable/
  );
  expect(job.artifacts[0]?.draft.authoring).toBeDefined();
  const receipt = { value: { creation: job }, actualStatus: 'succeeded' };
  expect(creatorModelReceipt('agent_creator_read', receipt)).toEqual({
    value: { creation: projected },
    actualStatus: 'succeeded'
  });
  expect(creatorModelReceipt('unrelated_read', receipt)).toBe(receipt);
  expect(job.artifacts[0]?.draft.authoring).toBeDefined();
  const mutation = creatorModelReceipt('agent_creator_test', { creation: job }) as {
    creation: { version: number; contentReadTool: string; artifacts: Record<string, unknown>[] };
  };
  expect(mutation.creation.version).toBe(8);
  expect(mutation.creation.contentReadTool).toBe('agent_creator_read');
  expect(mutation.creation.artifacts[0]?.evidence).toEqual(projected.artifacts[0]?.evidence);
  expect(mutation.creation.artifacts[0]).not.toHaveProperty('content');
});

it('replays large test and repair receipts as truthful summaries without modifying stored evidence', () => {
  const evidence = {
    id: 'evidence',
    candidateDigest: 'candidate',
    examplesDigest: 'examples',
    executionId: 'execution',
    passed: false,
    results: [
      {
        input: 'normal case',
        output: 'large output'.repeat(10000),
        passed: false,
        detail: '实际读取失败，未交付报告',
        toolEvidence: [{ text: 'page text'.repeat(10000) }]
      }
    ]
  };
  const job = {
    id: 'job',
    pins: {},
    input: { instruction: 'original'.repeat(10000) },
    repairs: [
      {
        id: 'repair',
        artifactKey: 'agent',
        status: 'failed',
        hypothesis: '保留来源',
        instructionBefore: 'before'.repeat(10000),
        instructionAfter: 'after'.repeat(10000),
        baseline: evidence,
        evidence
      }
    ],
    artifacts: [
      { key: 'agent', draft: { name: '报告' }, content: { instruction: 'current' }, evidence }
    ]
  } as unknown as CreatorJob;
  const full = creatorModelReceipt('agent_creator_read', { creation: job }, true);
  const replay = creatorModelReceipt('agent_creator_read', full) as {
    creation: Record<string, unknown>;
  };
  expect(JSON.stringify(replay).length).toBeLessThan(2000);
  expect(replay.creation).toMatchObject({
    detailReadArguments: { jobId: 'job', detail: 'full' },
    artifacts: [
      {
        evidence: {
          passed: false,
          executionId: 'execution',
          results: [{ passed: false, detail: '实际读取失败，未交付报告' }]
        }
      }
    ],
    repairs: [{ status: 'failed', baseline: { passed: false }, evidence: { passed: false } }]
  });
  expect(creatorModelReceipt('agent_creator_read', replay)).toEqual(replay);
  expect(job.artifacts[0]?.evidence).toBe(evidence);
  expect(JSON.stringify(full)).toContain('large output');
  expect(JSON.stringify(replay)).not.toContain('large output');
});
