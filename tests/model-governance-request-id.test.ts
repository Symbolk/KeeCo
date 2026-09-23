import { describe, expect, it } from 'vitest';
import { isEntityId, newEntityId } from '@keeco/ids';
import type { ModelGenerateRequest } from '@keeco/agent-runtime';
import { governedModelRequestId } from '../packages/execution-plane/src/model-governance.js';

const request = (attemptId?: string): ModelGenerateRequest => ({
  transcript: [],
  tools: [],
  ...(attemptId
    ? { invocation: { attemptId } as NonNullable<ModelGenerateRequest['invocation']> }
    : {})
});

describe('governed model request identity', () => {
  it('mints unprefixed UUID v7 for an ad-hoc call', () => {
    const first = governedModelRequestId(request());
    const second = governedModelRequestId(request());
    expect(isEntityId(first)).toBe(true);
    expect(isEntityId(second)).toBe(true);
    expect(second).not.toBe(first);
  });

  it('uses the durable UUID v7 attempt as the metering and trace key', () => {
    const attemptId = newEntityId();
    expect(governedModelRequestId(request(attemptId))).toBe(attemptId);
  });

  it('retains historical attempt keys so recovery does not double-bill', () => {
    expect(governedModelRequestId(request('legacy-attempt'))).toBe('attempt:legacy-attempt');
  });
});
