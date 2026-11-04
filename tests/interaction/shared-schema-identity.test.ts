import { expect, it } from 'vitest';
import * as legacy from '@keeco/interaction-contracts';
import * as provider from '@keeco/interaction-runtime/provider';

it('keeps existing provider and interaction imports on the same canonical schema objects', async () => {
  const shared = await import('@keeco/contracts/interaction');
  const wire = await import('@keeco/contracts/interaction-provider');
  for (const name of Object.keys(legacy) as (keyof typeof legacy)[])
    expect(shared[name], name).toBe(legacy[name]);
  expect(wire.trustedResourceSpecSchema).toBe(provider.trustedResourceSpecSchema);
  expect(wire.trustedExecutionEnvelopeSchema).toBe(provider.trustedExecutionEnvelopeSchema);
  expect(wire.observeRequestSchema).toBe(provider.observeRequestSchema);
});
