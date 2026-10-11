import { expect, it, vi } from 'vitest';
import { memoryWriteContributor } from '@keeco/execution-plane';
import type { MemoryWritePolicySource } from '@keeco/memory';

const request = {
  runId: 'run',
  sessionId: 'session',
  principal: {
    tenantId: 'personal-space',
    workspaceId: 'default',
    subject: { kind: 'user' as const, id: 'owner' },
    source: 'http-session' as const,
    delegatedBy: null
  },
  scope: { tenantId: 'personal-space', workspaceId: 'default' }
};

it('refreshes pending input when automatic writing is disabled after assembly', async () => {
  const writePolicy = vi.fn<MemoryWritePolicySource['writePolicy']>().mockResolvedValue({
    scopes: [{ kind: 'personal', id: 'account', enabled: true, automatic: true }]
  });
  const contributor = memoryWriteContributor({ writePolicy });
  const content = await contributor.contribute(request);
  expect(content).toBeTruthy();
  await expect(contributor.validate!(request, content!)).resolves.toBeUndefined();
  writePolicy.mockResolvedValue({
    scopes: [{ kind: 'personal', id: 'account', enabled: true, automatic: false }]
  });
  await expect(contributor.validate!(request, content!)).rejects.toThrow(
    'memory_write_policy_changed'
  );
});

it('reports no destinations explicitly and rejects a mismatched workspace identity', async () => {
  const writePolicy = vi
    .fn<MemoryWritePolicySource['writePolicy']>()
    .mockResolvedValue({ scopes: [] });
  const contributor = memoryWriteContributor({ writePolicy });
  expect(JSON.parse((await contributor.contribute(request))!)).toEqual({ scopes: [] });
  await expect(
    contributor.contribute({
      ...request,
      scope: { ...request.scope, tenantId: 'other' }
    })
  ).rejects.toThrow('memory_write_context_scope_mismatch');
  expect(writePolicy).toHaveBeenCalledTimes(1);
});
