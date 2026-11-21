import { describe, expect, it } from 'vitest';
import { ApiError } from '@keeco/shared/api';
import { workflowDebugPlatformCopy, workflowDebugPlatformFailure } from './debugPlatformStatus';

describe('workflow debug platform status', () => {
  it('falls back to the wire method when no host copy is declared', () => {
    const status = workflowDebugPlatformFailure(
      new ApiError(502, 'private upstream detail', { code: 'unrecognized_upstream_failure' }),
      'compiling'
    );
    expect(workflowDebugPlatformCopy(status)).toBe(
      'tenant.workflows.debug-snapshots.runtime-revisions.create'
    );
    expect(JSON.stringify(status)).not.toContain('private upstream detail');
  });

  it('does not project arbitrary exception prose into platform status', () => {
    const status = workflowDebugPlatformFailure(new Error('private runtime detail'), 'result');
    expect(workflowDebugPlatformCopy(status)).toBe('runtime.executions.result');
    expect(JSON.stringify(status)).not.toContain('private runtime detail');
  });
});
