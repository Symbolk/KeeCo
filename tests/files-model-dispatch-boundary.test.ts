import { expect, it, vi } from 'vitest';
import { createDispatchModelClient } from '@keeco/model-gateway';
it('refuses a dispatched request missing invocation before any model catalog or provider access', async () => {
  const resolveDefaultIdentifier = vi.fn(async () => {
    throw new Error('fallback_reached');
  });
  const client = createDispatchModelClient({
    requireInvocation: true,
    store: {} as never,
    policy: {} as never,
    credentials: {} as never,
    fallbackPrincipal: { tenantId: 'owner', userId: 'owner' },
    resolveDefaultIdentifier
  });
  await expect(client.generate({ transcript: [], tools: [], stream: false })).rejects.toThrow(
    'model_invocation_required'
  );
  expect(resolveDefaultIdentifier).not.toHaveBeenCalled();
});
