import { expect, it } from 'vitest';
import type { CreatorJob } from '@keeco/creator-runtime';
import {
  creatorModelJob,
  creatorModelReceipt
} from '../packages/execution-plane/src/creator-tools.js';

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
  expect(projected.artifacts[0]?.evidence).toEqual(evidence);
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
  expect(mutation.creation.artifacts[0]?.evidence).toEqual(evidence);
  expect(mutation.creation.artifacts[0]).not.toHaveProperty('content');
});
