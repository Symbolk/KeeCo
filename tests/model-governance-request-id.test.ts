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
  it('shares a host-assigned ad-hoc audit identity without overriding durable attempts', () => {
    expect(governedModelRequestId({ ...request(), auditRequestId: 'host-call' })).toBe('host-call');
    expect(governedModelRequestId({ ...request('original'), auditRequestId: 'host-call' })).toBe(
      'attempt:original'
    );
  });
  it('mints unprefixed UUID v7 for an ad-hoc call', () => {
    const first = governedModelRequestId(request());
    const second = governedModelRequestId(request());
    expect(isEntityId(first)).toBe(true);
    expect(isEntityId(second)).toBe(true);
    expect(second).not.toBe(first);
  });

  it('retains the historical metering key for a UUID v7 attempt during recovery', () => {
    const attemptId = newEntityId();
    expect(governedModelRequestId(request(attemptId))).toBe(`attempt:${attemptId}`);
  });

  it('meters each additional HTTP generation once under its own stable ordinal', () => {
    const next = { ...request('original'), recoveryAttempt: 1 };
    expect(governedModelRequestId(next)).toBe('attempt:original:recovery:1');
    expect(governedModelRequestId(next)).toBe(governedModelRequestId(next));
    expect(governedModelRequestId({ ...next, recoveryAttempt: 2 })).not.toBe(
      governedModelRequestId(next)
    );
  });

  it('retains historical attempt keys so recovery does not double-bill', () => {
    expect(governedModelRequestId(request('legacy-attempt'))).toBe('attempt:legacy-attempt');
  });
});
