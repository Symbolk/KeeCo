import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { createCollaborationSessionResourceMirror, type SessionResources } from '@keeco/session';

const input = {
  collaborationId: 'legacy',
  actorType: 'human' as const,
  actorId: 'owner',
  relation: 'working_set' as const,
  resourceId: 'document:doc',
  versionRef: 'v1',
  digest: `sha256:${'a'.repeat(64)}`,
  sourceRef: 'save:1'
};

describe('C5 resource migration failures', () => {
  it('propagates database failure instead of reporting skipped success', async () => {
    const failure = new Error('database unavailable');
    const mirror = createCollaborationSessionResourceMirror({
      pool: { query: vi.fn().mockRejectedValue(failure) } as unknown as Pool,
      resources: () => ({ link: vi.fn() }) as unknown as SessionResources
    });
    await expect(mirror.mirrorResource(input)).rejects.toBe(failure);
  });
  it('propagates a Session authorization refusal to the saving caller', async () => {
    const mirror = createCollaborationSessionResourceMirror({
      pool: {
        query: vi.fn().mockResolvedValue({ rows: [{ session_id: 'session', tenant_id: 'tenant' }] })
      } as unknown as Pool,
      resources: () =>
        ({
          link: vi.fn().mockResolvedValue({ outcome: 'refused', code: 'permission_denied' })
        }) as unknown as SessionResources
    });
    await expect(mirror.mirrorResource(input)).rejects.toThrow(
      'session_resource_link_refused: permission_denied'
    );
  });
});
